import request from './request'
import type { ImportBatchResult } from './customers'
import type { InvoiceServiceDetailListRecord } from '@/types/invoice-service-detail'
import type { InvoiceServiceDetailImportPayload } from '@/utils/invoiceServiceDetailExport'
import type { PaginatedResult } from '@/types/pagination'
import { invalidateInvoicePdfCache } from './document-templates'

export type InvoiceServiceDetailWritePayload = {
  invoiceId?: string
  invoiceCode?: string
  description?: string
  quantity?: number
  unitAmount?: number
  subtotal?: number
  remark?: string
  sortOrder?: number
}

export type InvoiceServiceDetailListQuery = {
  keyword?: string
  invoiceId?: string
  invoiceCodes?: string[]
  quantities?: string[]
  unitAmounts?: string[]
  subtotals?: string[]
  createdBys?: string[]
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  createdAtFrom?: string
  createdAtTo?: string
  page?: number
  pageSize?: number
}

export function fetchInvoiceServiceDetails(params?: InvoiceServiceDetailListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.invoiceId) query.invoiceId = params.invoiceId
  if (params?.invoiceCodes?.length) query.invoiceCodes = params.invoiceCodes.join(',')
  if (params?.quantities?.length) query.quantities = params.quantities.join(',')
  if (params?.unitAmounts?.length) query.unitAmounts = params.unitAmounts.join(',')
  if (params?.subtotals?.length) query.subtotals = params.subtotals.join(',')
  if (params?.createdBys?.length) query.createdBys = params.createdBys.join(',')
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<PaginatedResult<InvoiceServiceDetailListRecord>>('/invoice-service-details', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchInvoiceServiceDetail(id: string) {
  return request.get<InvoiceServiceDetailListRecord>(`/invoice-service-details/${id}`)
}

export function createInvoiceServiceDetailApi(payload: InvoiceServiceDetailWritePayload) {
  return request
    .post<InvoiceServiceDetailListRecord>('/invoice-service-details', payload)
    .then((res) => {
      invalidateInvoicePdfCache(res.data?.invoiceId || payload.invoiceId)
      return res
    })
}

export function updateInvoiceServiceDetailApi(
  id: string,
  payload: Partial<InvoiceServiceDetailWritePayload>,
) {
  return request
    .patch<InvoiceServiceDetailListRecord>(`/invoice-service-details/${id}`, payload)
    .then((res) => {
      invalidateInvoicePdfCache(res.data?.invoiceId || payload.invoiceId)
      return res
    })
}

export function deleteInvoiceServiceDetailApi(id: string) {
  return request.delete<{ success: boolean }>(`/invoice-service-details/${id}`).then((res) => {
    invalidateInvoicePdfCache()
    return res
  })
}

export function batchDeleteInvoiceServiceDetailsApi(ids: string[]) {
  return request
    .post<{
      deleted: number
      failed: number
      failures: Array<{ id: string; message: string }>
    }>('/invoice-service-details/batch-delete', { ids })
    .then((res) => {
      invalidateInvoicePdfCache()
      return res
    })
}

export function importInvoiceServiceDetailsApi(items: InvoiceServiceDetailImportPayload[]) {
  return request
    .post<ImportBatchResult>('/invoice-service-details/import', { items }, { silentError: true })
    .then((res) => {
      invalidateInvoicePdfCache()
      return res
    })
}
