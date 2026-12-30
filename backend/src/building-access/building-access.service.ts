import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isElevatedAdminRole } from '../common/actor-role';
import { buildingContext } from './building-context';

/** 列表过滤挂载点：记录本身、房间，或经由房间/客户/合约/发票 */
export type BuildingScopeKind =
  | 'building'
  | 'room'
  | 'viaRoom'
  | 'viaContractRoom'
  | 'viaInvoiceRoom'
  | 'customer'
  | 'viaCustomer';

@Injectable()
export class BuildingAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 当前用户被分配的大厦。
   * null 表示不限制（管理员，或没有登录上下文的内部调用）。
   */
  async allowedIds(): Promise<string[] | null> {
    const store = buildingContext.getStore();
    // admin / superAdmin：不限制大厦范围
    if (!store?.actor?.sub || isElevatedAdminRole(store.actor.role)) return null;
    if (store.allowedIds !== undefined) return store.allowedIds;
    const rows = await this.prisma.userBuilding.findMany({
      where: { userId: store.actor.sub },
      select: { buildingId: true },
    });
    store.allowedIds = rows.map((row) => row.buildingId);
    return store.allowedIds;
  }

  /** 当前启用中的大厦。列表「全部大厦」只统计这些。 */
  async activeIds(): Promise<string[]> {
    const store = buildingContext.getStore();
    if (store?.activeIds) return store.activeIds;
    const rows = await this.prisma.building.findMany({
      where: { active: true },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id);
    if (store) store.activeIds = ids;
    return ids;
  }

  /** 账号可访问且启用中的大厦；顶栏选具体大厦时仍用这份判断记录是否属于未启用大厦 */
  async accessibleActiveIds(): Promise<string[]> {
    const allowed = await this.allowedIds();
    const active = await this.activeIds();
    if (allowed == null) return active;
    return allowed.filter((id) => active.includes(id));
  }

  /**
   * 列表实际使用的大厦范围：启用中的大厦 ∩ 分配范围 ∩ 顶栏所选。
   * 顶栏「全部大厦」不含未启用大厦。
   */
  async viewIds(): Promise<string[]> {
    const allowed = await this.allowedIds();
    const active = await this.activeIds();
    const selected = buildingContext.getStore()?.buildingId?.trim();
    if (selected) {
      if (!active.includes(selected)) return [];
      if (allowed == null) return [selected];
      return allowed.includes(selected) ? [selected] : [];
    }
    if (allowed == null) return active;
    return allowed.filter((id) => active.includes(id));
  }

  /** 大厦管理列表：按账号分配范围，含未启用大厦，便于重新启用 */
  async constrainAssignedBuildings(where: Prisma.BuildingWhereInput): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    this.pushAnd(where, { id: { in: allowed } });
  }

  async constrain(
    where: { AND?: Prisma.Enumerable<unknown> },
    kind: BuildingScopeKind,
  ): Promise<void> {
    const ids = await this.viewIds();
    const clause = this.clause(kind, ids, this.includeUnassignedCustomers());
    this.pushAnd(where, clause);
  }

  /** 退款单：优先房间，缺房间时回退合约房间，再回退客户所属大厦 */
  async constrainRefundOrders(where: Prisma.RefundOrderWhereInput): Promise<void> {
    const ids = await this.viewIds();
    const room = { buildingId: { in: ids } };
    const customer = this.customerMatch(ids, this.includeUnassignedCustomers());
    this.pushAnd(where, {
      OR: [
        { room },
        { roomId: null, contract: { room } },
        { roomId: null, contractId: null, customer },
      ],
    });
  }

  /**
   * 资金流水：有合约按合约房间；无合约则按退款单房间／收据发票或分摊发票房间；
   * 旧收据无发票关联时回退客户所属大厦。
   */
  async constrainCashFlows(where: Prisma.CashFlowWhereInput): Promise<void> {
    const ids = await this.viewIds();
    this.pushAnd(where, this.cashFlowClause(ids));
  }

  /**
   * 收据：先按客户所属大厦（与现有单栋视图一致），
   * 再排除发票／合约／分摊房间落在未启用或无权大厦的记录。
   */
  async constrainReceipts(where: Prisma.ReceiptWhereInput): Promise<void> {
    await this.constrain(where, 'viaCustomer');
    const ids = await this.accessibleActiveIds();
    const room = { buildingId: { in: ids } };
    this.pushAnd(where, {
      OR: [
        { invoice: { room } },
        { invoiceId: null, contract: { room } },
        { receivable: { invoice: { room } } },
        {
          allocations: {
            some: {
              OR: [{ invoice: { room } }, { receivable: { invoice: { room } } }],
            },
          },
        },
        {
          invoiceId: null,
          contractId: null,
          receivableId: null,
          allocations: { none: {} },
        },
      ],
    });
  }

  /** 应收一律挂发票房间；同时保留客户所属大厦的单栋筛选 */
  async constrainReceivables(where: Prisma.ReceivableWhereInput): Promise<void> {
    await this.constrain(where, 'viaCustomer');
    const ids = await this.accessibleActiveIds();
    this.pushAnd(where, { invoice: { room: { buildingId: { in: ids } } } });
  }

  /** 发送记录：有大厦的只保留启用且可访问的；无大厦的仍显示 */
  async constrainWhatsappLogs(where: Prisma.WhatsappSendLogWhereInput): Promise<void> {
    const ids = await this.accessibleActiveIds();
    this.pushAnd(where, {
      OR: [{ buildingId: { in: ids } }, { buildingId: null }, { buildingId: '' }],
    });
  }

  async assertRefundOrderAccess(row: {
    roomId?: string | null;
    contractId?: string | null;
    customerId?: string | null;
  }): Promise<void> {
    if (row.roomId) {
      await this.assertRoomId(row.roomId);
      return;
    }
    if (row.contractId) {
      await this.assertContractId(row.contractId);
      return;
    }
    await this.assertCustomerId(row.customerId);
  }

  async assertCashFlowAccess(row: {
    contractId?: string | null;
    refundOrderId?: string | null;
    receiptId?: string | null;
    customerId?: string | null;
  }): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (row.contractId) {
      await this.assertContractId(row.contractId);
      return;
    }
    if (row.refundOrderId) {
      const refund = await this.prisma.refundOrder.findUnique({
        where: { id: row.refundOrderId },
        select: { roomId: true, contractId: true, customerId: true },
      });
      if (!refund) throw new NotFoundException();
      await this.assertRefundOrderAccess(refund);
      return;
    }
    if (row.receiptId) {
      await this.assertReceiptAccess(row.receiptId);
      return;
    }
    await this.assertCustomerId(row.customerId);
  }

  async assertReceiptAccess(receiptId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!receiptId) throw new NotFoundException();
    const receipt = await this.prisma.receipt.findUnique({
      where: { id: receiptId },
      select: {
        customerId: true,
        invoice: { select: { roomId: true } },
        contract: { select: { roomId: true } },
        receivable: { select: { invoice: { select: { roomId: true } } } },
        allocations: {
          select: {
            invoice: { select: { roomId: true } },
            receivable: { select: { invoice: { select: { roomId: true } } } },
          },
        },
      },
    });
    if (!receipt) throw new NotFoundException();
    const roomIds = [
      receipt.invoice?.roomId,
      receipt.contract?.roomId,
      receipt.receivable?.invoice?.roomId,
      ...receipt.allocations.flatMap((a) => [
        a.invoice?.roomId,
        a.receivable?.invoice?.roomId,
      ]),
    ].filter((id): id is string => Boolean(id));
    if (roomIds.length) {
      const rooms = await this.prisma.room.findMany({
        where: { id: { in: [...new Set(roomIds)] } },
        select: { buildingId: true },
      });
      if (rooms.some((r) => allowed.includes(r.buildingId))) return;
      throw new NotFoundException();
    }
    await this.assertCustomerId(receipt.customerId);
  }

  async assertBuildingId(buildingId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!buildingId || !allowed.includes(buildingId)) {
      throw new NotFoundException();
    }
  }

  async assertRoomId(roomId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!roomId) throw new NotFoundException();
    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      select: { buildingId: true },
    });
    if (!room || !allowed.includes(room.buildingId)) throw new NotFoundException();
  }

  async assertCustomerId(customerId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!customerId) throw new NotFoundException();
    const count = await this.prisma.customer.count({
      where: { id: customerId, ...this.customerMatch(allowed, true) },
    });
    if (!count) throw new NotFoundException();
  }

  async assertContractId(contractId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!contractId) throw new NotFoundException();
    const count = await this.prisma.contract.count({
      where: { id: contractId, room: { buildingId: { in: allowed } } },
    });
    if (!count) throw new NotFoundException();
  }

  async assertInvoiceId(invoiceId?: string | null): Promise<void> {
    const allowed = await this.allowedIds();
    if (allowed == null) return;
    if (!invoiceId) throw new NotFoundException();
    const count = await this.prisma.invoice.count({
      where: { id: invoiceId, room: { buildingId: { in: allowed } } },
    });
    if (!count) throw new NotFoundException();
  }

  /**
   * 顶栏选了具体大厦时，列表／下拉不展示未设大厦的客户。
   * 「全部大厦」（请求未带 buildingId）才纳入这批客户。
   */
  private includeUnassignedCustomers(): boolean {
    return !buildingContext.getStore()?.buildingId;
  }

  private customerMatch(ids: string[], includeUnassigned: boolean): Prisma.CustomerWhereInput {
    if (!includeUnassigned) {
      // 单栋视图：只按客户所属大厦；在该大厦有合约但所属大厦是别处的客户不展示
      return { buildingId: { in: ids } };
    }
    // 「全部大厦」：所属大厦在范围内，或在可访问大厦有合约／发票。
    // 未设大厦的旧客户：完全没有合约和发票时仍展示；仅有未启用大厦业务的不展示。
    const inScopeRoom = { room: { buildingId: { in: ids } } };
    return {
      OR: [
        { buildingId: { in: ids } },
        { contracts: { some: inScopeRoom } },
        { invoices: { some: inScopeRoom } },
        {
          AND: [
            { OR: [{ buildingId: null }, { buildingId: '' }] },
            { contracts: { none: {} } },
            { invoices: { none: {} } },
          ],
        },
      ],
    };
  }

  private pushAnd(where: { AND?: Prisma.Enumerable<unknown> }, clause: unknown) {
    const prev = where.AND;
    const list = Array.isArray(prev) ? prev : prev ? [prev] : [];
    where.AND = [...list, clause];
  }

  private cashFlowClause(ids: string[]): Prisma.CashFlowWhereInput {
    const room = { buildingId: { in: ids } };
    const customer = this.customerMatch(ids, this.includeUnassignedCustomers());
    const receiptInScope: Prisma.ReceiptWhereInput = {
      OR: [
        { invoice: { room } },
        { contract: { room } },
        { receivable: { invoice: { room } } },
        {
          allocations: {
            some: {
              OR: [{ invoice: { room } }, { receivable: { invoice: { room } } }],
            },
          },
        },
      ],
    };
    return {
      OR: [
        { contractId: { not: null }, contract: { room } },
        {
          contractId: null,
          OR: [
            { refundOrder: { OR: [{ room }, { contract: { room } }] } },
            { receipt: receiptInScope },
            {
              receipt: {
                invoiceId: null,
                contractId: null,
                receivableId: null,
                allocations: { none: {} },
                customer,
              },
            },
            { receiptId: null, refundOrderId: null, customer },
          ],
        },
      ],
    };
  }

  private clause(kind: BuildingScopeKind, ids: string[], includeUnassigned: boolean) {
    const room = { buildingId: { in: ids } };
    const customer = this.customerMatch(ids, includeUnassigned);
    switch (kind) {
      case 'building':
        return { id: { in: ids } };
      case 'room':
        return room;
      case 'viaRoom':
        return { room };
      case 'viaContractRoom':
        return { contract: { room } };
      case 'viaInvoiceRoom':
        return { invoice: { room } };
      case 'customer':
        return customer;
      case 'viaCustomer':
        return { customer };
    }
  }
}
