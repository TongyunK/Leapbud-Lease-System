import {
  BookingDepositMovementType,
  Prisma,
  ReceiptKind,
  type PrismaClient,
} from '@prisma/client'
import {
  isRoomDepositInvoiceType,
  syncRoomDepositTransferAfterSourceCollection,
} from '../contracts/contract-room-deposit'
import { recalcSettlementCollectForReceivable } from '../contract-settlements/settlement-collect.sync'
import { BOOKING_DEPOSIT_OFFSET_METHOD } from './booking-deposit.constants'

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function dec(n: number) {
  return new Prisma.Decimal(round2(n))
}

type DbClient = Prisma.TransactionClient | PrismaClient

/**
 * 应收金额口径：
 * - 已收 receivedAmount：历史累计实收
 *   = 全部发票现金收据分摊／旧头表挂账 + 定金抵扣 apply
 * - 已退 refundedAmount：本字段累加，同步时不覆盖（退款／实退按金等写入）
 * - 未收 receivableAmount = max(0, 开票 − 已收 + 已退)
 */
export async function syncReceivableReceivedAmount(
  db: DbClient,
  receivableId: string,
) {
  const id = (receivableId || '').trim()
  if (!id) return

  const recv = await db.receivable.findUnique({
    where: { id },
    select: {
      id: true,
      contractId: true,
      invoiceAmount: true,
      refundedAmount: true,
      invoice: { select: { invoiceType: true, description: true } },
    },
  })
  if (!recv) return

  const cashReceiptFilter = {
    NOT: { paymentMethod: BOOKING_DEPOSIT_OFFSET_METHOD },
  } as const

  const [allocations, legacyLinked, applies] = await Promise.all([
    db.receiptAllocation.findMany({
      where: {
        receivableId: id,
        receipt: {
          kind: ReceiptKind.invoice,
          ...cashReceiptFilter,
        },
      },
      select: {
        amount: true,
        receipt: { select: { receiptCode: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    db.receipt.findMany({
      where: {
        receivableId: id,
        kind: ReceiptKind.invoice,
        ...cashReceiptFilter,
        allocations: { none: {} },
      },
      select: { amount: true, receiptCode: true },
      orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
    }),
    db.bookingDepositMovement.findMany({
      where: {
        receivableId: id,
        type: BookingDepositMovementType.apply,
      },
      select: {
        amount: true,
        bookingDepositReceipt: { select: { receiptCode: true } },
      },
      orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ])

  const cashFromAlloc = allocations.reduce((sum: number, a) => {
    const n = Number(a.amount.toString())
    return sum + (Number.isFinite(n) ? n : 0)
  }, 0)
  const cashFromLegacy = legacyLinked.reduce((sum: number, r) => {
    const n = Number(r.amount.toString())
    return sum + (Number.isFinite(n) ? n : 0)
  }, 0)
  const cashReceived = round2(cashFromAlloc + cashFromLegacy)
  const depositApplied = applies.reduce((sum: number, m) => {
    const n = Number(m.amount.toString())
    return sum + (Number.isFinite(n) ? n : 0)
  }, 0)
  const received = round2(cashReceived + depositApplied)
  const refunded = round2(Number(recv.refundedAmount?.toString() ?? 0))
  const invoiceAmt = Number(recv.invoiceAmount.toString())
  const outstanding = Math.max(
    0,
    (Number.isFinite(invoiceAmt) ? invoiceAmt : 0) - received + refunded,
  )

  const refParts: string[] = [
    ...allocations
      .map((a) => a.receipt?.receiptCode)
      .filter((c): c is string => !!c?.trim()),
    ...legacyLinked.map((r) => r.receiptCode).filter(Boolean),
    ...applies
      .map((m) => m.bookingDepositReceipt?.receiptCode)
      .filter((c): c is string => !!c?.trim()),
  ]
  const seen = new Set<string>()
  const relatedReceiptRef = refParts
    .filter((c) => {
      if (seen.has(c)) return false
      seen.add(c)
      return true
    })
    .join(',')

  await db.receivable.update({
    where: { id },
    data: {
      receivedAmount: dec(received),
      receivableAmount: dec(outstanding),
      relatedReceiptRef,
    },
  })

  await recalcSettlementCollectForReceivable(db, id)

  // 续约后旧约补收按金：同步迁出台账，使新约退租「已收按金」跟上
  if (
    recv.contractId &&
    (isRoomDepositInvoiceType(recv.invoice?.invoiceType) ||
      isRoomDepositInvoiceType(recv.invoice?.description))
  ) {
    await syncRoomDepositTransferAfterSourceCollection(db, recv.contractId)
  }
}

/** 累加已退金额并重算未收（不覆盖已有已退之外的部分） */
export async function incrementReceivableRefundedAmount(
  db: DbClient,
  receivableId: string,
  amount: number,
) {
  const id = (receivableId || '').trim()
  const add = round2(Math.max(0, Number(amount) || 0))
  if (!id || add <= 0.009) return

  const recv = await db.receivable.findUnique({
    where: { id },
    select: {
      invoiceAmount: true,
      receivedAmount: true,
      refundedAmount: true,
    },
  })
  if (!recv) return

  const received = round2(Number(recv.receivedAmount.toString()))
  const refunded = round2(Number(recv.refundedAmount.toString()) + add)
  const invoiceAmt = round2(Number(recv.invoiceAmount.toString()))
  const outstanding = Math.max(0, invoiceAmt - received + refunded)

  await db.receivable.update({
    where: { id },
    data: {
      refundedAmount: dec(refunded),
      receivableAmount: dec(outstanding),
    },
  })

  await recalcSettlementCollectForReceivable(db, id)
}

/** 同步多张应收的已收（去重） */
export async function syncReceivableReceivedAmounts(
  db: DbClient,
  receivableIds: Array<string | null | undefined>,
) {
  const seen = new Set<string>()
  for (const raw of receivableIds) {
    const id = (raw || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    await syncReceivableReceivedAmount(db, id)
  }
}

function isDepositInvoiceType(v?: string | null) {
  return isRoomDepositInvoiceType(v)
}

/**
 * 取消合约结算「定金抵扣」：抵扣动账仍留在已收，另累加已退（记退／没收均清掉应退容量）。
 * @param amountLimit 若传入，则最多记退该金额（FIFO 按 apply 动账）；缺省为全部抵扣额。
 */
export async function incrementRefundedForDepositApplies(
  db: DbClient,
  receivableIds: Array<string | null | undefined>,
  amountLimit?: number,
) {
  const ids = [
    ...new Set(
      receivableIds.map((x) => (x || '').trim()).filter(Boolean),
    ),
  ]
  if (!ids.length) return

  let budget =
    amountLimit == null || !Number.isFinite(amountLimit)
      ? Number.POSITIVE_INFINITY
      : Math.max(0, round2(amountLimit))
  if (budget <= 0.009) return

  const applies = await db.bookingDepositMovement.findMany({
    where: {
      receivableId: { in: ids },
      type: BookingDepositMovementType.apply,
    },
    select: { receivableId: true, amount: true },
    orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
  })
  for (const m of applies) {
    if (budget <= 0.009) break
    const rid = (m.receivableId || '').trim()
    if (!rid) continue
    const amt = Number(m.amount.toString())
    if (!Number.isFinite(amt) || amt <= 0.009) continue
    const recv = await db.receivable.findUnique({
      where: { id: rid },
      select: { receivedAmount: true, refundedAmount: true },
    })
    if (!recv) continue
    const capacity = round2(
      Math.max(
        0,
        Number(recv.receivedAmount.toString()) - Number(recv.refundedAmount.toString()),
      ),
    )
    const slice = round2(Math.min(amt, capacity, budget))
    if (slice <= 0.009) continue
    await incrementReceivableRefundedAmount(db, rid, slice)
    budget = round2(Math.max(0, budget - slice))
  }
}

/**
 * 退租／按金退还实退：按 FIFO 把实退金额摊到合约下按金应收的「已退」
 * （容量 = 已收 − 已退，避免重复办理超记）
 */
async function allocateRoomDepositRefundOnContract(
  db: DbClient,
  contractId: string,
  refundAmount: number,
) {
  const cid = (contractId || '').trim()
  let remaining = round2(Math.max(0, Number(refundAmount) || 0))
  if (!cid || remaining <= 0.009) return 0

  const rows = await db.receivable.findMany({
    where: {
      contractId: cid,
      invoice: { status: { not: '已取消' } },
    },
    select: {
      id: true,
      receivedAmount: true,
      refundedAmount: true,
      invoice: { select: { invoiceType: true, description: true } },
    },
    orderBy: { createdAt: 'asc' },
  })

  for (const r of rows) {
    if (remaining <= 0.009) break
    if (
      !isDepositInvoiceType(r.invoice?.invoiceType) &&
      !isDepositInvoiceType(r.invoice?.description)
    ) {
      continue
    }
    const received = round2(Number(r.receivedAmount.toString()))
    const refunded = round2(Number(r.refundedAmount.toString()))
    const capacity = round2(Math.max(0, received - refunded))
    if (capacity <= 0.009) continue
    const slice = round2(Math.min(capacity, remaining))
    await incrementReceivableRefundedAmount(db, r.id, slice)
    remaining = round2(remaining - slice)
  }
  return remaining
}

export async function allocateRoomDepositRefundToReceivables(
  db: DbClient,
  contractId: string,
  refundAmount: number,
) {
  const cid = (contractId || '').trim()
  let remaining = round2(Math.max(0, Number(refundAmount) || 0))
  if (!cid || remaining <= 0.009) return

  remaining = await allocateRoomDepositRefundOnContract(db, cid, remaining)

  // 续约新约无按金票：实退超额部分摊到迁出源约按金应收
  if (remaining > 0.009) {
    const sources = await db.contractDepositTransfer.findMany({
      where: { toContractId: cid },
      select: { fromContractId: true },
      orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }],
    })
    const seen = new Set<string>()
    for (const t of sources) {
      if (remaining <= 0.009) break
      const fromId = (t.fromContractId || '').trim()
      if (!fromId || seen.has(fromId)) continue
      seen.add(fromId)
      remaining = await allocateRoomDepositRefundOnContract(db, fromId, remaining)
    }
  }
}

function refundItemLeadingCode(description?: string | null): string {
  const raw = (description || '').trim()
  if (!raw || raw === '需退') return ''
  const noDue = raw.replace(/\s*需退\s*$/u, '').trim()
  return (noDue.split(/\s+/)[0] || '').trim()
}

/** 按发票编号 FIFO 把退款记入该发票下属应收「已退」（容量=已收−已退） */
export async function allocateInvoiceCashRefundByCode(
  db: DbClient,
  contractId: string,
  invoiceCode: string,
  refundAmount: number,
) {
  const cid = (contractId || '').trim()
  const code = (invoiceCode || '').trim()
  let remaining = round2(Math.max(0, Number(refundAmount) || 0))
  if (!cid || !code || remaining <= 0.009) return

  const invoice = await db.invoice.findFirst({
    where: { contractId: cid, invoiceCode: code },
    select: {
      receivables: {
        select: {
          id: true,
          receivedAmount: true,
          refundedAmount: true,
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!invoice?.receivables?.length) return

  for (const r of invoice.receivables) {
    if (remaining <= 0.009) break
    const received = round2(Number(r.receivedAmount.toString()))
    const refunded = round2(Number(r.refundedAmount.toString()))
    const capacity = round2(Math.max(0, received - refunded))
    if (capacity <= 0.009) continue
    const slice = round2(Math.min(capacity, remaining))
    await incrementReceivableRefundedAmount(db, r.id, slice)
    remaining = round2(remaining - slice)
  }
}

type RefundOrderItemLike = {
  itemType?: string | null
  description?: string | null
  amount?: Prisma.Decimal | number | null
  receivableId?: string | null
  sortOrder?: number | null
}

/**
 * 本次打款按明细 FIFO 落在 booking_deposit 上的金额（定金退还份额）。
 * paidBefore／payAmount 语义同 allocateRefundOrderPayoutToReceivables。
 */
export function bookingDepositShareOfRefundPay(
  items: RefundOrderItemLike[],
  paidBefore: number,
  payAmount: number,
): number {
  const pay = round2(Math.max(0, Number(payAmount) || 0))
  if (pay <= 0.009) return 0

  const sorted = [...(items || [])].sort(
    (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0),
  )

  let paidLeft = round2(Math.max(0, Number(paidBefore) || 0))
  const remainingRows: Array<{ itemType: string; due: number }> = []
  for (const it of sorted) {
    const full = round2(Number(it.amount?.toString?.() ?? it.amount ?? 0))
    if (full <= 0.009) continue
    const covered = round2(Math.min(full, paidLeft))
    paidLeft = round2(Math.max(0, paidLeft - covered))
    const due = round2(Math.max(0, full - covered))
    if (due <= 0.009) continue
    remainingRows.push({
      itemType: (it.itemType || '').trim() || 'other',
      due,
    })
  }

  let left = pay
  let booking = 0
  for (const row of remainingRows) {
    if (left <= 0.009) break
    const slice = round2(Math.min(row.due, left))
    if (slice <= 0.009) continue
    left = round2(Math.max(0, left - slice))
    if (row.itemType === 'booking_deposit') {
      booking = round2(booking + slice)
    }
  }
  return booking
}

/** 发票可退净挂账（已收 − 已退）与退款明细建议 */
export type InvoiceRefundableItem = {
  receivableId: string
  amount: number
  receiptId: string | null
  description: string
  /** invoice_cash=另收；invoice_deposit_offset=定金抵扣退回；other=其它仍回写应收已退 */
  itemType: string
}

export type InvoiceRefundableSnapshot = {
  invoiceId: string
  invoiceCode: string
  status: string
  contractId: string | null
  customerId: string
  roomId: string | null
  received: number
  refunded: number
  /** Σ max(0, 已收 − 已退) */
  net: number
  items: InvoiceRefundableItem[]
}

type ReceiptCap = { receiptId: string; left: number }

/**
 * 纠正「定金抵扣退款」误挂到另收收据：按现金分摊额度 FIFO 占满后，
 * 超额退款明细改挂定金收据（整笔可改挂则改；跨界则拆成两条）。
 */
export async function repairReceivableRefundItemReceiptLinks(
  db: DbClient,
  receivableId: string,
) {
  const id = (receivableId || '').trim()
  if (!id) return

  const [allocations, depositMovs, legacyReceipts, items] = await Promise.all([
    db.receiptAllocation.findMany({
      where: { receivableId: id, receipt: { kind: ReceiptKind.invoice } },
      select: { receiptId: true, amount: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    // apply＝抵扣中；refund＝发票退款已冲抵扣后的定金退回（仍应用来挂回定金收据）
    db.bookingDepositMovement.findMany({
      where: {
        receivableId: id,
        type: {
          in: [BookingDepositMovementType.apply, BookingDepositMovementType.refund],
        },
      },
      select: { bookingDepositReceiptId: true, amount: true, type: true },
      orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
    }),
    db.receipt.findMany({
      where: { receivableId: id, kind: ReceiptKind.invoice },
      select: { id: true, amount: true },
      orderBy: { createdAt: 'asc' },
    }),
    db.refundItem.findMany({
      where: {
        receivableId: id,
        refundOrder: { status: { not: 'cancelled' } },
      },
      select: {
        id: true,
        amount: true,
        receiptId: true,
        refundOrderId: true,
        sortOrder: true,
        itemType: true,
        description: true,
        remark: true,
      },
      orderBy: [{ createdAt: 'asc' }, { sortOrder: 'asc' }],
    }),
  ])

  if (!items.length) return

  const cashCaps: ReceiptCap[] = []
  const seenCash = new Set<string>()
  for (const a of allocations) {
    const rid = (a.receiptId || '').trim()
    if (!rid) continue
    cashCaps.push({ receiptId: rid, left: round2(Number(a.amount.toString())) })
    seenCash.add(rid)
  }
  if (!cashCaps.length) {
    for (const r of legacyReceipts) {
      const rid = (r.id || '').trim()
      if (!rid || seenCash.has(rid)) continue
      cashCaps.push({ receiptId: rid, left: round2(Number(r.amount.toString())) })
      seenCash.add(rid)
    }
  }

  const depCaps: ReceiptCap[] = []
  const seenDep = new Set<string>()
  for (const m of depositMovs) {
    const rid = (m.bookingDepositReceiptId || '').trim()
    if (!rid || seenDep.has(rid)) {
      if (rid) {
        const hit = depCaps.find((c) => c.receiptId === rid)
        if (hit) hit.left = round2(hit.left + Number(m.amount.toString()))
      }
      continue
    }
    depCaps.push({
      receiptId: rid,
      left: round2(Number(m.amount.toString())),
    })
    seenDep.add(rid)
  }

  if (!cashCaps.length && !depCaps.length) return

  const isDepositOffsetItem = (it: {
    itemType?: string | null
    description?: string | null
  }) => {
    const typ = (it.itemType || '').trim()
    if (typ === 'invoice_deposit_offset') return true
    return /定金抵扣/.test(it.description || '')
  }

  const takeFromCaps = (
    caps: ReceiptCap[],
    want: number,
  ): { receiptId: string; take: number } | null => {
    const need = round2(Math.max(0, want))
    if (need <= 0.009) return null
    for (const c of caps) {
      if (c.left <= 0.009) continue
      const take = round2(Math.min(c.left, need))
      if (take <= 0.009) continue
      c.left = round2(c.left - take)
      return { receiptId: c.receiptId, take }
    }
    return null
  }

  for (const it of items) {
    let left = round2(Number(it.amount.toString()))
    if (left <= 0.009) continue

    const depositOnly = isDepositOffsetItem(it)
    const slices: Array<{ receiptId: string | null; amount: number }> = []
    while (left > 0.009) {
      // 定金抵扣行优先挂定金收据，避免被现金额度「吃掉」或修成 receiptId=null
      if (depositOnly) {
        const fromDepFirst = takeFromCaps(depCaps, left)
        if (fromDepFirst) {
          slices.push({ receiptId: fromDepFirst.receiptId, amount: fromDepFirst.take })
          left = round2(left - fromDepFirst.take)
          continue
        }
        const fallbackDep = depCaps[0]?.receiptId || (it.receiptId || '').trim() || null
        slices.push({ receiptId: fallbackDep, amount: left })
        left = 0
        continue
      }
      const fromCash = takeFromCaps(cashCaps, left)
      if (fromCash) {
        slices.push({ receiptId: fromCash.receiptId, amount: fromCash.take })
        left = round2(left - fromCash.take)
        continue
      }
      const fromDep = takeFromCaps(depCaps, left)
      if (fromDep) {
        slices.push({ receiptId: fromDep.receiptId, amount: fromDep.take })
        left = round2(left - fromDep.take)
        continue
      }
      // 额度用尽：剩余保持原挂（或清空收据，避免继续虚挂另收）
      slices.push({ receiptId: null, amount: left })
      left = 0
    }

    const nextType = depositOnly
      ? 'invoice_deposit_offset'
      : (it.itemType || '').trim() || 'invoice_cash'

    if (slices.length === 1) {
      const nextId = slices[0]!.receiptId
      if ((it.receiptId || null) !== nextId || (it.itemType || '') !== nextType) {
        await db.refundItem.update({
          where: { id: it.id },
          data: { receiptId: nextId, itemType: nextType },
        })
      }
      continue
    }

    // 跨现金／定金：拆成多条（保留首条 id，其余新建）
    const first = slices[0]!
    await db.refundItem.update({
      where: { id: it.id },
      data: {
        amount: dec(first.amount),
        receiptId: first.receiptId,
        itemType: nextType,
      },
    })
    let sort = (it.sortOrder ?? 0) + 1
    for (const sl of slices.slice(1)) {
      await db.refundItem.create({
        data: {
          refundOrderId: it.refundOrderId,
          itemType: nextType,
          description: it.description || '',
          amount: dec(sl.amount),
          receivableId: id,
          receiptId: sl.receiptId,
          sortOrder: sort++,
          remark: it.remark || '',
        },
      })
    }
  }
}

export async function getInvoiceRefundableSnapshot(
  db: DbClient,
  invoiceId: string,
): Promise<InvoiceRefundableSnapshot | null> {
  const id = (invoiceId || '').trim()
  if (!id) return null
  const invHead = await db.invoice.findUnique({
    where: { id },
    select: { id: true, receivables: { select: { id: true } } },
  })
  if (!invHead) return null

  // 先纠正历史误挂，再算可退（避免定金退款继续算在另收收据上）
  for (const r of invHead.receivables) {
    await repairReceivableRefundItemReceiptLinks(db, r.id)
  }

  const inv = await db.invoice.findUnique({
    where: { id },
    select: {
      id: true,
      invoiceCode: true,
      status: true,
      contractId: true,
      customerId: true,
      roomId: true,
      receivables: {
        select: {
          id: true,
          receivedAmount: true,
          refundedAmount: true,
          receipts: {
            where: { kind: ReceiptKind.invoice },
            select: { id: true, amount: true },
            orderBy: { createdAt: 'asc' },
          },
          receiptAllocations: {
            where: { receipt: { kind: ReceiptKind.invoice } },
            select: { receiptId: true, amount: true },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
          refundItems: {
            where: { refundOrder: { status: { not: 'cancelled' } } },
            select: { amount: true, receiptId: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  if (!inv) return null

  const recvIds = inv.receivables.map((r) => r.id)
  const applies = recvIds.length
    ? await db.bookingDepositMovement.findMany({
        where: {
          receivableId: { in: recvIds },
          type: BookingDepositMovementType.apply,
        },
        select: {
          receivableId: true,
          bookingDepositReceiptId: true,
          amount: true,
        },
        orderBy: [{ movementDate: 'asc' }, { createdAt: 'asc' }],
      })
    : []
  const appliesByRecv = new Map<
    string,
    Array<{ bookingDepositReceiptId: string; amount: number }>
  >()
  for (const m of applies) {
    const rid = (m.receivableId || '').trim()
    const depRid = (m.bookingDepositReceiptId || '').trim()
    if (!rid || !depRid) continue
    const list = appliesByRecv.get(rid) || []
    list.push({
      bookingDepositReceiptId: depRid,
      amount: round2(Number(m.amount.toString())),
    })
    appliesByRecv.set(rid, list)
  }

  let received = 0
  let refunded = 0
  const items: InvoiceRefundableItem[] = []
  const invoiceCode = inv.invoiceCode || ''

  for (const r of inv.receivables) {
    const recv = round2(Number(r.receivedAmount.toString()))
    const ref = round2(Number(r.refundedAmount.toString()))
    received = round2(received + recv)
    refunded = round2(refunded + ref)

    const cashCaps: ReceiptCap[] = []
    const seenCash = new Set<string>()
    for (const a of r.receiptAllocations) {
      const rid = (a.receiptId || '').trim()
      if (!rid) continue
      cashCaps.push({ receiptId: rid, left: round2(Number(a.amount.toString())) })
      seenCash.add(rid)
    }
    if (!cashCaps.length) {
      for (const rc of r.receipts) {
        const rid = (rc.id || '').trim()
        if (!rid || seenCash.has(rid)) continue
        cashCaps.push({
          receiptId: rid,
          left: round2(Number(rc.amount.toString())),
        })
        seenCash.add(rid)
      }
    }

    const depCaps: ReceiptCap[] = []
    for (const m of appliesByRecv.get(r.id) || []) {
      const hit = depCaps.find((c) => c.receiptId === m.bookingDepositReceiptId)
      if (hit) hit.left = round2(hit.left + m.amount)
      else depCaps.push({ receiptId: m.bookingDepositReceiptId, left: m.amount })
    }

    // 已退占用额度（与 repair 同序：先现金后定金）
    for (const it of r.refundItems) {
      let left = round2(Number(it.amount.toString()))
      const tagged = (it.receiptId || '').trim()
      if (tagged) {
        const cashHit = cashCaps.find((c) => c.receiptId === tagged)
        if (cashHit) {
          const take = round2(Math.min(cashHit.left, left))
          cashHit.left = round2(cashHit.left - take)
          left = round2(left - take)
        }
        const depHit = depCaps.find((c) => c.receiptId === tagged)
        if (depHit && left > 0.009) {
          const take = round2(Math.min(depHit.left, left))
          depHit.left = round2(depHit.left - take)
          left = round2(left - take)
        }
      }
      for (const c of cashCaps) {
        if (left <= 0.009) break
        const take = round2(Math.min(c.left, left))
        if (take <= 0.009) continue
        c.left = round2(c.left - take)
        left = round2(left - take)
      }
      for (const c of depCaps) {
        if (left <= 0.009) break
        const take = round2(Math.min(c.left, left))
        if (take <= 0.009) continue
        c.left = round2(c.left - take)
        left = round2(left - take)
      }
    }

    for (const c of cashCaps) {
      if (c.left <= 0.009) continue
      items.push({
        receivableId: r.id,
        amount: c.left,
        receiptId: c.receiptId,
        description: invoiceCode,
        itemType: 'invoice_cash',
      })
    }
    for (const c of depCaps) {
      if (c.left <= 0.009) continue
      items.push({
        receivableId: r.id,
        amount: c.left,
        receiptId: c.receiptId,
        description: `${invoiceCode} 定金抵扣`,
        /** 发票定金抵扣退回：回写应收已退 + 定金台账冲抵扣／记已退 */
        itemType: 'invoice_deposit_offset',
      })
    }
  }

  const net = round2(Math.max(0, received - refunded))
  const itemsSum = round2(items.reduce((s, it) => s + it.amount, 0))
  if (itemsSum > net + 0.009) {
    let overflow = round2(itemsSum - net)
    for (let i = items.length - 1; i >= 0 && overflow > 0.009; i--) {
      const it = items[i]!
      const cut = round2(Math.min(it.amount, overflow))
      it.amount = round2(it.amount - cut)
      overflow = round2(overflow - cut)
    }
  }

  return {
    invoiceId: inv.id,
    invoiceCode,
    status: inv.status,
    contractId: inv.contractId,
    customerId: inv.customerId,
    roomId: inv.roomId,
    received,
    refunded,
    net,
    items: items.filter((it) => it.amount > 0.009),
  }
}

/**
 * 退款单打款后：按明细 FIFO（先扣已打再摊本次）回写应收「已退」。
 * - invoice_cash／invoice_deposit_offset／other：优先 receivableId；否则按 description 发票号摊
 * - room_deposit：摊到合约按金类应收
 * - booking_deposit：无对应应收，跳过（定金余额退还走定金台账）
 * - contractId 可空：仅当明细带 receivableId 时可回写；按金／按发票号摊仍需合约
 */
export async function allocateRefundOrderPayoutToReceivables(
  db: DbClient,
  params: {
    contractId?: string | null
    items: RefundOrderItemLike[]
    /** 打款前已打合计 */
    paidBefore: number
    /** 本次打款 */
    payAmount: number
  },
) {
  const cid = (params.contractId || '').trim()
  const pay = round2(Math.max(0, Number(params.payAmount) || 0))
  if (pay <= 0.009) return

  const sorted = [...(params.items || [])].sort(
    (a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0),
  )

  let paidLeft = round2(Math.max(0, Number(params.paidBefore) || 0))
  const remainingRows: Array<{
    itemType: string
    description: string
    receivableId: string
    due: number
  }> = []

  for (const it of sorted) {
    const full = round2(Number(it.amount?.toString?.() ?? it.amount ?? 0))
    if (full <= 0.009) continue
    const covered = round2(Math.min(full, paidLeft))
    paidLeft = round2(Math.max(0, paidLeft - covered))
    const due = round2(Math.max(0, full - covered))
    if (due <= 0.009) continue
    remainingRows.push({
      itemType: (it.itemType || '').trim() || 'other',
      description: (it.description || '').trim(),
      receivableId: (it.receivableId || '').trim(),
      due,
    })
  }

  let left = pay
  for (const row of remainingRows) {
    if (left <= 0.009) break
    const slice = round2(Math.min(row.due, left))
    if (slice <= 0.009) continue
    left = round2(Math.max(0, left - slice))

    if (row.itemType === 'room_deposit') {
      if (!cid) continue
      await allocateRoomDepositRefundToReceivables(db, cid, slice)
      continue
    }

    if (
      row.itemType === 'invoice_cash' ||
      row.itemType === 'invoice_deposit_offset' ||
      row.itemType === 'other'
    ) {
      if (row.receivableId) {
        const recv = await db.receivable.findUnique({
          where: { id: row.receivableId },
          select: { receivedAmount: true, refundedAmount: true },
        })
        if (recv) {
          const capacity = round2(
            Math.max(
              0,
              Number(recv.receivedAmount.toString()) -
                Number(recv.refundedAmount.toString()),
            ),
          )
          const take = round2(Math.min(capacity, slice))
          if (take > 0.009) {
            await incrementReceivableRefundedAmount(db, row.receivableId, take)
          }
        }
        continue
      }
      const code = refundItemLeadingCode(row.description)
      if (code && cid) {
        await allocateInvoiceCashRefundByCode(db, cid, code, slice)
      }
    }
  }
}
