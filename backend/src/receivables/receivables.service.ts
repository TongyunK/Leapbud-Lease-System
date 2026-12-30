import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { BookingDepositMovementType, NumberingBizKey, Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { NumberingRulesService } from '../numbering-rules/numbering-rules.service'
import { BuildingAccessService } from '../building-access/building-access.service'
import {
  BatchUpdateReceivablesDto,
  CreateReceivableDto,
  ImportReceivablesDto,
  UpdateReceivableDto,
} from './dto/receivable.dto'
import { cashFlowCountsForReceivables } from '../common/cash-flow-entity-counts'
import {
  receivableDetailInclude,
  receivableInclude,
  toReceivableDto,
} from './receivable.mapper'
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
  type PaginatedResult,
} from '../common/pagination'
import { runBatchRemove } from '../common/batch-delete'
import {
  blockedDeleteMessage,
  countDeleteBlockParts,
  rethrowDeleteConstraint,
} from '../common/delete-blocked'
import { pushImportIssue, type ImportIssue } from '../common/import-result'
import {
  COLLECTION_STATUS_SORT_RANK,
  collectionStatusFromAmounts,
  netReceivedAmount,
  parseCollectionStatuses,
  type CollectionStatus,
} from '../common/collection-status'
import { actorLabelsOrEmpty } from '../common/audit'
import {
  numberFieldInOrEmpty,
  relatedStringInOrEmpty,
  stringFieldInOrEmpty,
} from '../common/column-filter'
import { syncReceivableReceivedAmount } from '../receipts/receivable-received.sync'
import { normalizeAutoRemark } from '../common/auto-remark'

function s(v?: string | null) {
  return (v ?? '').trim()
}

function parseDateOnly(v: string | null | undefined, field: string): Date | null {
  const raw = s(v)
  if (!raw) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD`)
  }
  return new Date(`${raw}T00:00:00.000Z`)
}

function decimalField(v: number | null | undefined, field: string): Prisma.Decimal {
  const n = Number(v ?? 0)
  if (Number.isNaN(n)) throw new BadRequestException(`${field} must be a number`)
  return new Prisma.Decimal(n)
}

function nullId(v?: string | null): string | null {
  const t = s(v)
  return t || null
}

function dateOnlyKey(d: Date | null | undefined) {
  if (!d) return ''
  return d.toISOString().slice(0, 10)
}

function moneyClose(a: unknown, b: unknown) {
  const na = Number(a?.toString?.() ?? a ?? 0)
  const nb = Number(b?.toString?.() ?? b ?? 0)
  return Math.abs((Number.isFinite(na) ? na : 0) - (Number.isFinite(nb) ? nb : 0)) <= 0.009
}

const INVALID_RECEIVABLE_REMARK_ONLY = '所属发票已取消，失效应收仅可修改备注'

function amountDupKey(
  invoiceId: string,
  invoiceAmount: Prisma.Decimal,
  receivedAmount: Prisma.Decimal,
  receivableAmount: Prisma.Decimal,
) {
  return `${invoiceId}|${invoiceAmount.toString()}|${receivedAmount.toString()}|${receivableAmount.toString()}`
}

/** Asia/Hong_Kong 今日（YYYY-MM-DD），用于逾期判定 */
function hkTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/** 待收款：应收额 > 0（含部分收款、待收款） */
function outstandingWhereClause(): Prisma.ReceivableWhereInput {
  return { receivableAmount: { gt: 0 } }
}

/**
 * 收款状态列筛选（pending / partial / settled）。
 * 与 collectionStatusFromAmounts 一致：用净已收（已收−已退）。
 * Prisma 不支持两列直接比较，由 findAll 先 raw 查 id 再 `id in (...)`。
 */
async function receivableIdsMatchingCollectionStatuses(
  prisma: PrismaService,
  statuses: CollectionStatus[],
): Promise<string[] | null> {
  if (!statuses.length) return null
  const parts: string[] = []
  if (statuses.includes('settled')) {
    parts.push(`receivable_amount <= 0.009`)
  }
  if (statuses.includes('pending')) {
    parts.push(
      `(receivable_amount > 0.009 AND (received_amount - COALESCE(refunded_amount, 0)) <= 0.009)`,
    )
  }
  if (statuses.includes('partial')) {
    parts.push(
      `(receivable_amount > 0.009 AND (received_amount - COALESCE(refunded_amount, 0)) > 0.009)`,
    )
  }
  if (!parts.length) return null
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM receivables WHERE (${parts.join(' OR ')})`,
  )
  return rows.map((r) => r.id)
}

/** 已逾期：收款期限 < 今日，且应收额 > 0 */
function overdueWhereClause(): Prisma.ReceivableWhereInput {
  const today = new Date(`${hkTodayYmd()}T00:00:00.000Z`)
  return {
    paymentDueDate: { lt: today },
    receivableAmount: { gt: 0 },
  }
}

/** 有效：所属发票非已取消 */
function activeValidityWhereClause(): Prisma.ReceivableWhereInput {
  return { invoice: { status: { not: '已取消' } } }
}

/** 失效：所属发票已取消（如取消合约） */
function invalidValidityWhereClause(): Prisma.ReceivableWhereInput {
  return { invoice: { status: '已取消' } }
}

function validityWhereClause(
  validity?: 'active' | 'invalid' | 'all' | null,
): Prisma.ReceivableWhereInput | null {
  if (validity === 'invalid') return invalidValidityWhereClause()
  if (validity === 'active') return activeValidityWhereClause()
  // all / null：不加有效性条件
  return null
}

function pushAndClause(where: Prisma.ReceivableWhereInput, clause: Prisma.ReceivableWhereInput) {
  const and = Array.isArray(where.AND) ? [...where.AND] : where.AND ? [where.AND] : []
  and.push(clause)
  where.AND = and
}

@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BuildingAccessService,
    private readonly numbering: NumberingRulesService,
  ) {}

  /**
   * 页头快捷筛选计数。
   * - all：有效＋失效总量（「全部」芯片）
   * - outstanding / overdue：落在当前有效性范围内（默认有效）
   * - active / invalid：有效／失效总量
   */
  async countQuickFilters(params?: {
    validity?: 'active' | 'invalid' | 'all' | null
  }): Promise<{
    all: number
    outstanding: number
    overdue: number
    active: number
    invalid: number
  }> {
    const base: Prisma.ReceivableWhereInput = {}
    await this.access.constrainReceivables(base)
    const validity =
      params?.validity === 'invalid' || params?.validity === 'all' || params?.validity === 'active'
        ? params.validity
        : 'active'
    const validityClause = validityWhereClause(validity)
    const scoped: Prisma.ReceivableWhereInput = validityClause
      ? { AND: [base, validityClause] }
      : base
    const [outstanding, overdue, active, invalid] = await this.prisma.$transaction([
      this.prisma.receivable.count({
        where: { AND: [scoped, outstandingWhereClause()] },
      }),
      this.prisma.receivable.count({
        where: { AND: [scoped, overdueWhereClause()] },
      }),
      this.prisma.receivable.count({
        where: { AND: [base, activeValidityWhereClause()] },
      }),
      this.prisma.receivable.count({
        where: { AND: [base, invalidValidityWhereClause()] },
      }),
    ])
    return { all: active + invalid, outstanding, overdue, active, invalid }
  }

  async findAll(params: {
    keyword?: string
    invoiceId?: string
    invoiceCodes?: string[]
    contractId?: string
    contractCodes?: string[]
    customerId?: string
    depositRefundId?: string
    customerNames?: string[]
    invoiceAmounts?: string[]
    receivedAmounts?: string[]
    refundedAmounts?: string[]
    receivableAmounts?: string[]
    /** 净额 max(0,已收−已退) 筛选 */
    netReceivedAmounts?: string[]
    createdBys?: string[]
    /** 收款状态：pending | partial | settled */
    collectionStatuses?: string[]
    sortBy?: string
    sortDir?: 'asc' | 'desc'
    invoiceDateFrom?: string
    invoiceDateTo?: string
    paymentDueDateFrom?: string
    paymentDueDateTo?: string
    createdAtFrom?: string
    createdAtTo?: string
    /** 快捷筛选：待收款（应收额>0） */
    outstanding?: boolean
    /** 快捷筛选：已逾期（超过收款期限且应收额>0）；可与待收款叠加 */
    overdue?: boolean
    /** 有效性：active=发票未取消；invalid=发票已取消；all=全部；默认 active */
    validity?: 'active' | 'invalid' | 'all' | null
    page?: number
    pageSize?: number
  }): Promise<PaginatedResult<ReturnType<typeof toReceivableDto>>> {
    const page = parsePage(params.page)
    const pageSize = parsePageSize(params.pageSize)
    const collectionStatuses = parseCollectionStatuses(params.collectionStatuses)
    const where = this.buildListWhere({ ...params, collectionStatuses })
    if (collectionStatuses.length) {
      const ids = await receivableIdsMatchingCollectionStatuses(
        this.prisma,
        collectionStatuses,
      )
      if (!ids?.length) {
        return {
          items: [],
          total: 0,
          page: pageSize == null ? 1 : page,
          pageSize: pageSize == null ? 0 : pageSize,
        }
      }
      pushAndClause(where, { id: { in: ids } })
    }
    await this.access.constrainReceivables(where)
    const netReceivedWant = [
      ...new Set(
        (params.netReceivedAmounts || [])
          .map((v) => Math.round(Number(v) * 100) / 100)
          .filter((n) => Number.isFinite(n)),
      ),
    ]
    if (netReceivedWant.length) {
      const candidates = await this.prisma.receivable.findMany({
        where,
        select: { id: true, receivedAmount: true, refundedAmount: true },
      })
      const want = new Set(netReceivedWant.map((n) => n.toFixed(2)))
      const ids = candidates
        .filter((r) =>
          want.has(
            netReceivedAmount(
              Number(r.receivedAmount),
              Number(r.refundedAmount),
            ).toFixed(2),
          ),
        )
        .map((r) => r.id)
      if (!ids.length) {
        return {
          items: [],
          total: 0,
          page: pageSize == null ? 1 : page,
          pageSize: pageSize == null ? 0 : pageSize,
        }
      }
      pushAndClause(where, { id: { in: ids } })
    }
    const { skip, take } = paginateArgs(page, pageSize)
    const sortKey = (params.sortBy || '').trim()
    const sortByCollection = sortKey === 'collectionStatus'
    const sortByNetReceived = sortKey === 'netReceived'

    if (sortByCollection || sortByNetReceived) {
      const rows = await this.prisma.receivable.findMany({
        where,
        include: receivableInclude,
        orderBy: [{ createdAt: 'desc' }, { receivableCode: 'desc' }],
      })
      const dir = parseSortDir(params.sortDir) === 'desc' ? -1 : 1
      const sorted = [...rows].sort((a, b) => {
        if (sortByNetReceived) {
          const na = netReceivedAmount(
            Number(a.receivedAmount),
            Number(a.refundedAmount),
          )
          const nb = netReceivedAmount(
            Number(b.receivedAmount),
            Number(b.refundedAmount),
          )
          if (na !== nb) return (na - nb) * dir
          return a.receivableCode.localeCompare(b.receivableCode, 'zh-Hant')
        }
        const sa = collectionStatusFromAmounts({
          receivableAmount: Number(a.receivableAmount),
          receivedAmount: Number(a.receivedAmount),
          refundedAmount: Number(a.refundedAmount),
        })
        const sb = collectionStatusFromAmounts({
          receivableAmount: Number(b.receivableAmount),
          receivedAmount: Number(b.receivedAmount),
          refundedAmount: Number(b.refundedAmount),
        })
        const ra = COLLECTION_STATUS_SORT_RANK[sa]
        const rb = COLLECTION_STATUS_SORT_RANK[sb]
        if (ra !== rb) return (ra - rb) * dir
        return a.receivableCode.localeCompare(b.receivableCode, 'zh-Hant')
      })
      const total = sorted.length
      const pageRows =
        skip != null && take != null ? sorted.slice(skip, skip + take) : sorted
      const cashFlowCounts = await cashFlowCountsForReceivables(
        this.prisma,
        pageRows.map((r) => r.id),
      )
      return {
        items: pageRows.map((row) => ({
          ...toReceivableDto(row),
          cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
        })),
        total,
        page: pageSize == null ? 1 : page,
        pageSize: pageSize == null ? total : pageSize,
      }
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.receivable.count({ where }),
      this.prisma.receivable.findMany({
        where,
        include: receivableInclude,
        orderBy: this.buildListOrderBy(params.sortBy, params.sortDir),
        ...(skip != null ? { skip, take } : {}),
      }),
    ])

    const cashFlowCounts = await cashFlowCountsForReceivables(
      this.prisma,
      rows.map((r) => r.id),
    )
    return {
      items: rows.map((row) => ({
        ...toReceivableDto(row),
        cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
      })),
      total,
      page: pageSize == null ? 1 : page,
      pageSize: pageSize == null ? total : pageSize,
    }
  }

  private buildListWhere(params: {
    keyword?: string
    invoiceId?: string
    invoiceCodes?: string[]
    contractId?: string
    contractCodes?: string[]
    customerId?: string
    depositRefundId?: string
    customerNames?: string[]
    invoiceAmounts?: string[]
    receivedAmounts?: string[]
    refundedAmounts?: string[]
    receivableAmounts?: string[]
    createdBys?: string[]
    collectionStatuses?: string[]
    invoiceDateFrom?: string
    invoiceDateTo?: string
    paymentDueDateFrom?: string
    paymentDueDateTo?: string
    createdAtFrom?: string
    createdAtTo?: string
    outstanding?: boolean
    overdue?: boolean
    validity?: 'active' | 'invalid' | 'all' | null
  }): Prisma.ReceivableWhereInput {
    const where: Prisma.ReceivableWhereInput = {}
    if (params.invoiceId?.trim()) where.invoiceId = params.invoiceId.trim()
    if (params.contractId?.trim()) where.contractId = params.contractId.trim()
    if (params.customerId?.trim()) where.customerId = params.customerId.trim()
    if (params.depositRefundId?.trim()) where.depositRefundId = params.depositRefundId.trim()

    const and: Prisma.ReceivableWhereInput[] = []
    // 未显式传 validity 时默认只看有效；关联抽屉可传 all 看含已取消发票
    const validityNorm =
      params.validity === 'invalid' || params.validity === 'active' || params.validity === 'all'
        ? params.validity
        : 'active'
    const validityClause = validityWhereClause(validityNorm)
    if (validityClause) and.push(validityClause)

    const invoiceCodeClause = stringFieldInOrEmpty('invoiceCode', params.invoiceCodes, {
      nullable: true,
    })
    if (invoiceCodeClause) {
      and.push({ invoice: invoiceCodeClause } as Prisma.ReceivableWhereInput)
    }

    const contractCodeClause = relatedStringInOrEmpty(
      'contract',
      'contractCode',
      'contractId',
      params.contractCodes,
    )
    if (contractCodeClause) {
      and.push(contractCodeClause as Prisma.ReceivableWhereInput)
    }

    const customerNameClause = stringFieldInOrEmpty('name', params.customerNames)
    if (customerNameClause) {
      and.push({ customer: customerNameClause } as Prisma.ReceivableWhereInput)
    }

    const invoiceAmountClause = numberFieldInOrEmpty('invoiceAmount', params.invoiceAmounts)
    if (invoiceAmountClause) and.push(invoiceAmountClause as Prisma.ReceivableWhereInput)

    const receivedAmountClause = numberFieldInOrEmpty('receivedAmount', params.receivedAmounts)
    if (receivedAmountClause) and.push(receivedAmountClause as Prisma.ReceivableWhereInput)

    const refundedAmountClause = numberFieldInOrEmpty('refundedAmount', params.refundedAmounts)
    if (refundedAmountClause) and.push(refundedAmountClause as Prisma.ReceivableWhereInput)

    const receivableAmountClause = numberFieldInOrEmpty(
      'receivableAmount',
      params.receivableAmounts,
    )
    if (receivableAmountClause) {
      and.push(receivableAmountClause as Prisma.ReceivableWhereInput)
    }

    const createdByClause = actorLabelsOrEmpty('createdBy', params.createdBys)
    if (createdByClause) and.push(createdByClause as Prisma.ReceivableWhereInput)

    if (and.length) {
      const existing = Array.isArray(where.AND)
        ? where.AND
        : where.AND
          ? [where.AND]
          : []
      where.AND = [...existing, ...and]
    }

    const keyword = params.keyword?.trim()
    if (keyword) {
      where.OR = [
        { receivableCode: { contains: keyword, mode: 'insensitive' } },
        { remark: { contains: keyword, mode: 'insensitive' } },
        { relatedReceiptRef: { contains: keyword, mode: 'insensitive' } },
        { invoice: { invoiceCode: { contains: keyword, mode: 'insensitive' } } },
        { contract: { contractCode: { contains: keyword, mode: 'insensitive' } } },
        { customer: { name: { contains: keyword, mode: 'insensitive' } } },
        { customer: { customerCode: { contains: keyword, mode: 'insensitive' } } },
        { depositRefund: { refundCode: { contains: keyword, mode: 'insensitive' } } },
      ]
    }

    const invoiceRange = dateRangeFilter(params.invoiceDateFrom, params.invoiceDateTo)
    if (invoiceRange) where.invoiceDate = invoiceRange
    const dueRange = dateRangeFilter(params.paymentDueDateFrom, params.paymentDueDateTo)
    if (dueRange) where.paymentDueDate = dueRange
    const createdRange = dateRangeFilter(params.createdAtFrom, params.createdAtTo)
    if (createdRange) where.createdAt = createdRange

    if (params.outstanding) pushAndClause(where, outstandingWhereClause())
    if (params.overdue) pushAndClause(where, overdueWhereClause())
    // collectionStatuses：由 findAll 先 raw 解析 id 后再 AND，见 receivableIdsMatchingCollectionStatuses

    return where
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.ReceivableOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'desc'
    const key = (sortBy || '').trim()
    if (key === 'receivableCode') return [{ receivableCode: dir }]
    if (key === 'invoiceCode') return [{ invoice: { invoiceCode: dir } }]
    if (key === 'contractCode') return [{ contract: { contractCode: dir } }]
    if (key === 'customerName') return [{ customer: { name: dir } }]
    if (key === 'invoiceDate') return [{ invoiceDate: dir }, { receivableCode: 'desc' }]
    if (key === 'paymentDueDate') return [{ paymentDueDate: dir }, { receivableCode: 'desc' }]
    if (key === 'invoiceAmount') return [{ invoiceAmount: dir }]
    if (key === 'receivedAmount') return [{ receivedAmount: dir }]
    if (key === 'refundedAmount') return [{ refundedAmount: dir }]
    if (key === 'receivableAmount') return [{ receivableAmount: dir }]
    if (key === 'depositRefundCode') return [{ depositRefund: { refundCode: dir } }]
    if (key === 'receiptCount') return [{ receiptAllocations: { _count: dir } }]
    if (key === 'createdAt') return [{ createdAt: dir }]
    if (key === 'updatedAt') return [{ updatedAt: dir }]
    if (key === 'createdBy') return [{ createdByUser: { account: dir } }]
    if (key === 'validity') return [{ invoice: { status: dir } }, { receivableCode: 'desc' }]
    return [{ createdAt: 'desc' }, { receivableCode: 'desc' }]
  }

  /**
   * 定金抵扣明细 + 已收／已退中的定金份额。
   * 退回时会冲减／删除 apply 并写 refund 动账，故「已收中的定金」= 仍在账 apply + 已冲回 refund。
   */
  private async loadBookingDepositBreakdown(receivableId: string) {
    const rows = await this.prisma.bookingDepositMovement.findMany({
      where: {
        receivableId,
        type: {
          in: [BookingDepositMovementType.apply, BookingDepositMovementType.refund],
        },
      },
      select: {
        id: true,
        type: true,
        amount: true,
        movementDate: true,
        remark: true,
        bookingDepositReceipt: { select: { id: true, receiptCode: true } },
      },
      orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
    })
    const applies: Array<{
      id: string
      amount: number
      movementDate: string
      bookingDepositReceiptId: string
      bookingDepositReceiptCode: string
      remark: string
    }> = []
    let applySum = 0
    let refundSum = 0
    for (const r of rows) {
      const amount = Number(r.amount.toString())
      if (!Number.isFinite(amount) || amount <= 0) continue
      if (r.type === BookingDepositMovementType.apply) {
        applySum += amount
        const d = r.movementDate
        const movementDate = d
          ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
          : ''
        applies.push({
          id: r.id,
          amount,
          movementDate,
          bookingDepositReceiptId: r.bookingDepositReceipt.id,
          bookingDepositReceiptCode: r.bookingDepositReceipt.receiptCode,
          remark: r.remark || '',
        })
      } else if (r.type === BookingDepositMovementType.refund) {
        refundSum += amount
      }
    }
    // 动账缺失时回退退款单明细（invoice_deposit_offset）
    if (refundSum <= 0.009) {
      const items = await this.prisma.refundItem.findMany({
        where: {
          receivableId,
          itemType: 'invoice_deposit_offset',
          refundOrder: { status: { not: 'cancelled' } },
        },
        select: { amount: true },
      })
      refundSum = items.reduce((s, it) => s + Number(it.amount.toString()), 0)
    }
    const round2 = (n: number) => Math.round(n * 100) / 100
    return {
      applies,
      bookingDepositReceivedAmount: round2(applySum + refundSum),
      bookingDepositRefundedAmount: round2(refundSum),
    }
  }

  async findOne(id: string) {
    const row = await this.prisma.receivable.findUnique({
      where: { id },
      include: receivableDetailInclude,
    })
    if (!row) throw new NotFoundException('Receivable not found')
    await this.access.assertCustomerId(row.customerId)
    const breakdown = await this.loadBookingDepositBreakdown(row.id)
    const cashFlowCounts = await cashFlowCountsForReceivables(this.prisma, [row.id])
    return {
      ...toReceivableDto(row, breakdown.applies),
      bookingDepositReceivedAmount: breakdown.bookingDepositReceivedAmount,
      bookingDepositRefundedAmount: breakdown.bookingDepositRefundedAmount,
      cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
    }
  }

  /** 同步应收 ↔ 收据一对多：以 receiptIds 为准挂接 / 解绑，并回写 relatedReceiptRef */
  private async syncReceiptIds(
    receivableId: string,
    receiptIds: string[] | undefined,
    actorId?: string | null,
  ) {
    if (receiptIds === undefined) return
    const orderedIds = [
      ...new Set(receiptIds.map((id) => s(id)).filter(Boolean)),
    ]
    if (orderedIds.length) {
      const found = await this.prisma.receipt.findMany({
        where: { id: { in: orderedIds } },
        select: { id: true, receiptCode: true },
      })
      if (found.length !== orderedIds.length) {
        throw new BadRequestException('Invalid receiptIds')
      }
      const codeById = new Map(found.map((r) => [r.id, r.receiptCode]))
      await this.prisma.$transaction([
        this.prisma.receipt.updateMany({
          where: { receivableId, id: { notIn: orderedIds } },
          data: { receivableId: null, updatedById: actorId || null },
        }),
        this.prisma.receipt.updateMany({
          where: { id: { in: orderedIds } },
          data: { receivableId, updatedById: actorId || null },
        }),
        this.prisma.receivable.update({
          where: { id: receivableId },
          data: {
            relatedReceiptRef: orderedIds
              .map((id) => codeById.get(id) || '')
              .filter(Boolean)
              .join(', '),
            updatedById: actorId || null,
          },
        }),
      ])
      return
    }
    await this.prisma.$transaction([
      this.prisma.receipt.updateMany({
        where: { receivableId },
        data: { receivableId: null, updatedById: actorId || null },
      }),
      this.prisma.receivable.update({
        where: { id: receivableId },
        data: { relatedReceiptRef: '', updatedById: actorId || null },
      }),
    ])
  }

  private async resolveInvoice(dto: { invoiceId?: string; invoiceCode?: string }) {
    const invoiceId = s(dto.invoiceId)
    const invoiceCode = s(dto.invoiceCode)
    if (invoiceId) {
      const row = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: {
          id: true,
          invoiceCode: true,
          contractId: true,
          customerId: true,
          invoiceDate: true,
          paymentDueDate: true,
          amount: true,
          status: true,
        },
      })
      if (!row) throw new BadRequestException('Invalid invoiceId')
      return row
    }
    if (invoiceCode) {
      const row = await this.prisma.invoice.findFirst({
        where: { invoiceCode },
        select: {
          id: true,
          invoiceCode: true,
          contractId: true,
          customerId: true,
          invoiceDate: true,
          paymentDueDate: true,
          amount: true,
          status: true,
        },
      })
      if (!row) throw new BadRequestException(`发票编号「${invoiceCode}」不存在`)
      return row
    }
    throw new BadRequestException('invoiceId or invoiceCode is required')
  }

  private async resolveContractOverride(dto: {
    contractId?: string
    contractCode?: string
  }): Promise<{ id: string; customerId: string } | null> {
    const contractId = s(dto.contractId)
    const contractCode = s(dto.contractCode)
    if (!contractId && !contractCode) return null
    if (contractId) {
      const row = await this.prisma.contract.findUnique({
        where: { id: contractId },
        select: { id: true, customerId: true },
      })
      if (!row) throw new BadRequestException('Invalid contractId')
      return row
    }
    const row = await this.prisma.contract.findFirst({
      where: { contractCode },
      select: { id: true, customerId: true },
    })
    if (!row) throw new BadRequestException(`合约编号「${contractCode}」不存在`)
    return row
  }

  private async resolveDepositRefundId(
    depositRefundId?: string | null,
    depositRefundCode?: string | null,
  ): Promise<string | null> {
    const id = nullId(depositRefundId)
    const code = s(depositRefundCode)
    if (id) {
      const row = await this.prisma.depositRefund.findUnique({
        where: { id },
        select: { id: true },
      })
      if (!row) throw new BadRequestException('Invalid depositRefundId')
      return row.id
    }
    if (code) {
      const row = await this.prisma.depositRefund.findFirst({
        where: { refundCode: code },
        select: { id: true },
      })
      if (!row) throw new BadRequestException(`按金退还编号「${code}」不存在`)
      return row.id
    }
    return null
  }

  async create(dto: CreateReceivableDto, actorId?: string | null) {
    const invoice = await this.resolveInvoice(dto)
    if (s(invoice.status) === '已取消') {
      throw new BadRequestException('所属发票已取消，不可再新增或改动应收')
    }
    const contractOverride = await this.resolveContractOverride(dto)
    const contractId = contractOverride?.id || invoice.contractId
    const customerId =
      s(dto.customerId) || contractOverride?.customerId || invoice.customerId

    const invoiceDate =
      dto.invoiceDate !== undefined
        ? parseDateOnly(dto.invoiceDate, 'invoiceDate')
        : invoice.invoiceDate
    const paymentDueDate =
      dto.paymentDueDate !== undefined
        ? parseDateOnly(dto.paymentDueDate, 'paymentDueDate')
        : invoice.paymentDueDate

    const invoiceAmount =
      dto.invoiceAmount !== undefined
        ? decimalField(dto.invoiceAmount, 'invoiceAmount')
        : new Prisma.Decimal(invoice.amount ?? 0)
    const receivedAmount = decimalField(dto.receivedAmount, 'receivedAmount')
    const refundedAmount = decimalField(dto.refundedAmount, 'refundedAmount')
    const receivableAmount =
      dto.receivableAmount !== undefined
        ? decimalField(dto.receivableAmount, 'receivableAmount')
        : new Prisma.Decimal(
            Number(invoiceAmount.toString()) -
              Number(receivedAmount.toString()) +
              Number(refundedAmount.toString()),
          )

    const depositRefundId = await this.resolveDepositRefundId(
      dto.depositRefundId,
      dto.depositRefundCode,
    )

    const receivableCode = s(dto.receivableCode) || (await this.nextReceivableCode())
    try {
      const row = await this.prisma.receivable.create({
        data: {
          receivableCode,
          invoiceId: invoice.id,
          contractId,
          customerId,
          invoiceDate,
          paymentDueDate,
          invoiceAmount,
          receivedAmount,
          refundedAmount,
          receivableAmount,
          remark: normalizeAutoRemark(dto.remark),
          relatedReceiptRef: s(dto.relatedReceiptRef),
          depositRefundId,
          createdById: actorId || null,
          updatedById: actorId || null,
        },
        select: { id: true },
      })
      await this.syncReceiptIds(row.id, dto.receiptIds, actorId)
      // 已收 = 发票现金收据 + 定金抵扣（以动账／分摊为准，避免前端只加总现金收据）
      await syncReceivableReceivedAmount(this.prisma, row.id)
      return this.findOne(row.id)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`应收编号「${receivableCode}」已存在`)
      }
      throw e
    }
  }

  async update(id: string, dto: UpdateReceivableDto, actorId?: string | null) {
    const existing = await this.prisma.receivable.findUnique({
      where: { id },
      include: { invoice: { select: { status: true } } },
    })
    if (!existing) throw new NotFoundException('Receivable not found')

    if (s(existing.invoice?.status) === '已取消') {
      return this.updateInvalidReceivableRemark(id, existing, dto, actorId)
    }

    let invoiceId = existing.invoiceId
    let contractId = existing.contractId
    let customerId = existing.customerId
    let invoiceDate = existing.invoiceDate
    let paymentDueDate = existing.paymentDueDate
    let invoiceAmount = existing.invoiceAmount

    if (dto.invoiceId !== undefined || dto.invoiceCode !== undefined) {
      const invoice = await this.resolveInvoice(dto)
      invoiceId = invoice.id
      contractId = invoice.contractId
      customerId = invoice.customerId
      if (dto.invoiceDate === undefined) invoiceDate = invoice.invoiceDate
      if (dto.paymentDueDate === undefined) paymentDueDate = invoice.paymentDueDate
      if (dto.invoiceAmount === undefined) invoiceAmount = new Prisma.Decimal(invoice.amount ?? 0)
    }

    const contractOverride = await this.resolveContractOverride(dto)
    if (contractOverride) {
      contractId = contractOverride.id
      if (dto.customerId === undefined) customerId = contractOverride.customerId
    }
    if (dto.customerId !== undefined) customerId = s(dto.customerId) || customerId

    if (dto.invoiceDate !== undefined) {
      invoiceDate = parseDateOnly(dto.invoiceDate, 'invoiceDate')
    }
    if (dto.paymentDueDate !== undefined) {
      paymentDueDate = parseDateOnly(dto.paymentDueDate, 'paymentDueDate')
    }
    if (dto.invoiceAmount !== undefined) {
      invoiceAmount = decimalField(dto.invoiceAmount, 'invoiceAmount')
    }

    const receivedAmount =
      dto.receivedAmount !== undefined
        ? decimalField(dto.receivedAmount, 'receivedAmount')
        : existing.receivedAmount
    const refundedAmount =
      dto.refundedAmount !== undefined
        ? decimalField(dto.refundedAmount, 'refundedAmount')
        : existing.refundedAmount
    const receivableAmount =
      dto.receivableAmount !== undefined
        ? decimalField(dto.receivableAmount, 'receivableAmount')
        : dto.invoiceAmount !== undefined ||
            dto.receivedAmount !== undefined ||
            dto.refundedAmount !== undefined
          ? new Prisma.Decimal(
              Number(invoiceAmount.toString()) -
                Number(receivedAmount.toString()) +
                Number(refundedAmount.toString()),
            )
          : existing.receivableAmount

    let depositRefundId = existing.depositRefundId
    if (dto.depositRefundId !== undefined || dto.depositRefundCode !== undefined) {
      if (
        dto.depositRefundId === null ||
        (dto.depositRefundId !== undefined && !s(dto.depositRefundId) && !s(dto.depositRefundCode))
      ) {
        depositRefundId = null
      } else {
        depositRefundId = await this.resolveDepositRefundId(
          dto.depositRefundId,
          dto.depositRefundCode,
        )
      }
    }

    const receivableCode =
      dto.receivableCode !== undefined
        ? s(dto.receivableCode) || existing.receivableCode
        : existing.receivableCode
    if (!receivableCode) throw new BadRequestException('receivableCode is required')

    try {
      await this.prisma.receivable.update({
        where: { id },
        data: {
          receivableCode,
          invoiceId,
          contractId,
          customerId,
          invoiceDate,
          paymentDueDate,
          invoiceAmount,
          receivedAmount,
          refundedAmount,
          receivableAmount,
          remark: dto.remark !== undefined ? normalizeAutoRemark(dto.remark) : undefined,
          relatedReceiptRef:
            dto.receiptIds === undefined && dto.relatedReceiptRef !== undefined
              ? s(dto.relatedReceiptRef)
              : undefined,
          depositRefundId,
          updatedById: actorId || null,
        },
      })
      await this.syncReceiptIds(id, dto.receiptIds, actorId)
      // 已收 = 发票现金收据 + 定金抵扣
      await syncReceivableReceivedAmount(this.prisma, id)
      return this.findOne(id)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`应收编号「${receivableCode}」已存在`)
      }
      throw e
    }
  }

  async remove(id: string) {
    const existing = await this.prisma.receivable.findUnique({
      where: { id },
      select: {
        id: true,
        customerId: true,
        receivableCode: true,
        _count: {
          select: { receiptAllocations: true, writeoffs: true },
        },
      },
    })
    if (!existing) throw new NotFoundException('Receivable not found')
    await this.access.assertCustomerId(existing.customerId)
    const blocked = blockedDeleteMessage(
      '應收',
      existing.receivableCode,
      countDeleteBlockParts([
        { count: existing._count.receiptAllocations, label: '收款分攤' },
        { count: existing._count.writeoffs, label: '核銷記錄' },
      ]),
    )
    if (blocked) throw new ConflictException(blocked)

    try {
      // 下属收据 receivableId 为 SetNull，可直接删应收
      await this.prisma.receivable.delete({ where: { id } })
      return { success: true }
    } catch (e) {
      rethrowDeleteConstraint(
        e,
        `應收「${existing.receivableCode}」仍有關聯資料，無法刪除`,
        'Receivable not found',
      )
    }
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id))
  }

  /** 批量修改应收字段（仅 SuperAdmin 入口调用；仅提交字段会更新） */
  async batchUpdate(dto: BatchUpdateReceivablesDto, actorId?: string | null) {
    const ids = [...new Set((dto.ids || []).map((id) => s(id)).filter(Boolean))]
    if (!ids.length) {
      throw new BadRequestException('请至少选择一条应收')
    }

    const data: Prisma.ReceivableUncheckedUpdateManyInput = {}
    if (dto.invoiceDate !== undefined) {
      data.invoiceDate = parseDateOnly(dto.invoiceDate, 'invoiceDate')
    }
    if (dto.paymentDueDate !== undefined) {
      data.paymentDueDate = parseDateOnly(dto.paymentDueDate, 'paymentDueDate')
    }
    if (dto.remark !== undefined) data.remark = normalizeAutoRemark(dto.remark)

    const businessKeys = Object.keys(data)
    if (!businessKeys.length) {
      throw new BadRequestException('请至少指定一个要修改的字段')
    }
    if (actorId) data.updatedById = actorId

    const where: Prisma.ReceivableWhereInput = { id: { in: ids } }
    await this.access.constrainReceivables(where)

    const frozenKeys = businessKeys.filter((k) => k !== 'remark' && k !== 'updatedById')
    if (frozenKeys.length) {
      const invalid = await this.prisma.receivable.count({
        where: { AND: [where, { invoice: { status: '已取消' } }] },
      })
      if (invalid > 0) {
        throw new BadRequestException(INVALID_RECEIVABLE_REMARK_ONLY)
      }
    }

    const result = await this.prisma.receivable.updateMany({ where, data })
    return { updated: result.count, requested: ids.length }
  }

  /** 失效应收：冻结金额／日期／关联，仅允许改备注 */
  private async updateInvalidReceivableRemark(
    id: string,
    existing: Prisma.ReceivableGetPayload<{
      include: { invoice: { select: { status: true } } }
    }>,
    dto: UpdateReceivableDto,
    actorId?: string | null,
  ) {
    await this.assertInvalidReceivableFrozenFields(existing, dto)
    await this.prisma.receivable.update({
      where: { id },
      data: {
        ...(dto.remark !== undefined ? { remark: normalizeAutoRemark(dto.remark) } : {}),
        updatedById: actorId || null,
      },
    })
    return this.findOne(id)
  }

  private async assertInvalidReceivableFrozenFields(
    existing: Prisma.ReceivableGetPayload<{
      include: { invoice: { select: { status: true } } }
    }>,
    dto: UpdateReceivableDto,
  ) {
    const fail = () => {
      throw new BadRequestException(INVALID_RECEIVABLE_REMARK_ONLY)
    }
    if (dto.invoiceId !== undefined && s(dto.invoiceId) !== s(existing.invoiceId)) fail()
    if (dto.receivableCode !== undefined && s(dto.receivableCode) && s(dto.receivableCode) !== s(existing.receivableCode)) {
      fail()
    }
    if (dto.contractId !== undefined && s(dto.contractId) !== s(existing.contractId)) fail()
    if (dto.customerId !== undefined && s(dto.customerId) !== s(existing.customerId)) fail()
    if (dto.invoiceDate !== undefined && s(dto.invoiceDate) !== dateOnlyKey(existing.invoiceDate)) {
      fail()
    }
    if (
      dto.paymentDueDate !== undefined &&
      s(dto.paymentDueDate) !== dateOnlyKey(existing.paymentDueDate)
    ) {
      fail()
    }
    if (dto.invoiceAmount !== undefined && !moneyClose(dto.invoiceAmount, existing.invoiceAmount)) {
      fail()
    }
    if (dto.receivedAmount !== undefined && !moneyClose(dto.receivedAmount, existing.receivedAmount)) {
      fail()
    }
    if (dto.refundedAmount !== undefined && !moneyClose(dto.refundedAmount, existing.refundedAmount)) {
      fail()
    }
    if (
      dto.receivableAmount !== undefined &&
      !moneyClose(dto.receivableAmount, existing.receivableAmount)
    ) {
      fail()
    }
    if (
      dto.relatedReceiptRef !== undefined &&
      s(dto.relatedReceiptRef) !== s(existing.relatedReceiptRef)
    ) {
      fail()
    }
    if (dto.depositRefundId !== undefined && s(dto.depositRefundId) !== s(existing.depositRefundId)) {
      fail()
    }
    if (dto.receiptIds !== undefined) {
      const next = [...new Set(dto.receiptIds.map((x) => s(x)).filter(Boolean))].sort()
      const linked = await this.prisma.receipt.findMany({
        where: { receivableId: existing.id },
        select: { id: true },
      })
      const alloc = await this.prisma.receiptAllocation.findMany({
        where: { receivableId: existing.id },
        select: { receiptId: true },
      })
      const prev = [
        ...new Set([...linked.map((r) => r.id), ...alloc.map((a) => a.receiptId)]),
      ].sort()
      if (next.length !== prev.length || next.some((id, i) => id !== prev[i])) fail()
    }
  }

  async importBatch(dto: ImportReceivablesDto, actorId?: string | null) {
    const items = dto.items || []
    let created = 0
    let skipped = 0
    let failed = 0
    const issues: ImportIssue[] = []

    const codeHints = [...new Set(items.map((it) => s(it.receivableCode)).filter(Boolean))]
    const existingCodes = new Set(
      codeHints.length
        ? (
            await this.prisma.receivable.findMany({
              where: { receivableCode: { in: codeHints } },
              select: { receivableCode: true },
            })
          ).map((r) => r.receivableCode.toLowerCase())
        : [],
    )

    const invoiceCodes = [...new Set(items.map((it) => s(it.invoiceCode)).filter(Boolean))]
    const invoiceIdHints = [...new Set(items.map((it) => s(it.invoiceId)).filter(Boolean))]
    const invoices =
      invoiceCodes.length || invoiceIdHints.length
        ? await this.prisma.invoice.findMany({
            where: {
              OR: [
                ...(invoiceCodes.length ? [{ invoiceCode: { in: invoiceCodes } }] : []),
                ...(invoiceIdHints.length ? [{ id: { in: invoiceIdHints } }] : []),
              ],
            },
            select: {
              id: true,
              invoiceCode: true,
              amount: true,
            },
          })
        : []
    const invoiceByCode = new Map(
      invoices
        .filter((inv): inv is typeof inv & { invoiceCode: string } => Boolean(inv.invoiceCode))
        .map((inv) => [inv.invoiceCode.toLowerCase(), inv]),
    )
    const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]))

    const existingAmountRows = await this.prisma.receivable.findMany({
      where: {
        invoiceId: { in: invoices.map((inv) => inv.id) },
      },
      select: {
        invoiceId: true,
        invoiceAmount: true,
        receivedAmount: true,
        receivableAmount: true,
      },
    })
    const existingAmountKeys = new Set(
      existingAmountRows.map((r) =>
        amountDupKey(r.invoiceId, r.invoiceAmount, r.receivedAmount, r.receivableAmount),
      ),
    )

    for (const item of items) {
      const receivableCode = s(item.receivableCode)
      const invoiceCode = s(item.invoiceCode)
      const invoiceIdHint = s(item.invoiceId)
      const keys = {
        應收編號: receivableCode,
        發票編號: invoiceCode || invoiceIdHint,
      }
      try {
        if (!invoiceCode && !invoiceIdHint) {
          failed += 1
          pushImportIssue(issues, 'failed', '缺少所属发票（发票编号）', keys)
          continue
        }

        if (receivableCode && existingCodes.has(receivableCode.toLowerCase())) {
          skipped += 1
          pushImportIssue(issues, 'skipped', `应收编号「${receivableCode}」已存在`, keys)
          continue
        }

        const invoice =
          (invoiceIdHint ? invoiceById.get(invoiceIdHint) : null) ||
          (invoiceCode ? invoiceByCode.get(invoiceCode.toLowerCase()) : null)
        if (!invoice) {
          failed += 1
          pushImportIssue(
            issues,
            'failed',
            invoiceCode
              ? `发票编号「${invoiceCode}」不存在`
              : `发票 ID「${invoiceIdHint}」不存在`,
            keys,
          )
          continue
        }

        const invAmt =
          item.invoiceAmount !== undefined
            ? decimalField(item.invoiceAmount, 'invoiceAmount')
            : new Prisma.Decimal(invoice.amount ?? 0)
        const recvAmt = decimalField(item.receivedAmount, 'receivedAmount')
        const arAmt =
          item.receivableAmount !== undefined
            ? decimalField(item.receivableAmount, 'receivableAmount')
            : new Prisma.Decimal(Number(invAmt.toString()) - Number(recvAmt.toString()))
        const dupKey = amountDupKey(invoice.id, invAmt, recvAmt, arAmt)
        if (existingAmountKeys.has(dupKey)) {
          skipped += 1
          pushImportIssue(
            issues,
            'skipped',
            `发票「${invoice.invoiceCode || invoice.id}」已存在相同金额应收记录`,
            { ...keys, 發票編號: invoice.invoiceCode || invoice.id },
          )
          continue
        }

        const row = await this.create(
          {
            ...item,
            invoiceId: invoice.id,
            invoiceCode: invoice.invoiceCode ?? undefined,
            invoiceAmount: Number(invAmt.toString()),
            receivedAmount: Number(recvAmt.toString()),
            receivableAmount: Number(arAmt.toString()),
          },
          actorId,
        )
        existingCodes.add(row.receivableCode.toLowerCase())
        existingAmountKeys.add(dupKey)
        created += 1
      } catch (e) {
        failed += 1
        const msg = e instanceof Error ? e.message : String(e)
        pushImportIssue(issues, 'failed', msg, keys)
      }
    }

    return { created, skipped, failed, issues }
  }

  private async nextReceivableCode(): Promise<string> {
    return this.numbering.nextCode(NumberingBizKey.receivable, {
      isTaken: async (code) =>
        !!(await this.prisma.receivable.findFirst({
          where: { receivableCode: code },
          select: { id: true },
        })),
    })
  }
}
