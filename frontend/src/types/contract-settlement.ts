export const CONTRACT_SETTLEMENT_TYPES = ['VACATE', 'CANCEL'] as const
export type ContractSettlementType = (typeof CONTRACT_SETTLEMENT_TYPES)[number]

/** 应退状态 */
export const CONTRACT_SETTLEMENT_REFUND_STATUSES = [
  'pending_refund',
  'partial',
  'settled',
] as const
export type ContractSettlementRefundStatus =
  (typeof CONTRACT_SETTLEMENT_REFUND_STATUSES)[number]

/** @deprecated 使用 CONTRACT_SETTLEMENT_REFUND_STATUSES */
export const CONTRACT_SETTLEMENT_STATUSES = CONTRACT_SETTLEMENT_REFUND_STATUSES
/** @deprecated 使用 ContractSettlementRefundStatus */
export type ContractSettlementStatus = ContractSettlementRefundStatus

/** 应收（应补）状态（无应补已并入 settled；历史 none 展示/筛选按 settled） */
export const CONTRACT_SETTLEMENT_COLLECT_STATUSES = [
  'pending_collect',
  'partial',
  'settled',
] as const
export type ContractSettlementCollectStatus =
  | (typeof CONTRACT_SETTLEMENT_COLLECT_STATUSES)[number]
  /** @deprecated 历史值，等同 settled */
  | 'none'

/** 展示／色票用：历史 none 视为已结清 */
export function normalizeCollectStatus(
  status?: string | null,
): Exclude<ContractSettlementCollectStatus, 'none'> {
  const key = (status || '').trim()
  if (key === 'pending_collect' || key === 'partial' || key === 'settled') return key
  return 'settled'
}

export type ContractSettlementItemRecord = {
  id: string
  itemType: string
  description: string
  amount: number
  quantity: number
  unitAmount: number
  returnStatus: string
  sourceLoanItemId: string | null
  receivableId: string | null
  invoiceId: string | null
  sortOrder: number
  remark: string
  /** 关联应收已收金额（作废应收展示） */
  receivedAmount?: number | null
  /** 关联应收已退金额 */
  refundedAmount?: number | null
  /** 关联应收开票金额 */
  invoiceAmount?: number | null
  /** 本结算退款单中该应收的需退／待退合计 */
  refundDueAmount?: number | null
}

export type ContractSettlementRecord = {
  id: string
  settlementCode: string
  type: ContractSettlementType | string
  refundStatus: ContractSettlementRefundStatus | string
  /** @deprecated 等同 refundStatus */
  status?: ContractSettlementRefundStatus | string
  collectStatus: ContractSettlementCollectStatus | string
  contractId: string
  contractCode: string
  customerId: string
  customerCode: string
  customerName: string
  roomId: string
  roomCode: string
  roomName: string
  settlementDate: string
  terminationDate: string
  depositTotal: number
  deductionTotal: number
  waiverTotal: number
  additionalTotal: number
  /** 取消结算：定金余额（扣留＋需退） */
  bookingDepositBalance?: number
  /** 取消结算：定金扣留 */
  bookingDepositForfeited?: number
  /** 取消结算：定金需退／待退 */
  bookingDepositRefundDue?: number
  /** 退租／结算：按金需退（退款单 room_deposit；已扣损坏后的净额） */
  roomDepositRefundDue?: number
  /** 合约定金收据 ID */
  bookingDepositReceiptId?: string | null
  /** 合约定金收据编号 */
  bookingDepositReceiptCode?: string
  refundDueTotal: number
  refundedTotal: number
  /** 待退金额（应退 − 已退） */
  refundRemaining: number
  collectDueTotal: number
  collectedTotal: number
  /** 待收金额（应加收 − 加收已收） */
  collectRemaining: number
  /** 合约待收：租金／电费等非按金未收（排除作废与应加收关联应收） */
  contractOpenReceivable?: number
  depositRefundId: string | null
  /** 退租类型：expiry=到期，early=提前 */
  terminationKind: string
  reason: string
  noticeAttachment: string
  doorKeyReturnedQty: number
  smartCardReturnedQty: number
  siteCondition: string
  /** 旧退租编号（历史回填） */
  legacyTerminationCode: string
  remark: string
  itemCount?: number
  writeoffCount?: number
  refundOrderCount?: number
  /** 下属退款单摘要（详情直接列出） */
  refundOrders?: Array<{
    id: string
    refundCode: string
    status: string
    amount: number
    paidAmount: number
    remainingAmount: number
  }>
  items: ContractSettlementItemRecord[]
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export type ReceivableWriteoffRecord = {
  id: string
  writeoffCode: string
  receivableId: string
  receivableCode: string
  amount: number
  direction: string
  reasonType: string
  settlementId: string | null
  settlementItemId: string | null
  receiptId: string | null
  writeoffDate: string
  remark: string
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}

export type ContractChangeLogRecord = {
  id: string
  contractId: string
  changeType: string
  fieldPath: string
  beforeJson: string
  afterJson: string
  refType: string
  refId: string
  summary: string
  createdBy: string
  createdAt: string
}
