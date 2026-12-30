import request from './request'
import type { ImportBatchResult } from './customers'
import type { InvoiceRecord, InvoiceServiceDetailRecord } from '@/types/invoice'
import type { InvoiceImportPayload } from '@/utils/invoiceExport'
import type { PaginatedResult } from '@/types/pagination'
import { invalidateInvoicePdfCache } from './document-templates'

export type InvoiceWritePayload = {
  source?: 'contract' | 'short_term' | string
  contractId?: string
  contractCode?: string
  invoiceCode?: string
  customerId?: string
  roomId?: string
  invoiceType?: string
  description?: string
  amount?: number
  status?: string
  invoiceDate?: string
  paymentDueDate?: string
  salesManagerId?: string | null
  relatedReceivableRef?: string
  attachment?: string
  roomNameText?: string
  notes?: string
  whatsappNumber?: string
  shortTermRentalCode?: string
  rentalStartDate?: string
  rentalEndDate?: string
  rentalDurationText?: string
  referredByCustomerId?: string | null
  remark?: string
  serviceDetails?: InvoiceServiceDetailRecord[]
}

export type InvoiceListQuery = {
  keyword?: string
  contractId?: string
  contractIds?: string[]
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
  /** 仅按金票（invoiceType=Deposit）；可与 source=contract 叠加 */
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
}

export type InvoiceSourceCounts = {
  all: number
  contract: number
  short_term: number
  deposit: number
}

export function fetchInvoiceSourceCounts() {
  return request.get<InvoiceSourceCounts>('/invoices/stats/source')
}

export function fetchInvoices(
  params?: InvoiceListQuery,
  opts?: { silentError?: boolean },
) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.contractId) query.contractId = params.contractId
  if (params?.contractIds?.length) query.contractIds = params.contractIds.join(',')
  if (params?.customerId) query.customerId = params.customerId
  if (params?.roomId) query.roomId = params.roomId
  if (params?.invoiceCodes?.length) query.invoiceCodes = params.invoiceCodes.join(',')
  if (params?.contractCodes?.length) query.contractCodes = params.contractCodes.join(',')
  if (params?.customerNames?.length) query.customerNames = params.customerNames.join(',')
  if (params?.buildingNames?.length) query.buildingNames = params.buildingNames.join(',')
  if (params?.roomNames?.length) query.roomNames = params.roomNames.join(',')
  if (params?.invoiceTypes?.length) query.invoiceTypes = params.invoiceTypes.join(',')
  if (params?.amounts?.length) query.amounts = params.amounts.join(',')
  if (params?.status) query.status = params.status
  if (params?.salesManagers?.length) query.salesManagers = params.salesManagers.join(',')
  if (params?.sources?.length) query.sources = params.sources.join(',')
  if (params?.source) query.source = params.source
  if (params?.billingKind) query.billingKind = params.billingKind
  if (params?.createdBys?.length) query.createdBys = params.createdBys.join(',')
  if (params?.depositOnly) query.depositOnly = 'true'
  if (params?.collectionStatuses?.length) {
    query.collectionStatuses = params.collectionStatuses.join(',')
  }
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.invoiceDateFrom) query.invoiceDateFrom = params.invoiceDateFrom
  if (params?.invoiceDateTo) query.invoiceDateTo = params.invoiceDateTo
  if (params?.invoiceDateEmpty) query.invoiceDateEmpty = 'true'
  if (params?.paymentDueDateFrom) query.paymentDueDateFrom = params.paymentDueDateFrom
  if (params?.paymentDueDateTo) query.paymentDueDateTo = params.paymentDueDateTo
  if (params?.paymentDueDateEmpty) query.paymentDueDateEmpty = 'true'
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.createdAtEmpty) query.createdAtEmpty = 'true'
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<PaginatedResult<InvoiceRecord>>('/invoices', {
    params: Object.keys(query).length ? query : undefined,
    silentError: opts?.silentError,
  })
}

export function fetchInvoice(id: string, opts?: { silentError?: boolean }) {
  return request.get<InvoiceRecord>(`/invoices/${id}`, {
    silentError: opts?.silentError,
  })
}

/** 预览下一个发票编号（不占用序号；合约传 contractId、短租传 roomId 以带房间后缀） */
export function previewInvoiceCodeApi(opts?: { contractId?: string; roomId?: string }) {
  const contractId = opts?.contractId?.trim() || ''
  const roomId = opts?.roomId?.trim() || ''
  const params: Record<string, string> = {}
  if (contractId) params.contractId = contractId
  else if (roomId) params.roomId = roomId
  return request.get<{ code: string }>('/invoices/code-preview', {
    params: Object.keys(params).length ? params : undefined,
  })
}

export function createInvoiceApi(
  payload: InvoiceWritePayload,
  opts?: { silentError?: boolean },
) {
  return request.post<InvoiceRecord>('/invoices', payload, {
    silentError: opts?.silentError,
  })
}

export function updateInvoiceApi(
  id: string,
  payload: Partial<InvoiceWritePayload>,
  opts?: { silentError?: boolean },
) {
  return request
    .patch<InvoiceRecord>(`/invoices/${id}`, payload, {
      silentError: opts?.silentError,
    })
    .then((res) => {
      invalidateInvoicePdfCache(id)
      return res
    })
}

export function deleteInvoiceApi(id: string) {
  return request.delete<{ success: boolean }>(`/invoices/${id}`).then((res) => {
    invalidateInvoicePdfCache(id)
    return res
  })
}

export type InvoiceRefundPreview = {
  invoiceId: string
  invoiceCode: string
  status: string
  contractId: string | null
  customerId: string
  roomId: string | null
  received: number
  refunded: number
  refundableNet: number
  items: Array<{
    receivableId: string
    amount: number
    receiptId: string | null
    description: string
  }>
}

export type InvoiceRefundPayload = {
  amount?: number
  refundDate: string
  paymentMethod?: string
  remark?: string
}

/** 发票退款预览（可退净额） */
export function fetchInvoiceRefundPreview(id: string) {
  return request.get<InvoiceRefundPreview>(`/invoices/${id}/refund-preview`, {
    silentError: true,
  })
}

/** 取消发票（净挂账须 ≈ 0；须填原因） */
export function cancelInvoiceApi(id: string, payload: { reason: string }) {
  return request
    .post<InvoiceRecord>(`/invoices/${id}/cancel`, payload, { silentError: true })
    .then((res) => {
      invalidateInvoicePdfCache(id)
      return res
    })
}

/** 发票退款（生成退款单并一次打清） */
export function refundInvoiceApi(id: string, payload: InvoiceRefundPayload) {
  return request.post<{
    refundOrder: { id: string; refundCode: string; amount: number; status: string }
    invoice: InvoiceRecord
  }>(`/invoices/${id}/refund`, payload, { silentError: true }).then((res) => {
    invalidateInvoicePdfCache(id)
    return res
  })
}

/** 手动／测试发送发票 WhatsApp（号码优先客户主使用者） */
export function sendInvoiceWhatsappApi(
  id: string,
  payload?: {
    documentUrl?: string
    /** 强制模板分类：monthly_invoice／payment_reminder／overdue_handling_fee */
    categoryCode?: string
  },
) {
  return request.post<{
    ok: boolean
    to: string
    categoryCode: string
    templateCode?: string
  }>(`/invoices/${id}/send-whatsapp`, payload || {}, { silentError: true })
}

/** 手动发送发票租金账单 Email（收件人取客户主使用者电邮，附件 PDF） */
export function sendInvoiceEmailApi(id: string) {
  return request.post<{
    ok: boolean
    to: string
  }>(`/invoices/${id}/send-email`, {}, { silentError: true })
}

export function batchDeleteInvoicesApi(ids: string[]) {
  return request
    .post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
      '/invoices/batch-delete',
      { ids },
    )
    .then((res) => {
      invalidateInvoicePdfCache()
      return res
    })
}

/** 批量修改发票字段（仅 SuperAdmin；仅提交的字段会更新） */
export type InvoiceBatchUpdatePayload = {
  ids: string[]
  invoiceType?: string
  description?: string
  amount?: number
  status?: string
  invoiceDate?: string | null
  paymentDueDate?: string | null
  salesManagerId?: string | null
  remark?: string
}

export function batchUpdateInvoicesApi(payload: InvoiceBatchUpdatePayload) {
  return request
    .post<{ updated: number; requested: number }>('/invoices/batch-update', payload)
    .then((res) => {
      for (const id of payload.ids) invalidateInvoicePdfCache(id)
      return res
    })
}

export function importInvoicesApi(items: InvoiceImportPayload[]) {
  return request.post<ImportBatchResult>('/invoices/import', { items }, { silentError: true }).then((res) => {
    invalidateInvoicePdfCache()
    return res
  })
}
