export type WhatsappSendLogRecord = {
  id: string
  sendCode: string
  buildingId: string
  templateId: string
  templateName: string
  categoryCode: string
  sendType: string
  /** 发送内容（业务用途文案） */
  sendContent: string
  fromNumber: string
  toNumber: string
  content: string
  attachment: string
  customerName: string
  customerId: string
  customerCode: string
  /** 客户主要联络人（使用者）ID */
  contactId: string
  /** 客户主要联络人姓名 */
  contactName: string
  contractId: string
  contractCode: string
  roomId: string
  roomCode: string
  invoiceId: string
  invoiceCode: string
  receiptId: string
  receiptCode: string
  externalId: string
  providerMessageId: string
  sendMode: string
  status: string
  requestJson: string
  responseJson: string
  responseStatus: string
  responseData: string
  createdById?: string
  createdBy?: string
  createdAt: string
  updatedAt: string
}

export type WhatsappSendLogListQuery = {
  keyword?: string
  status?: string
  statuses?: string
  categoryCode?: string
  categoryCodes?: string
  page?: number
  pageSize?: number
}

/** 与 YCloud WhatsApp message status 对齐 */
export const WHATSAPP_SEND_LOG_STATUSES = [
  'accepted',
  'sent',
  'delivered',
  'read',
  'failed',
] as const

/** 发送内容对应的模板分类（列表筛选／展示） */
export const WHATSAPP_SEND_CONTENT_CATEGORIES = [
  'receipt_confirm',
  'monthly_invoice',
  'payment_reminder',
  'overdue_handling_fee',
] as const

export type WhatsappSendContentCategory = (typeof WHATSAPP_SEND_CONTENT_CATEGORIES)[number]
