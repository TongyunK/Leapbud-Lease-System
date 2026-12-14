export const CASH_FLOW_DIRECTIONS = ['in', 'out'] as const
export type CashFlowDirection = (typeof CASH_FLOW_DIRECTIONS)[number]

export const CASH_FLOW_SOURCE_TYPES = ['receipt', 'refund_order'] as const
export type CashFlowSourceType = (typeof CASH_FLOW_SOURCE_TYPES)[number]

export type CashFlowRecord = {
  id: string
  flowCode: string
  direction: CashFlowDirection | string
  amount: number
  /**
   * 按发票／应收／收据打开关联流水时：本单据归属金额。
   * 未限定实体时为 null／缺省，展示与合计用 amount。
   */
  relatedAmount?: number | null
  /** 归属中另收（现金）份额 */
  relatedCashAmount?: number | null
  /** 归属中定金抵扣份额（入=apply；出=退原抵扣） */
  relatedDepositAmount?: number | null
  flowDate: string
  paymentMethod: string
  sourceType: CashFlowSourceType | string
  sourceId: string
  contractId: string | null
  contractCode: string
  customerId: string
  customerCode: string
  customerName: string
  receiptId: string | null
  receiptCode: string
  /** booking_deposit / invoice */
  receiptKind?: string
  refundOrderId: string | null
  refundOrderCode: string
  receiptCount?: number
  refundOrderCount?: number
  remark: string
  createdBy: string
  updatedBy: string
  createdAt: string
  updatedAt: string
}
