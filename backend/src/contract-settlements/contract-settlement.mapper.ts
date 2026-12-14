import type {
  Contract,
  ContractSettlement,
  ContractSettlementItem,
  Customer,
  Room,
} from '@prisma/client'
import { Prisma } from '@prisma/client'
import { auditActorLabel, auditUserInclude, type AuditUserRef } from '../common/audit'

function dateOnly(d: Date | null | undefined): string {
  if (!d) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function decimalToNumber(value: Prisma.Decimal | number | null | undefined): number {
  if (value == null) return 0
  if (typeof value === 'number') return value
  return Number(value.toString())
}

export type SettlementItemRow = ContractSettlementItem & {
  receivable?: {
    receivedAmount: Prisma.Decimal | number | null
    refundedAmount: Prisma.Decimal | number | null
    invoiceAmount: Prisma.Decimal | number | null
  } | null
}

export type ContractSettlementWithRelations = ContractSettlement & {
  contract?:
    | (Pick<Contract, 'id' | 'contractCode' | 'bookingDepositReceiptId'> & {
        bookingDepositReceipt?: { id: string; receiptCode: string } | null
      })
    | null
  customer?: Pick<Customer, 'id' | 'customerCode' | 'name'> | null
  room?: Pick<Room, 'id' | 'roomCode' | 'name'> | null
  items?: SettlementItemRow[]
  refundOrders?: Array<{
    id: string
    refundCode: string
    status: string
    amount: Prisma.Decimal | number | null
    paidAmount: Prisma.Decimal | number | null
    items: Array<{
      itemType: string
      receivableId: string | null
      amount: Prisma.Decimal | number | null
    }>
  }>
  _count?: {
    items?: number
    writeoffs?: number
    refundOrders?: number
  }
  createdByUser?: AuditUserRef | null
  updatedByUser?: AuditUserRef | null
}

export const settlementInclude = {
  contract: {
    select: {
      id: true,
      contractCode: true,
      bookingDepositReceiptId: true,
      bookingDepositReceipt: { select: { id: true, receiptCode: true } },
    },
  },
  customer: { select: { id: true, customerCode: true, name: true } },
  room: { select: { id: true, roomCode: true, name: true } },
  items: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      receivable: {
        select: {
          receivedAmount: true,
          refundedAmount: true,
          invoiceAmount: true,
        },
      },
    },
  },
  refundOrders: {
    orderBy: [{ createdAt: 'asc' as const }],
    select: {
      id: true,
      refundCode: true,
      status: true,
      amount: true,
      paidAmount: true,
      items: {
        select: {
          itemType: true,
          receivableId: true,
          amount: true,
        },
      },
    },
  },
  _count: { select: { items: true, writeoffs: true, refundOrders: true } },
  ...auditUserInclude,
} satisfies Prisma.ContractSettlementInclude

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function isBookingDepositForfeitItem(it: {
  remark?: string | null
  description?: string | null
}) {
  const remark = (it.remark || '').trim()
  if (remark === 'booking_deposit_forfeit') return true
  return /(?:扣留|扣除)定金[余餘][额額]/.test(it.description || '')
}

export function toContractSettlementDto(
  row: ContractSettlementWithRelations,
  extras?: { contractOpenReceivable?: number | null },
) {
  /** 本结算未取消退款单中，按应收汇总的需退金额 */
  const refundDueByReceivableId = new Map<string, number>()
  let bookingDepositRefundDue = 0
  let roomDepositRefundDue = 0
  for (const order of row.refundOrders || []) {
    if ((order.status || '').trim() === 'cancelled') continue
    for (const ri of order.items || []) {
      const amt = decimalToNumber(ri.amount)
      const ty = (ri.itemType || '').trim()
      if (ty === 'booking_deposit') {
        bookingDepositRefundDue = round2(bookingDepositRefundDue + amt)
      } else if (ty === 'room_deposit') {
        roomDepositRefundDue = round2(roomDepositRefundDue + amt)
      }
      const rid = (ri.receivableId || '').trim()
      if (!rid) continue
      const prev = refundDueByReceivableId.get(rid) ?? 0
      refundDueByReceivableId.set(rid, round2(prev + amt))
    }
  }

  const bookingDepositForfeited = round2(
    (row.items || [])
      .filter((it) => isBookingDepositForfeitItem(it))
      .reduce((s, it) => s + decimalToNumber(it.amount), 0),
  )
  /** 定金结算前可用余额 ≈ 扣留 + 需退／待退 */
  const bookingDepositBalance = round2(
    bookingDepositForfeited + bookingDepositRefundDue,
  )

  return {
    id: row.id,
    settlementCode: row.settlementCode,
    type: row.type,
    refundStatus: row.refundStatus,
    /** @deprecated 兼容旧前端：等同 refundStatus */
    status: row.refundStatus,
    collectStatus: row.collectStatus,
    contractId: row.contractId,
    contractCode: row.contract?.contractCode ?? '',
    customerId: row.customerId,
    customerCode: row.customer?.customerCode ?? '',
    customerName: row.customer?.name ?? '',
    roomId: row.roomId,
    roomCode: row.room?.roomCode ?? '',
    roomName: row.room?.name ?? '',
    settlementDate: dateOnly(row.settlementDate),
    terminationDate: dateOnly(row.terminationDate),
    depositTotal: decimalToNumber(row.depositTotal),
    deductionTotal: decimalToNumber(row.deductionTotal),
    waiverTotal: decimalToNumber(row.waiverTotal),
    additionalTotal: decimalToNumber(row.additionalTotal),
    /** 取消结算：定金余额（扣留＋需退） */
    bookingDepositBalance,
    /** 取消结算：定金扣留金额 */
    bookingDepositForfeited,
    /** 取消结算：定金需退／待退（退款单 booking_deposit 明细合计） */
    bookingDepositRefundDue,
    /** 退租／结算：按金需退（退款单 room_deposit 明细合计；已扣损坏后的净额） */
    roomDepositRefundDue,
    /** 合约定金收据 ID（详情点开查看） */
    bookingDepositReceiptId:
      row.contract?.bookingDepositReceipt?.id ||
      row.contract?.bookingDepositReceiptId ||
      null,
    /** 合约定金收据编号 */
    bookingDepositReceiptCode:
      row.contract?.bookingDepositReceipt?.receiptCode || '',
    refundDueTotal: decimalToNumber(row.refundDueTotal),
    refundedTotal: decimalToNumber(row.refundedTotal),
    refundRemaining: Math.max(
      0,
      Math.round(
        (decimalToNumber(row.refundDueTotal) - decimalToNumber(row.refundedTotal)) * 100,
      ) / 100,
    ),
    collectDueTotal: decimalToNumber(row.collectDueTotal),
    collectedTotal: decimalToNumber(row.collectedTotal),
    collectRemaining: Math.max(
      0,
      Math.round(
        (decimalToNumber(row.collectDueTotal) - decimalToNumber(row.collectedTotal)) * 100,
      ) / 100,
    ),
    /** 合约待收：租金／电费等非按金未收（排除本结算作废与应加收关联应收） */
    contractOpenReceivable: round2(Math.max(0, Number(extras?.contractOpenReceivable) || 0)),
    depositRefundId: row.depositRefundId,
    terminationKind: row.terminationKind || '',
    reason: row.reason ?? '',
    noticeAttachment: row.noticeAttachment ?? '',
    doorKeyReturnedQty: row.doorKeyReturnedQty ?? 0,
    smartCardReturnedQty: row.smartCardReturnedQty ?? 0,
    siteCondition: row.siteCondition ?? '',
    legacyTerminationCode: row.legacyTerminationCode ?? '',
    remark: row.remark ?? '',
    itemCount: row._count?.items ?? row.items?.length ?? 0,
    writeoffCount: row._count?.writeoffs ?? 0,
    refundOrderCount: row._count?.refundOrders ?? row.refundOrders?.length ?? 0,
    /** 下属退款单摘要（详情直接列出，不经集合抽屉） */
    refundOrders: (row.refundOrders || []).map((o) => {
      const amount = decimalToNumber(o.amount)
      const paidAmount = decimalToNumber(o.paidAmount)
      return {
        id: o.id,
        refundCode: o.refundCode || '',
        status: o.status || '',
        amount,
        paidAmount,
        remainingAmount: Math.max(
          0,
          Math.round((amount - paidAmount) * 100) / 100,
        ),
      }
    }),
    items: (row.items || []).map((it) => {
      const rid = (it.receivableId || '').trim()
      const receivedAmount = it.receivable
        ? decimalToNumber(it.receivable.receivedAmount)
        : null
      const refundedAmount = it.receivable
        ? decimalToNumber(it.receivable.refundedAmount)
        : null
      const invoiceAmount = it.receivable
        ? decimalToNumber(it.receivable.invoiceAmount)
        : null
      const refundDueAmount = rid ? (refundDueByReceivableId.get(rid) ?? 0) : null
      return {
        id: it.id,
        itemType: it.itemType,
        description: it.description,
        amount: decimalToNumber(it.amount),
        quantity: decimalToNumber(it.quantity),
        unitAmount: decimalToNumber(it.unitAmount),
        returnStatus: it.returnStatus || '',
        sourceLoanItemId: it.sourceLoanItemId,
        receivableId: it.receivableId,
        invoiceId: it.invoiceId,
        sortOrder: it.sortOrder,
        remark: it.remark ?? '',
        /** 关联应收：已收金额（作废应收展示） */
        receivedAmount,
        /** 关联应收：已退金额 */
        refundedAmount,
        /** 关联应收：开票金额 */
        invoiceAmount,
        /** 本结算退款单中该应收的需退／待退合计 */
        refundDueAmount,
      }
    }),
    createdBy: auditActorLabel(row.createdByUser),
    updatedBy: auditActorLabel(row.updatedByUser),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}
