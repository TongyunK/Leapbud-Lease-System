import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  BookingDepositMovementType,
  Prisma,
  ReceiptKind,
  RefundOrderStatus,
} from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import {
  InvoiceAutoService,
  INVOICE_TYPE_CHARGING_PERIOD,
} from '../invoices/invoice-auto.service'
import {
  billingPeriodEndInclusive,
  formatDateYmd,
  listBillingPeriods,
  parsePaymentCycleMonths,
  type BillingPeriod,
} from '../common/billing-period'
import { syncReceivableReceivedAmounts } from '../receipts/receivable-received.sync'
import { BOOKING_DEPOSIT_OFFSET_METHOD } from '../receipts/booking-deposit.constants'
import { ChangePaymentCycleDto } from './dto/change-payment-cycle.dto'

const ALLOWED_STATUS = '租賃中'
const BILLING_KIND_AUTO = 'auto'

const KNOWN_CYCLES = new Set([
  '月繳-1',
  '季繳-3',
  '半年繳-6',
  '年繳-12',
  '1年半-18',
  '2年-24',
])

const LEGACY_CYCLE: Record<string, string> = {
  月繳: '月繳-1',
  季繳: '季繳-3',
  半年繳: '半年繳-6',
  年繳: '年繳-12',
  '1年半': '1年半-18',
  '2年': '2年-24',
}

function s(v?: string | null) {
  return (v ?? '').trim()
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function dec(n: number) {
  return new Prisma.Decimal(round2(n))
}

function coercePaymentCycle(raw?: string | null): string {
  const v = s(raw)
  if (!v) return ''
  if (KNOWN_CYCLES.has(v)) return v
  return LEGACY_CYCLE[v] || v
}

function hkStamp(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

type CashChunk = {
  kind: 'alloc' | 'legacy'
  receiptId: string
  amount: number
  allocId?: string
}

type DepositChunk = {
  kind: 'deposit'
  movementId: string
  bookingDepositReceiptId: string
  amount: number
  movementDate: Date
  remark: string
  createdById: string | null
}

/**
 * 将现金／定金块从尾部收缩，使合计 ≈ net（已收−已退后的可换绑净额）。
 * 收缩下来的 residual 仍挂原取消票，保证收据分摊合计与票面一致；退款单不搬家。
 */
function shrinkChunksToNet(
  cashChunks: CashChunk[],
  depositChunks: DepositChunk[],
  net: number,
): {
  cash: CashChunk[]
  deposit: DepositChunk[]
  residualCash: CashChunk[]
  residualDeposit: DepositChunk[]
  net: number
} {
  const target = round2(Math.max(0, net))
  let gross = round2(
    cashChunks.reduce((s0, c) => s0 + c.amount, 0) +
      depositChunks.reduce((s0, c) => s0 + c.amount, 0),
  )
  let shrink = round2(Math.max(0, gross - target))
  const residualCash: CashChunk[] = []
  const residualDeposit: DepositChunk[] = []
  for (let i = cashChunks.length - 1; i >= 0 && shrink > 0.009; i--) {
    const take = round2(Math.min(cashChunks[i].amount, shrink))
    if (take > 0.009) {
      residualCash.unshift({ ...cashChunks[i], amount: take })
      cashChunks[i].amount = round2(cashChunks[i].amount - take)
      shrink = round2(shrink - take)
    }
  }
  for (let i = depositChunks.length - 1; i >= 0 && shrink > 0.009; i--) {
    const take = round2(Math.min(depositChunks[i].amount, shrink))
    if (take > 0.009) {
      residualDeposit.unshift({ ...depositChunks[i], amount: take })
      depositChunks[i].amount = round2(depositChunks[i].amount - take)
      shrink = round2(shrink - take)
    }
  }
  const cash = cashChunks.filter((c) => c.amount > 0.009)
  const deposit = depositChunks.filter((c) => c.amount > 0.009)
  const nextNet = round2(
    cash.reduce((s0, c) => s0 + c.amount, 0) +
      deposit.reduce((s0, c) => s0 + c.amount, 0),
  )
  return { cash, deposit, residualCash, residualDeposit, net: nextNet }
}

@Injectable()
export class ContractPaymentCycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoiceAuto: InvoiceAutoService,
  ) {}

  async preview(contractId: string, paymentCycleRaw?: string) {
    const prepared = await this.prepare(contractId, paymentCycleRaw)
    return this.toPreviewDto(prepared)
  }

  async conduct(contractId: string, dto: ChangePaymentCycleDto, actorId?: string | null) {
    const prepared = await this.prepare(contractId, dto.paymentCycle)
    if (prepared.fromCycle === prepared.toCycle) {
      throw new BadRequestException('新缴费周期与当前相同')
    }
    if (!prepared.plannedPeriods.length && prepared.latestInvoice) {
      throw new BadRequestException('按新周期无法生成有效缴费期')
    }
    const actor = s(actorId) || null
    const reason = s(dto.reason)
    if (!reason) throw new BadRequestException('请填写变更原因')
    const remark = reason

    if (!prepared.latestInvoice) {
      const updated = await this.prisma.contract.update({
        where: { id: prepared.contract.id },
        data: {
          paymentCycle: prepared.toCycle,
          updatedById: actor,
        },
        select: { id: true, contractCode: true, paymentCycle: true },
      })
      return {
        ...this.toPreviewDto(prepared),
        applied: true,
        contract: updated,
        cancelledInvoiceId: null as string | null,
        newInvoiceIds: [] as string[],
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const oldInv = prepared.latestInvoice!
      const oldRecvIds = oldInv.receivables.map((r) => r.id)

      // 1) 抽离旧票收款分摊／定金抵扣／旧头表挂账（收据本体保留）
      if (oldRecvIds.length) {
        await tx.receiptAllocation.deleteMany({
          where: { receivableId: { in: oldRecvIds } },
        })
      }
      const legacyReceiptIds = oldInv.cashChunks
        .filter((c) => c.kind === 'legacy')
        .map((c) => c.receiptId)
      if (legacyReceiptIds.length) {
        await tx.receipt.updateMany({
          where: { id: { in: legacyReceiptIds } },
          data: {
            receivableId: null,
            invoiceId: null,
            updatedById: actor,
          },
        })
      }
      for (const dep of oldInv.depositChunks) {
        await tx.bookingDepositMovement.update({
          where: { id: dep.movementId },
          data: {
            receivableId: null,
            invoiceId: null,
            remark: s(dep.remark)
              ? `${dep.remark}｜周期变更暂挂`
              : '周期变更暂挂',
            updatedById: actor,
          },
        })
      }
      if (oldRecvIds.length) {
        await syncReceivableReceivedAmounts(tx, oldRecvIds)
      }

      // 2) 取消旧票（缩短／拉长统一：金额变更不改原票）
      const cycleRemark = `繳費周期變更：${prepared.fromCycle} → ${prepared.toCycle}｜${remark}`
      const prevLog = (oldInv.changeLog || '').trim()
      const logLine = `#inv|payment_cycle_change|cancel|${hkStamp()}|${prepared.fromCycle}->${prepared.toCycle}|${remark}`
      const oldRemark = s(
        (
          await tx.invoice.findUnique({
            where: { id: oldInv.id },
            select: { remark: true },
          })
        )?.remark,
      )
      await tx.invoice.update({
        where: { id: oldInv.id },
        data: {
          status: '已取消',
          remark: oldRemark ? `${oldRemark}｜${cycleRemark}` : cycleRemark,
          changeLog: prevLog ? `${prevLog}\n${logLine}` : logLine,
          updatedById: actor,
        },
      })

      // 3) 更新合约周期
      await tx.contract.update({
        where: { id: prepared.contract.id },
        data: {
          paymentCycle: prepared.toCycle,
          updatedById: actor,
        },
      })

      // 4) 按新周期重开（缩短=多期；拉长=一期）；备注写入变更说明
      const newInvoiceIds: string[] = []
      for (const p of prepared.plannedPeriods) {
        const id = await this.invoiceAuto.ensureRentInvoiceForPeriod(
          prepared.contract.id,
          p.start,
          p.end,
          actor,
          tx,
          { remark: cycleRemark },
        )
        if (!id) {
          throw new BadRequestException('重开自动租金发票失败')
        }
        newInvoiceIds.push(id)
      }

      const newInvoices = await tx.invoice.findMany({
        where: { id: { in: newInvoiceIds } },
        select: {
          id: true,
          invoiceCode: true,
          amount: true,
          periodStart: true,
          periodEnd: true,
          receivables: { select: { id: true }, take: 1 },
        },
        orderBy: [{ periodStart: 'asc' }, { createdAt: 'asc' }],
      })

      // 5) 瀑布分摊（收据本体保留；分摊换绑并写 changeLog／备注留痕）
      await this.waterfallAllocate(tx, {
        contractId: prepared.contract.id,
        fromInvoiceId: oldInv.id,
        fromInvoiceCode: oldInv.invoiceCode || oldInv.id,
        cycleRemark,
        cashChunks: oldInv.cashChunks.map((c) => ({ ...c })),
        depositChunks: oldInv.depositChunks.map((c) => ({ ...c })),
        targets: newInvoices.map((inv) => ({
          invoiceId: inv.id,
          invoiceCode: inv.invoiceCode || inv.id,
          receivableId: inv.receivables[0]?.id || '',
          amount: round2(Number(inv.amount.toString())),
        })),
        actorId: actor,
        remark,
      })

      // 已退净额对应的分摊／抵扣留在原取消票，收据合计与退款单审计不搬家
      await this.parkRefundedResidual(tx, {
        contractId: prepared.contract.id,
        oldInvoiceId: oldInv.id,
        oldReceivableId: oldRecvIds[0] || '',
        residualCash: oldInv.residualCashChunks || [],
        residualDeposit: oldInv.residualDepositChunks || [],
        cycleRemark,
        actorId: actor,
      })

      const syncIds = [
        ...oldRecvIds,
        ...newInvoices.flatMap((inv) =>
          inv.receivables.map((r) => r.id).filter(Boolean),
        ),
      ]
      await syncReceivableReceivedAmounts(tx, [...new Set(syncIds.filter(Boolean))])

      const contract = await tx.contract.findUnique({
        where: { id: prepared.contract.id },
        select: { id: true, contractCode: true, paymentCycle: true },
      })

      return {
        cancelledInvoiceId: oldInv.id,
        newInvoiceIds: newInvoices.map((i) => i.id),
        contract,
      }
    })

    const refreshed = await this.prepare(contractId, prepared.toCycle)
    return {
      ...this.toPreviewDto(refreshed),
      applied: true,
      cancelledInvoiceId: result.cancelledInvoiceId,
      newInvoiceIds: result.newInvoiceIds,
      contract: result.contract,
    }
  }

  private async prepare(contractId: string, paymentCycleRaw?: string) {
    const id = s(contractId)
    if (!id) throw new BadRequestException('contractId is required')

    const contract = await this.prisma.contract.findUnique({
      where: { id },
      select: {
        id: true,
        contractCode: true,
        status: true,
        paymentCycle: true,
        monthlyRent: true,
        endDate: true,
      },
    })
    if (!contract) throw new NotFoundException('Contract not found')
    if (s(contract.status) !== ALLOWED_STATUS) {
      throw new BadRequestException('仅「租賃中」的合约可变更缴费周期')
    }

    const fromCycle = coercePaymentCycle(contract.paymentCycle) || s(contract.paymentCycle)
    const hasTargetCycle = paymentCycleRaw !== undefined && s(paymentCycleRaw) !== ''
    const toCycle = hasTargetCycle
      ? coercePaymentCycle(paymentCycleRaw)
      : fromCycle
    if (hasTargetCycle) {
      if (!toCycle || !KNOWN_CYCLES.has(toCycle)) {
        throw new BadRequestException('无效的缴费周期')
      }
    }
    const cycleChanged = hasTargetCycle && toCycle !== fromCycle

    const latest = await this.prisma.invoice.findFirst({
      where: {
        contractId: id,
        billingKind: BILLING_KIND_AUTO,
        invoiceType: INVOICE_TYPE_CHARGING_PERIOD,
        status: { not: '已取消' },
      },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        invoiceCode: true,
        status: true,
        amount: true,
        periodStart: true,
        periodEnd: true,
        changeLog: true,
        lateFeeInvoices: {
          where: { status: { not: '已取消' } },
          select: { id: true, invoiceCode: true },
          take: 5,
        },
        receivables: {
          select: {
            id: true,
            invoiceAmount: true,
            receivedAmount: true,
            refundedAmount: true,
            receivableAmount: true,
            receiptAllocations: {
              where: {
                receipt: {
                  kind: ReceiptKind.invoice,
                  NOT: { paymentMethod: BOOKING_DEPOSIT_OFFSET_METHOD },
                },
              },
              select: {
                id: true,
                receiptId: true,
                amount: true,
              },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            },
            receipts: {
              where: {
                kind: ReceiptKind.invoice,
                NOT: { paymentMethod: BOOKING_DEPOSIT_OFFSET_METHOD },
                allocations: { none: {} },
              },
              select: { id: true, amount: true },
              orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
            },
          },
        },
      },
    })

    const monthly = round2(Number(contract.monthlyRent?.toString() || 0))
    const oldMonths = parsePaymentCycleMonths(fromCycle)
    const newMonths = parsePaymentCycleMonths(toCycle || fromCycle)

    if (!latest) {
      return {
        contract: {
          id: contract.id,
          contractCode: contract.contractCode,
          status: contract.status,
          paymentCycle: fromCycle,
          monthlyRent: monthly,
          endDate: contract.endDate,
        },
        fromCycle,
        toCycle: toCycle || fromCycle,
        oldMonths,
        newMonths,
        direction: this.directionOf(oldMonths, newMonths),
        latestInvoice: null as null,
        plannedPeriods: [] as BillingPeriod[],
        plannedInvoices: [] as Array<{
          periodStart: string
          periodEnd: string
          amount: number
          months: number
        }>,
        deferredInvoices: [] as Array<{
          periodStart: string
          periodEnd: string
          amount: number
          months: number
        }>,
        netReceived: 0,
        waterfallPreview: [] as Array<{
          periodStart: string
          periodEnd: string
          amount: number
          applied: number
          remain: number
        }>,
      }
    }

    if (!latest.periodStart || !latest.periodEnd) {
      throw new BadRequestException('最新自动租金发票缺少缴费起止日，无法变更周期')
    }
    if (!contract.endDate) {
      throw new BadRequestException('合约缺少结束日期')
    }

    if (latest.lateFeeInvoices?.length) {
      const codes = latest.lateFeeInvoices
        .map((x) => x.invoiceCode || x.id)
        .join('、')
      throw new BadRequestException(
        `最新租金发票仍有未取消的逾期手续费发票（${codes}），请先处理后再变更缴费周期`,
      )
    }

    const recvIds = latest.receivables.map((r) => r.id)
    // 未打清的退款单仍会继续动账，禁止变更；已打清／已取消的退款保留在原票审计
    if (recvIds.length) {
      const openRefund = await this.prisma.refundOrder.findFirst({
        where: {
          status: {
            in: [RefundOrderStatus.pending, RefundOrderStatus.partial],
          },
          items: { some: { receivableId: { in: recvIds } } },
        },
        select: { id: true, refundCode: true },
        orderBy: { createdAt: 'desc' },
      })
      if (openRefund) {
        throw new BadRequestException(
          `最新租金发票仍有未打清退款单（${openRefund.refundCode || openRefund.id}），请先打清后再变更缴费周期`,
        )
      }
    }

    const refundedTotal = round2(
      latest.receivables.reduce(
        (sum, r) => sum + Number(r.refundedAmount?.toString() || 0),
        0,
      ),
    )
    const receivedTotal = round2(
      latest.receivables.reduce(
        (sum, r) => sum + Number(r.receivedAmount?.toString() || 0),
        0,
      ),
    )
    /** 可换绑净额 = 已收 − 已退（退款单不搬家） */
    const netHang = round2(Math.max(0, receivedTotal - refundedTotal))

    const cashChunksRaw: CashChunk[] = []
    for (const r of latest.receivables) {
      for (const a of r.receiptAllocations) {
        cashChunksRaw.push({
          kind: 'alloc',
          allocId: a.id,
          receiptId: a.receiptId,
          amount: round2(Number(a.amount.toString())),
        })
      }
      for (const rc of r.receipts) {
        cashChunksRaw.push({
          kind: 'legacy',
          receiptId: rc.id,
          amount: round2(Number(rc.amount.toString())),
        })
      }
    }

    const depositMoves = await this.prisma.bookingDepositMovement.findMany({
      where: {
        receivableId: { in: recvIds },
        type: BookingDepositMovementType.apply,
      },
      select: {
        id: true,
        bookingDepositReceiptId: true,
        amount: true,
        movementDate: true,
        remark: true,
        createdById: true,
      },
      orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
    })
    const depositChunksRaw: DepositChunk[] = depositMoves.map((m) => ({
      kind: 'deposit',
      movementId: m.id,
      bookingDepositReceiptId: m.bookingDepositReceiptId,
      amount: round2(Number(m.amount.toString())),
      movementDate: m.movementDate,
      remark: m.remark || '',
      createdById: m.createdById,
    }))

    const shrunk = shrinkChunksToNet(cashChunksRaw, depositChunksRaw, netHang)
    const cashChunks = shrunk.cash
    const depositChunks = shrunk.deposit
    const residualCashChunks = shrunk.residualCash
    const residualDepositChunks = shrunk.residualDeposit
    const netReceived = shrunk.net
    const refundedParked = round2(
      residualCashChunks.reduce((s0, c) => s0 + c.amount, 0) +
        residualDepositChunks.reduce((s0, c) => s0 + c.amount, 0),
    )

    let plannedPeriods: BillingPeriod[] = []
    let deferredPeriods: BillingPeriod[] = []
    const direction = this.directionOf(oldMonths, newMonths)
    if (cycleChanged) {
      plannedPeriods = this.planPeriods({
        periodStart: latest.periodStart,
        periodEnd: latest.periodEnd,
        contractEnd: contract.endDate,
        oldMonths,
        newMonths,
      })
      if (!plannedPeriods.length) {
        throw new BadRequestException('按新周期无法生成有效缴费期')
      }

      // 拉长时新区间不可与其它未取消自动租金票重叠
      if (newMonths > oldMonths) {
        const newEnd = plannedPeriods[plannedPeriods.length - 1]?.end
        if (newEnd) {
          const overlap = await this.prisma.invoice.findFirst({
            where: {
              contractId: id,
              id: { not: latest.id },
              billingKind: BILLING_KIND_AUTO,
              invoiceType: INVOICE_TYPE_CHARGING_PERIOD,
              status: { not: '已取消' },
              periodStart: { not: null },
              periodEnd: { not: null },
              AND: [
                { periodStart: { lte: newEnd } },
                { periodEnd: { gte: latest.periodStart } },
              ],
            },
            select: { id: true, invoiceCode: true },
          })
          if (overlap) {
            throw new BadRequestException(
              `拉长后的缴费期与既有发票 ${overlap.invoiceCode || overlap.id} 重叠，无法变更`,
            )
          }
        }
      }

      // 缩短：已收挂满／挂不满第一张后，后续期次先不开，交日任务
      if (direction === 'shorten') {
        const amountEach = round2(monthly * newMonths)
        const sliced = this.sliceShortenOpenNow(
          plannedPeriods,
          amountEach,
          netReceived,
        )
        plannedPeriods = sliced.openNow
        deferredPeriods = sliced.deferred
      }
    }

    const plannedInvoices = plannedPeriods.map((p) => ({
      periodStart: formatDateYmd(p.start),
      periodEnd: formatDateYmd(p.end),
      amount: round2(monthly * newMonths),
      months: newMonths,
    }))
    const deferredInvoices = deferredPeriods.map((p) => ({
      periodStart: formatDateYmd(p.start),
      periodEnd: formatDateYmd(p.end),
      amount: round2(monthly * newMonths),
      months: newMonths,
    }))

    const waterfallPreview = cycleChanged
      ? this.buildWaterfallPreview(plannedInvoices, netReceived)
      : []

    return {
      contract: {
        id: contract.id,
        contractCode: contract.contractCode,
        status: contract.status,
        paymentCycle: fromCycle,
        monthlyRent: monthly,
        endDate: contract.endDate,
      },
      fromCycle,
      toCycle: toCycle || fromCycle,
      oldMonths,
      newMonths,
      direction,
      latestInvoice: {
        id: latest.id,
        invoiceCode: latest.invoiceCode || '',
        status: latest.status,
        amount: round2(Number(latest.amount.toString())),
        periodStart: formatDateYmd(latest.periodStart),
        periodEnd: formatDateYmd(latest.periodEnd),
        receivedAmount: netReceived,
        openAmount: round2(
          Math.max(0, Number(latest.amount.toString()) - netReceived),
        ),
        changeLog: latest.changeLog || '',
        receivables: latest.receivables,
        cashChunks,
        depositChunks,
        residualCashChunks,
        residualDepositChunks,
        refundedParked,
      },
      plannedPeriods,
      plannedInvoices,
      deferredInvoices,
      netReceived,
      refundedTotal,
      waterfallPreview,
    }
  }

  private planPeriods(input: {
    periodStart: Date
    periodEnd: Date
    contractEnd: Date
    oldMonths: number
    newMonths: number
  }): BillingPeriod[] {
    const { periodStart, periodEnd, contractEnd, oldMonths, newMonths } = input
    if (newMonths < oldMonths) {
      return listBillingPeriods(periodStart, periodEnd, newMonths)
    }
    // 拉长或同月数：自起日按新周期开一期（可越过原止日，截到合约结束）
    const rawEnd = billingPeriodEndInclusive(periodStart, newMonths)
    const end =
      rawEnd.getTime() > contractEnd.getTime() ? contractEnd : rawEnd
    if (end.getTime() < periodStart.getTime()) return []
    return [{ start: periodStart, end }]
  }

  private directionOf(oldMonths: number, newMonths: number) {
    if (newMonths < oldMonths) return 'shorten' as const
    if (newMonths > oldMonths) return 'lengthen' as const
    return 'same' as const
  }

  /**
   * 缩短时按已收瀑布决定本次开哪些期：
   * - 至少开第 1 期（替换被取消的原票当前窗口）
   * - 已收挂满当前期后若还有余额，再开下一期以挂账
   * - 已收在第 1 期内（含已收 0／未收满）时，后续期次 deferred，交日任务
   */
  private sliceShortenOpenNow(
    periods: BillingPeriod[],
    amountEach: number,
    netReceived: number,
  ): { openNow: BillingPeriod[]; deferred: BillingPeriod[] } {
    if (!periods.length) return { openNow: [], deferred: [] }
    const unit = round2(Math.max(0, amountEach))
    let left = round2(Math.max(0, netReceived))
    const openNow: BillingPeriod[] = []
    for (let i = 0; i < periods.length; i++) {
      openNow.push(periods[i])
      left = round2(Math.max(0, left - unit))
      if (left <= 0.009) {
        return { openNow, deferred: periods.slice(i + 1) }
      }
    }
    return { openNow, deferred: [] }
  }

  private buildWaterfallPreview(
    planned: Array<{ periodStart: string; periodEnd: string; amount: number }>,
    netReceived: number,
  ) {
    let left = round2(netReceived)
    return planned.map((p) => {
      const applied = round2(Math.min(left, p.amount))
      left = round2(Math.max(0, left - applied))
      return {
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        amount: p.amount,
        applied,
        remain: round2(Math.max(0, p.amount - applied)),
      }
    })
  }

  private toPreviewDto(
    prepared: Awaited<ReturnType<ContractPaymentCycleService['prepare']>>,
  ) {
    return {
      contract: {
        id: prepared.contract.id,
        contractCode: prepared.contract.contractCode,
        status: prepared.contract.status,
        paymentCycle: prepared.fromCycle,
        monthlyRent: prepared.contract.monthlyRent,
        endDate: prepared.contract.endDate
          ? formatDateYmd(prepared.contract.endDate)
          : '',
      },
      fromCycle: prepared.fromCycle,
      toCycle: prepared.toCycle,
      direction: prepared.direction,
      oldMonths: prepared.oldMonths,
      newMonths: prepared.newMonths,
      latestInvoice: prepared.latestInvoice
        ? {
            id: prepared.latestInvoice.id,
            invoiceCode: prepared.latestInvoice.invoiceCode,
            status: prepared.latestInvoice.status,
            amount: prepared.latestInvoice.amount,
            periodStart: prepared.latestInvoice.periodStart,
            periodEnd: prepared.latestInvoice.periodEnd,
            receivedAmount: prepared.latestInvoice.receivedAmount,
            openAmount: prepared.latestInvoice.openAmount,
          }
        : null,
      plannedInvoices: prepared.plannedInvoices,
      deferredInvoices: prepared.deferredInvoices || [],
      netReceived: prepared.netReceived,
      waterfall: prepared.waterfallPreview,
    }
  }

  /** 已退对应的收款块留在原取消票，避免收据分摊合计缺口；退款单仍指向原应收 */
  private async parkRefundedResidual(
    tx: Prisma.TransactionClient,
    input: {
      contractId: string
      oldInvoiceId: string
      oldReceivableId: string
      residualCash: CashChunk[]
      residualDeposit: DepositChunk[]
      cycleRemark: string
      actorId: string | null
    },
  ) {
    if (!input.oldReceivableId) return
    const parkRemark = `${input.cycleRemark}｜已退部分留原票`
    let sortCounter = 8000
    for (const chunk of input.residualCash) {
      if (chunk.amount <= 0.009 || !chunk.receiptId) continue
      const existing = await tx.receiptAllocation.findUnique({
        where: {
          receiptId_receivableId: {
            receiptId: chunk.receiptId,
            receivableId: input.oldReceivableId,
          },
        },
        select: { id: true, amount: true },
      })
      if (existing) {
        await tx.receiptAllocation.update({
          where: { id: existing.id },
          data: {
            amount: dec(round2(Number(existing.amount.toString()) + chunk.amount)),
            invoiceId: input.oldInvoiceId,
            remark: parkRemark,
            updatedById: input.actorId,
          },
        })
      } else {
        await tx.receiptAllocation.create({
          data: {
            receiptId: chunk.receiptId,
            receivableId: input.oldReceivableId,
            invoiceId: input.oldInvoiceId,
            amount: dec(chunk.amount),
            sortOrder: sortCounter++,
            remark: parkRemark,
            createdById: input.actorId,
            updatedById: input.actorId,
          },
        })
      }
    }

    for (const chunk of input.residualDeposit) {
      if (chunk.amount <= 0.009) continue
      const mov = await tx.bookingDepositMovement.findUnique({
        where: { id: chunk.movementId },
        select: { id: true, receivableId: true },
      })
      if (mov && !mov.receivableId) {
        await tx.bookingDepositMovement.update({
          where: { id: chunk.movementId },
          data: {
            amount: dec(chunk.amount),
            receivableId: input.oldReceivableId,
            invoiceId: input.oldInvoiceId,
            remark: s(chunk.remark) ? `${chunk.remark}｜${parkRemark}` : parkRemark,
            updatedById: input.actorId,
          },
        })
        continue
      }
      await tx.bookingDepositMovement.create({
        data: {
          bookingDepositReceiptId: chunk.bookingDepositReceiptId,
          contractId: input.contractId,
          type: BookingDepositMovementType.apply,
          amount: dec(chunk.amount),
          movementDate: chunk.movementDate,
          receivableId: input.oldReceivableId,
          invoiceId: input.oldInvoiceId,
          remark: parkRemark,
          createdById: chunk.createdById || input.actorId,
          updatedById: input.actorId,
        },
      })
    }
  }

  private async waterfallAllocate(
    tx: Prisma.TransactionClient,
    input: {
      contractId: string
      fromInvoiceId: string
      fromInvoiceCode: string
      cycleRemark: string
      cashChunks: CashChunk[]
      depositChunks: DepositChunk[]
      targets: Array<{
        invoiceId: string
        invoiceCode: string
        receivableId: string
        amount: number
      }>
      actorId: string | null
      remark: string
    },
  ) {
    const cashQueue = input.cashChunks
      .filter((c) => c.amount > 0.009 && c.receiptId)
      .map((c) => ({ ...c }))
    const depQueue = input.depositChunks
      .filter((c) => c.amount > 0.009)
      .map((c) => ({ ...c, remaining: c.amount, used: false }))

    let sortCounter = 0
    const touchedReceiptIds = new Set<string>()
    /** 现金收据：换绑明细（新票编号 → 金额） */
    const cashRebind = new Map<string, Array<{ invoiceCode: string; amount: number }>>()
    /** 定金收据：换绑明细 */
    const depositRebind = new Map<
      string,
      Array<{ invoiceCode: string; amount: number }>
    >()

    const pushRebind = (
      map: Map<string, Array<{ invoiceCode: string; amount: number }>>,
      receiptId: string,
      invoiceCode: string,
      amount: number,
    ) => {
      const list = map.get(receiptId) || []
      const hit = list.find((x) => x.invoiceCode === invoiceCode)
      if (hit) hit.amount = round2(hit.amount + amount)
      else list.push({ invoiceCode, amount: round2(amount) })
      map.set(receiptId, list)
    }

    for (const target of input.targets) {
      if (!target.receivableId) {
        throw new BadRequestException('新开发票缺少应收，无法分摊收款')
      }
      let need = round2(target.amount)

      // 现金分摊
      while (need > 0.009 && cashQueue.length) {
        const chunk = cashQueue[0]
        const take = round2(Math.min(need, chunk.amount))
        if (take <= 0.009) {
          cashQueue.shift()
          continue
        }
        const existing = await tx.receiptAllocation.findUnique({
          where: {
            receiptId_receivableId: {
              receiptId: chunk.receiptId,
              receivableId: target.receivableId,
            },
          },
          select: { id: true, amount: true },
        })
        if (existing) {
          await tx.receiptAllocation.update({
            where: { id: existing.id },
            data: {
              amount: dec(round2(Number(existing.amount.toString()) + take)),
              invoiceId: target.invoiceId,
              remark: input.cycleRemark,
              updatedById: input.actorId,
            },
          })
        } else {
          await tx.receiptAllocation.create({
            data: {
              receiptId: chunk.receiptId,
              receivableId: target.receivableId,
              invoiceId: target.invoiceId,
              amount: dec(take),
              sortOrder: sortCounter++,
              remark: input.cycleRemark,
              createdById: input.actorId,
              updatedById: input.actorId,
            },
          })
        }
        touchedReceiptIds.add(chunk.receiptId)
        pushRebind(cashRebind, chunk.receiptId, target.invoiceCode, take)
        chunk.amount = round2(chunk.amount - take)
        need = round2(need - take)
        if (chunk.amount <= 0.009) cashQueue.shift()
      }

      // 定金抵扣
      while (need > 0.009 && depQueue.length) {
        const chunk = depQueue[0]
        const take = round2(Math.min(need, chunk.remaining))
        if (take <= 0.009) {
          depQueue.shift()
          continue
        }
        if (!chunk.used) {
          await tx.bookingDepositMovement.update({
            where: { id: chunk.movementId },
            data: {
              amount: dec(take),
              receivableId: target.receivableId,
              invoiceId: target.invoiceId,
              remark: s(chunk.remark)
                ? `${chunk.remark}｜${input.cycleRemark}`
                : input.cycleRemark,
              updatedById: input.actorId,
            },
          })
          chunk.used = true
        } else {
          await tx.bookingDepositMovement.create({
            data: {
              bookingDepositReceiptId: chunk.bookingDepositReceiptId,
              contractId: input.contractId,
              type: BookingDepositMovementType.apply,
              amount: dec(take),
              movementDate: chunk.movementDate,
              receivableId: target.receivableId,
              invoiceId: target.invoiceId,
              remark: input.cycleRemark,
              createdById: chunk.createdById || input.actorId,
              updatedById: input.actorId,
            },
          })
        }
        pushRebind(
          depositRebind,
          chunk.bookingDepositReceiptId,
          target.invoiceCode,
          take,
        )
        chunk.remaining = round2(chunk.remaining - take)
        need = round2(need - take)
        if (chunk.remaining <= 0.009) depQueue.shift()
      }
    }

    // 若仍有超额现金／定金：挂到最后一张新票（允许已收 > 票面）
    const last = input.targets[input.targets.length - 1]
    if (last?.receivableId) {
      while (cashQueue.length) {
        const chunk = cashQueue.shift()!
        if (chunk.amount <= 0.009) continue
        const existing = await tx.receiptAllocation.findUnique({
          where: {
            receiptId_receivableId: {
              receiptId: chunk.receiptId,
              receivableId: last.receivableId,
            },
          },
          select: { id: true, amount: true },
        })
        if (existing) {
          await tx.receiptAllocation.update({
            where: { id: existing.id },
            data: {
              amount: dec(round2(Number(existing.amount.toString()) + chunk.amount)),
              invoiceId: last.invoiceId,
              remark: input.cycleRemark,
              updatedById: input.actorId,
            },
          })
        } else {
          await tx.receiptAllocation.create({
            data: {
              receiptId: chunk.receiptId,
              receivableId: last.receivableId,
              invoiceId: last.invoiceId,
              amount: dec(chunk.amount),
              sortOrder: sortCounter++,
              remark: input.cycleRemark,
              createdById: input.actorId,
              updatedById: input.actorId,
            },
          })
        }
        touchedReceiptIds.add(chunk.receiptId)
        pushRebind(cashRebind, chunk.receiptId, last.invoiceCode, chunk.amount)
      }
      while (depQueue.length) {
        const chunk = depQueue.shift()!
        if (chunk.remaining <= 0.009) continue
        if (!chunk.used) {
          await tx.bookingDepositMovement.update({
            where: { id: chunk.movementId },
            data: {
              amount: dec(chunk.remaining),
              receivableId: last.receivableId,
              invoiceId: last.invoiceId,
              remark: s(chunk.remark)
                ? `${chunk.remark}｜${input.cycleRemark}`
                : input.cycleRemark,
              updatedById: input.actorId,
            },
          })
        } else {
          await tx.bookingDepositMovement.create({
            data: {
              bookingDepositReceiptId: chunk.bookingDepositReceiptId,
              contractId: input.contractId,
              type: BookingDepositMovementType.apply,
              amount: dec(chunk.remaining),
              movementDate: chunk.movementDate,
              receivableId: last.receivableId,
              invoiceId: last.invoiceId,
              remark: input.cycleRemark,
              createdById: chunk.createdById || input.actorId,
              updatedById: input.actorId,
            },
          })
        }
        pushRebind(
          depositRebind,
          chunk.bookingDepositReceiptId,
          last.invoiceCode,
          chunk.remaining,
        )
      }
    }

    // 收据头表指向首张新票／应收，并写备注＋changeLog 留痕
    if (touchedReceiptIds.size && input.targets[0]?.receivableId) {
      const primary = input.targets[0]
      for (const receiptId of touchedReceiptIds) {
        const parts = (cashRebind.get(receiptId) || [])
          .map((x) => `${x.invoiceCode}:${x.amount.toFixed(2)}`)
          .join(',')
        const logLine = `#rcp|payment_cycle_rebind|${hkStamp()}|${input.fromInvoiceCode}->${parts || primary.invoiceCode}|${input.remark}`
        const row = await tx.receipt.findUnique({
          where: { id: receiptId },
          select: { remark: true, changeLog: true },
        })
        if (!row) continue
        const nextRemark = s(row.remark)
          ? `${s(row.remark)}｜${input.cycleRemark}`
          : input.cycleRemark
        const prevLog = (row.changeLog || '').trim()
        await tx.receipt.update({
          where: { id: receiptId },
          data: {
            invoiceId: primary.invoiceId,
            receivableId: primary.receivableId,
            remark: nextRemark,
            changeLog: prevLog ? `${prevLog}\n${logLine}` : logLine,
            updatedById: input.actorId,
          },
        })
      }
    }

    // 定金收据同样留痕（抵扣换绑）
    for (const [depositReceiptId, parts] of depositRebind) {
      const detail = parts
        .map((x) => `${x.invoiceCode}:${x.amount.toFixed(2)}`)
        .join(',')
      const logLine = `#rcp|payment_cycle_deposit_rebind|${hkStamp()}|${input.fromInvoiceCode}->${detail}|${input.remark}`
      const row = await tx.receipt.findUnique({
        where: { id: depositReceiptId },
        select: { remark: true, changeLog: true },
      })
      if (!row) continue
      const nextRemark = s(row.remark)
        ? `${s(row.remark)}｜${input.cycleRemark}`
        : input.cycleRemark
      const prevLog = (row.changeLog || '').trim()
      await tx.receipt.update({
        where: { id: depositReceiptId },
        data: {
          remark: nextRemark,
          changeLog: prevLog ? `${prevLog}\n${logLine}` : logLine,
          updatedById: input.actorId,
        },
      })
    }
  }
}
