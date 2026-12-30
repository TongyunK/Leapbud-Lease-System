import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingDepositMovementType,
  Prisma,
  ReceiptKind,
  RoomLeaseCapability,
  RoomStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BuildingAccessService } from '../building-access/building-access.service';
import {
  BatchUpdateContractsDto,
  CreateContractDto,
  ContractLoanItemInputDto,
  ContractPeriodInputDto,
  UpdateContractDto,
  ImportContractsDto,
  OpenContractOrderDto,
} from './dto/contract.dto';
import {
  contractInclude,
  DEPOSIT_DEDUCTION_ITEM_TYPES,
  toContractDto,
  type ContractWithRelations,
} from './contract.mapper';
import { ContractConfigsService } from '../contract-configs/contract-configs.service';
import { CustomerRequirementsService } from '../customer-requirements/customer-requirements.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { InvoiceAutoService } from '../invoices/invoice-auto.service';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import { ContractChangeLogService } from '../contract-settlements/contract-change-log.service';
import type { ContractExpiringSoonConfig } from '../system-settings/system-settings.constants';
import { actorLabelsOrEmpty } from '../common/audit';
import { normalizeAutoRemark } from '../common/auto-remark';
import { REQUIREMENT_LINKABLE_STATUSES } from '../common/requirement-contract-status';
import { recomputeCustomerStatusFromLatestContract } from '../common/customer-contract-status';
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
  type PaginatedResult,
} from '../common/pagination';
import { numberFieldInOrEmpty, stringFieldInOrEmpty } from '../common/column-filter';
import {
  contractWhereCollectedRent,
  contractWhereUncollectedRent,
  rentCollectionInvoiceFilter,
  unpaidRentReceivableWhere,
  type RentCollectionStatus,
} from '../common/rent-collection';
import { runBatchRemove } from '../common/batch-delete';
import { purgeContractRelatedData } from './contract-cascade-delete';
import { pushImportIssue, type ImportIssue } from '../common/import-result';
import {
  OCCUPYING_CONTRACT_STATUSES,
  aggregateRoomStatus,
  buildRoomOccupancy,
  contractCodeRoomBase,
  dateRangesOverlap,
  isActiveShortTermInvoiceStatus,
  nowAsUtcWallClock,
  normalizeOccupancyMode,
  normalizeSplitLabels,
  roomAllowsPart,
  roomAllowsWhole,
} from '../common/room-lease';
import {
  formatDateYmd,
  listBillingPeriods,
  parsePaymentCycleMonths,
  rentBillingStartDate,
} from '../common/billing-period';
import { isSuperAdminRole } from '../common/actor-role';

/** 仍属签约流程、尚未开单为「租賃中」的状态（含历史归并态） */
const SIGNING_STATUSES_FOR_ISSUE_ALERT = ['簽約中', '已簽約', '草稿', '交吉中'] as const;

export type IssueBlockedAlertItem = {
  id: string;
  contractCode: string;
  secondPeriodStart: string;
  /** 距第 2 期开始的天数；负数表示已过开始日（越紧急越小） */
  daysUntilSecond: number;
  roomCode: string;
  customerName: string;
};

export type IssueBlockedAlertResult = {
  leadDays: number;
  total: number;
  items: IssueBlockedAlertItem[];
};

const ALLOWED_STATUSES = new Set([
  '簽約中',
  '租賃中',
  '退租中',
  '已退租',
  '已取消',
  '已續約',
]);

const STATUS_ALIASES: Record<string, string> = {
  // 已下线状态写入时归并到现行状态
  草稿: '簽約中',
  draft: '簽約中',
  已簽約: '簽約中',
  已签约: '簽約中',
  signed: '簽約中',
  交吉中: '簽約中',
  已完成: '已退租',
  completed: '已退租',
  簽約中: '簽約中',
  签约中: '簽約中',
  signing: '簽約中',
  租賃中: '租賃中',
  租赁中: '租賃中',
  leased: '租賃中',
  退租中: '退租中',
  terminating: '退租中',
  已退租: '已退租',
  terminated: '已退租',
  已取消: '已取消',
  cancelled: '已取消',
  canceled: '已取消',
  已續約: '已續約',
  已续约: '已續約',
  renewed: '已續約',
};

const ALLOWED_PERIOD_UNITS = new Set(['月', '日']);
const PERIOD_UNIT_ALIASES: Record<string, string> = {
  月: '月',
  个月: '月',
  個月: '月',
  month: '月',
  months: '月',
  日: '日',
  天: '日',
  day: '日',
  days: '日',
};

/** 合约状态 → 房间状态（保存时同步；含历史状态以便占用聚合） */
const ROOM_STATUS_BY_CONTRACT: Record<string, RoomStatus> = {
  草稿: RoomStatus.idle,
  簽約中: RoomStatus.signing,
  已簽約: RoomStatus.signing,
  交吉中: RoomStatus.signing,
  租賃中: RoomStatus.leased,
  已續約: RoomStatus.leased,
  退租中: RoomStatus.terminating,
  已退租: RoomStatus.idle,
  已完成: RoomStatus.idle,
  已取消: RoomStatus.idle,
};

function s(v: string | null | undefined) {
  return (v ?? '').trim();
}

function parseDateOnly(v: string | null | undefined, field: string): Date | null {
  const raw = s(v);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD`);
  }
  return new Date(`${raw}T00:00:00.000Z`);
}

function nullId(v: string | null | undefined): string | null {
  const t = s(v);
  return t || null;
}

function numOrNull(v: number | null | undefined): number | null {
  if (v == null || Number.isNaN(Number(v))) return null;
  return Number(v);
}

function decimalField(v: number, field: string): Prisma.Decimal {
  const n = Number(v);
  if (Number.isNaN(n)) throw new BadRequestException(`${field} must be a number`);
  return new Prisma.Decimal(n);
}

function feeSubtotal(
  quantity: Prisma.Decimal,
  unitAmount: Prisma.Decimal,
  subtotal?: number | null,
): Prisma.Decimal {
  if (subtotal != null && !Number.isNaN(Number(subtotal))) {
    return decimalField(subtotal, 'subtotal');
  }
  return new Prisma.Decimal(Number(quantity.toString()) * Number(unitAmount.toString()));
}

@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contractConfigs: ContractConfigsService,
    private readonly access: BuildingAccessService,
    private readonly receipts: ReceiptsService,
    private readonly invoiceAuto: InvoiceAutoService,
    private readonly systemSettings: SystemSettingsService,
    private readonly customerRequirements: CustomerRequirementsService,
    private readonly changeLogs: ContractChangeLogService,
  ) {}

  /**
   * 紧急待开单：签约中且已进入第 2 缴费期提前窗的合约（不受列表分页限制）。
   * 按第 2 期开始日升序（越早 / 越过期越紧急）。受当前大厦筛选与权限约束。
   */
  async listIssueBlockedAlerts(): Promise<IssueBlockedAlertResult> {
    const leadDays = await this.systemSettings.getRentInvoiceLeadDays();
    const where: Prisma.ContractWhereInput = {
      status: { in: [...SIGNING_STATUSES_FOR_ISSUE_ALERT] },
      startDate: { not: null },
      endDate: { not: null },
    };
    await this.access.constrain(where, 'viaRoom');

    const rows = await this.prisma.contract.findMany({
      where,
      select: {
        id: true,
        contractCode: true,
        startDate: true,
        endDate: true,
        paymentCycle: true,
        room: { select: { roomCode: true } },
        customer: { select: { name: true } },
        periods: {
          select: { dateType: true, startDate: true, endDate: true, sortOrder: true },
          orderBy: [{ sortOrder: 'asc' }, { startDate: 'asc' }],
        },
      },
    });

    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const items: IssueBlockedAlertItem[] = [];

    for (const c of rows) {
      const billingStart = rentBillingStartDate(c.startDate, c.periods);
      const months = parsePaymentCycleMonths(c.paymentCycle);
      const periods = listBillingPeriods(billingStart, c.endDate, months);
      const second = periods[1];
      if (!second) continue;
      const windowOpen = new Date(second.start.getTime() - leadDays * 24 * 60 * 60 * 1000);
      if (today.getTime() < windowOpen.getTime()) continue;
      const daysUntilSecond = Math.round(
        (second.start.getTime() - today.getTime()) / (24 * 60 * 60 * 1000),
      );
      items.push({
        id: c.id,
        contractCode: c.contractCode,
        secondPeriodStart: formatDateYmd(second.start),
        daysUntilSecond,
        roomCode: c.room?.roomCode || '',
        customerName: c.customer?.name || '',
      });
    }

    items.sort((a, b) => {
      if (a.daysUntilSecond !== b.daysUntilSecond) return a.daysUntilSecond - b.daysUntilSecond;
      return a.contractCode.localeCompare(b.contractCode, 'zh-Hant');
    });

    return { leadDays, total: items.length, items };
  }

  /** 按大厦聚合合约数量（一次 GROUP BY，供筛选下拉展示） */
  async countByBuilding(): Promise<Array<{ buildingId: string; count: number }>> {
    const rows = await this.prisma.$queryRaw<Array<{ building_id: string; count: bigint }>>`
      SELECT r."building_id" AS building_id, COUNT(c."id")::bigint AS count
      FROM "contracts" c
      INNER JOIN "rooms" r ON r."id" = c."room_id"
      WHERE r."building_id" IS NOT NULL
      GROUP BY r."building_id"
    `;
    const allowed = await this.access.allowedIds();
    return rows
      .filter((r) => allowed == null || allowed.includes(r.building_id))
      .map((r) => ({
        buildingId: r.building_id,
        count: Number(r.count),
      }));
  }

  /** 按占用方式统计（受大厦范围约束；空/非 part 计为整租） */
  async countByOccupancyMode(): Promise<{ all: number; whole: number; part: number }> {
    const where: Prisma.ContractWhereInput = {};
    await this.access.constrain(where, 'viaRoom');
    const rows = await this.prisma.contract.groupBy({
      by: ['occupancyMode'],
      where,
      _count: { _all: true },
    });
    const counts = { all: 0, whole: 0, part: 0 };
    for (const row of rows) {
      const n = row._count._all;
      counts.all += n;
      const mode = String(row.occupancyMode || '')
        .trim()
        .toLowerCase();
      if (mode === 'part') counts.part += n;
      else counts.whole += n;
    }
    return counts;
  }

  /** HK 今日 YYYY-MM-DD */
  private hkTodayYmd(now = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  private addLeadYmd(ymd: string, amount: number, unit: 'day' | 'month'): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (unit === 'month') {
      dt.setUTCMonth(dt.getUTCMonth() + amount);
    } else {
      dt.setUTCDate(dt.getUTCDate() + amount);
    }
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  /** 即将到期条件 → Prisma where 片段（endDate + status） */
  private expiringSoonWhereParts(cfg: ContractExpiringSoonConfig): {
    endDateFrom: string;
    endDateTo: string;
    statusFilter?: Prisma.StringFilter;
  } {
    const from = this.hkTodayYmd();
    const to = this.addLeadYmd(from, cfg.amount, cfg.unit);
    let statusFilter: Prisma.StringFilter | undefined;
    const statuses = (cfg.statuses || []).map((s) => s.trim()).filter(Boolean);
    if (cfg.statusMode === 'include' && statuses.length) {
      statusFilter = { in: statuses };
    } else if (cfg.statusMode === 'exclude' && statuses.length) {
      statusFilter = { notIn: statuses };
    }
    return { endDateFrom: from, endDateTo: to, statusFilter };
  }

  /** 页头「即将到期」数量（受大厦范围；条件读系统设置） */
  async countExpiringSoon(): Promise<{ count: number; config: ContractExpiringSoonConfig }> {
    const config = await this.systemSettings.getContractExpiringSoon();
    const parts = this.expiringSoonWhereParts(config);
    const where: Prisma.ContractWhereInput = {};
    const endDate = dateRangeFilter(parts.endDateFrom, parts.endDateTo);
    if (endDate) where.endDate = endDate;
    if (parts.statusFilter) where.status = parts.statusFilter;
    await this.access.constrain(where, 'viaRoom');
    const count = await this.prisma.contract.count({ where });
    return { count, config };
  }

  /** 页头「当前应收>0」数量（下属应收金额合计意义上：存在应收金额 > 0 的应收） */
  async countOutstandingReceivable(): Promise<{ count: number }> {
    const where: Prisma.ContractWhereInput = {
      receivables: { some: { receivableAmount: { gt: 0 } } },
    };
    await this.access.constrain(where, 'viaRoom');
    const count = await this.prisma.contract.count({ where });
    return { count };
  }

  async findAll(params: {
    keyword?: string;
    status?: string;
    statuses?: string[];
    customerId?: string;
    roomId?: string;
    requirementId?: string;
    buildingIds?: string[];
    contractCodes?: string[];
    roomCodes?: string[];
    customerNames?: string[];
    salesManagers?: string[];
    leaseTypes?: string[];
    /** 租赁方式筛选：whole | part | part:A */
    occupancyKeys?: string[];
    monthlyRents?: string[];
    paymentCycles?: string[];
    paymentMethods?: string[];
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    startDateFrom?: string;
    startDateTo?: string;
    endDateFrom?: string;
    endDateTo?: string;
    createdAtFrom?: string;
    createdAtTo?: string;
    createdBys?: string[];
    createdAtEmpty?: boolean;
    startDateEmpty?: boolean;
    endDateEmpty?: boolean;
    /** 页头「即将到期」：按系统设置套用到期窗与状态 */
    expiringSoon?: boolean;
    /** 页头「当前应收>0」：存在应收金额大于 0 的下属应收 */
    hasOutstandingReceivable?: boolean;
    /** 收租情况：collected | uncollected */
    rentCollectionStatuses?: string[];
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<ReturnType<typeof toContractDto>>> {
    const page = parsePage(params.page);
    const pageSize = parsePageSize(params.pageSize);
    let listParams = { ...params };
    if (params.expiringSoon) {
      const cfg = await this.systemSettings.getContractExpiringSoon();
      const parts = this.expiringSoonWhereParts(cfg);
      const maxYmd = (a?: string, b?: string) => {
        if (!a) return b;
        if (!b) return a;
        return a >= b ? a : b;
      };
      const minYmd = (a?: string, b?: string) => {
        if (!a) return b;
        if (!b) return a;
        return a <= b ? a : b;
      };
      listParams = {
        ...listParams,
        endDateFrom: maxYmd(listParams.endDateFrom, parts.endDateFrom),
        endDateTo: minYmd(listParams.endDateTo, parts.endDateTo),
        // 页头即将到期状态条件优先于表头状态多选（避免互相打架）
        status: undefined,
        statuses: undefined,
      };
      const where = this.buildListWhere(listParams);
      if (parts.statusFilter) {
        const and = Array.isArray(where.AND) ? [...where.AND] : where.AND ? [where.AND] : [];
        and.push({ status: parts.statusFilter });
        where.AND = and;
      }
      await this.access.constrain(where, 'viaRoom');
      const { skip, take } = paginateArgs(page, pageSize);
      const { total, rows } = await this.findListRows(
        where,
        params.sortBy,
        params.sortDir,
        skip,
        take,
      );
      return {
        items: (await this.attachListExtras(rows)).map((r) => toContractDto(r)),
        total,
        page,
        pageSize: pageSize ?? total,
      };
    }
    const where = this.buildListWhere(listParams);
    await this.access.constrain(where, 'viaRoom');
    const { skip, take } = paginateArgs(page, pageSize);

    const { total, rows } = await this.findListRows(
      where,
      params.sortBy,
      params.sortDir,
      skip,
      take,
    );

    return {
      items: (await this.attachListExtras(rows)).map((r) => toContractDto(r)),
      total,
      page: pageSize == null ? 1 : page,
      pageSize: pageSize == null ? total : pageSize,
    };
  }

  /** 列表附加：关联金额合计 + 收租情况 */
  private async attachListExtras(
    rows: ContractWithRelations[],
  ): Promise<ContractWithRelations[]> {
    await this.attachRelatedAmountTotals(rows);
    await this.attachRentCollectionStatuses(rows);
    return rows;
  }

  /** 按页附加各合约关联记录金额合计 */
  private async attachRelatedAmountTotals(
    rows: ContractWithRelations[],
  ): Promise<ContractWithRelations[]> {
    if (!rows.length) return rows;
    const ids = rows.map((r) => r.id);
    const [
      receivableGrouped,
      invoiceGrouped,
      receiptGrouped,
      deductionGrouped,
      refundGrouped,
      refundDoneGrouped,
      bookingDepositRefundGrouped,
    ] = await Promise.all([
      this.prisma.receivable.groupBy({
        by: ['contractId'],
        // 与关联记录计数一致：仅有效应收（所属发票未取消）
        where: {
          contractId: { in: ids },
          invoice: { status: { not: '已取消' } },
        },
        _sum: { receivableAmount: true },
      }),
      this.prisma.invoice.groupBy({
        by: ['contractId'],
        where: { contractId: { in: ids }, status: { not: '已取消' } },
        _sum: { amount: true },
      }),
      this.prisma.receipt.groupBy({
        by: ['contractId', 'kind'],
        where: { contractId: { in: ids } },
        _sum: { amount: true },
      }),
      this.prisma.contractSettlementItem.findMany({
        where: {
          itemType: { in: DEPOSIT_DEDUCTION_ITEM_TYPES },
          // 定金抵扣（含历史误记）不计入合约「按金扣除」汇总
          NOT: { remark: 'booking_offset_excess' },
          settlement: { contractId: { in: ids } },
        },
        select: {
          amount: true,
          settlement: { select: { contractId: true } },
        },
      }),
      this.prisma.depositRefund.groupBy({
        by: ['contractId'],
        where: { contractId: { in: ids }, status: { not: '已取消' } },
        _sum: { actualRefundAmount: true },
      }),
      this.prisma.depositRefund.groupBy({
        by: ['contractId'],
        where: {
          contractId: { in: ids },
          status: { in: ['已退', '已退按金'] },
        },
        _count: { _all: true },
      }),
      // 取消合约退定金：只写 booking_deposit_movements.refund，不建按金退还单
      this.prisma.bookingDepositMovement.groupBy({
        by: ['contractId'],
        where: {
          contractId: { in: ids },
          type: 'refund',
        },
        _count: { _all: true },
      }),
    ]);

    const toMap = (
      grouped: Array<{ contractId: string | null; _sum: Record<string, unknown> }>,
      key: string,
    ) =>
      new Map(
        grouped
          .filter((g) => g.contractId)
          .map((g) => [g.contractId as string, Number(g._sum[key] ?? 0)]),
      );

    const receivableById = toMap(receivableGrouped, 'receivableAmount');
    const invoiceById = toMap(invoiceGrouped, 'amount');
    const deductionById = new Map<string, number>();
    const deductionCountById = new Map<string, number>();
    for (const d of deductionGrouped) {
      const cid = d.settlement.contractId;
      deductionById.set(cid, (deductionById.get(cid) ?? 0) + Number(d.amount?.toString?.() ?? d.amount ?? 0));
      deductionCountById.set(cid, (deductionCountById.get(cid) ?? 0) + 1);
    }
    const refundById = toMap(refundGrouped, 'actualRefundAmount');
    const refundDoneIds = new Set(
      refundDoneGrouped.filter((g) => g.contractId).map((g) => g.contractId as string),
    );
    const bookingDepositRefundIds = new Set(
      bookingDepositRefundGrouped
        .filter((g) => g.contractId)
        .map((g) => g.contractId as string),
    );

    const bookingDepositReceiptById = new Map<string, number>();
    const invoiceReceiptById = new Map<string, number>();
    for (const g of receiptGrouped) {
      if (!g.contractId) continue;
      const amt = Number(g._sum.amount ?? 0);
      if (g.kind === 'booking_deposit') {
        bookingDepositReceiptById.set(
          g.contractId,
          (bookingDepositReceiptById.get(g.contractId) ?? 0) + amt,
        );
      } else {
        invoiceReceiptById.set(
          g.contractId,
          (invoiceReceiptById.get(g.contractId) ?? 0) + amt,
        );
      }
    }

    for (const row of rows) {
      const bdReceipt = bookingDepositReceiptById.get(row.id) ?? 0;
      const invReceipt = invoiceReceiptById.get(row.id) ?? 0;
      row.receivableAmountTotal = receivableById.get(row.id) ?? 0;
      row.invoiceAmountTotal = invoiceById.get(row.id) ?? 0;
      row.bookingDepositReceiptAmountTotal = bdReceipt;
      row.invoiceReceiptAmountTotal = invReceipt;
      row.receiptAmountTotal = bdReceipt + invReceipt;
      row.depositDeductionAmountTotal = deductionById.get(row.id) ?? 0;
      row.depositRefundAmountTotal = refundById.get(row.id) ?? 0;
      // 退租「已退」按金退还，或取消合约已退定金余额
      row.depositRefundDone =
        refundDoneIds.has(row.id) ||
        (s(row.status) === '已取消' && bookingDepositRefundIds.has(row.id));
      row.loanItemAmountTotal = (row.loanItems ?? []).reduce(
        (sum, f) => sum + Number(f.subtotal?.toString?.() ?? f.subtotal ?? 0),
        0,
      );
      row._count = {
        ...(row._count ?? {}),
        depositDeductionItems: deductionCountById.get(row.id) ?? 0,
      };
      row.cancelRefundPending = false;
    }

    const cancelledIds = rows
      .filter((r) => s(r.status) === '已取消')
      .map((r) => r.id);
    if (cancelledIds.length) {
      const pendingIds = await this.collectCancelRefundPendingContractIds(
        cancelledIds,
      );
      for (const row of rows) {
        if (s(row.status) === '已取消') {
          row.cancelRefundPending = pendingIds.has(row.id);
        }
      }
    }
    return rows;
  }

  /** 已取消合约：是否仍有「办理退款」可办（暂留另收／定金抵扣备注／定金余额） */
  private async collectCancelRefundPendingContractIds(
    cancelledIds: string[],
  ): Promise<Set<string>> {
    const pending = new Set<string>();
    if (!cancelledIds.length) return pending;

    // 收据不可变后：待退以发票 changeLog 暂缓行为准，不再依收据状态筛选
    const [deferredInvoices, bdReceipts, movements] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          contractId: { in: cancelledIds },
          status: '已取消',
          OR: [
            { changeLog: { contains: '|cash_defer|' } },
            { changeLog: { contains: '|deposit_offset_defer|' } },
          ],
        },
        select: { contractId: true, changeLog: true },
      }),
      this.prisma.receipt.findMany({
        where: {
          contractId: { in: cancelledIds },
          kind: ReceiptKind.booking_deposit,
        },
        select: { contractId: true, amount: true },
      }),
      this.prisma.bookingDepositMovement.groupBy({
        by: ['contractId', 'type'],
        where: { contractId: { in: cancelledIds } },
        _sum: { amount: true },
      }),
    ]);

    const sumLog = (log: string, needle: string) => {
      let sum = 0;
      for (const raw of (log || '').split('\n')) {
        const line = raw.trim();
        if (!line.includes(needle)) continue;
        const parts = line.split('|');
        const amt = Number(parts[4] ?? NaN);
        if (Number.isFinite(amt) && amt > 0) sum = Math.round((sum + amt) * 100) / 100;
      }
      return sum;
    };

    for (const inv of deferredInvoices) {
      const cid = inv.contractId;
      if (!cid) continue;
      const log = inv.changeLog || '';
      const cashPending = Math.max(
        0,
        sumLog(log, '|cash_defer|') - sumLog(log, '|cancel_refund|cash|'),
      );
      const depPending = Math.max(
        0,
        sumLog(log, '|deposit_offset_defer|') -
          sumLog(log, '|deposit_offset_refund|') -
          sumLog(log, '|cancel_refund|deposit_offset|'),
      );
      if (cashPending > 0.009 || depPending > 0.009) pending.add(cid);
    }

    const principalByContract = new Map<string, number>();
    for (const r of bdReceipts) {
      const cid = r.contractId;
      if (!cid) continue;
      principalByContract.set(
        cid,
        Math.round(
          ((principalByContract.get(cid) ?? 0) + Number(r.amount.toString())) *
            100,
        ) / 100,
      );
    }
    const usedByContract = new Map<string, number>();
    for (const g of movements) {
      if (
        g.type !== BookingDepositMovementType.apply &&
        g.type !== BookingDepositMovementType.refund &&
        g.type !== BookingDepositMovementType.forfeit
      ) {
        continue;
      }
      const cid = g.contractId;
      if (!cid) continue;
      const amt = Number(g._sum.amount ?? 0);
      usedByContract.set(
        cid,
        Math.round(((usedByContract.get(cid) ?? 0) + amt) * 100) / 100,
      );
    }
    for (const id of cancelledIds) {
      const principal = principalByContract.get(id) ?? 0;
      const used = usedByContract.get(id) ?? 0;
      const balance = Math.round(Math.max(0, principal - used) * 100) / 100;
      if (balance > 0.009) pending.add(id);
    }

    return pending;
  }

  /**
   * 收租情况：按金（Deposit）+ 租金期（1, Charging Period）发票对应应收是否缴清。
   * 有未缴清或尚无此类发票 → 未收租；全部缴清 → 已收租。
   */
  private async attachRentCollectionStatuses(
    rows: ContractWithRelations[],
  ): Promise<ContractWithRelations[]> {
    if (!rows.length) return rows;
    const ids = rows.map((r) => r.id);

    const [unpaidRows, invoiceRows] = await Promise.all([
      this.prisma.receivable.findMany({
        where: unpaidRentReceivableWhere(ids),
        select: { contractId: true },
        distinct: ['contractId'],
      }),
      this.prisma.invoice.findMany({
        where: {
          contractId: { in: ids },
          ...rentCollectionInvoiceFilter(),
        },
        select: { contractId: true },
        distinct: ['contractId'],
      }),
    ]);
    const unpaidSet = new Set(
      unpaidRows.map((r) => r.contractId).filter((id): id is string => Boolean(id)),
    );
    const hasInvoiceSet = new Set(
      invoiceRows.map((r) => r.contractId).filter((id): id is string => Boolean(id)),
    );
    for (const row of rows) {
      const status: RentCollectionStatus =
        unpaidSet.has(row.id) || !hasInvoiceSet.has(row.id) ? 'uncollected' : 'collected';
      row.rentCollectionStatus = status;
    }
    return rows;
  }

  private async findListRows(
    where: Prisma.ContractWhereInput,
    sortBy?: string,
    sortDir?: string,
    skip?: number,
    take?: number,
  ): Promise<{ total: number; rows: ContractWithRelations[] }> {
    const dir = parseSortDir(sortDir) ?? 'desc';
    const sortKey = (sortBy || '').trim();

    if (sortKey === 'receivableAmountTotal' || sortKey === 'rentCollectionStatus') {
      const total = await this.prisma.contract.count({ where });
      const allIds = (
        await this.prisma.contract.findMany({ where, select: { id: true } })
      ).map((r) => r.id);
      if (!allIds.length) return { total, rows: [] };

      let sortedIds: string[];
      if (sortKey === 'rentCollectionStatus') {
        const unpaidRows = await this.prisma.receivable.findMany({
          where: unpaidRentReceivableWhere(allIds),
          select: { contractId: true },
          distinct: ['contractId'],
        });
        const invoiceRows = await this.prisma.invoice.findMany({
          where: {
            contractId: { in: allIds },
            ...rentCollectionInvoiceFilter(),
          },
          select: { contractId: true },
          distinct: ['contractId'],
        });
        const unpaidSet = new Set(
          unpaidRows.map((r) => r.contractId).filter((id): id is string => Boolean(id)),
        );
        const hasInvoiceSet = new Set(
          invoiceRows.map((r) => r.contractId).filter((id): id is string => Boolean(id)),
        );
        const rank = (id: string) =>
          unpaidSet.has(id) || !hasInvoiceSet.has(id) ? 0 : 1; // uncollected < collected
        sortedIds = [...allIds].sort((a, b) => {
          const da = rank(a);
          const db = rank(b);
          return dir === 'asc' ? da - db : db - da;
        });
      } else {
        const grouped = await this.prisma.receivable.groupBy({
          by: ['contractId'],
          where: { contractId: { in: allIds } },
          _sum: { receivableAmount: true },
        });
        const sumById = new Map(
          grouped
            .filter((g) => g.contractId)
            .map((g) => [g.contractId as string, Number(g._sum.receivableAmount ?? 0)]),
        );
        sortedIds = [...allIds].sort((a, b) => {
          const da = sumById.get(a) ?? 0;
          const db = sumById.get(b) ?? 0;
          return dir === 'asc' ? da - db : db - da;
        });
      }
      const pageIds =
        skip != null && take != null ? sortedIds.slice(skip, skip + take) : sortedIds;
      if (!pageIds.length) return { total, rows: [] };

      const unordered = await this.prisma.contract.findMany({
        where: { id: { in: pageIds } },
        include: contractInclude,
      });
      const byId = new Map(unordered.map((r) => [r.id, r]));
      const rows = pageIds
        .map((id) => byId.get(id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      return { total, rows };
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.contract.count({ where }),
      this.prisma.contract.findMany({
        where,
        include: contractInclude,
        orderBy: this.buildListOrderBy(sortBy, dir),
        ...(skip != null ? { skip, take } : {}),
      }),
    ]);
    return { total, rows };
  }

  private buildListWhere(params: {
    keyword?: string;
    status?: string;
    statuses?: string[];
    customerId?: string;
    roomId?: string;
    requirementId?: string;
    buildingIds?: string[];
    contractCodes?: string[];
    roomCodes?: string[];
    customerNames?: string[];
    salesManagers?: string[];
    leaseTypes?: string[];
    occupancyKeys?: string[];
    monthlyRents?: string[];
    paymentCycles?: string[];
    paymentMethods?: string[];
    startDateFrom?: string;
    startDateTo?: string;
    endDateFrom?: string;
    endDateTo?: string;
    createdAtFrom?: string;
    createdAtTo?: string;
    createdBys?: string[];
    createdAtEmpty?: boolean;
    startDateEmpty?: boolean;
    endDateEmpty?: boolean;
    hasOutstandingReceivable?: boolean;
    rentCollectionStatuses?: string[];
  }): Prisma.ContractWhereInput {
    const where: Prisma.ContractWhereInput = {};
    const and: Prisma.ContractWhereInput[] = [];

    if (params.hasOutstandingReceivable) {
      and.push({ receivables: { some: { receivableAmount: { gt: 0 } } } });
    }

    const rentStatuses = [
      ...new Set(
        (params.rentCollectionStatuses || [])
          .map((v) => s(v).toLowerCase())
          .filter((v): v is RentCollectionStatus => v === 'collected' || v === 'uncollected'),
      ),
    ];
    if (rentStatuses.length === 1) {
      and.push(
        rentStatuses[0] === 'collected'
          ? contractWhereCollectedRent()
          : contractWhereUncollectedRent(),
      );
    } else if (rentStatuses.length > 1) {
      and.push({
        OR: [contractWhereCollectedRent(), contractWhereUncollectedRent()],
      });
    }

    if (params.customerId?.trim()) where.customerId = params.customerId.trim();
    if (params.roomId?.trim()) where.roomId = params.roomId.trim();
    if (params.requirementId?.trim()) where.requirementId = params.requirementId.trim();
    const buildingIds = (params.buildingIds || []).map((v) => s(v)).filter(Boolean);
    if (buildingIds.length === 1) {
      and.push({ room: { buildingId: buildingIds[0] } });
    } else if (buildingIds.length > 1) {
      and.push({ room: { buildingId: { in: buildingIds } } });
    }

    const statusClause = stringFieldInOrEmpty('status', [
      ...(params.statuses || []),
      ...(params.status?.trim() ? [params.status.trim()] : []),
    ]);
    if (statusClause) and.push(statusClause as Prisma.ContractWhereInput);

    const contractCodeClause = stringFieldInOrEmpty('contractCode', params.contractCodes);
    if (contractCodeClause) and.push(contractCodeClause as Prisma.ContractWhereInput);

    const roomCodeClause = stringFieldInOrEmpty('roomCode', params.roomCodes);
    if (roomCodeClause) and.push({ room: roomCodeClause } as Prisma.ContractWhereInput);

    const customerNameClause = stringFieldInOrEmpty('name', params.customerNames);
    if (customerNameClause) {
      and.push({ customer: customerNameClause } as Prisma.ContractWhereInput);
    }

    const monthlyRentClause = numberFieldInOrEmpty('monthlyRent', params.monthlyRents, {
      nullable: true,
    });
    if (monthlyRentClause) and.push(monthlyRentClause as Prisma.ContractWhereInput);

    const salesManagerClause = actorLabelsOrEmpty('salesManager', params.salesManagers);
    if (salesManagerClause) and.push(salesManagerClause as Prisma.ContractWhereInput);

    const createdByClause = actorLabelsOrEmpty('createdBy', params.createdBys);
    if (createdByClause) and.push(createdByClause as Prisma.ContractWhereInput);

    const leaseTypeClause = stringFieldInOrEmpty('leaseType', params.leaseTypes);
    if (leaseTypeClause) and.push(leaseTypeClause as Prisma.ContractWhereInput);

    const occupancyKeys = [...new Set((params.occupancyKeys || []).map((v) => s(v)).filter(Boolean))];
    if (occupancyKeys.length) {
      const occOr: Prisma.ContractWhereInput[] = [];
      for (const key of occupancyKeys) {
        const lower = key.toLowerCase();
        if (lower === 'whole') {
          occOr.push({
            OR: [{ occupancyMode: 'whole' }, { occupancyMode: '' }],
          });
        } else if (lower === 'part') {
          occOr.push({ occupancyMode: 'part' });
        } else if (lower.startsWith('part:')) {
          const label = key.slice(5).trim().toUpperCase();
          if (label) occOr.push({ occupancyMode: 'part', partLabel: label });
        }
      }
      if (occOr.length === 1) and.push(occOr[0]!);
      else if (occOr.length > 1) and.push({ OR: occOr });
    }

    const paymentCycleClause = stringFieldInOrEmpty('paymentCycle', params.paymentCycles);
    if (paymentCycleClause) and.push(paymentCycleClause as Prisma.ContractWhereInput);

    const paymentMethodClause = stringFieldInOrEmpty('paymentMethod', params.paymentMethods);
    if (paymentMethodClause) and.push(paymentMethodClause as Prisma.ContractWhereInput);

    const keyword = s(params.keyword);
    if (keyword) {
      and.push({
        OR: [
          { contractCode: { contains: keyword, mode: 'insensitive' } },
          { leaseType: { contains: keyword, mode: 'insensitive' } },
          { paymentCycle: { contains: keyword, mode: 'insensitive' } },
          { roomNameText: { contains: keyword, mode: 'insensitive' } },
          { remark: { contains: keyword, mode: 'insensitive' } },
          { subleaseMark: { contains: keyword, mode: 'insensitive' } },
          { customer: { name: { contains: keyword, mode: 'insensitive' } } },
          { customer: { customerCode: { contains: keyword, mode: 'insensitive' } } },
          { room: { roomCode: { contains: keyword, mode: 'insensitive' } } },
          { room: { name: { contains: keyword, mode: 'insensitive' } } },
          { salesManagerUser: { account: { contains: keyword, mode: 'insensitive' } } },
          { salesManagerUser: { displayName: { contains: keyword, mode: 'insensitive' } } },
        ],
      });
    }

    if (params.startDateEmpty) {
      and.push({ id: '__no_match__' });
    } else {
      const startDate = dateRangeFilter(params.startDateFrom, params.startDateTo);
      if (startDate) where.startDate = startDate;
    }
    if (params.endDateEmpty) {
      and.push({ id: '__no_match__' });
    } else {
      const endDate = dateRangeFilter(params.endDateFrom, params.endDateTo);
      if (endDate) where.endDate = endDate;
    }
    if (params.createdAtEmpty) {
      and.push({ id: '__no_match__' });
    } else {
      const createdAt = dateRangeFilter(params.createdAtFrom, params.createdAtTo, true);
      if (createdAt) where.createdAt = createdAt;
    }

    if (and.length) where.AND = and;
    return where;
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.ContractOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'desc';
    const key = s(sortBy);
    if (!key) return [{ createdAt: 'desc' }, { contractCode: 'desc' }];
    if (key === 'contractCode') return [{ contractCode: dir }];
    if (key === 'roomCode') return [{ room: { roomCode: dir } }];
    if (key === 'customerName') return [{ customer: { name: dir } }];
    if (key === 'salesManager') {
      return [
        { salesManagerUser: { displayName: dir } },
        { salesManagerUser: { account: dir } },
      ];
    }
    if (key === 'startDate') return [{ startDate: dir }, { createdAt: 'desc' }];
    if (key === 'endDate') return [{ endDate: dir }, { createdAt: 'desc' }];
    if (key === 'status') return [{ status: dir }, { startDate: 'desc' }];
    if (key === 'leaseType' || key === 'occupancyMode') {
      return [{ occupancyMode: dir }, { partLabel: dir }];
    }
    if (key === 'monthlyRent') return [{ monthlyRent: dir }];
    if (key === 'paymentCycle') return [{ paymentCycle: dir }];
    if (key === 'paymentMethod') return [{ paymentMethod: dir }];
    if (key === 'invoiceCount') return [{ invoices: { _count: dir } }];
    if (key === 'receivableCount') return [{ receivables: { _count: dir } }];
    if (key === 'receiptCount') return [{ receipts: { _count: dir } }];
    if (key === 'cashFlowCount') return [{ cashFlows: { _count: dir } }];
    if (key === 'periodCount') return [{ periods: { _count: dir } }];
    if (key === 'terminationCount') return [{ settlements: { _count: dir } }];
    if (key === 'loanItemCount' || key === 'otherFeeCount') {
      return [{ loanItems: { _count: dir } }];
    }
    if (key === 'depositDeductionCount') {
      // 扣除行在结算明细上，无直接 Prisma relation _count；回退按借出物品数近似排序
      return [{ loanItems: { _count: dir } }];
    }
    if (key === 'depositRefundCount') return [{ depositRefunds: { _count: dir } }];
    if (key === 'createdAt') return [{ createdAt: dir }];
    if (key === 'createdBy') {
      return [
        { createdByUser: { displayName: dir } },
        { createdByUser: { account: dir } },
        { createdAt: 'desc' },
      ];
    }
    return [{ startDate: 'desc' }, { createdAt: 'desc' }];
  }

  async findOne(id: string) {
    const row = await this.prisma.contract.findUnique({
      where: { id },
      include: contractInclude,
    });
    if (!row) throw new NotFoundException(`Contract ${id} not found`);
    await this.access.assertContractId(row.id);
    const [enriched] = await this.attachListExtras([row]);
    return toContractDto(enriched);
  }

  /** 香港日历下的 YYYYMMDD / HHmmss（合约编号用） */
  private hkDateTimeParts(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value || '';
    return {
      datePart: `${get('year')}${get('month')}${get('day')}`,
      timePart: `${get('hour')}${get('minute')}${get('second')}`,
    };
  }

  /** 合约编号：房间编号-当日日期（如 TL507-20261023）；同日冲突时再拼时分秒 */
  private async nextContractCode(roomCode: string) {
    const base = s(roomCode);
    if (!base) throw new BadRequestException('roomCode is required for auto contract code');
    const { datePart, timePart } = this.hkDateTimeParts();
    const taken = async (code: string) =>
      !!(await this.prisma.contract.findFirst({
        where: { contractCode: code },
        select: { id: true },
      }));

    let code = `${base}-${datePart}`;
    if (!(await taken(code))) return code;

    code = `${base}-${datePart}${timePart}`;
    let guard = 0;
    while ((await taken(code)) && guard < 100) {
      guard += 1;
      code = `${base}-${datePart}${timePart}-${guard}`;
    }
    return code;
  }

  private async assertRoom(roomId: string) {
    const r = await this.prisma.room.findUnique({
      where: { id: roomId },
      select: {
        id: true,
        name: true,
        roomCode: true,
        buildingId: true,
        monthlyRent: true,
        subleaseMark: true,
        leaseCapability: true,
        splitLabels: true,
      },
    });
    if (!r) throw new BadRequestException('Invalid roomId');
    return r;
  }

  /** 解析并校验占用方式；冲突时抛错 */
  private async resolveOccupancy(
    room: {
      id: string;
      roomCode: string;
      leaseCapability: RoomLeaseCapability;
      splitLabels: string[];
      subleaseMark: string | null;
    },
    dto: { occupancyMode?: string | null; partLabel?: string | null; subleaseMark?: string | null },
    opts?: { excludeContractId?: string; status?: string },
  ) {
    let mode = normalizeOccupancyMode(dto.occupancyMode);
    let partLabel = s(dto.partLabel).toUpperCase() || s(dto.subleaseMark).toUpperCase();
    const labels = normalizeSplitLabels(room.splitLabels);
    const allowsPart = roomAllowsPart(room.leaseCapability, labels);
    const allowsWhole = roomAllowsWhole(room.leaseCapability, labels);

    // 只能整租，或只能分租但无份位的旧独立后缀房：整间占用
    if (!allowsPart && allowsWhole) {
      mode = 'whole';
      partLabel = '';
    } else if (allowsPart && !allowsWhole) {
      // 只能分租且已配置份位：必须按份位
      mode = 'part';
    } else if (!s(dto.occupancyMode) && partLabel) {
      mode = 'part';
    }

    if (mode === 'part' && !allowsPart) {
      throw new BadRequestException('该房间不可按份位分租');
    }
    if (mode === 'whole' && !allowsWhole) {
      throw new BadRequestException('该房间为「只能分租」，请选择份位');
    }

    if (mode === 'part') {
      if (!partLabel) throw new BadRequestException('分租须指定份位标签（如 A/B/C）');
      if (!labels.length) {
        throw new BadRequestException('该房间未配置分租份位，无法分租');
      }
      if (!labels.includes(partLabel)) {
        throw new BadRequestException(`份位「${partLabel}」不在该房间可分租列表：${labels.join('/')}`);
      }
    } else {
      partLabel = '';
    }

    const willOccupy =
      !opts?.status ||
      (OCCUPYING_CONTRACT_STATUSES as readonly string[]).includes(opts.status);
    if (!willOccupy) {
      return {
        occupancyMode: mode,
        partLabel,
        subleaseMark: mode === 'part' ? partLabel : '',
      };
    }

    const others = await this.prisma.contract.findMany({
      where: {
        roomId: room.id,
        status: { in: [...OCCUPYING_CONTRACT_STATUSES] },
        ...(opts?.excludeContractId ? { id: { not: opts.excludeContractId } } : {}),
      },
      select: {
        id: true,
        contractCode: true,
        status: true,
        occupancyMode: true,
        partLabel: true,
        customer: { select: { name: true } },
      },
    });
    const occupancy = buildRoomOccupancy(
      { leaseCapability: room.leaseCapability, splitLabels: room.splitLabels },
      others.map((c) => ({
        id: c.id,
        contractCode: c.contractCode,
        status: c.status,
        occupancyMode: c.occupancyMode,
        partLabel: c.partLabel,
        customerName: c.customer?.name,
      })),
    );

    if (mode === 'whole') {
      if (occupancy.wholeOccupied || occupancy.slots.some((x) => x.occupied)) {
        throw new BadRequestException('该房间已有占用中的合约，无法再整租');
      }
    } else {
      if (occupancy.wholeOccupied) {
        throw new BadRequestException('该房间整租占用中，无法再分租');
      }
      const slot = occupancy.slots.find((x) => x.label === partLabel);
      if (slot?.occupied) {
        throw new BadRequestException(`份位「${partLabel}」已被合约「${slot.contractCode}」占用`);
      }
    }

    // 与有效短租发票租期冲突（合约占用视为整段长期占用：与任意未取消短租重叠则拒绝）
    const shortHits = await this.prisma.invoice.findMany({
      where: {
        roomId: room.id,
        source: 'short_term',
        status: { not: '已取消' },
        rentalStartDate: { not: null },
        rentalEndDate: { not: null },
      },
      select: {
        invoiceCode: true,
        shortTermRentalCode: true,
        status: true,
        rentalStartDate: true,
        rentalEndDate: true,
      },
      take: 50,
    });
    const now = nowAsUtcWallClock();
    const far = '9999-12-31 23:59';
    for (const inv of shortHits) {
      if (!isActiveShortTermInvoiceStatus(inv.status)) continue;
      // 仅与「尚未结束」的短租时段冲突（精确到分）
      if (dateRangesOverlap(now, far, inv.rentalStartDate, inv.rentalEndDate)) {
        const code = inv.shortTermRentalCode || inv.invoiceCode || '';
        throw new BadRequestException(
          code
            ? `该房间存在短租发票「${code}」占用时段，无法签约`
            : '该房间存在短租占用时段，无法签约',
        );
      }
    }

    return {
      occupancyMode: mode,
      partLabel,
      subleaseMark: mode === 'part' ? partLabel : '',
    };
  }

  private async assertCustomer(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, buildingId: true },
    });
    if (!c) throw new BadRequestException('Invalid customerId');
    return c;
  }

  /**
   * 合约房间与客户所属大厦必须一致，禁止跨大厦签约。
   * 客户未设所属大厦时放行（兼容旧数据），由 bindCustomerBuildingIfEmpty 在签约时补全。
   */
  private assertCustomerRoomSameBuilding(
    customer: { buildingId: string | null },
    room: { buildingId: string },
  ) {
    const custBid = customer.buildingId?.trim() || '';
    if (!custBid) return;
    if (custBid !== room.buildingId) {
      throw new BadRequestException('客戶所屬大廈與房間不一致，不可跨大廈簽約');
    }
  }

  /** 旧客户无所属大厦时，按签约房间补全（仅空值写入，不覆盖已有大厦） */
  private async bindCustomerBuildingIfEmpty(
    tx: Prisma.TransactionClient,
    customerId: string,
    buildingId: string,
    actorId: string | null,
  ) {
    const bid = buildingId?.trim();
    if (!bid) return;
    await tx.customer.updateMany({
      where: {
        id: customerId,
        OR: [{ buildingId: null }, { buildingId: '' }],
      },
      data: {
        buildingId: bid,
        ...(actorId ? { updatedById: actorId } : {}),
      },
    });
  }

  private async assertUser(userId: string | null) {
    if (!userId) return;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!u) throw new BadRequestException('Invalid salesManagerId');
  }

  private async assertRequirement(
    requirementId: string | null,
    customerId?: string,
    currentContractId?: string,
  ) {
    if (!requirementId) return;
    const row = await this.prisma.customerRequirement.findUnique({
      where: { id: requirementId },
      select: { id: true, customerId: true, status: true },
    });
    if (!row) throw new BadRequestException('Invalid requirementId');
    if (customerId && row.customerId !== customerId) {
      throw new BadRequestException('requirementId 不属于所选客户');
    }
    // 本合约已挂同一需求时可保留；新建／改挂仅允许未跟进、跟进中（不可选已签约／已取消）
    if (currentContractId) {
      const alreadyLinked = await this.prisma.contract.findFirst({
        where: { id: currentContractId, requirementId },
        select: { id: true },
      });
      if (alreadyLinked) return;
    }
    if (!REQUIREMENT_LINKABLE_STATUSES.has(row.status)) {
      throw new BadRequestException(
        '僅可關聯狀態為「未跟進」或「跟進中」的客戶需求',
      );
    }
  }

  private normalizeStatus(status?: string) {
    const raw = s(status) || '簽約中';
    const v = STATUS_ALIASES[raw] || STATUS_ALIASES[raw.toLowerCase()] || raw;
    if (!ALLOWED_STATUSES.has(v)) {
      throw new BadRequestException(`status must be one of: ${[...ALLOWED_STATUSES].join(' / ')}`);
    }
    return v;
  }

  /** 现行/历史归并后的状态文案 */
  private canonicalStatus(status?: string | null) {
    const raw = s(status);
    return STATUS_ALIASES[raw] || STATUS_ALIASES[raw.toLowerCase()] || raw;
  }

  /** 仅「簽約中」可经 update 接口修改；superAdmin / 开单等专用路径不受此限 */
  private assertSigningEditable(existingStatus?: string | null) {
    if (this.canonicalStatus(existingStatus) !== '簽約中') {
      throw new BadRequestException('僅「簽約中」的合約可修改');
    }
  }

  private async normalizePeriodType(v?: string) {
    const raw = s(v);
    if (!raw) throw new BadRequestException('periods.dateType is required');
    const labels = await this.contractConfigs.activePeriodTypeLabels();
    if (!labels.includes(raw)) {
      throw new BadRequestException(
        labels.length
          ? `periods.dateType must be one of: ${labels.join(' / ')}`
          : 'No active period types configured',
      );
    }
    return raw;
  }

  private normalizePeriodUnit(v?: string) {
    const raw = s(v) || '月';
    const mapped = PERIOD_UNIT_ALIASES[raw] || PERIOD_UNIT_ALIASES[raw.toLowerCase()] || raw;
    if (!ALLOWED_PERIOD_UNITS.has(mapped)) {
      throw new BadRequestException(`periods.dateUnit must be one of: 月 / 日`);
    }
    return mapped;
  }

  private async parsePeriods(items?: ContractPeriodInputDto[]) {
    if (!items?.length) return [];
    const out = [];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const startDate = parseDateOnly(item.startDate, `periods[${idx}].startDate`);
      const endDate = parseDateOnly(item.endDate, `periods[${idx}].endDate`);
      if (!startDate || !endDate) {
        throw new BadRequestException(`periods[${idx}] startDate/endDate are required`);
      }
      if (endDate.getTime() < startDate.getTime()) {
        throw new BadRequestException(`periods[${idx}] endDate must be >= startDate`);
      }
      out.push({
        dateType: await this.normalizePeriodType(item.dateType),
        dateUnit: this.normalizePeriodUnit(item.dateUnit),
        dateValue: Math.max(0, Math.floor(Number(item.dateValue ?? 0) || 0)),
        startDate,
        endDate,
        sortOrder: item.sortOrder != null ? Math.floor(Number(item.sortOrder)) : idx,
      });
    }
    this.assertPeriodsNoOverlap(out);
    return out;
  }

  /** 无用户显式传入起止时，用合约期首段开始 / 末段结束兜底 */
  private async summarizeDatesFromPeriods(
    periods: { sortOrder: number; startDate: Date; endDate: Date }[],
  ): Promise<{ startDate: Date | null; endDate: Date | null }> {
    if (!periods.length) return { startDate: null, endDate: null };
    const sorted = [...periods].sort((a, b) => a.sortOrder - b.sortOrder);
    return {
      startDate: sorted[0].startDate,
      endDate: sorted[sorted.length - 1].endDate,
    };
  }

  /** 合约期日期不可重叠（含首尾同日） */
  private assertPeriodsNoOverlap(
    periods: { startDate: Date; endDate: Date; sortOrder: number }[],
  ): void {
    if (periods.length < 2) return;
    const sorted = [...periods].sort((a, b) => {
      const t = a.startDate.getTime() - b.startDate.getTime();
      if (t !== 0) return t;
      return a.sortOrder - b.sortOrder;
    });
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (
          a.startDate.getTime() <= b.endDate.getTime() &&
          b.startDate.getTime() <= a.endDate.getTime()
        ) {
          throw new BadRequestException(
            `合約期日期重疊（第 ${i + 1} 段與第 ${j + 1} 段），請調整後再儲存`,
          );
        }
      }
    }
  }

  /**
   * 用户填写的合约起止约束合约期：
   * 首段开始日 = 合约开始日；末段结束日 = 合约结束日。
   */
  private assertPeriodsMatchContractSpan(
    periods: { sortOrder: number; startDate: Date; endDate: Date }[],
    startDate: Date | null,
    endDate: Date | null,
  ): void {
    if (!periods.length || !startDate || !endDate) return;
    if (endDate.getTime() < startDate.getTime()) {
      throw new BadRequestException('合約結束日期不可早於開始日期');
    }
    const sorted = [...periods].sort((a, b) => a.sortOrder - b.sortOrder);
    if (sorted[0].startDate.getTime() !== startDate.getTime()) {
      throw new BadRequestException('第一段合約期的開始日期必須等於合約開始日期');
    }
    if (sorted[sorted.length - 1].endDate.getTime() !== endDate.getTime()) {
      throw new BadRequestException('最後一段合約期的結束日期必須等於合約結束日期');
    }
  }

  /** 合约期不能仅有免租期，须至少一段非免租期 */
  private async assertPeriodsNotOnlyRentFree(
    periods: { dateType: string }[],
  ): Promise<void> {
    if (!periods.length) return;
    const rentFree = await this.contractConfigs.rentFreePeriodLabels();
    if (periods.every((p) => rentFree.has(p.dateType))) {
      throw new BadRequestException(
        '合約期不能僅有免租期，請至少添加一段使用期或必須使用期',
      );
    }
  }

  private async replacePeriods(
    tx: Prisma.TransactionClient,
    contractId: string,
    periods: {
      dateType: string;
      dateUnit: string;
      dateValue: number;
      startDate: Date;
      endDate: Date;
      sortOrder: number;
    }[],
  ) {
    await tx.contractPeriod.deleteMany({ where: { contractId } });
    if (!periods.length) return;
    await tx.contractPeriod.createMany({
      data: periods.map((p) => ({
        contractId,
        dateType: p.dateType,
        dateUnit: p.dateUnit,
        dateValue: p.dateValue,
        startDate: p.startDate,
        endDate: p.endDate,
        sortOrder: p.sortOrder,
      })),
    });
  }

  private parseLoanItems(items?: ContractLoanItemInputDto[]) {
    if (!items?.length) return [];
    return items.map((item, idx) => {
      const description = s(item.description);
      if (!description) {
        throw new BadRequestException(`loanItems[${idx}].description is required`);
      }
      if (item.quantity == null || Number.isNaN(Number(item.quantity))) {
        throw new BadRequestException(`loanItems[${idx}].quantity is required`);
      }
      if (item.unitAmount == null || Number.isNaN(Number(item.unitAmount))) {
        throw new BadRequestException(`loanItems[${idx}].unitAmount is required`);
      }
      const quantity = decimalField(item.quantity, `loanItems[${idx}].quantity`);
      const unitAmount = decimalField(item.unitAmount, `loanItems[${idx}].unitAmount`);
      const subtotal = feeSubtotal(quantity, unitAmount, item.subtotal);
      return {
        description,
        quantity,
        unitAmount,
        subtotal,
        remark: s(item.remark),
        sortOrder: item.sortOrder != null ? Math.floor(Number(item.sortOrder)) : idx,
      };
    });
  }

  /** 全量替换合约借出物品 */
  private async replaceContractLoanItems(
    tx: Prisma.TransactionClient,
    contractId: string,
    fees: ReturnType<ContractsService['parseLoanItems']>,
    actorId: string | null,
  ) {
    await tx.contractLoanItem.deleteMany({ where: { contractId } });
    if (!fees.length) return;
    await tx.contractLoanItem.createMany({
      data: fees.map((f) => ({
        contractId,
        description: f.description,
        quantity: f.quantity,
        unitAmount: f.unitAmount,
        subtotal: f.subtotal,
        remark: f.remark,
        sortOrder: f.sortOrder,
        createdById: actorId,
        updatedById: actorId,
      })),
    });
  }

  /** 按该房全部占用中合约重算房间状态与最新合约摘要 */
  private async syncRoomFromContract(
    tx: Prisma.TransactionClient,
    roomId: string,
    _contractCode: string,
    _status: string,
    actorId: string | null,
  ) {
    const room = await tx.room.findUnique({
      where: { id: roomId },
      select: { leaseCapability: true, splitLabels: true },
    });
    const occupying = await tx.contract.findMany({
      where: { roomId, status: { in: [...OCCUPYING_CONTRACT_STATUSES] } },
      select: {
        contractCode: true,
        status: true,
        occupancyMode: true,
        partLabel: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
    const occupancy = buildRoomOccupancy(
      {
        leaseCapability: room?.leaseCapability || RoomLeaseCapability.flexible,
        splitLabels: room?.splitLabels || [],
      },
      occupying.map((c) => ({
        id: c.contractCode,
        contractCode: c.contractCode,
        status: c.status,
        occupancyMode: c.occupancyMode,
        partLabel: c.partLabel,
      })),
    );
    let latest = '';
    if (occupancy.wholeOccupied) {
      latest = occupancy.wholeContractCode || occupying[0]?.contractCode || '';
    } else if (occupancy.slots.some((x) => x.occupied)) {
      latest = occupancy.slots
        .filter((x) => x.occupied)
        .map((x) => `${x.label}:${x.contractCode || ''}`)
        .join(' / ');
    } else if (occupying[0]) {
      latest = occupying[0].contractCode;
    }
    await tx.room.update({
      where: { id: roomId },
      data: {
        latestContract: latest || null,
        status: aggregateRoomStatus(occupying),
        ...(actorId ? { updatedById: actorId } : {}),
      },
    });
  }

  async create(dto: CreateContractDto, actor = '') {
    const roomId = s(dto.roomId);
    const customerId = s(dto.customerId);
    if (!roomId) throw new BadRequestException('roomId is required');
    if (!customerId) throw new BadRequestException('customerId is required');

    const room = await this.assertRoom(roomId);
    const customer = await this.assertCustomer(customerId);
    this.assertCustomerRoomSameBuilding(customer, room);

    const salesManagerId = nullId(dto.salesManagerId);
    await this.assertUser(salesManagerId);

    const requirementId = nullId(dto.requirementId);
    await this.assertRequirement(requirementId, customerId);

    const issueNow = Boolean(dto.issueNow);
    const attachment = s(dto.attachment);
    if (issueNow && !attachment) {
      throw new BadRequestException('直接開單請先上傳租客簽約文件');
    }
    const createBooking =
      numOrNull(dto.bookingDeposit) != null ? Number(numOrNull(dto.bookingDeposit)) : 0;
    if (createBooking > 0.009 && !s(dto.paymentMethod)) {
      throw new BadRequestException('定金大於 0 時請選擇收款方式');
    }
    if (createBooking > 0.009 && !s(dto.paymentVoucher)) {
      throw new BadRequestException('定金大於 0 時請上傳定金憑證');
    }
    // 普通保存固定「簽約中」；直接开单 →「租賃中」（忽略客户端随意改状态）
    const status = issueNow ? '租賃中' : '簽約中';
    const occupancy = await this.resolveOccupancy(room, dto, { status });
    const codeBase = contractCodeRoomBase({
      roomCode: room.roomCode,
      leaseCapability: room.leaseCapability,
      occupancyMode: occupancy.occupancyMode,
      partLabel: occupancy.partLabel,
    });
    const contractCode = s(dto.contractCode) || (await this.nextContractCode(codeBase));
    const actorId = actor || null;
    const roomNameText = s(dto.roomNameText) || room.name;
    const monthlyRent =
      dto.monthlyRent !== undefined ? numOrNull(dto.monthlyRent) : Number(room.monthlyRent);
    const periods = await this.parsePeriods(dto.periods);
    await this.assertPeriodsNotOnlyRentFree(periods);
    const loanItems = this.parseLoanItems(dto.loanItems);
    const summarized = await this.summarizeDatesFromPeriods(periods);
    const startDate =
      dto.startDate !== undefined
        ? parseDateOnly(dto.startDate, 'startDate')
        : summarized.startDate;
    const endDate =
      dto.endDate !== undefined ? parseDateOnly(dto.endDate, 'endDate') : summarized.endDate;
    if (!startDate || !endDate) {
      throw new BadRequestException('請填寫合約開始日期與結束日期');
    }
    this.assertPeriodsMatchContractSpan(periods, startDate, endDate);
    const keyDeposits = await this.contractConfigs.calcKeyDeposits(
      dto.doorKeyQty,
      dto.mailboxKeyQty,
    );

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.bindCustomerBuildingIfEmpty(tx, customerId, room.buildingId, actorId);
        const created = await tx.contract.create({
          data: {
            contractCode,
            roomId,
            customerId,
            salesManagerId,
            requirementId,
            startDate,
            endDate,
            actualEndDate: parseDateOnly(dto.actualEndDate, 'actualEndDate'),
            leaseType: s(dto.leaseType),
            occupancyMode: occupancy.occupancyMode,
            partLabel: occupancy.partLabel,
            status,
            roomDeposit: numOrNull(dto.roomDeposit),
            monthlyRent,
            bookingDeposit: numOrNull(dto.bookingDeposit),
            paymentDate: parseDateOnly(dto.paymentDate, 'paymentDate'),
            paymentCycle: s(dto.paymentCycle),
            paymentMethod: s(dto.paymentMethod),
            paymentVoucher: s(dto.paymentVoucher),
            electricityRate: numOrNull(dto.electricityRate),
            miscDeposit: numOrNull(dto.miscDeposit),
            doorKeyQty: keyDeposits.doorKeyQty,
            mailboxKeyQty: keyDeposits.mailboxKeyQty,
            doorKeyDeposit: keyDeposits.doorKeyDeposit,
            mailboxKeyDeposit: keyDeposits.mailboxKeyDeposit,
            roomNameText,
            subleaseMark: occupancy.subleaseMark,
            attachment,
            remark: normalizeAutoRemark(dto.remark),
            createdById: actorId,
            updatedById: actorId,
          },
        });
        await this.replacePeriods(tx, created.id, periods);
        if (dto.loanItems !== undefined) {
          await this.replaceContractLoanItems(tx, created.id, loanItems, actorId);
        }
        await this.syncRoomFromContract(tx, roomId, contractCode, status, actorId);
        // 创建即幂等生成按金发票 + 首个缴费周期租金发票（及对应应收）；后续期须「租賃中」才由日任务／开单补开
        await this.invoiceAuto.ensureInitialInvoicesOnIssue(created.id, actorId, tx);
        if (issueNow) {
          // 直接开单：补开已到期／已进提前窗的未开租金周期
          await this.invoiceAuto.catchUpPastDueRentInvoices(created.id, actorId, tx);
        }
        const createdBooking =
          numOrNull(dto.bookingDeposit) != null
            ? Number(numOrNull(dto.bookingDeposit))
            : 0;
        // 开单或签约中已填定金：确保定金收据（只建不改；加收走 top-up）
        if (issueNow || createdBooking > 0.009) {
          await this.receipts.ensureBookingDepositReceipt(
            {
              id: created.id,
              customerId,
              bookingDeposit: numOrNull(dto.bookingDeposit),
              paymentDate: parseDateOnly(dto.paymentDate, 'paymentDate'),
              paymentMethod: s(dto.paymentMethod),
              paymentVoucher: s(dto.paymentVoucher),
              bookingDepositReceiptId: null,
            },
            actorId,
            tx,
          );
        }
        await this.customerRequirements.recomputeStatusFromContracts(
          requirementId,
          actorId,
          tx,
        );
        await recomputeCustomerStatusFromLatestContract(tx, customerId, actorId);
        return tx.contract.findUniqueOrThrow({
          where: { id: created.id },
          include: contractInclude,
        });
      });
      return toContractDto(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Contract code「${contractCode}」already exists`);
      }
      throw e;
    }
  }

  /**
   * 开单：上传租客签约文件，仅「簽約中」（含历史归并态）可操作，状态改为「租賃中」。
   */
  async openOrder(id: string, dto: OpenContractOrderDto, actor = '') {
    const existing = await this.prisma.contract.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Contract ${id} not found`);
    await this.access.assertContractId(existing.id);

    if (this.canonicalStatus(existing.status) !== '簽約中') {
      throw new BadRequestException('僅「簽約中」的合約可開單');
    }

    const attachment = s(dto.attachment);
    if (!attachment) {
      throw new BadRequestException('請上傳租客簽約文件');
    }

    const status = '租賃中';
    const actorId = actor || null;
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.contract.update({
        where: { id },
        data: {
          attachment,
          status,
          ...(actorId ? { updatedById: actorId } : {}),
        },
      });
      await this.syncRoomFromContract(
        tx,
        existing.roomId,
        existing.contractCode,
        status,
        actorId,
      );
      await this.receipts.ensureBookingDepositReceipt(
        {
          id: existing.id,
          customerId: existing.customerId,
          bookingDeposit: existing.bookingDeposit,
          paymentDate: existing.paymentDate,
          paymentMethod: existing.paymentMethod,
          paymentVoucher: existing.paymentVoucher,
          bookingDepositReceiptId: existing.bookingDepositReceiptId,
        },
        actorId,
        tx,
      );
      await this.invoiceAuto.ensureInitialInvoicesOnIssue(existing.id, actorId, tx);
      // 开单后补开：已到期／已进提前窗的未开租金周期（幂等）
      await this.invoiceAuto.catchUpPastDueRentInvoices(existing.id, actorId, tx);
      await this.customerRequirements.recomputeStatusFromContracts(
        existing.requirementId,
        actorId,
        tx,
      );
      await recomputeCustomerStatusFromLatestContract(tx, existing.customerId, actorId);
      return tx.contract.findUniqueOrThrow({
        where: { id },
        include: contractInclude,
      });
    });
    return toContractDto(row);
  }

  async update(
    id: string,
    dto: UpdateContractDto,
    actor = '',
    opts?: { role?: string | null },
  ) {
    const existing = await this.prisma.contract.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Contract ${id} not found`);
    // superAdmin 行内/任意修补不受签约流程限制
    const bypassFlow = isSuperAdminRole(opts?.role);
    if (!bypassFlow) {
      this.assertSigningEditable(existing.status);
    }

    let roomId = existing.roomId;
    let room = await this.assertRoom(roomId);
    if (dto.roomId !== undefined) {
      roomId = s(dto.roomId);
      if (!roomId) throw new BadRequestException('roomId is required');
      room = await this.assertRoom(roomId);
    }

    let customerId = existing.customerId;
    let customer = await this.assertCustomer(customerId);
    if (dto.customerId !== undefined) {
      customerId = s(dto.customerId);
      if (!customerId) throw new BadRequestException('customerId is required');
      customer = await this.assertCustomer(customerId);
    }
    this.assertCustomerRoomSameBuilding(customer, room);

    const salesManagerId =
      dto.salesManagerId !== undefined ? nullId(dto.salesManagerId) : undefined;
    if (salesManagerId !== undefined) await this.assertUser(salesManagerId);

    const prevRequirementId = existing.requirementId;
    const requirementId =
      dto.requirementId !== undefined ? nullId(dto.requirementId) : undefined;
    if (requirementId !== undefined) {
      await this.assertRequirement(requirementId, customerId, id);
    }

    const issueNow = Boolean(dto.issueNow);
    const attachmentResolved =
      dto.attachment !== undefined ? s(dto.attachment) : s(existing.attachment);
    if (issueNow && !attachmentResolved) {
      throw new BadRequestException('直接開單請先上傳租客簽約文件');
    }

    let status: string;
    if (issueNow) {
      status = '租賃中';
    } else if (dto.status !== undefined) {
      status = this.normalizeStatus(dto.status);
      // 普通用户须走「直接开单」；superAdmin 可直接改状态（含租賃中）
      if (!bypassFlow && status === '租賃中') {
        throw new BadRequestException('請使用「直接開單」將合約轉為租賃中');
      }
      // 签约取消须走专用办理（发票／定金结算），禁止仅改状态
      if (status === '已取消' && this.canonicalStatus(existing.status) !== '已取消') {
        throw new BadRequestException('請使用「取消合約」辦理取消（含發票與定金結算）');
      }
    } else {
      status = existing.status;
    }

    const touchOccupancy =
      dto.occupancyMode !== undefined ||
      dto.partLabel !== undefined ||
      dto.subleaseMark !== undefined ||
      dto.roomId !== undefined ||
      dto.status !== undefined ||
      issueNow;
    const occupancy = touchOccupancy
      ? await this.resolveOccupancy(
          room,
          {
            occupancyMode: dto.occupancyMode ?? existing.occupancyMode,
            partLabel: dto.partLabel ?? existing.partLabel,
            subleaseMark: dto.subleaseMark ?? existing.subleaseMark,
          },
          { excludeContractId: id, status },
        )
      : null;
    const contractCode =
      dto.contractCode !== undefined ? s(dto.contractCode) : existing.contractCode;
    const actorId = actor || null;
    const replacePeriods = dto.periods !== undefined;
    const periods = replacePeriods ? await this.parsePeriods(dto.periods) : null;
    if (periods) await this.assertPeriodsNotOnlyRentFree(periods);
    const replaceLoanItems = dto.loanItems !== undefined;
    const loanItems = replaceLoanItems ? this.parseLoanItems(dto.loanItems) : null;
    const summarized = periods ? await this.summarizeDatesFromPeriods(periods) : null;
    const nextStartDate =
      dto.startDate !== undefined
        ? parseDateOnly(dto.startDate, 'startDate')
        : summarized
          ? summarized.startDate
          : existing.startDate;
    const nextEndDate =
      dto.endDate !== undefined
        ? parseDateOnly(dto.endDate, 'endDate')
        : summarized
          ? summarized.endDate
          : existing.endDate;
    if (periods) {
      if (!nextStartDate || !nextEndDate) {
        throw new BadRequestException('請填寫合約開始日期與結束日期');
      }
      this.assertPeriodsMatchContractSpan(periods, nextStartDate, nextEndDate);
    }
    const recalcKeys =
      dto.doorKeyQty !== undefined || dto.mailboxKeyQty !== undefined
        ? await this.contractConfigs.calcKeyDeposits(
            dto.doorKeyQty !== undefined ? dto.doorKeyQty : existing.doorKeyQty,
            dto.mailboxKeyQty !== undefined ? dto.mailboxKeyQty : existing.mailboxKeyQty,
          )
        : null;

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.bindCustomerBuildingIfEmpty(tx, customerId, room.buildingId, actorId);
        await tx.contract.update({
          where: { id },
          data: {
            contractCode: dto.contractCode !== undefined ? contractCode : undefined,
            roomId: dto.roomId !== undefined ? roomId : undefined,
            customerId: dto.customerId !== undefined ? customerId : undefined,
            salesManagerId,
            requirementId,
            startDate:
              dto.startDate !== undefined || summarized
                ? nextStartDate
                : undefined,
            endDate:
              dto.endDate !== undefined || summarized
                ? nextEndDate
                : undefined,
            actualEndDate:
              dto.actualEndDate !== undefined
                ? parseDateOnly(dto.actualEndDate, 'actualEndDate')
                : undefined,
            leaseType: dto.leaseType !== undefined ? s(dto.leaseType) : undefined,
            ...(occupancy
              ? {
                  occupancyMode: occupancy.occupancyMode,
                  partLabel: occupancy.partLabel,
                  subleaseMark: occupancy.subleaseMark,
                }
              : {}),
            status: issueNow || dto.status !== undefined ? status : undefined,
            roomDeposit:
              dto.roomDeposit !== undefined ? numOrNull(dto.roomDeposit) : undefined,
            monthlyRent:
              dto.monthlyRent !== undefined ? numOrNull(dto.monthlyRent) : undefined,
            bookingDeposit:
              dto.bookingDeposit !== undefined ? numOrNull(dto.bookingDeposit) : undefined,
            paymentDate:
              dto.paymentDate !== undefined
                ? parseDateOnly(dto.paymentDate, 'paymentDate')
                : undefined,
            paymentCycle: dto.paymentCycle !== undefined ? s(dto.paymentCycle) : undefined,
            paymentMethod: dto.paymentMethod !== undefined ? s(dto.paymentMethod) : undefined,
            paymentVoucher:
              dto.paymentVoucher !== undefined ? s(dto.paymentVoucher) : undefined,
            electricityRate:
              dto.electricityRate !== undefined ? numOrNull(dto.electricityRate) : undefined,
            miscDeposit:
              dto.miscDeposit !== undefined ? numOrNull(dto.miscDeposit) : undefined,
            ...(recalcKeys
              ? {
                  doorKeyQty: recalcKeys.doorKeyQty,
                  mailboxKeyQty: recalcKeys.mailboxKeyQty,
                  doorKeyDeposit: recalcKeys.doorKeyDeposit,
                  mailboxKeyDeposit: recalcKeys.mailboxKeyDeposit,
                }
              : {}),
            roomNameText: dto.roomNameText !== undefined ? s(dto.roomNameText) : undefined,
            subleaseMark: dto.subleaseMark !== undefined ? s(dto.subleaseMark) : undefined,
            attachment:
              dto.attachment !== undefined || issueNow ? attachmentResolved : undefined,
            remark: dto.remark !== undefined ? normalizeAutoRemark(dto.remark) : undefined,
            ...(actorId ? { updatedById: actorId } : {}),
          },
        });
        if (periods) await this.replacePeriods(tx, id, periods);
        if (loanItems) await this.replaceContractLoanItems(tx, id, loanItems, actorId);
        await this.syncRoomFromContract(tx, roomId, contractCode, status, actorId);
        const after = await tx.contract.findUniqueOrThrow({ where: { id } });
        const cancelled = this.canonicalStatus(after.status) === '已取消';
        if (!cancelled) {
          // 签约中保存亦确保按金+首期发票存在（幂等；历史数据补齐）
          await this.invoiceAuto.ensureInitialInvoicesOnIssue(after.id, actorId, tx);
          // 未收款的自动按金／首期租金发票随合约金额重算，并写变更记录
          await this.invoiceAuto.syncAutoInvoicesFromContract(after.id, actorId, tx);
          const becameLeased =
            this.canonicalStatus(after.status) === '租賃中' &&
            this.canonicalStatus(existing.status) !== '租賃中';
          if (issueNow || becameLeased) {
            // 开单／转为租賃中：补开已到期／已进提前窗的未开租金周期
            await this.invoiceAuto.catchUpPastDueRentInvoices(after.id, actorId, tx);
          }
          const afterBooking =
            after.bookingDeposit == null ? 0 : Number(after.bookingDeposit.toString());
          if (issueNow || afterBooking > 0.009) {
            await this.receipts.ensureBookingDepositReceipt(
              {
                id: after.id,
                customerId: after.customerId,
                bookingDeposit: after.bookingDeposit,
                paymentDate: after.paymentDate,
                paymentMethod: after.paymentMethod,
                paymentVoucher: after.paymentVoucher,
                bookingDepositReceiptId: after.bookingDepositReceiptId,
              },
              actorId,
              tx,
            );
          }
        }
        const nextRequirementId = after.requirementId;
        await this.customerRequirements.recomputeStatusFromContracts(
          nextRequirementId,
          actorId,
          tx,
        );
        if (prevRequirementId && prevRequirementId !== nextRequirementId) {
          await this.customerRequirements.recomputeStatusFromContracts(
            prevRequirementId,
            actorId,
            tx,
          );
        }
        await recomputeCustomerStatusFromLatestContract(tx, after.customerId, actorId);
        if (existing.customerId !== after.customerId) {
          await recomputeCustomerStatusFromLatestContract(tx, existing.customerId, actorId);
        }
        return tx.contract.findUniqueOrThrow({
          where: { id },
          include: contractInclude,
        });
      });

      if (dto.monthlyRent !== undefined) {
        await this.changeLogs.append({
          contractId: id,
          changeType: 'rent',
          fieldPath: 'monthlyRent',
          before: existing.monthlyRent == null ? null : Number(existing.monthlyRent.toString()),
          after: row.monthlyRent == null ? null : Number(row.monthlyRent.toString()),
          summary: '更新月租',
          actorId,
        });
      }
      if (
        dto.roomDeposit !== undefined ||
        dto.miscDeposit !== undefined ||
        dto.bookingDeposit !== undefined ||
        recalcKeys
      ) {
        await this.changeLogs.append({
          contractId: id,
          changeType: 'deposit',
          fieldPath: 'deposits',
          before: {
            roomDeposit:
              existing.roomDeposit == null ? null : Number(existing.roomDeposit.toString()),
            miscDeposit:
              existing.miscDeposit == null ? null : Number(existing.miscDeposit.toString()),
            bookingDeposit:
              existing.bookingDeposit == null
                ? null
                : Number(existing.bookingDeposit.toString()),
            doorKeyDeposit:
              existing.doorKeyDeposit == null
                ? null
                : Number(existing.doorKeyDeposit.toString()),
            mailboxKeyDeposit:
              existing.mailboxKeyDeposit == null
                ? null
                : Number(existing.mailboxKeyDeposit.toString()),
          },
          after: {
            roomDeposit: row.roomDeposit == null ? null : Number(row.roomDeposit.toString()),
            miscDeposit: row.miscDeposit == null ? null : Number(row.miscDeposit.toString()),
            bookingDeposit:
              row.bookingDeposit == null ? null : Number(row.bookingDeposit.toString()),
            doorKeyDeposit:
              row.doorKeyDeposit == null ? null : Number(row.doorKeyDeposit.toString()),
            mailboxKeyDeposit:
              row.mailboxKeyDeposit == null ? null : Number(row.mailboxKeyDeposit.toString()),
          },
          summary: '更新押金／定金',
          actorId,
        });
      }
      if (replaceLoanItems) {
        await this.changeLogs.append({
          contractId: id,
          changeType: 'loan_item',
          fieldPath: 'loanItems',
          before: { count: 'previous' },
          after: { items: loanItems },
          summary: '更新借出物品',
          actorId,
        });
      }

      return toContractDto(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Contract code「${contractCode}」already exists`);
      }
      throw e;
    }
  }

  async remove(id: string) {
    const existing = await this.prisma.contract.findUnique({
      where: { id },
      select: {
        id: true,
        contractCode: true,
        requirementId: true,
        customerId: true,
        renewedTo: { select: { contractCode: true } },
        _count: {
          select: {
            invoices: true,
            receivables: true,
            depositRefunds: true,
            settlements: true,
            depositTransfersOut: true,
            depositTransfersIn: true,
          },
        },
      },
    });
    if (!existing) throw new NotFoundException(`Contract ${id} not found`);
    const blocked = contractDeleteBlockReason(existing);
    if (blocked) throw new ConflictException(blocked);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.contract.delete({ where: { id } });
        await this.customerRequirements.recomputeStatusFromContracts(
          existing.requirementId,
          null,
          tx,
        );
        await recomputeCustomerStatusFromLatestContract(tx, existing.customerId, null);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
        throw new ConflictException(
          contractDeleteFkReason(existing.contractCode, e),
        );
      }
      throw e;
    }
    return { success: true };
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id));
  }

  /**
   * SuperAdmin 级联删除：合约及其发票、应收、收据、结算、退款、流水等一并清除。
   * 普通删除仍走 remove()，有关联时阻断。
   */
  async cascadeRemove(id: string) {
    const existing = await this.prisma.contract.findUnique({
      where: { id },
      select: {
        id: true,
        contractCode: true,
        requirementId: true,
        customerId: true,
        roomId: true,
      },
    });
    if (!existing) throw new NotFoundException(`Contract ${id} not found`);
    await this.access.assertContractId(existing.id);
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await purgeContractRelatedData(tx, id);
          await tx.contract.delete({ where: { id } });
          await this.syncRoomFromContract(
            tx,
            existing.roomId,
            existing.contractCode,
            '',
            null,
          );
          await this.customerRequirements.recomputeStatusFromContracts(
            existing.requirementId,
            null,
            tx,
          );
          await recomputeCustomerStatusFromLatestContract(
            tx,
            existing.customerId,
            null,
          );
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
        throw new ConflictException(
          `合約「${existing.contractCode}」關聯資料未能全部清除，刪除失敗`,
        );
      }
      throw e;
    }
    return { success: true };
  }

  async cascadeRemoveMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.cascadeRemove(id));
  }

  /** 批量修改合约字段（仅 SuperAdmin 入口调用；仅提交字段会更新） */
  async batchUpdate(dto: BatchUpdateContractsDto, actor = '') {
    const ids = [...new Set((dto.ids || []).map((id) => s(id)).filter(Boolean))];
    if (!ids.length) {
      throw new BadRequestException('请至少选择一个合约');
    }

    const data: Prisma.ContractUncheckedUpdateManyInput = {};

    if (dto.salesManagerId !== undefined) {
      const salesManagerId = nullId(dto.salesManagerId);
      await this.assertUser(salesManagerId);
      data.salesManagerId = salesManagerId;
    }
    if (dto.startDate !== undefined) {
      data.startDate = parseDateOnly(dto.startDate, 'startDate');
    }
    if (dto.endDate !== undefined) {
      data.endDate = parseDateOnly(dto.endDate, 'endDate');
    }
    if (dto.actualEndDate !== undefined) {
      data.actualEndDate = parseDateOnly(dto.actualEndDate, 'actualEndDate');
    }
    if (dto.leaseType !== undefined) data.leaseType = s(dto.leaseType);
    if (dto.roomDeposit !== undefined) data.roomDeposit = numOrNull(dto.roomDeposit);
    if (dto.monthlyRent !== undefined) data.monthlyRent = numOrNull(dto.monthlyRent);
    if (dto.bookingDeposit !== undefined) data.bookingDeposit = numOrNull(dto.bookingDeposit);
    if (dto.paymentDate !== undefined) {
      data.paymentDate = parseDateOnly(dto.paymentDate, 'paymentDate');
    }
    if (dto.paymentCycle !== undefined) data.paymentCycle = s(dto.paymentCycle);
    if (dto.paymentMethod !== undefined) data.paymentMethod = s(dto.paymentMethod);
    if (dto.electricityRate !== undefined) {
      data.electricityRate = numOrNull(dto.electricityRate);
    }
    if (dto.miscDeposit !== undefined) data.miscDeposit = numOrNull(dto.miscDeposit);
    if (dto.doorKeyQty !== undefined) {
      data.doorKeyQty = numOrNull(dto.doorKeyQty) ?? 0;
    }
    if (dto.mailboxKeyQty !== undefined) {
      data.mailboxKeyQty = numOrNull(dto.mailboxKeyQty) ?? 0;
    }
    if (dto.roomNameText !== undefined) data.roomNameText = s(dto.roomNameText);
    if (dto.subleaseMark !== undefined) data.subleaseMark = s(dto.subleaseMark);
    if (dto.remark !== undefined) data.remark = normalizeAutoRemark(dto.remark);

    const businessKeys = Object.keys(data);
    if (!businessKeys.length) {
      throw new BadRequestException('请至少指定一个要修改的字段');
    }
    if (actor) data.updatedById = actor;

    const where: Prisma.ContractWhereInput = { id: { in: ids } };
    await this.access.constrain(where, 'viaRoom');

    const result = await this.prisma.contract.updateMany({ where, data });
    return { updated: result.count, requested: ids.length };
  }

  /** 批量导入：按房间编号 + 客户编号（或客户名称）关联；合约编号重复则跳过 */
  async importBatch(dto: ImportContractsDto, actor = '') {
    const items = dto.items || [];
    let created = 0;
    let skipped = 0;
    let unlinked = 0;
    let failed = 0;
    const issues: ImportIssue[] = [];

    const roomCodes = [...new Set(items.map((it) => s(it.roomCode)).filter(Boolean))];
    const customerCodes = [...new Set(items.map((it) => s(it.customerCode)).filter(Boolean))];
    const customerNames = [
      ...new Set(
        items
          .filter((it) => !s(it.customerCode) && s(it.customerName))
          .map((it) => s(it.customerName)),
      ),
    ];
    const reqCodes = [...new Set(items.map((it) => s(it.requirementCode)).filter(Boolean))];
    const contractCodes = [...new Set(items.map((it) => s(it.contractCode)).filter(Boolean))];

    const [rooms, customersByCode, customersByName, users, requirements, existingContracts] =
      await Promise.all([
        roomCodes.length
          ? this.prisma.room.findMany({
              where: { roomCode: { in: roomCodes } },
              select: {
                id: true,
                roomCode: true,
                name: true,
                subleaseMark: true,
                monthlyRent: true,
              },
            })
          : Promise.resolve([]),
        customerCodes.length
          ? this.prisma.customer.findMany({
              where: { customerCode: { in: customerCodes } },
              select: { id: true, customerCode: true, name: true },
            })
          : Promise.resolve([]),
        customerNames.length
          ? this.prisma.customer.findMany({
              where: {
                OR: customerNames.map((name) => ({
                  name: { equals: name, mode: 'insensitive' as const },
                })),
              },
              select: { id: true, customerCode: true, name: true },
            })
          : Promise.resolve([]),
        this.prisma.user.findMany({
          select: { id: true, account: true, displayName: true },
        }),
        reqCodes.length
          ? this.prisma.customerRequirement.findMany({
              where: { requirementCode: { in: reqCodes } },
              select: { id: true, requirementCode: true, customerId: true },
            })
          : Promise.resolve([]),
        contractCodes.length
          ? this.prisma.contract.findMany({
              where: { contractCode: { in: contractCodes } },
              select: { contractCode: true },
            })
          : Promise.resolve([]),
      ]);

    const roomByCode = new Map(rooms.map((r) => [r.roomCode.toLowerCase(), r]));
    const customerByCode = new Map(
      customersByCode.map((c) => [c.customerCode.toLowerCase(), c]),
    );
    /** 名称不唯一时记为 null，导入时记 unlinked */
    const customerByName = new Map<string, { id: string; customerCode: string; name: string } | null>();
    for (const c of customersByName) {
      const key = c.name.trim().toLowerCase();
      if (!key) continue;
      if (customerByName.has(key)) {
        customerByName.set(key, null);
      } else {
        customerByName.set(key, c);
      }
    }
    const reqByCode = new Map(requirements.map((r) => [r.requirementCode.toLowerCase(), r]));
    const userByLabel = new Map<string, string>();
    for (const u of users) {
      const account = u.account.trim().toLowerCase();
      const name = u.displayName.trim().toLowerCase();
      if (account) userByLabel.set(account, u.id);
      if (name) userByLabel.set(name, u.id);
    }
    const seenCodes = new Set(existingContracts.map((c) => c.contractCode.toLowerCase()));

    for (const item of items) {
      const roomCode = s(item.roomCode);
      const customerCode = s(item.customerCode);
      const customerName = s(item.customerName);
      const contractCode = s(item.contractCode);
      const keys = {
        合約編號: contractCode,
        房間編號: roomCode,
        客戶編號: customerCode,
        客戶名稱: customerName,
      };

      if (!roomCode || (!customerCode && !customerName)) {
        skipped += 1;
        pushImportIssue(issues, 'skipped', '缺少房間編號，或缺少客戶編號/客戶名稱', keys);
        continue;
      }

      const room = roomByCode.get(roomCode.toLowerCase());
      let customer =
        (customerCode ? customerByCode.get(customerCode.toLowerCase()) : undefined) ||
        undefined;
      if (!customer && customerName) {
        const byName = customerByName.get(customerName.toLowerCase());
        if (byName === null) {
          unlinked += 1;
          pushImportIssue(issues, 'unlinked', `客戶名稱「${customerName}」不唯一，無法匹配`, keys);
          continue;
        }
        customer = byName;
      }
      if (!room || !customer) {
        unlinked += 1;
        const parts: string[] = [];
        if (!room) parts.push(`房間「${roomCode}」未找到`);
        if (!customer) {
          parts.push(
            customerCode
              ? `客戶編號「${customerCode}」未找到`
              : `客戶名稱「${customerName}」未找到`,
          );
        }
        pushImportIssue(issues, 'unlinked', parts.join('；'), keys);
        continue;
      }

      if (contractCode && seenCodes.has(contractCode.toLowerCase())) {
        skipped += 1;
        pushImportIssue(issues, 'skipped', `合約編號「${contractCode}」已存在`, keys);
        continue;
      }

      const salesLabel = s(item.salesManager).toLowerCase();
      const salesManagerId = salesLabel ? userByLabel.get(salesLabel) || null : null;

      const requirementCode = s(item.requirementCode);
      let requirementId: string | null = null;
      if (requirementCode) {
        const req = reqByCode.get(requirementCode.toLowerCase());
        if (!req || req.customerId !== customer.id) {
          failed += 1;
          pushImportIssue(
            issues,
            'failed',
            `需求編號「${requirementCode}」無效或不屬於該客戶`,
            { ...keys, 需求編號: requirementCode },
          );
          continue;
        }
        requirementId = req.id;
      }

      try {
        await this.create(
          {
            contractCode: contractCode || undefined,
            roomId: room.id,
            customerId: customer.id,
            salesManagerId,
            requirementId,
            startDate: item.startDate ?? null,
            endDate: item.endDate ?? null,
            actualEndDate: item.actualEndDate ?? null,
            leaseType: item.leaseType,
            status: item.status,
            monthlyRent: item.monthlyRent,
            roomDeposit: item.roomDeposit,
            bookingDeposit: item.bookingDeposit,
            paymentCycle: item.paymentCycle,
            paymentMethod: item.paymentMethod,
            paymentDate: item.paymentDate ?? null,
            electricityRate: item.electricityRate,
            miscDeposit: item.miscDeposit,
            doorKeyQty: item.doorKeyQty,
            mailboxKeyQty: item.mailboxKeyQty,
            roomNameText: item.roomNameText,
            subleaseMark: item.subleaseMark,
            attachment: item.attachment,
            remark: item.remark,
          },
          actor,
        );
        if (contractCode) seenCodes.add(contractCode.toLowerCase());
        created += 1;
      } catch (e) {
        failed += 1;
        const msg = e instanceof Error ? e.message : '建立合約失敗';
        pushImportIssue(issues, 'failed', msg, keys);
      }
    }

    return { created, updated: 0, skipped, failed, unlinked, issues };
  }
}

type ContractDeleteBlockSnapshot = {
  contractCode: string;
  renewedTo: { contractCode: string } | null;
  _count: {
    invoices: number;
    receivables: number;
    depositRefunds: number;
    settlements: number;
    depositTransfersOut: number;
    depositTransfersIn: number;
  };
};

/** 硬删除前汇总 Restrict 关联，给出可读原因 */
function contractDeleteBlockReason(row: ContractDeleteBlockSnapshot): string | null {
  const parts: string[] = [];
  if (row._count.invoices > 0) parts.push(`發票 ${row._count.invoices} 張`);
  if (row._count.receivables > 0) parts.push(`應收 ${row._count.receivables} 筆`);
  if (row._count.depositRefunds > 0) {
    parts.push(`按金退還 ${row._count.depositRefunds} 筆`);
  }
  if (row._count.settlements > 0) parts.push(`結算單 ${row._count.settlements} 筆`);
  const transfers = row._count.depositTransfersOut + row._count.depositTransfersIn;
  if (transfers > 0) parts.push(`按金遷移 ${transfers} 筆`);
  const renewedCode = String(row.renewedTo?.contractCode || '').trim();
  if (!parts.length && !renewedCode) return null;
  const related = parts.length ? `仍有${parts.join('、')}` : '';
  const renewal = renewedCode ? `已產生續約合約「${renewedCode}」` : '';
  const detail = [related, renewal].filter(Boolean).join('，且');
  return `合約「${row.contractCode}」${detail}，無法刪除`;
}

function contractDeleteFkReason(
  contractCode: string,
  e: Prisma.PrismaClientKnownRequestError,
): string {
  const raw = String(
    (e.meta as { field_name?: string; constraint?: string } | undefined)?.field_name ||
      (e.meta as { constraint?: string } | undefined)?.constraint ||
      e.message ||
      '',
  ).toLowerCase();
  let related = '關聯資料';
  if (raw.includes('invoice')) related = '發票';
  else if (raw.includes('receivable')) related = '應收';
  else if (raw.includes('deposit_refund')) related = '按金退還';
  else if (raw.includes('settlement')) related = '結算單';
  else if (raw.includes('deposit_transfer') || raw.includes('from_contract') || raw.includes('to_contract')) {
    related = '按金遷移';
  } else if (raw.includes('renewed_from')) related = '續約合約';
  return `合約「${contractCode}」仍有${related}，無法刪除`;
}
