import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common'
import { NumberingBizKey, Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { BuildingAccessService } from '../building-access/building-access.service'
import { NumberingRulesService } from '../numbering-rules/numbering-rules.service'
import {
  BatchUpdateInvoicesDto,
  CancelInvoiceDto,
  CreateInvoiceDto,
  ImportInvoicesDto,
  InvoiceServiceDetailDto,
  RefundInvoiceDto,
  UpdateInvoiceDto,
} from './dto/invoice.dto'
import { cashFlowCountsForInvoices } from '../common/cash-flow-entity-counts'
import { normalizeAutoRemark } from '../common/auto-remark'
import { invoiceInclude, toInvoiceDto } from './invoice.mapper'
import { InvoiceAutoService } from './invoice-auto.service'
import { RefundOrdersService } from '../contract-settlements/refund-orders.service'
import { BookingDepositService } from '../receipts/booking-deposit.service'
import {
  allocateRefundOrderPayoutToReceivables,
  getInvoiceRefundableSnapshot,
} from '../receipts/receivable-received.sync'
import {
  dateRangeFilter,
  hkDateTimeDayRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
  splitCsv,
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
  dateRangesOverlap,
  invoiceRoomSuffix,
  OCCUPYING_CONTRACT_STATUSES,
} from '../common/room-lease'
import {
  COLLECTION_STATUS_SORT_RANK,
  parseCollectionStatuses,
} from '../common/collection-status'
import { actorLabelsOrEmpty } from '../common/audit'
import {
  numberFieldInOrEmpty,
  splitEmptyFilter,
  stringFieldInOrEmpty,
} from '../common/column-filter'

function s(v?: string | null) {
  return (v ?? '').trim()
}

function pushAndClause(where: Prisma.InvoiceWhereInput, clause: Prisma.InvoiceWhereInput) {
  const and = Array.isArray(where.AND) ? [...where.AND] : where.AND ? [where.AND] : []
  and.push(clause)
  where.AND = and
}

/** 合约类型旧值归一；短租等其它原样返回 */
function normalizeInvoiceTypeStored(v?: string | null) {
  const raw = s(v)
  if (raw === '10, Other charges') return 'Others'
  return raw
}

function parseDateOnly(v: string | null | undefined, field: string): Date | null {
  const raw = s(v)
  if (!raw) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD`)
  }
  return new Date(`${raw}T00:00:00.000Z`)
}

/** 香港时间戳（变更记录） */
function hkStamp(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(now)
}

/** changeLog 管道分隔字段：去掉 |／换行，避免破坏解析 */
function sanitizeChangeLogField(v: string) {
  return s(v).replace(/\|/g, '｜').replace(/\r?\n/g, ' ')
}

/** 短租租赁起止：`YYYY-MM-DD HH:mm`（兼容仅日期，按当日 00:00） */
function parseDateTimeMinute(v: string | null | undefined, field: string): Date | null {
  const raw = s(v)
  if (!raw) return null
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}):(\d{2}))?$/)
  if (!m) {
    throw new BadRequestException(`${field} must be YYYY-MM-DD HH:mm`)
  }
  const hh = m[2] ?? '00'
  const mm = m[3] ?? '00'
  return new Date(`${m[1]}T${hh}:${mm}:00.000Z`)
}

function decimalField(v: number | null | undefined, field: string): Prisma.Decimal {
  const n = Number(v ?? 0)
  if (Number.isNaN(n)) throw new BadRequestException(`${field} must be a number`)
  return new Prisma.Decimal(n)
}

function feeSubtotal(
  quantity: Prisma.Decimal,
  unitAmount: Prisma.Decimal,
  subtotal?: number | null,
): Prisma.Decimal {
  if (subtotal != null && !Number.isNaN(Number(subtotal))) {
    return decimalField(subtotal, 'subtotal')
  }
  return new Prisma.Decimal(Number(quantity.toString()) * Number(unitAmount.toString()))
}

function nullId(v?: string | null): string | null {
  const t = s(v)
  return t || null
}

function dateOnlyKey(d: Date | null | undefined) {
  if (!d) return ''
  return d.toISOString().slice(0, 10)
}

function dateTimeMinuteKey(d: Date | null | undefined) {
  if (!d) return ''
  const iso = d.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

function moneyClose(a: unknown, b: unknown) {
  const na = Number(a?.toString?.() ?? a ?? 0)
  const nb = Number(b?.toString?.() ?? b ?? 0)
  return Math.abs((Number.isFinite(na) ? na : 0) - (Number.isFinite(nb) ? nb : 0)) <= 0.009
}

const CANCELLED_INVOICE_REMARK_ONLY = '已取消的发票仅可修改备注'

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numberingRules: NumberingRulesService,
    private readonly access: BuildingAccessService,
    private readonly invoiceAuto: InvoiceAutoService,
    @Inject(forwardRef(() => RefundOrdersService))
    private readonly refundOrders: RefundOrdersService,
    @Inject(forwardRef(() => BookingDepositService))
    private readonly bookingDeposit: BookingDepositService,
  ) {}

  /** 当前大厦范围内按来源统计（页头芯片；deposit=合约票且类型 Deposit） */
  async countBySource(): Promise<{
    all: number
    contract: number
    short_term: number
    deposit: number
  }> {
    const where: Prisma.InvoiceWhereInput = {}
    await this.access.constrain(where, 'viaRoom')
    const [rows, deposit] = await Promise.all([
      this.prisma.invoice.groupBy({
        by: ['source'],
        where,
        _count: { _all: true },
      }),
      this.prisma.invoice.count({
        where: {
          AND: [where, { source: 'contract', invoiceType: 'Deposit' }],
        },
      }),
    ])
    const counts = { all: 0, contract: 0, short_term: 0, deposit }
    for (const row of rows) {
      const n = row._count._all
      counts.all += n
      const src = String(row.source || '').trim()
      if (src === 'short_term') counts.short_term += n
      else counts.contract += n
    }
    return counts
  }

  async findAll(params: {
    keyword?: string
    contractId?: string
    customerId?: string
    roomId?: string
    invoiceCodes?: string[]
    contractCodes?: string[]
    customerNames?: string[]
    buildingNames?: string[]
    roomNames?: string[]
    invoiceTypes?: string[]
    amounts?: string[]
    status?: string
    salesManagers?: string[]
    sources?: string[]
    source?: string
    /** manual | auto */
    billingKind?: string
    createdBys?: string[]
    /** 快捷筛选：仅按金票（invoiceType=Deposit）；常与 source=contract 叠加 */
    depositOnly?: boolean
    /** 收款状态：pending | partial | settled */
    collectionStatuses?: string[]
    sortBy?: string
    sortDir?: 'asc' | 'desc'
    invoiceDateFrom?: string
    invoiceDateTo?: string
    invoiceDateEmpty?: boolean
    paymentDueDateFrom?: string
    paymentDueDateTo?: string
    paymentDueDateEmpty?: boolean
    createdAtFrom?: string
    createdAtTo?: string
    createdAtEmpty?: boolean
    page?: number
    pageSize?: number
  }): Promise<PaginatedResult<ReturnType<typeof toInvoiceDto>>> {
    const page = parsePage(params.page)
    const pageSize = parsePageSize(params.pageSize)
    const collectionStatuses = parseCollectionStatuses(params.collectionStatuses)
    const where = this.buildListWhere(params)
    await this.access.constrain(where, 'viaRoom')
    const { skip, take } = paginateArgs(page, pageSize)
    const sortByCollection = (params.sortBy || '').trim() === 'collectionStatus'

    if (collectionStatuses.length || sortByCollection) {
      const rows = await this.prisma.invoice.findMany({
        where,
        include: invoiceInclude,
        orderBy: sortByCollection
          ? [{ createdAt: 'desc' }, { invoiceCode: 'asc' }]
          : this.buildListOrderBy(params.sortBy, params.sortDir),
      })
      let items = rows.map((row) => toInvoiceDto(row))
      if (collectionStatuses.length) {
        const allow = new Set(collectionStatuses)
        items = items.filter((r) => allow.has(r.collectionStatus))
      }
      if (sortByCollection) {
        const dir = parseSortDir(params.sortDir) === 'desc' ? -1 : 1
        items = [...items].sort((a, b) => {
          const ra = COLLECTION_STATUS_SORT_RANK[a.collectionStatus] ?? 0
          const rb = COLLECTION_STATUS_SORT_RANK[b.collectionStatus] ?? 0
          if (ra !== rb) return (ra - rb) * dir
          return String(a.invoiceCode || '').localeCompare(String(b.invoiceCode || ''), 'zh-Hant')
        })
      }
      const total = items.length
      const paged =
        skip != null && take != null ? items.slice(skip, skip + take) : items
      const cashFlowCounts = await cashFlowCountsForInvoices(
        this.prisma,
        paged.map((r) => r.id),
      )
      return {
        items: paged.map((row) => ({
          ...row,
          cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
        })),
        total,
        page: pageSize == null ? 1 : page,
        pageSize: pageSize == null ? total : pageSize,
      }
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        include: invoiceInclude,
        orderBy: this.buildListOrderBy(params.sortBy, params.sortDir),
        ...(skip != null ? { skip, take } : {}),
      }),
    ])

    const cashFlowCounts = await cashFlowCountsForInvoices(
      this.prisma,
      rows.map((r) => r.id),
    )
    return {
      items: rows.map((row) => ({
        ...toInvoiceDto(row),
        cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
      })),
      total,
      page: pageSize == null ? 1 : page,
      pageSize: pageSize == null ? total : pageSize,
    }
  }

  private buildListWhere(params: {
    keyword?: string
    contractId?: string
    customerId?: string
    roomId?: string
    invoiceCodes?: string[]
    contractCodes?: string[]
    customerNames?: string[]
    buildingNames?: string[]
    roomNames?: string[]
    invoiceTypes?: string[]
    amounts?: string[]
    status?: string
    salesManagers?: string[]
    sources?: string[]
    source?: string
    billingKind?: string
    createdBys?: string[]
    depositOnly?: boolean
    invoiceDateFrom?: string
    invoiceDateTo?: string
    invoiceDateEmpty?: boolean
    paymentDueDateFrom?: string
    paymentDueDateTo?: string
    paymentDueDateEmpty?: boolean
    createdAtFrom?: string
    createdAtTo?: string
    createdAtEmpty?: boolean
  }): Prisma.InvoiceWhereInput {
    const where: Prisma.InvoiceWhereInput = {}
    if (params.contractId?.trim()) where.contractId = params.contractId.trim()
    if (params.customerId?.trim()) where.customerId = params.customerId.trim()
    if (params.roomId?.trim()) where.roomId = params.roomId.trim()

    const statusClause = stringFieldInOrEmpty(
      'status',
      splitCsv(params.status) ?? (params.status?.trim() ? [params.status.trim()] : undefined),
    )
    if (statusClause) pushAndClause(where, statusClause as Prisma.InvoiceWhereInput)

    const source = s(params.source)
    if (source === 'contract' || source === 'short_term') where.source = source
    const sources = (params.sources || [])
      .map((v) => v.trim())
      .filter((v): v is 'contract' | 'short_term' => v === 'contract' || v === 'short_term')
    if (sources.length) {
      where.source = sources.length === 1 ? sources[0] : { in: sources }
    }

    const billingKindClause = stringFieldInOrEmpty(
      'billingKind',
      splitCsv(params.billingKind) ??
        (params.billingKind?.trim() ? [params.billingKind.trim()] : undefined),
    )
    if (billingKindClause) {
      pushAndClause(where, billingKindClause as Prisma.InvoiceWhereInput)
    }

    const { values: invoiceTypes } = splitEmptyFilter(params.invoiceTypes)
    if (params.depositOnly) {
      // 按金芯片与类型多选叠加：仅保留 Deposit；若多选未含 Deposit 则无结果
      if (invoiceTypes.length && !invoiceTypes.includes('Deposit')) {
        where.id = '__no_match__'
      } else {
        where.invoiceType = 'Deposit'
      }
    } else {
      const invoiceTypeClause = stringFieldInOrEmpty('invoiceType', params.invoiceTypes)
      if (invoiceTypeClause) {
        pushAndClause(where, invoiceTypeClause as Prisma.InvoiceWhereInput)
      }
    }

    const invoiceCodeClause = stringFieldInOrEmpty('invoiceCode', params.invoiceCodes, {
      nullable: true,
    })
    if (invoiceCodeClause) pushAndClause(where, invoiceCodeClause as Prisma.InvoiceWhereInput)

    const { values: contractCodes, includeEmpty: includeEmptyContract } = splitEmptyFilter(
      params.contractCodes,
    )
    if (contractCodes.length || includeEmptyContract) {
      const or: Prisma.InvoiceWhereInput[] = []
      if (contractCodes.length) {
        or.push({ contract: { contractCode: { in: contractCodes } } })
      }
      if (includeEmptyContract) {
        // 短租无合约；合约编号空值 = 无关联合约
        or.push({ contractId: null })
      }
      pushAndClause(where, or.length === 1 ? or[0]! : { OR: or })
    }

    const customerNameClause = stringFieldInOrEmpty('name', params.customerNames)
    if (customerNameClause) {
      pushAndClause(where, { customer: customerNameClause } as Prisma.InvoiceWhereInput)
    }

    const buildingNameClause = stringFieldInOrEmpty('name', params.buildingNames)
    if (buildingNameClause) {
      pushAndClause(where, {
        room: { building: buildingNameClause },
      } as Prisma.InvoiceWhereInput)
    }

    const { values: roomNames, includeEmpty: includeEmptyRoom } = splitEmptyFilter(
      params.roomNames,
    )
    if (roomNames.length || includeEmptyRoom) {
      const or: Prisma.InvoiceWhereInput[] = []
      if (roomNames.length) {
        or.push({ roomNameText: { in: roomNames } })
        or.push({ room: { name: { in: roomNames } } })
        or.push({ room: { roomCode: { in: roomNames } } })
      }
      if (includeEmptyRoom) {
        or.push({ roomNameText: '' })
      }
      pushAndClause(where, or.length === 1 ? or[0]! : { OR: or })
    }

    const amountClause = numberFieldInOrEmpty('amount', params.amounts)
    if (amountClause) pushAndClause(where, amountClause as Prisma.InvoiceWhereInput)

    const salesManagerClause = actorLabelsOrEmpty('salesManager', params.salesManagers)
    if (salesManagerClause) {
      pushAndClause(where, salesManagerClause as Prisma.InvoiceWhereInput)
    }
    const createdByClause = actorLabelsOrEmpty('createdBy', params.createdBys)
    if (createdByClause) pushAndClause(where, createdByClause as Prisma.InvoiceWhereInput)

    const keyword = params.keyword?.trim()
    if (keyword) {
      pushAndClause(where, {
        OR: [
          { invoiceCode: { contains: keyword, mode: 'insensitive' } },
          { invoiceType: { contains: keyword, mode: 'insensitive' } },
          { description: { contains: keyword, mode: 'insensitive' } },
          { status: { contains: keyword, mode: 'insensitive' } },
          { notes: { contains: keyword, mode: 'insensitive' } },
          { remark: { contains: keyword, mode: 'insensitive' } },
          { roomNameText: { contains: keyword, mode: 'insensitive' } },
          { shortTermRentalCode: { contains: keyword, mode: 'insensitive' } },
          { whatsappNumber: { contains: keyword, mode: 'insensitive' } },
          { relatedReceivableRef: { contains: keyword, mode: 'insensitive' } },
          { contract: { contractCode: { contains: keyword, mode: 'insensitive' } } },
          { customer: { name: { contains: keyword, mode: 'insensitive' } } },
          { customer: { customerCode: { contains: keyword, mode: 'insensitive' } } },
          { room: { roomCode: { contains: keyword, mode: 'insensitive' } } },
          { room: { name: { contains: keyword, mode: 'insensitive' } } },
          { room: { building: { name: { contains: keyword, mode: 'insensitive' } } } },
        ],
      })
    }

    if (params.invoiceDateEmpty) {
      pushAndClause(where, { id: '__no_match__' })
    } else {
      const invoiceRange = dateRangeFilter(params.invoiceDateFrom, params.invoiceDateTo)
      if (invoiceRange) where.invoiceDate = invoiceRange
    }
    if (params.paymentDueDateEmpty) {
      pushAndClause(where, { id: '__no_match__' })
    } else {
      const dueRange = dateRangeFilter(params.paymentDueDateFrom, params.paymentDueDateTo)
      if (dueRange) where.paymentDueDate = dueRange
    }
    if (params.createdAtEmpty) {
      pushAndClause(where, { id: '__no_match__' })
    } else {
      const createdRange = hkDateTimeDayRangeFilter(params.createdAtFrom, params.createdAtTo)
      if (createdRange) where.createdAt = createdRange
    }

    return where
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.InvoiceOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'desc'
    const key = (sortBy || '').trim()
    if (key === 'invoiceCode') return [{ invoiceCode: dir }]
    if (key === 'contractCode') return [{ contract: { contractCode: dir } }]
    if (key === 'customerName') return [{ customer: { name: dir } }]
    if (key === 'roomName') return [{ room: { name: dir } }]
    if (key === 'buildingName') return [{ room: { building: { name: dir } } }]
    if (key === 'invoiceType') return [{ invoiceType: dir }, { invoiceCode: 'desc' }]
    if (key === 'source') return [{ source: dir }, { invoiceCode: 'desc' }]
    if (key === 'billingKind') return [{ billingKind: dir }, { invoiceCode: 'desc' }]
    if (key === 'status') return [{ status: dir }, { invoiceCode: 'desc' }]
    if (key === 'amount') return [{ amount: dir }]
    if (key === 'invoiceDate') return [{ invoiceDate: dir }, { invoiceCode: 'desc' }]
    if (key === 'paymentDueDate') return [{ paymentDueDate: dir }, { invoiceCode: 'desc' }]
    if (key === 'salesManager') return [{ salesManagerUser: { account: dir } }]
    if (key === 'receivableCount') return [{ receivables: { _count: dir } }]
    if (key === 'receiptCount') return [{ receiptAllocations: { _count: dir } }]
    if (key === 'serviceDetailCount') return [{ serviceDetails: { _count: dir } }]
    if (key === 'createdAt') return [{ createdAt: dir }]
    if (key === 'updatedAt') return [{ updatedAt: dir }]
    if (key === 'createdBy') return [{ createdByUser: { account: dir } }]
    return [{ createdAt: 'desc' }, { invoiceCode: 'desc' }]
  }

  async findOne(id: string) {
    const row = await this.prisma.invoice.findUnique({
      where: { id },
      include: invoiceInclude,
    })
    if (!row) throw new NotFoundException('Invoice not found')
    await this.access.assertRoomId(row.roomId)
    const cashFlowCounts = await cashFlowCountsForInvoices(this.prisma, [row.id])
    return {
      ...toInvoiceDto(row),
      cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
    }
  }

  private async assertInvoiceAccess(snap: {
    roomId?: string | null
    customerId?: string | null
  }) {
    if (snap.roomId) {
      await this.access.assertRoomId(snap.roomId)
      return
    }
    await this.access.assertCustomerId(snap.customerId)
  }

  /** 发票退款预览：可退净额与建议明细 */
  async getRefundPreview(id: string) {
    const snap = await getInvoiceRefundableSnapshot(this.prisma, id)
    if (!snap) throw new NotFoundException('Invoice not found')
    await this.assertInvoiceAccess(snap)
    return {
      invoiceId: snap.invoiceId,
      invoiceCode: snap.invoiceCode,
      status: snap.status,
      contractId: snap.contractId,
      customerId: snap.customerId,
      roomId: snap.roomId,
      received: snap.received,
      refunded: snap.refunded,
      refundableNet: snap.net,
      items: snap.items,
    }
  }

  /**
   * 取消发票：须填原因；仅当净挂账 Σ(已收−已退) ≈ 0。
   * 有挂账时抛错，引导先退款。
   */
  async cancel(id: string, dto: CancelInvoiceDto, actorId?: string | null) {
    const reason = sanitizeChangeLogField(dto.reason)
    if (!reason) throw new BadRequestException('请填写取消原因')

    const snap = await getInvoiceRefundableSnapshot(this.prisma, id)
    if (!snap) throw new NotFoundException('Invoice not found')
    await this.assertInvoiceAccess(snap)
    if (s(snap.status) === '已取消') {
      throw new BadRequestException('发票已取消')
    }
    if (snap.net > 0.009) {
      throw new BadRequestException(
        `发票仍有收款挂账 ${snap.net.toFixed(2)}，请先退款（出账）至挂账为 0 后再取消`,
      )
    }

    const existing = await this.prisma.invoice.findUnique({
      where: { id },
      select: { changeLog: true },
    })
    const logLine = `#inv|manual_cancel|reason|${hkStamp()}|${reason}`
    const prevLog = (existing?.changeLog || '').trim()
    const nextLog = prevLog ? `${prevLog}\n${logLine}` : logLine

    const row = await this.prisma.invoice.update({
      where: { id },
      data: {
        status: '已取消',
        changeLog: nextLog,
        updatedById: actorId || null,
      },
      include: invoiceInclude,
    })
    const cashFlowCounts = await cashFlowCountsForInvoices(this.prisma, [row.id])
    return {
      ...toInvoiceDto(row),
      cashFlowCount: cashFlowCounts.get(row.id) ?? 0,
    }
  }

  /**
   * 发票退款：生成退款单（可无合约）并默认一次打清，回写应收已退。
   */
  async refund(id: string, dto: RefundInvoiceDto, actorId?: string | null) {
    const snap = await getInvoiceRefundableSnapshot(this.prisma, id)
    if (!snap) throw new NotFoundException('Invoice not found')
    await this.assertInvoiceAccess(snap)
    if (s(snap.status) === '已取消') {
      throw new BadRequestException('已取消的发票不可退款')
    }
    if (snap.net <= 0.009 || !snap.items.length) {
      throw new BadRequestException('该发票无可退挂账')
    }

    const payRaw =
      dto.amount != null && String(dto.amount).trim() !== ''
        ? Number(dto.amount)
        : snap.net
    const pay = Math.round(Math.max(0, Number.isFinite(payRaw) ? payRaw : 0) * 100) / 100
    if (pay <= 0.009) throw new BadRequestException('退款金额须大于 0')
    if (pay > snap.net + 0.009) {
      throw new BadRequestException(`退款金额不可超过可退净额 ${snap.net.toFixed(2)}`)
    }

    const refundDateRaw = s(dto.refundDate)
    if (!refundDateRaw) throw new BadRequestException('请填写打款日期')
    const refundDate = parseDateOnly(refundDateRaw, 'refundDate')
    if (!refundDate) throw new BadRequestException('打款日期格式须为 YYYY-MM-DD')

    // 按可退明细 FIFO 切到本次金额（现金分摊与定金抵扣已拆开，各挂对应收据）
    let left = pay
    const items: Array<{
      itemType: string
      description: string
      amount: number
      receivableId: string
      receiptId: string | null
    }> = []
    for (const it of snap.items) {
      if (left <= 0.009) break
      const slice = Math.round(Math.min(it.amount, left) * 100) / 100
      if (slice <= 0.009) continue
      items.push({
        itemType: (it.itemType || '').trim() || 'invoice_cash',
        description: it.description || snap.invoiceCode,
        amount: slice,
        receivableId: it.receivableId,
        receiptId: it.receiptId,
      })
      left = Math.round((left - slice) * 100) / 100
    }
    if (!items.length) throw new BadRequestException('无法生成退款明细')

    const order = await this.refundOrders.create({
      contractId: snap.contractId,
      customerId: snap.customerId,
      roomId: snap.roomId,
      amount: pay,
      initialPaidAmount: pay,
      refundDate,
      paymentMethod: s(dto.paymentMethod),
      handlerId: actorId || null,
      remark: normalizeAutoRemark(dto.remark) || `发票退款 ${snap.invoiceCode}`,
      items,
      actorId: actorId || null,
    })

    await allocateRefundOrderPayoutToReceivables(this.prisma, {
      contractId: snap.contractId,
      items: order.items || [],
      paidBefore: 0,
      payAmount: pay,
    })
    // 定金抵扣退回：冲 apply + 记已退還（收据详情「已退還」）
    await this.bookingDeposit.syncRefundOrderDepositOffsets(order.id, actorId || null)

    const invoice = await this.findOne(id)
    return {
      refundOrder: {
        id: order.id,
        refundCode: order.refundCode,
        amount: pay,
        status: order.status,
      },
      invoice,
    }
  }

  private async resolveContract(dto: { contractId?: string; contractCode?: string }) {
    const select = {
      id: true,
      customerId: true,
      roomId: true,
      salesManagerId: true,
      roomNameText: true,
      occupancyMode: true,
      partLabel: true,
      room: { select: { roomCode: true, leaseCapability: true } },
    } as const
    const contractId = s(dto.contractId)
    const contractCode = s(dto.contractCode)
    if (contractId) {
      const row = await this.prisma.contract.findUnique({
        where: { id: contractId },
        select,
      })
      if (!row) throw new BadRequestException('Invalid contractId')
      return row
    }
    if (contractCode) {
      const row = await this.prisma.contract.findFirst({
        where: { contractCode },
        select,
      })
      if (!row) throw new BadRequestException(`合约编号「${contractCode}」不存在`)
      return row
    }
    throw new BadRequestException('contractId or contractCode is required')
  }

  private async assertSalesManager(salesManagerId: string | null) {
    if (!salesManagerId) return
    const u = await this.prisma.user.findUnique({
      where: { id: salesManagerId },
      select: { id: true },
    })
    if (!u) throw new BadRequestException('Invalid salesManagerId')
  }

  private async replaceServiceDetails(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    details: InvoiceServiceDetailDto[] | undefined,
    actorId?: string | null,
  ) {
    if (details === undefined) return

    await tx.invoiceServiceDetail.deleteMany({ where: { invoiceId } })
    if (!details.length) return

    const auditId = actorId || null
    for (let i = 0; i < details.length; i++) {
      const d = details[i]
      const description = s(d.description)
      if (!description) {
        throw new BadRequestException('serviceDetails[].description is required')
      }

      const quantity = decimalField(d.quantity, 'serviceDetails[].quantity')
      const unitAmount = decimalField(d.unitAmount, 'serviceDetails[].unitAmount')
      const subtotal = feeSubtotal(quantity, unitAmount, d.subtotal)

      await tx.invoiceServiceDetail.create({
        data: {
          invoiceId,
          description,
          quantity,
          unitAmount,
          subtotal,
          remark: s(d.remark),
          sortOrder: d.sortOrder != null ? Math.floor(Number(d.sortOrder)) : i,
          createdById: auditId,
          updatedById: auditId,
        },
      })
    }
  }

  private normalizeInvoiceSource(raw?: string | null): 'contract' | 'short_term' {
    return s(raw) === 'short_term' ? 'short_term' : 'contract'
  }

  private async assertCustomerExists(customerId: string) {
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, buildingId: true },
    })
    if (!c) throw new BadRequestException('Invalid customerId')
    return c
  }

  /**
   * 短租房间与客户所属大厦必须一致，禁止跨大厦开票。
   * 客户未设所属大厦时放行（兼容旧数据），由 bindCustomerBuildingIfEmpty 在保存时补全。
   */
  private assertCustomerRoomSameBuilding(
    customer: { buildingId: string | null },
    room: { buildingId: string },
  ) {
    const custBid = customer.buildingId?.trim() || ''
    if (!custBid) return
    if (custBid !== room.buildingId) {
      throw new BadRequestException('客戶所屬大廈與房間不一致，不可跨大廈開短租發票')
    }
  }

  /** 旧客户无所属大厦时，按短租房间补全（仅空值写入，不覆盖已有大厦） */
  private async bindCustomerBuildingIfEmpty(
    tx: Prisma.TransactionClient,
    customerId: string,
    buildingId: string,
    actorId: string | null,
  ) {
    const bid = buildingId?.trim()
    if (!bid) return
    await tx.customer.updateMany({
      where: {
        id: customerId,
        OR: [{ buildingId: null }, { buildingId: '' }],
      },
      data: {
        buildingId: bid,
        ...(actorId ? { updatedById: actorId } : {}),
      },
    })
  }

  /** 短租：房间须允许短租，且租期不与占用中合约/其它短租重叠 */
  private async assertShortTermRoomAvailable(opts: {
    roomId: string
    rentalStart: Date
    rentalEnd: Date
    excludeInvoiceId?: string
  }) {
    const room = await this.prisma.room.findUnique({
      where: { id: opts.roomId },
      select: {
        id: true,
        roomCode: true,
        buildingId: true,
        allowShortTerm: true,
        name: true,
        sizeSqft: true,
        leaseCapability: true,
      },
    })
    if (!room) throw new BadRequestException('Invalid roomId')
    if (!room.allowShortTerm) {
      throw new BadRequestException(`房间「${room.roomCode}」未开启允许短租`)
    }
    await this.access.assertRoomId(room.id)

    const occupying = await this.prisma.contract.count({
      where: {
        roomId: room.id,
        status: { in: [...OCCUPYING_CONTRACT_STATUSES] },
      },
    })
    if (occupying > 0) {
      throw new BadRequestException(`房间「${room.roomCode}」已有占用中的合约，无法短租`)
    }

    const others = await this.prisma.invoice.findMany({
      where: {
        roomId: room.id,
        source: 'short_term',
        status: { not: '已取消' },
        rentalStartDate: { not: null },
        rentalEndDate: { not: null },
        ...(opts.excludeInvoiceId ? { id: { not: opts.excludeInvoiceId } } : {}),
      },
      select: {
        invoiceCode: true,
        shortTermRentalCode: true,
        rentalStartDate: true,
        rentalEndDate: true,
      },
    })
    for (const inv of others) {
      if (dateRangesOverlap(opts.rentalStart, opts.rentalEnd, inv.rentalStartDate, inv.rentalEndDate)) {
        const code = inv.shortTermRentalCode || inv.invoiceCode || ''
        throw new BadRequestException(
          code
            ? `该房间短租时段与发票「${code}」重叠`
            : '该房间短租时段与其它短租发票重叠',
        )
      }
    }
    return room
  }

  async create(dto: CreateInvoiceDto, actorId?: string | null) {
    const source = this.normalizeInvoiceSource(dto.source)
    if (source === 'short_term') {
      return this.createShortTerm(dto, actorId)
    }

    const contract = await this.resolveContract(dto)
    const customerId = s(dto.customerId) || contract.customerId
    const roomId = s(dto.roomId) || contract.roomId
    const salesManagerId =
      dto.salesManagerId === undefined
        ? contract.salesManagerId
        : nullId(dto.salesManagerId)
    await this.assertSalesManager(salesManagerId)

    const invoiceCode =
      s(dto.invoiceCode) ||
      (await this.nextInvoiceCode({
        roomCode: contract.room?.roomCode || '',
        leaseCapability: contract.room?.leaseCapability || 'flexible',
        occupancyMode: contract.occupancyMode || 'whole',
        partLabel: contract.partLabel || '',
      }))
    const status = s(dto.status) || '待開票'
    const roomNameText =
      dto.roomNameText !== undefined ? s(dto.roomNameText) : s(contract.roomNameText)

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.invoice.create({
          data: {
            invoiceCode,
            source: 'contract',
            contractId: contract.id,
            customerId,
            roomId,
            invoiceType: normalizeInvoiceTypeStored(dto.invoiceType),
            billingKind: 'manual',
            description: s(dto.description),
            amount: decimalField(dto.amount, 'amount'),
            status,
            invoiceDate: parseDateOnly(dto.invoiceDate, 'invoiceDate'),
            paymentDueDate: parseDateOnly(dto.paymentDueDate, 'paymentDueDate'),
            salesManagerId,
            relatedReceivableRef: s(dto.relatedReceivableRef),
            attachment: s(dto.attachment),
            roomNameText,
            notes: s(dto.notes),
            whatsappNumber: s(dto.whatsappNumber),
            shortTermRentalCode: s(dto.shortTermRentalCode),
            remark: normalizeAutoRemark(dto.remark),
            createdById: actorId || null,
            updatedById: actorId || null,
          },
        })
        await this.replaceServiceDetails(tx, created.id, dto.serviceDetails, actorId)
        return created.id
      })
      // 开票即建应收（幂等）；备注留空，区别于系统自动开票文案
      await this.invoiceAuto.ensureReceivableForInvoice(row, actorId, this.prisma, {
        remark: '',
      })
      const full = await this.prisma.invoice.findUniqueOrThrow({
        where: { id: row },
        include: invoiceInclude,
      })
      return toInvoiceDto(full)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`发票编号「${invoiceCode}」已存在`)
      }
      throw e
    }
  }

  private async createShortTerm(dto: CreateInvoiceDto, actorId?: string | null) {
    const customerId = s(dto.customerId)
    const roomId = s(dto.roomId)
    if (!customerId) throw new BadRequestException('短租发票须选择客户')
    if (!roomId) throw new BadRequestException('短租发票须选择房间')
    const customer = await this.assertCustomerExists(customerId)

    const rentalStart = parseDateTimeMinute(dto.rentalStartDate, 'rentalStartDate')
    const rentalEnd = parseDateTimeMinute(dto.rentalEndDate, 'rentalEndDate')
    if (!rentalStart || !rentalEnd) {
      throw new BadRequestException('短租发票须填写租赁开始与结束时间')
    }
    if (rentalStart > rentalEnd) {
      throw new BadRequestException('租赁开始时间不能晚于结束时间')
    }
    if (!s(dto.invoiceDate)) throw new BadRequestException('发票日期必填')
    if (!s(dto.paymentDueDate)) throw new BadRequestException('收款期限必填')

    const referredByCustomerId = nullId(dto.referredByCustomerId)
    if (referredByCustomerId) await this.assertCustomerExists(referredByCustomerId)

    const room = await this.assertShortTermRoomAvailable({
      roomId,
      rentalStart,
      rentalEnd,
    })
    this.assertCustomerRoomSameBuilding(customer, room)

    const salesManagerId = nullId(dto.salesManagerId) || actorId || null
    await this.assertSalesManager(salesManagerId)

    const invoiceCode =
      s(dto.invoiceCode) ||
      (await this.nextInvoiceCode({
        roomCode: room.roomCode || '',
        leaseCapability: room.leaseCapability || 'flexible',
        occupancyMode: 'whole',
        partLabel: '',
      }))
    const shortTermRentalCode = s(dto.shortTermRentalCode) || invoiceCode
    const status = s(dto.status) || '已開票'
    const roomNameText =
      dto.roomNameText !== undefined
        ? s(dto.roomNameText)
        : [room.roomCode, room.name].filter(Boolean).join(' · ')

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.bindCustomerBuildingIfEmpty(tx, customerId, room.buildingId, actorId || null)
        const created = await tx.invoice.create({
          data: {
            invoiceCode,
            source: 'short_term',
            contractId: null,
            customerId,
            roomId,
            invoiceType: s(dto.invoiceType) || '會議室短租',
            billingKind: 'manual',
            description: s(dto.description) || s(dto.rentalDurationText),
            amount: decimalField(dto.amount, 'amount'),
            status,
            invoiceDate: parseDateOnly(dto.invoiceDate, 'invoiceDate'),
            paymentDueDate: parseDateOnly(dto.paymentDueDate, 'paymentDueDate'),
            salesManagerId,
            relatedReceivableRef: s(dto.relatedReceivableRef),
            attachment: s(dto.attachment),
            roomNameText,
            notes: s(dto.notes),
            whatsappNumber: s(dto.whatsappNumber),
            shortTermRentalCode,
            rentalStartDate: rentalStart,
            rentalEndDate: rentalEnd,
            rentalDurationText: s(dto.rentalDurationText),
            referredByCustomerId,
            remark: normalizeAutoRemark(dto.remark),
            createdById: actorId || null,
            updatedById: actorId || null,
          },
        })
        await this.replaceServiceDetails(tx, created.id, dto.serviceDetails, actorId)
        return created.id
      })
      await this.invoiceAuto.ensureReceivableForInvoice(row, actorId, this.prisma, {
        remark: '',
      })
      const full = await this.prisma.invoice.findUniqueOrThrow({
        where: { id: row },
        include: invoiceInclude,
      })
      return toInvoiceDto(full)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`发票编号「${invoiceCode}」已存在`)
      }
      throw e
    }
  }

  async update(id: string, dto: UpdateInvoiceDto, actorId?: string | null) {
    const existing = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        serviceDetails: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
      },
    })
    if (!existing) throw new NotFoundException('Invoice not found')

    if (s(existing.status) === '已取消') {
      return this.updateCancelledInvoiceRemark(id, existing, dto, actorId)
    }

    const source = this.normalizeInvoiceSource(dto.source ?? existing.source)
    let contractId = existing.contractId
    let customerId = existing.customerId
    let roomId = existing.roomId
    let salesManagerId = existing.salesManagerId
    let roomNameText = existing.roomNameText
    let rentalStartDate = existing.rentalStartDate
    let rentalEndDate = existing.rentalEndDate
    let rentalDurationText = existing.rentalDurationText
    let referredByCustomerId = existing.referredByCustomerId
    let shortTermRentalCode = existing.shortTermRentalCode
    let shortRoomBuildingIdToBind = ''

    if (source === 'short_term') {
      let shortCustomer = await this.assertCustomerExists(customerId)
      if (dto.customerId !== undefined) {
        customerId = s(dto.customerId) || existing.customerId
        shortCustomer = await this.assertCustomerExists(customerId)
      }
      if (dto.roomId !== undefined) {
        roomId = s(dto.roomId) || existing.roomId
      }
      if (dto.rentalStartDate !== undefined) {
        rentalStartDate = parseDateTimeMinute(dto.rentalStartDate, 'rentalStartDate')
      }
      if (dto.rentalEndDate !== undefined) {
        rentalEndDate = parseDateTimeMinute(dto.rentalEndDate, 'rentalEndDate')
      }
      if (!rentalStartDate || !rentalEndDate) {
        throw new BadRequestException('短租发票须填写租赁开始与结束时间')
      }
      if (rentalStartDate > rentalEndDate) {
        throw new BadRequestException('租赁开始时间不能晚于结束时间')
      }
      if (dto.rentalDurationText !== undefined) {
        rentalDurationText = s(dto.rentalDurationText)
      }
      if (dto.referredByCustomerId !== undefined) {
        referredByCustomerId = nullId(dto.referredByCustomerId)
        if (referredByCustomerId) await this.assertCustomerExists(referredByCustomerId)
      }
      if (dto.shortTermRentalCode !== undefined) {
        shortTermRentalCode = s(dto.shortTermRentalCode)
      }
      const nextStatus =
        dto.status !== undefined ? s(dto.status) || existing.status : existing.status
      if (nextStatus !== '已取消') {
        const shortRoom = await this.assertShortTermRoomAvailable({
          roomId,
          rentalStart: rentalStartDate,
          rentalEnd: rentalEndDate,
          excludeInvoiceId: id,
        })
        this.assertCustomerRoomSameBuilding(shortCustomer, shortRoom)
        shortRoomBuildingIdToBind = shortRoom.buildingId
      } else {
        const roomRow = await this.prisma.room.findUnique({
          where: { id: roomId },
          select: { buildingId: true },
        })
        if (roomRow) {
          this.assertCustomerRoomSameBuilding(shortCustomer, roomRow)
          shortRoomBuildingIdToBind = roomRow.buildingId
        }
      }
      contractId = null
    } else if (dto.contractId !== undefined || dto.contractCode !== undefined) {
      const contract = await this.resolveContract(dto)
      contractId = contract.id
      customerId = s(dto.customerId) || contract.customerId
      roomId = s(dto.roomId) || contract.roomId
      if (dto.salesManagerId === undefined) {
        salesManagerId = contract.salesManagerId
      }
      if (dto.roomNameText === undefined) {
        roomNameText = s(contract.roomNameText) || existing.roomNameText
      }
    } else {
      if (dto.customerId !== undefined) customerId = s(dto.customerId) || existing.customerId
      if (dto.roomId !== undefined) roomId = s(dto.roomId) || existing.roomId
    }

    if (dto.salesManagerId !== undefined) {
      salesManagerId = nullId(dto.salesManagerId)
    }
    await this.assertSalesManager(salesManagerId)

    if (dto.roomNameText !== undefined) {
      roomNameText = s(dto.roomNameText)
    }

    const invoiceCode =
      dto.invoiceCode !== undefined ? s(dto.invoiceCode) || existing.invoiceCode : existing.invoiceCode
    if (!invoiceCode) throw new BadRequestException('invoiceCode is required')

    if (dto.invoiceDate !== undefined && !s(dto.invoiceDate)) {
      throw new BadRequestException('发票日期必填')
    }
    if (dto.paymentDueDate !== undefined && !s(dto.paymentDueDate)) {
      throw new BadRequestException('收款期限必填')
    }

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (source === 'short_term' && shortRoomBuildingIdToBind) {
          await this.bindCustomerBuildingIfEmpty(
            tx,
            customerId,
            shortRoomBuildingIdToBind,
            actorId || null,
          )
        }
        await tx.invoice.update({
          where: { id },
          data: {
            invoiceCode,
            source,
            contractId,
            customerId,
            roomId,
            invoiceType:
              dto.invoiceType !== undefined ? normalizeInvoiceTypeStored(dto.invoiceType) : undefined,
            description: dto.description !== undefined ? s(dto.description) : undefined,
            amount: dto.amount !== undefined ? decimalField(dto.amount, 'amount') : undefined,
            status: dto.status !== undefined ? s(dto.status) || '待開票' : undefined,
            invoiceDate:
              dto.invoiceDate !== undefined
                ? parseDateOnly(dto.invoiceDate, 'invoiceDate')
                : undefined,
            paymentDueDate:
              dto.paymentDueDate !== undefined
                ? parseDateOnly(dto.paymentDueDate, 'paymentDueDate')
                : undefined,
            salesManagerId,
            relatedReceivableRef:
              dto.relatedReceivableRef !== undefined ? s(dto.relatedReceivableRef) : undefined,
            attachment: dto.attachment !== undefined ? s(dto.attachment) : undefined,
            roomNameText,
            notes: dto.notes !== undefined ? s(dto.notes) : undefined,
            whatsappNumber: dto.whatsappNumber !== undefined ? s(dto.whatsappNumber) : undefined,
            shortTermRentalCode:
              source === 'short_term'
                ? shortTermRentalCode || invoiceCode
                : dto.shortTermRentalCode !== undefined
                  ? s(dto.shortTermRentalCode)
                  : undefined,
            rentalStartDate: source === 'short_term' ? rentalStartDate : undefined,
            rentalEndDate: source === 'short_term' ? rentalEndDate : undefined,
            rentalDurationText:
              source === 'short_term'
                ? rentalDurationText
                : dto.rentalDurationText !== undefined
                  ? s(dto.rentalDurationText)
                  : undefined,
            referredByCustomerId: source === 'short_term' ? referredByCustomerId : undefined,
            remark: dto.remark !== undefined ? normalizeAutoRemark(dto.remark) : undefined,
            updatedById: actorId || null,
          },
        })
        await this.replaceServiceDetails(tx, id, dto.serviceDetails, actorId)
        return tx.invoice.findUniqueOrThrow({
          where: { id },
          include: invoiceInclude,
        })
      })
      return toInvoiceDto(row)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`发票编号「${invoiceCode}」已存在`)
      }
      throw e
    }
  }

  async remove(id: string) {
    const existing = await this.prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        roomId: true,
        invoiceCode: true,
        _count: { select: { lateFeeInvoices: true } },
        receivables: {
          select: {
            _count: { select: { receiptAllocations: true, writeoffs: true } },
          },
        },
      },
    })
    if (!existing) throw new NotFoundException('Invoice not found')
    await this.access.assertRoomId(existing.roomId)

    const code = String(existing.invoiceCode || '').trim() || existing.id
    const allocationCount = existing.receivables.reduce(
      (n, row) => n + row._count.receiptAllocations,
      0,
    )
    const writeoffCount = existing.receivables.reduce(
      (n, row) => n + row._count.writeoffs,
      0,
    )
    const blocked = blockedDeleteMessage(
      '發票',
      code,
      countDeleteBlockParts([
        { count: existing._count.lateFeeInvoices, label: '逾期手續費發票' },
        { count: allocationCount, label: '收款分攤' },
        { count: writeoffCount, label: '核銷記錄' },
      ]),
    )
    if (blocked) throw new ConflictException(blocked)

    try {
      // Receivable.invoiceId 为 Restrict：须先删下属应收；服务细节 Cascade；收据 invoiceId SetNull
      await this.prisma.$transaction(async (tx) => {
        await tx.receivable.deleteMany({ where: { invoiceId: id } })
        await tx.invoice.delete({ where: { id } })
      })
      return { success: true }
    } catch (e) {
      rethrowDeleteConstraint(
        e,
        `發票「${code}」仍有關聯資料，無法刪除`,
        'Invoice not found',
      )
    }
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id))
  }

  /** 批量修改发票字段（仅 SuperAdmin 入口调用；仅提交字段会更新） */
  async batchUpdate(dto: BatchUpdateInvoicesDto, actorId?: string | null) {
    const ids = [...new Set((dto.ids || []).map((id) => s(id)).filter(Boolean))]
    if (!ids.length) {
      throw new BadRequestException('请至少选择一张发票')
    }

    const data: Prisma.InvoiceUncheckedUpdateManyInput = {}
    if (dto.invoiceType !== undefined) {
      data.invoiceType = normalizeInvoiceTypeStored(dto.invoiceType)
    }
    if (dto.description !== undefined) data.description = s(dto.description)
    if (dto.amount !== undefined) data.amount = decimalField(dto.amount, 'amount')
    if (dto.status !== undefined) data.status = s(dto.status) || '待開票'
    if (dto.invoiceDate !== undefined) {
      data.invoiceDate = parseDateOnly(dto.invoiceDate, 'invoiceDate')
    }
    if (dto.paymentDueDate !== undefined) {
      data.paymentDueDate = parseDateOnly(dto.paymentDueDate, 'paymentDueDate')
    }
    if (dto.remark !== undefined) data.remark = normalizeAutoRemark(dto.remark)

    if (dto.salesManagerId !== undefined) {
      const salesManagerId = nullId(dto.salesManagerId)
      await this.assertSalesManager(salesManagerId)
      data.salesManagerId = salesManagerId
    }

    const businessKeys = Object.keys(data)
    if (!businessKeys.length) {
      throw new BadRequestException('请至少指定一个要修改的字段')
    }
    if (actorId) data.updatedById = actorId

    const where: Prisma.InvoiceWhereInput = { id: { in: ids } }
    await this.access.constrain(where, 'viaRoom')

    const frozenKeys = businessKeys.filter((k) => k !== 'remark' && k !== 'updatedById')
    if (frozenKeys.length) {
      const cancelled = await this.prisma.invoice.count({
        where: { AND: [where, { status: '已取消' }] },
      })
      if (cancelled > 0) {
        throw new BadRequestException(CANCELLED_INVOICE_REMARK_ONLY)
      }
    }

    const result = await this.prisma.invoice.updateMany({ where, data })
    return { updated: result.count, requested: ids.length }
  }

  /** 已取消发票：冻结业务字段，仅允许改备注 */
  private async updateCancelledInvoiceRemark(
    id: string,
    existing: Prisma.InvoiceGetPayload<{
      include: { serviceDetails: true }
    }>,
    dto: UpdateInvoiceDto,
    actorId?: string | null,
  ) {
    this.assertCancelledInvoiceFrozenFields(existing, dto)
    await this.prisma.invoice.update({
      where: { id },
      data: {
        ...(dto.remark !== undefined ? { remark: normalizeAutoRemark(dto.remark) } : {}),
        updatedById: actorId || null,
      },
    })
    return this.findOne(id)
  }

  private assertCancelledInvoiceFrozenFields(
    existing: Prisma.InvoiceGetPayload<{ include: { serviceDetails: true } }>,
    dto: UpdateInvoiceDto,
  ) {
    const fail = () => {
      throw new BadRequestException(CANCELLED_INVOICE_REMARK_ONLY)
    }
    if (
      dto.source !== undefined &&
      this.normalizeInvoiceSource(dto.source) !== this.normalizeInvoiceSource(existing.source)
    ) {
      fail()
    }
    if (dto.contractId !== undefined && s(dto.contractId) !== s(existing.contractId)) fail()
    if (dto.invoiceCode !== undefined && s(dto.invoiceCode) && s(dto.invoiceCode) !== s(existing.invoiceCode)) {
      fail()
    }
    if (dto.customerId !== undefined && s(dto.customerId) !== s(existing.customerId)) fail()
    if (dto.roomId !== undefined && s(dto.roomId) !== s(existing.roomId)) fail()
    if (
      dto.invoiceType !== undefined &&
      normalizeInvoiceTypeStored(dto.invoiceType) !== normalizeInvoiceTypeStored(existing.invoiceType)
    ) {
      fail()
    }
    if (dto.description !== undefined && s(dto.description) !== s(existing.description)) fail()
    if (dto.amount !== undefined && !moneyClose(dto.amount, existing.amount)) fail()
    if (dto.status !== undefined && s(dto.status) && s(dto.status) !== s(existing.status)) fail()
    if (dto.invoiceDate !== undefined && s(dto.invoiceDate) !== dateOnlyKey(existing.invoiceDate)) {
      fail()
    }
    if (
      dto.paymentDueDate !== undefined &&
      s(dto.paymentDueDate) !== dateOnlyKey(existing.paymentDueDate)
    ) {
      fail()
    }
    if (dto.salesManagerId !== undefined && s(dto.salesManagerId) !== s(existing.salesManagerId)) {
      fail()
    }
    if (dto.relatedReceivableRef !== undefined && s(dto.relatedReceivableRef) !== s(existing.relatedReceivableRef)) {
      fail()
    }
    if (dto.attachment !== undefined && s(dto.attachment) !== s(existing.attachment)) fail()
    if (dto.roomNameText !== undefined && s(dto.roomNameText) !== s(existing.roomNameText)) fail()
    if (dto.notes !== undefined && s(dto.notes) !== s(existing.notes)) fail()
    if (dto.whatsappNumber !== undefined && s(dto.whatsappNumber) !== s(existing.whatsappNumber)) {
      fail()
    }
    if (
      dto.shortTermRentalCode !== undefined &&
      s(dto.shortTermRentalCode) !== s(existing.shortTermRentalCode)
    ) {
      fail()
    }
    if (
      dto.rentalStartDate !== undefined &&
      s(dto.rentalStartDate) !== dateTimeMinuteKey(existing.rentalStartDate)
    ) {
      fail()
    }
    if (
      dto.rentalEndDate !== undefined &&
      s(dto.rentalEndDate) !== dateTimeMinuteKey(existing.rentalEndDate)
    ) {
      fail()
    }
    if (
      dto.rentalDurationText !== undefined &&
      s(dto.rentalDurationText) !== s(existing.rentalDurationText)
    ) {
      fail()
    }
    if (
      dto.referredByCustomerId !== undefined &&
      s(dto.referredByCustomerId) !== s(existing.referredByCustomerId)
    ) {
      fail()
    }
    if (dto.serviceDetails !== undefined) {
      const next = dto.serviceDetails
      const prev = existing.serviceDetails
      if (next.length !== prev.length) fail()
      for (let i = 0; i < next.length; i++) {
        const a = next[i]!
        const b = prev[i]!
        if (s(a.description) !== s(b.description)) fail()
        if (!moneyClose(a.quantity, b.quantity)) fail()
        if (!moneyClose(a.unitAmount, b.unitAmount)) fail()
        if (s(a.remark) !== s(b.remark)) fail()
      }
    }
  }

  async importBatch(dto: ImportInvoicesDto, actorId?: string | null) {
    const items = dto.items || []
    let created = 0
    let skipped = 0
    let failed = 0
    const issues: ImportIssue[] = []

    const codeHints = [...new Set(items.map((it) => s(it.invoiceCode)).filter(Boolean))]
    const existingCodes = new Set(
      codeHints.length
        ? (
            await this.prisma.invoice.findMany({
              where: { invoiceCode: { in: codeHints } },
              select: { invoiceCode: true },
            })
          ).flatMap((r) => (r.invoiceCode ? [r.invoiceCode.toLowerCase()] : []))
        : [],
    )

    for (const item of items) {
      const invoiceCode = s(item.invoiceCode)
      const contractCode = s(item.contractCode)
      const keys = {
        發票編號: invoiceCode,
        合約編號: contractCode,
        客戶名稱: '',
        房間名稱: '',
      }
      try {
        if (invoiceCode && existingCodes.has(invoiceCode.toLowerCase())) {
          skipped += 1
          pushImportIssue(issues, 'skipped', `发票编号「${invoiceCode}」已存在`, keys)
          continue
        }
        const row = await this.create(item, actorId)
        if (row.invoiceCode) existingCodes.add(row.invoiceCode.toLowerCase())
        created += 1
      } catch (e) {
        failed += 1
        const msg = e instanceof Error ? e.message : String(e)
        pushImportIssue(issues, 'failed', msg, keys)
      }
    }

    return { created, skipped, failed, issues }
  }

  /**
   * 预览下一个发票编号（不占用序号；保存时仍重新分配）。
   * - contractId：合约票，后缀取合约房间／份位
   * - roomId：短租票，后缀取房间编号（整间）
   */
  async previewInvoiceCode(contractId?: string, roomId?: string) {
    const cid = s(contractId)
    if (cid) {
      const contract = await this.resolveContract({ contractId: cid })
      const code = await this.buildInvoiceCode(
        {
          roomCode: contract.room?.roomCode || '',
          leaseCapability: contract.room?.leaseCapability || 'flexible',
          occupancyMode: contract.occupancyMode || 'whole',
          partLabel: contract.partLabel || '',
        },
        false,
      )
      return { code }
    }
    const rid = s(roomId)
    if (rid) {
      const room = await this.prisma.room.findUnique({
        where: { id: rid },
        select: { id: true, roomCode: true, leaseCapability: true },
      })
      if (!room) throw new NotFoundException('Room not found')
      await this.access.assertRoomId(room.id)
      const code = await this.buildInvoiceCode(
        {
          roomCode: room.roomCode || '',
          leaseCapability: room.leaseCapability || 'flexible',
          occupancyMode: 'whole',
          partLabel: '',
        },
        false,
      )
      return { code }
    }
    const code = await this.buildInvoiceCode(
      { roomCode: '', leaseCapability: 'flexible', occupancyMode: 'whole', partLabel: '' },
      false,
    )
    return { code }
  }

  private async nextInvoiceCode(roomRef: {
    roomCode: string
    leaseCapability: string
    occupancyMode: string
    partLabel: string
  }): Promise<string> {
    return this.buildInvoiceCode(roomRef, true)
  }

  private async buildInvoiceCode(
    roomRef: {
      roomCode: string
      leaseCapability: string
      occupancyMode: string
      partLabel: string
    },
    consume: boolean,
  ): Promise<string> {
    const suffix = invoiceRoomSuffix(roomRef)
    const allocate = consume
      ? this.numberingRules.nextCode.bind(this.numberingRules)
      : this.numberingRules.previewCode.bind(this.numberingRules)
    const auto = await allocate(NumberingBizKey.invoice, {
      isTaken: async (code) => {
        const full = suffix ? `${code}-${suffix}` : code
        if (suffix) {
          return !!(await this.prisma.invoice.findFirst({
            where: { invoiceCode: full },
            select: { id: true },
          }))
        }
        // 尚无房间后缀时：占用检测覆盖裸号及「号-后缀」形式
        return !!(await this.prisma.invoice.findFirst({
          where: {
            OR: [{ invoiceCode: full }, { invoiceCode: { startsWith: `${full}-` } }],
          },
          select: { id: true },
        }))
      },
    })
    return suffix ? `${auto}-${suffix}` : auto
  }
}
