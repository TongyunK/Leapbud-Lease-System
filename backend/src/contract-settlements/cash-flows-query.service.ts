import { Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common'
import {
  BookingDepositMovementType,
  CashFlowDirection,
  CashFlowSourceType,
  Prisma,
  ReceiptKind,
} from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { BuildingAccessService } from '../building-access/building-access.service'
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
} from '../common/pagination'
import { actorLabelsOrEmpty, auditActorLabel, auditUserInclude } from '../common/audit'
import { runBatchRemove } from '../common/batch-delete'
import { rethrowDeleteConstraint } from '../common/delete-blocked'
import {
  numberFieldInOrEmpty,
  splitEmptyFilter,
  stringFieldInOrEmpty,
} from '../common/column-filter'
import { pushImportIssue, type ImportIssue } from '../common/import-result'
import { CashFlowsService } from './cash-flows.service'
import { RefundOrdersService } from './refund-orders.service'
import { ContractSettlementsService } from './contract-settlements.service'
import { round2 } from './settlement-code.util'
import { repairReceivableRefundItemReceiptLinks } from '../receipts/receivable-received.sync'

function s(v?: string | null) {
  return (v || '').trim()
}

function parseYmd(v?: string | null): Date | null {
  const raw = s(v)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
  return new Date(`${raw}T00:00:00.000Z`)
}

function dateOnly(d: Date | null | undefined): string {
  if (!d) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function num(v: Prisma.Decimal | number | null | undefined) {
  if (v == null) return 0
  if (typeof v === 'number') return v
  return Number(v.toString())
}

const include = {
  contract: { select: { id: true, contractCode: true } },
  customer: { select: { id: true, customerCode: true, name: true } },
  receipt: { select: { id: true, receiptCode: true, kind: true } },
  refundOrder: { select: { id: true, refundCode: true } },
  ...auditUserInclude,
} satisfies Prisma.CashFlowInclude

@Injectable()
export class CashFlowsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cashFlows: CashFlowsService,
    private readonly refundOrders: RefundOrdersService,
    @Inject(forwardRef(() => ContractSettlementsService))
    private readonly settlements: ContractSettlementsService,
    private readonly access: BuildingAccessService,
  ) {}

  private toDto(row: any) {
    return {
      id: row.id,
      flowCode: row.flowCode,
      direction: row.direction,
      amount: num(row.amount),
      /** 按发票／应收／收据打开时：本单据归属金额；未限定时为 null */
      relatedAmount: null as number | null,
      /** 归属中另收（现金收据）份额 */
      relatedCashAmount: null as number | null,
      /** 归属中定金抵扣份额（入账=apply；出账=退原抵扣） */
      relatedDepositAmount: null as number | null,
      flowDate: dateOnly(row.flowDate),
      paymentMethod: row.paymentMethod ?? '',
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      contractId: row.contractId,
      contractCode: row.contract?.contractCode ?? '',
      customerId: row.customerId,
      customerCode: row.customer?.customerCode ?? '',
      customerName: row.customer?.name ?? '',
      receiptId: row.receiptId,
      receiptCode: row.receipt?.receiptCode ?? '',
      receiptKind: row.receipt?.kind ?? '',
      refundOrderId: row.refundOrderId,
      refundOrderCode: row.refundOrder?.refundCode ?? '',
      receiptCount: row.receiptId ? 1 : 0,
      refundOrderCount: row.refundOrderId ? 1 : 0,
      remark: row.remark ?? '',
      createdBy: auditActorLabel(row.createdByUser),
      updatedBy: auditActorLabel(row.updatedByUser),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /**
   * 收据关联列表：relatedAmount = 本收据份额（入账整笔；出账=挂本收据的退款明细合计）。
   * 前端金额列仍显示流水全额，份额另标；合计按份额。
   */
  private async attachRelatedAmountsForReceipt(
    items: Array<ReturnType<CashFlowsQueryService['toDto']>>,
    receiptIdRaw: string,
  ) {
    const receiptId = (receiptIdRaw || '').trim()
    if (!receiptId) return items
    const refundOrderIds = [
      ...new Set(items.map((i) => i.refundOrderId).filter((id): id is string => !!id)),
    ]
    const refundRelated = new Map<string, number>()
    if (refundOrderIds.length) {
      const matched = await this.prisma.refundItem.findMany({
        where: {
          refundOrderId: { in: refundOrderIds },
          receiptId,
        },
        select: { refundOrderId: true, amount: true },
      })
      for (const it of matched) {
        refundRelated.set(
          it.refundOrderId,
          round2((refundRelated.get(it.refundOrderId) || 0) + num(it.amount)),
        )
      }
    }
    for (const item of items) {
      if (item.receiptId === receiptId) {
        item.relatedAmount = item.amount
      } else if (item.refundOrderId) {
        const related = refundRelated.get(item.refundOrderId)
        item.relatedAmount =
          related != null ? round2(Math.min(related, item.amount)) : item.amount
      } else {
        item.relatedAmount = item.amount
      }
    }
    return items
  }

  /**
   * 发票／应收关联列表：relatedAmount + 另收／定金份额拆分。
   * 入账：现金分摊 → relatedCash；定金 apply → relatedDeposit。
   * 出账：退款明细挂定金收据 → relatedDeposit（原抵扣）；挂另收收据 → relatedCash。
   */
  private async attachRelatedAmounts(
    items: Array<ReturnType<CashFlowsQueryService['toDto']>>,
    opts: { invoiceId?: string; receivableId?: string },
  ) {
    const invoiceId = (opts.invoiceId || '').trim()
    const receivableId = (opts.receivableId || '').trim()
    if (!invoiceId && !receivableId) return items

    const receiptIds = [
      ...new Set(items.map((i) => i.receiptId).filter((id): id is string => !!id)),
    ]
    const refundOrderIds = [
      ...new Set(items.map((i) => i.refundOrderId).filter((id): id is string => !!id)),
    ]

    const bump = (map: Map<string, number>, id: string, amount: number) => {
      map.set(id, round2((map.get(id) || 0) + amount))
    }

    const receiptCash = new Map<string, number>()
    const receiptDeposit = new Map<string, number>()

    // 本票／本应收上的定金收据 id（用于判定退款明细是否「原抵扣」）
    // 含：仍在账的 apply，以及发票退款已冲抵扣后留下的 refund 动账（挂 invoice／应收）
    const depositReceiptIds = new Set<string>()
    const depositMovWhere: Prisma.BookingDepositMovementWhereInput = {
      OR: [
        {
          type: BookingDepositMovementType.apply,
          ...(receivableId ? { receivableId } : { invoiceId }),
        },
        {
          type: BookingDepositMovementType.refund,
          ...(receivableId ? { receivableId } : { invoiceId }),
        },
      ],
    }
    const allDepositMovs = await this.prisma.bookingDepositMovement.findMany({
      where: depositMovWhere,
      select: {
        type: true,
        amount: true,
        bookingDepositReceiptId: true,
        offsetReceiptId: true,
      },
    })
    for (const m of allDepositMovs) {
      if (m.bookingDepositReceiptId) depositReceiptIds.add(m.bookingDepositReceiptId)
      if (m.offsetReceiptId) depositReceiptIds.add(m.offsetReceiptId)
    }

    if (receiptIds.length) {
      const allocWhere: Prisma.ReceiptAllocationWhereInput = {
        receiptId: { in: receiptIds },
      }
      if (receivableId) allocWhere.receivableId = receivableId
      else allocWhere.invoiceId = invoiceId

      const allocations = await this.prisma.receiptAllocation.findMany({
        where: allocWhere,
        select: { receiptId: true, amount: true },
      })
      for (const a of allocations) {
        bump(receiptCash, a.receiptId, num(a.amount))
      }

      for (const m of allDepositMovs) {
        const amt = num(m.amount)
        if (m.bookingDepositReceiptId && receiptIds.includes(m.bookingDepositReceiptId)) {
          bump(receiptDeposit, m.bookingDepositReceiptId, amt)
        }
        if (m.offsetReceiptId && receiptIds.includes(m.offsetReceiptId)) {
          bump(receiptDeposit, m.offsetReceiptId, amt)
        }
      }

      const covered = new Set([...receiptCash.keys(), ...receiptDeposit.keys()])
      const headerMatched = await this.prisma.receipt.findMany({
        where: {
          id: { in: receiptIds.filter((id) => !covered.has(id)) },
          ...(receivableId ? { receivableId } : { invoiceId }),
        },
        select: { id: true, amount: true, kind: true },
      })
      for (const r of headerMatched) {
        if (r.kind === ReceiptKind.booking_deposit || depositReceiptIds.has(r.id)) {
          bump(receiptDeposit, r.id, num(r.amount))
        } else {
          bump(receiptCash, r.id, num(r.amount))
        }
      }
    }

    const refundCash = new Map<string, number>()
    const refundDeposit = new Map<string, number>()
    if (refundOrderIds.length) {
      let invoiceCode = ''
      if (invoiceId) {
        const inv = await this.prisma.invoice.findUnique({
          where: { id: invoiceId },
          select: { invoiceCode: true },
        })
        invoiceCode = (inv?.invoiceCode || '').trim()
      } else if (receivableId) {
        const recv = await this.prisma.receivable.findUnique({
          where: { id: receivableId },
          select: { invoice: { select: { invoiceCode: true } } },
        })
        invoiceCode = (recv?.invoice?.invoiceCode || '').trim()
      }

      // 出账归属只认退款明细上的应收／发票号描述；勿跟收据头（换绑后会误挂新票）
      const itemOr: Prisma.RefundItemWhereInput[] = []
      if (receivableId) {
        itemOr.push({ receivableId })
      } else if (invoiceId) {
        itemOr.push({ receivable: { invoiceId } })
        if (invoiceCode) {
          itemOr.push({ description: { startsWith: invoiceCode } })
        }
      }

      const itemsMatched = await this.prisma.refundItem.findMany({
        where: {
          refundOrderId: { in: refundOrderIds },
          OR: itemOr,
        },
        select: {
          refundOrderId: true,
          amount: true,
          receiptId: true,
          itemType: true,
          description: true,
          receipt: { select: { kind: true } },
        },
      })
      for (const it of itemsMatched) {
        const amt = num(it.amount)
        const rid = (it.receiptId || '').trim()
        const typ = (it.itemType || '').trim()
        // 定金抵扣退回：receiptId 可能已被修挂清空，仍须靠类型／描述／定金收据识别
        const isDeposit =
          typ === 'invoice_deposit_offset' ||
          it.receipt?.kind === ReceiptKind.booking_deposit ||
          /定金抵扣/.test(it.description || '') ||
          (!!rid && depositReceiptIds.has(rid))
        if (isDeposit) bump(refundDeposit, it.refundOrderId, amt)
        else bump(refundCash, it.refundOrderId, amt)
      }
    }

    for (const item of items) {
      let cash = 0
      let deposit = 0
      if (item.receiptId) {
        cash = receiptCash.get(item.receiptId) || 0
        deposit = receiptDeposit.get(item.receiptId) || 0
        if (cash <= 0.009 && deposit <= 0.009) {
          // 未命中分摊／抵扣：按收据类型回退整笔
          if (
            item.receiptKind === ReceiptKind.booking_deposit ||
            depositReceiptIds.has(item.receiptId)
          ) {
            deposit = item.amount
          } else {
            cash = item.amount
          }
        }
      } else if (item.refundOrderId) {
        cash = refundCash.get(item.refundOrderId) || 0
        deposit = refundDeposit.get(item.refundOrderId) || 0
        if (cash <= 0.009 && deposit <= 0.009) {
          cash = item.amount
        }
      } else {
        cash = item.amount
      }

      const total = round2(cash + deposit)
      const capped = round2(Math.min(total > 0.009 ? total : item.amount, item.amount))
      // 若合计被流水全额封顶，按比例压现金／定金
      if (total > item.amount + 0.009 && total > 0.009) {
        const scale = item.amount / total
        cash = round2(cash * scale)
        deposit = round2(Math.max(0, item.amount - cash))
      } else {
        cash = round2(Math.min(cash, item.amount))
        deposit = round2(Math.min(deposit, Math.max(0, item.amount - cash)))
      }

      item.relatedCashAmount = cash
      item.relatedDepositAmount = deposit
      item.relatedAmount = round2(cash + deposit) || capped
    }
    return items
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.CashFlowOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'asc'
    const key = (sortBy || '').trim()
    if (!key) return [{ flowDate: 'desc' }, { createdAt: 'desc' }]
    if (key === 'flowCode') return [{ flowCode: dir }]
    if (key === 'direction') return [{ direction: dir }]
    if (key === 'amount') return [{ amount: dir }]
    if (key === 'flowDate') return [{ flowDate: dir }, { createdAt: dir }]
    if (key === 'sourceType') return [{ sourceType: dir }]
    if (key === 'sourceRef') {
      return [
        { receipt: { receiptCode: dir } },
        { refundOrder: { refundCode: dir } },
      ]
    }
    // 0/1 计数：按关联外键是否为空近似排序
    if (key === 'receiptCount') return [{ receiptId: dir }]
    if (key === 'refundOrderCount') return [{ refundOrderId: dir }]
    if (key === 'contractCode') return [{ contract: { contractCode: dir } }]
    if (key === 'customerName') return [{ customer: { name: dir } }]
    if (key === 'createdBy') {
      return [{ createdByUser: { displayName: dir } }, { createdByUser: { account: dir } }]
    }
    if (key === 'createdAt') return [{ createdAt: dir }]
    return [{ flowDate: 'desc' }, { createdAt: 'desc' }]
  }

  /** 来源编号：收据号或退款单号 */
  private sourceRefWhere(raw?: string[]): Prisma.CashFlowWhereInput | null {
    const { values, includeEmpty } = splitEmptyFilter(raw)
    if (!values.length && !includeEmpty) return null
    const or: Prisma.CashFlowWhereInput[] = []
    if (values.length === 1) {
      or.push(
        { receipt: { receiptCode: values[0] } },
        { refundOrder: { refundCode: values[0] } },
      )
    } else if (values.length > 1) {
      or.push(
        { receipt: { receiptCode: { in: values } } },
        { refundOrder: { refundCode: { in: values } } },
      )
    }
    if (includeEmpty) {
      or.push({ AND: [{ receiptId: null }, { refundOrderId: null }] })
    }
    return or.length === 1 ? or[0]! : { OR: or }
  }

  /** 收据／退款关联计数（0 或 1） */
  private linkCountWhere(
    field: 'receiptId' | 'refundOrderId',
    raw?: string[],
  ): Prisma.CashFlowWhereInput | null {
    const nums = (raw || [])
      .map((v) => Number(v))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .map((n) => Math.floor(n))
    if (!nums.length) return null
    const uniq = [...new Set(nums)]
    const or: Prisma.CashFlowWhereInput[] = []
    for (const n of uniq) {
      if (n === 0) or.push({ [field]: null })
      else if (n >= 1) or.push({ [field]: { not: null } })
    }
    if (!or.length) return null
    return or.length === 1 ? or[0]! : { OR: or }
  }

  async findAll(params: {
    keyword?: string
    contractId?: string
    customerId?: string
    receiptId?: string
    refundOrderId?: string
    invoiceId?: string
    receivableId?: string
    direction?: string
    sourceType?: string
    flowCodes?: string[]
    directions?: string[]
    sourceTypes?: string[]
    sourceRefs?: string[]
    contractCodes?: string[]
    customerNames?: string[]
    amounts?: string[]
    receiptCounts?: string[]
    refundOrderCounts?: string[]
    createdBys?: string[]
    sortBy?: string
    sortDir?: 'asc' | 'desc'
    flowDateFrom?: string
    flowDateTo?: string
    createdAtFrom?: string
    createdAtTo?: string
    page?: number
    pageSize?: number
  }) {
    const page = parsePage(params.page)
    const pageSize = parsePageSize(params.pageSize)
    const { skip, take } = paginateArgs(page, pageSize)
    const and: Prisma.CashFlowWhereInput[] = []
    if (params.contractId?.trim()) and.push({ contractId: params.contractId.trim() })
    if (params.customerId?.trim()) and.push({ customerId: params.customerId.trim() })
    if (params.receiptId?.trim()) {
      const receiptId = params.receiptId.trim()
      // 打开收据流水前：纠正「定金抵扣退款」误挂本另收收据
      const recvIds = new Set<string>()
      const receipt = await this.prisma.receipt.findUnique({
        where: { id: receiptId },
        select: {
          receivableId: true,
          allocations: { select: { receivableId: true } },
        },
      })
      if (receipt?.receivableId) recvIds.add(receipt.receivableId)
      for (const a of receipt?.allocations ?? []) {
        if (a.receivableId) recvIds.add(a.receivableId)
      }
      for (const rid of recvIds) {
        await repairReceivableRefundItemReceiptLinks(this.prisma, rid)
      }
      // 入账：本收据流水；出账：退款明细挂了本收据的退款单流水（发票退款等）
      and.push({
        OR: [
          { receiptId },
          { refundOrder: { items: { some: { receiptId } } } },
        ],
      })
    }
    if (params.refundOrderId?.trim()) and.push({ refundOrderId: params.refundOrderId.trim() })
    if (params.invoiceId?.trim()) {
      const invoiceId = params.invoiceId.trim()
      const inv = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: { invoiceCode: true },
      })
      const invoiceCode = (inv?.invoiceCode || '').trim()
      // 入账：合并收据分摊 + 定金抵扣（apply 中或已退冲后的 refund 动账）；出账勿用分摊误挂
      and.push({
        OR: [
          { receipt: { invoiceId } },
          { receipt: { allocations: { some: { invoiceId } } } },
          {
            receipt: {
              bookingDepositMovements: {
                some: { type: { in: ['apply', 'refund'] }, invoiceId },
              },
            },
          },
          {
            receipt: {
              bookingDepositOffsetOf: {
                some: { type: { in: ['apply', 'refund'] }, invoiceId },
              },
            },
          },
          {
            refundOrder: {
              items: {
                some: {
                  OR: [
                    { receivable: { invoiceId } },
                    // 勿用 receipt.invoiceId：收据头换绑后旧退款会误挂新票
                    ...(invoiceCode
                      ? [{ description: { startsWith: invoiceCode } }]
                      : []),
                  ],
                },
              },
            },
          },
        ],
      })
    }
    if (params.receivableId?.trim()) {
      const receivableId = params.receivableId.trim()
      const recv = await this.prisma.receivable.findUnique({
        where: { id: receivableId },
        select: { invoice: { select: { invoiceCode: true } } },
      })
      const invoiceCode = (recv?.invoice?.invoiceCode || '').trim()
      and.push({
        OR: [
          { receipt: { receivableId } },
          { receipt: { allocations: { some: { receivableId } } } },
          {
            receipt: {
              bookingDepositMovements: {
                some: { type: { in: ['apply', 'refund'] }, receivableId },
              },
            },
          },
          {
            receipt: {
              bookingDepositOffsetOf: {
                some: { type: { in: ['apply', 'refund'] }, receivableId },
              },
            },
          },
          {
            refundOrder: {
              items: {
                some: {
                  OR: [
                    { receivableId },
                    // 勿用 receipt.receivableId：换绑后旧退款会误挂新应收
                    ...(invoiceCode
                      ? [{ description: { startsWith: invoiceCode } }]
                      : []),
                  ],
                },
              },
            },
          },
        ],
      })
    }

    const directions = [
      ...(params.directions || []),
      ...(params.direction?.trim() ? [params.direction.trim()] : []),
    ]
    if (directions.length) {
      const valid = directions.filter((d) =>
        ['in', 'out'].includes(d),
      ) as CashFlowDirection[]
      if (valid.length === 1) and.push({ direction: valid[0] })
      else if (valid.length > 1) and.push({ direction: { in: valid } })
    }

    const sourceTypes = [
      ...(params.sourceTypes || []),
      ...(params.sourceType?.trim() ? [params.sourceType.trim()] : []),
    ]
    if (sourceTypes.length) {
      const valid = sourceTypes.filter((s) =>
        ['receipt', 'refund_order'].includes(s),
      ) as CashFlowSourceType[]
      if (valid.length === 1) and.push({ sourceType: valid[0] })
      else if (valid.length > 1) and.push({ sourceType: { in: valid } })
    }

    const flowCodeClause = stringFieldInOrEmpty('flowCode', params.flowCodes)
    if (flowCodeClause) and.push(flowCodeClause as Prisma.CashFlowWhereInput)

    const amountClause = numberFieldInOrEmpty('amount', params.amounts)
    if (amountClause) and.push(amountClause as Prisma.CashFlowWhereInput)

    const sourceRefClause = this.sourceRefWhere(params.sourceRefs)
    if (sourceRefClause) and.push(sourceRefClause)

    const contractSplit = splitEmptyFilter(params.contractCodes)
    if (contractSplit.values.length || contractSplit.includeEmpty) {
      const or: Prisma.CashFlowWhereInput[] = []
      if (contractSplit.values.length === 1) {
        or.push({ contract: { contractCode: contractSplit.values[0] } })
      } else if (contractSplit.values.length > 1) {
        or.push({ contract: { contractCode: { in: contractSplit.values } } })
      }
      if (contractSplit.includeEmpty) or.push({ contractId: null })
      and.push(or.length === 1 ? or[0]! : { OR: or })
    }

    const customerNameClause = stringFieldInOrEmpty('name', params.customerNames)
    if (customerNameClause) {
      and.push({ customer: customerNameClause as Prisma.CustomerWhereInput })
    }

    const receiptCountClause = this.linkCountWhere('receiptId', params.receiptCounts)
    if (receiptCountClause) and.push(receiptCountClause)
    const refundCountClause = this.linkCountWhere('refundOrderId', params.refundOrderCounts)
    if (refundCountClause) and.push(refundCountClause)

    const createdByClause = actorLabelsOrEmpty('createdBy', params.createdBys)
    if (createdByClause) and.push(createdByClause as Prisma.CashFlowWhereInput)

    const flowDate = dateRangeFilter(params.flowDateFrom, params.flowDateTo)
    if (flowDate) and.push({ flowDate })
    const createdAt = dateRangeFilter(params.createdAtFrom, params.createdAtTo, true)
    if (createdAt) and.push({ createdAt })

    const kw = params.keyword?.trim()
    if (kw) {
      and.push({
        OR: [
          { flowCode: { contains: kw, mode: 'insensitive' } },
          { remark: { contains: kw, mode: 'insensitive' } },
          { contract: { contractCode: { contains: kw, mode: 'insensitive' } } },
          { customer: { name: { contains: kw, mode: 'insensitive' } } },
          { receipt: { receiptCode: { contains: kw, mode: 'insensitive' } } },
          { refundOrder: { refundCode: { contains: kw, mode: 'insensitive' } } },
        ],
      })
    }
    const where: Prisma.CashFlowWhereInput = and.length ? { AND: and } : {}
    await this.access.constrainCashFlows(where)
    const orderBy = this.buildListOrderBy(params.sortBy, params.sortDir)
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.cashFlow.count({ where }),
      this.prisma.cashFlow.findMany({
        where,
        include,
        orderBy,
        skip,
        take,
      }),
    ])
    const invoiceId = params.invoiceId?.trim()
    const receivableId = params.receivableId?.trim()
    const receiptId = params.receiptId?.trim()
    let items = rows.map((r) => this.toDto(r))
    if (invoiceId || receivableId) {
      items = await this.attachRelatedAmounts(items, { invoiceId, receivableId })
    } else if (receiptId) {
      items = await this.attachRelatedAmountsForReceipt(items, receiptId)
    }
    return {
      items,
      total,
      page: pageSize == null ? 1 : page,
      pageSize: pageSize == null ? total : pageSize,
    }
  }

  /** 页头快捷筛选计数：全部 / 入账 / 出账 */
  async countByDirection(): Promise<{ all: number; in: number; out: number }> {
    const where: Prisma.CashFlowWhereInput = {}
    await this.access.constrainCashFlows(where)
    const rows = await this.prisma.cashFlow.groupBy({
      by: ['direction'],
      where,
      _count: { _all: true },
    })
    const counts = { all: 0, in: 0, out: 0 }
    for (const row of rows) {
      const n = Number((row._count as { _all?: number } | undefined)?._all ?? 0)
      counts.all += n
      if (row.direction === CashFlowDirection.in) counts.in += n
      else if (row.direction === CashFlowDirection.out) counts.out += n
    }
    return counts
  }

  async findOne(id: string) {
    const row = await this.prisma.cashFlow.findUnique({
      where: { id },
      include,
    })
    if (!row) throw new NotFoundException(`Cash flow ${id} not found`)
    await this.access.assertCashFlowAccess(row)
    return this.toDto(row)
  }

  /** 删除资金流水；若挂退款单则重算已打／结算已退 */
  async remove(id: string, actor = '') {
    const row = await this.prisma.cashFlow.findUnique({ where: { id } })
    if (!row) throw new NotFoundException(`Cash flow ${id} not found`)
    await this.access.assertCashFlowAccess(row)
    const refundOrderId = row.refundOrderId
    try {
      await this.prisma.cashFlow.delete({ where: { id } })
    } catch (e) {
      rethrowDeleteConstraint(
        e,
        `資金流水「${row.flowCode}」仍有關聯資料，無法刪除`,
      )
    }
    const actorId = actor || null
    if (refundOrderId) {
      await this.refundOrders.syncPaidFromCashFlows(refundOrderId, actorId)
      const ro = await this.prisma.refundOrder.findUnique({
        where: { id: refundOrderId },
        select: { settlementId: true },
      })
      if (ro?.settlementId) {
        await this.settlements.recalcRefundTotals(ro.settlementId, actorId)
      }
    }
    return { success: true }
  }

  async removeMany(ids: string[], actor = '') {
    return runBatchRemove(ids, (id) => this.remove(id, actor))
  }

  /**
   * 批量导入资金流水：按来源类型 + 来源单据编号挂接收据／退款单。
   * 有流水编号且已存在则跳过；收据入账幂等，退款出账每次新建并重算已打。
   */
  async importBatch(
    dto: {
      items?: Array<{
        flowCode?: string
        direction?: string
        amount?: number
        flowDate?: string
        paymentMethod?: string
        sourceType?: string
        sourceRef?: string
        remark?: string
      }>
    },
    actor = '',
  ) {
    const items = dto.items || []
    let created = 0
    let skipped = 0
    let failed = 0
    const issues: ImportIssue[] = []

    const codeHints = [...new Set(items.map((it) => s(it.flowCode)).filter(Boolean))]
    const existingCodes = new Set(
      codeHints.length
        ? (
            await this.prisma.cashFlow.findMany({
              where: { flowCode: { in: codeHints } },
              select: { flowCode: true },
            })
          ).map((r) => r.flowCode.toLowerCase())
        : [],
    )

    for (const item of items) {
      const flowCode = s(item.flowCode)
      const sourceTypeRaw = s(item.sourceType).toLowerCase()
      const sourceRef = s(item.sourceRef)
      const keys = {
        流水編號: flowCode,
        來源類型: sourceTypeRaw,
        來源單據: sourceRef,
      }
      try {
        if (flowCode && existingCodes.has(flowCode.toLowerCase())) {
          skipped += 1
          pushImportIssue(issues, 'skipped', `流水编号「${flowCode}」已存在`, keys)
          continue
        }
        const amount = round2(Math.max(0, Number(item.amount) || 0))
        const flowDate = parseYmd(item.flowDate)
        if (amount <= 0.009 || !flowDate) {
          failed += 1
          pushImportIssue(issues, 'failed', '金额或发生日期无效', keys)
          continue
        }
        if (!sourceRef) {
          failed += 1
          pushImportIssue(issues, 'failed', '缺少来源单据编号', keys)
          continue
        }

        const sourceType =
          sourceTypeRaw === 'receipt' || sourceTypeRaw === '收据'
            ? 'receipt'
            : sourceTypeRaw === 'refund_order' ||
                sourceTypeRaw === 'refund' ||
                sourceTypeRaw === '退款单' ||
                sourceTypeRaw === '退款單'
              ? 'refund_order'
              : ''
        if (!sourceType) {
          failed += 1
          pushImportIssue(issues, 'failed', '来源类型须为 receipt 或 refund_order', keys)
          continue
        }

        if (sourceType === 'receipt') {
          const receipt = await this.prisma.receipt.findFirst({
            where: { receiptCode: sourceRef },
            select: {
              id: true,
              contractId: true,
              customerId: true,
              paymentMethod: true,
            },
          })
          if (!receipt?.customerId) {
            failed += 1
            pushImportIssue(issues, 'failed', `找不到收据「${sourceRef}」`, keys)
            continue
          }
          await this.access.assertReceiptAccess(receipt.id)
          const before = await this.prisma.cashFlow.findFirst({
            where: {
              sourceType: CashFlowSourceType.receipt,
              sourceId: receipt.id,
              direction: CashFlowDirection.in,
            },
            select: { id: true },
          })
          const row = await this.cashFlows.recordReceiptIn({
            receiptId: receipt.id,
            amount,
            flowDate,
            paymentMethod: s(item.paymentMethod) || receipt.paymentMethod || undefined,
            contractId: receipt.contractId,
            customerId: receipt.customerId,
            remark: s(item.remark) || undefined,
            actorId: actor || null,
          })
          if (before) {
            skipped += 1
            pushImportIssue(issues, 'skipped', `收据「${sourceRef}」已有入账流水`, keys)
          } else if (row) {
            if (row.flowCode) existingCodes.add(row.flowCode.toLowerCase())
            created += 1
          } else {
            skipped += 1
          }
          continue
        }

        const refund = await this.prisma.refundOrder.findFirst({
          where: { refundCode: sourceRef },
          select: {
            id: true,
            contractId: true,
            customerId: true,
            settlementId: true,
            paymentMethod: true,
          },
        })
        if (!refund?.customerId) {
          failed += 1
          pushImportIssue(issues, 'failed', `找不到退款单「${sourceRef}」`, keys)
          continue
        }
        await this.access.assertCashFlowAccess({
          contractId: refund.contractId,
          refundOrderId: refund.id,
          customerId: refund.customerId,
        })
        const row = await this.cashFlows.recordRefundOut({
          refundOrderId: refund.id,
          amount,
          flowDate,
          paymentMethod: s(item.paymentMethod) || refund.paymentMethod || undefined,
          contractId: refund.contractId,
          customerId: refund.customerId,
          remark: s(item.remark) || undefined,
          actorId: actor || null,
        })
        await this.refundOrders.syncPaidFromCashFlows(refund.id, actor || null)
        if (refund.settlementId) {
          await this.settlements.recalcRefundTotals(refund.settlementId, actor || null)
        }
        if (row?.flowCode) existingCodes.add(row.flowCode.toLowerCase())
        created += 1
      } catch (e) {
        failed += 1
        const msg = e instanceof Error ? e.message : String(e)
        pushImportIssue(issues, 'failed', msg, keys)
      }
    }

    return { created, skipped, failed, issues }
  }
}
