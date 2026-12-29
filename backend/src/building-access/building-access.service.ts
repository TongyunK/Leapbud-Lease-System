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

  /**
   * 列表实际使用的大厦范围：分配范围再与顶栏所选大厦取交集。
   * null 表示不加过滤。
   */
  async viewIds(): Promise<string[] | null> {
    const allowed = await this.allowedIds();
    const selected = buildingContext.getStore()?.buildingId;
    if (!selected) return allowed;
    if (allowed == null) return [selected];
    return allowed.includes(selected) ? [selected] : [];
  }

  async constrain(
    where: { AND?: Prisma.Enumerable<unknown> },
    kind: BuildingScopeKind,
  ): Promise<void> {
    const ids = await this.viewIds();
    if (ids == null) return;
    const clause = this.clause(kind, ids, this.includeUnassignedCustomers());
    const prev = where.AND;
    const list = Array.isArray(prev) ? prev : prev ? [prev] : [];
    where.AND = [...list, clause];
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
    // 「全部大厦」：所属大厦在范围内，或在可访问大厦有合约；未设大厦的旧客户也展示
    return {
      OR: [
        { buildingId: { in: ids } },
        { contracts: { some: { room: { buildingId: { in: ids } } } } },
        { buildingId: null },
        { buildingId: '' },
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
