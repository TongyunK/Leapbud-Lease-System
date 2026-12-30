import request from './request'
import type { CustomerRecord } from '@/types/customer'
import type { PaginatedResult } from '@/types/pagination'
import { invalidateAllPrintPdfCaches } from './document-templates'

export type CustomerOccupantPayload = {
  name: string
  whatsapp?: string
  mobilePhone?: string
  contactPhone?: string
  email?: string
  fax?: string
  address?: string
  idCardNo?: string
  idCardImage?: string
  addressProofCopy?: string
  remark?: string
}

export type CustomerWritePayload = {
  /** 留空则后端自动生成 */
  customerCode?: string
  name: string
  status?: string
  accountManagerId?: string | null
  companyNameZh?: string
  companyNameEn?: string
  businessRegNo?: string
  businessNature?: string
  businessRegCopy?: string
  remark?: string
  source?: string
  buildingId?: string | null
  agreementTemplateId?: string | null
  linkOccupantId?: string
  primaryOccupantId?: string | null
  occupant?: CustomerOccupantPayload
}

export type CustomerListQuery = {
  keyword?: string
  customerCodes?: string[]
  status?: string
  statuses?: string[]
  accountManagers?: string[]
  /** 按所属大厦收窄（写入 query，供大厦上下文／列表过滤） */
  buildingId?: string
  buildingNames?: string[]
  names?: string[]
  primaryContacts?: string[]
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  createdAtFrom?: string
  createdAtTo?: string
  page?: number
  pageSize?: number
}

export type CustomerListPage = PaginatedResult<CustomerRecord>

export function fetchCustomers(params?: CustomerListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.customerCodes?.length) query.customerCodes = params.customerCodes.join(',')
  if (params?.status) query.status = params.status
  if (params?.statuses?.length) query.statuses = params.statuses.join(',')
  if (params?.accountManagers?.length) query.accountManagers = params.accountManagers.join(',')
  if (params?.buildingId) query.buildingId = params.buildingId
  if (params?.buildingNames?.length) query.buildingNames = params.buildingNames.join(',')
  if (params?.names?.length) query.names = params.names.join(',')
  if (params?.primaryContacts?.length) query.primaryContacts = params.primaryContacts.join(',')
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<CustomerListPage>('/customers', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchCustomer(id: string, opts?: { silentError?: boolean }) {
  return request.get<CustomerRecord>(`/customers/${id}`, {
    silentError: opts?.silentError,
  })
}

export type CustomerPastOccupant = {
  id: string
  occupantId: string
  occupantName: string
  mobilePhone: string
  whatsapp: string
  startedAt: string
  endedAt: string
}

/** 客户过往使用者（已结束归属） */
export function fetchCustomerPastOccupants(customerId: string) {
  return request.get<CustomerPastOccupant[]>(`/customers/${customerId}/past-occupants`)
}

/** 预览下一个客户编号（不占用序号） */
export function previewCustomerCodeApi() {
  return request.get<{ code: string }>('/customers/code-preview')
}

export function createCustomerApi(
  payload: CustomerWritePayload,
  opts?: { silentError?: boolean },
) {
  return request.post<CustomerRecord>('/customers', payload, { silentError: opts?.silentError })
}

export function updateCustomerApi(
  id: string,
  payload: Partial<CustomerWritePayload>,
  opts?: { silentError?: boolean },
) {
  return request
    .patch<CustomerRecord>(`/customers/${id}`, payload, { silentError: opts?.silentError })
    .then((res) => {
      invalidateAllPrintPdfCaches()
      return res
    })
}

export function deleteCustomerApi(id: string) {
  return request.delete<{ success: boolean }>(`/customers/${id}`)
}

export function batchDeleteCustomersApi(ids: string[]) {
  return request.post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
    '/customers/batch-delete',
    { ids },
  )
}

/** 批量修改客户字段（仅 SuperAdmin；仅提交的字段会更新） */
export type CustomerBatchUpdatePayload = {
  ids: string[]
  name?: string
  status?: string
  accountManagerId?: string | null
  companyNameZh?: string
  companyNameEn?: string
  businessRegNo?: string
  businessNature?: string
  remark?: string
  source?: string
  buildingId?: string | null
  agreementTemplateId?: string | null
}

export function batchUpdateCustomersApi(
  payload: CustomerBatchUpdatePayload,
  opts?: { silentError?: boolean },
) {
  return request
    .post<{ updated: number; requested: number }>('/customers/batch-update', payload, {
      silentError: opts?.silentError,
    })
    .then((res) => {
      invalidateAllPrintPdfCaches()
      return res
    })
}

export type ImportBatchResult = {
  created: number
  updated: number
  skipped: number
  failed: number
  unlinked?: number
  issues?: Array<{
    status: 'skipped' | 'unlinked' | 'failed'
    reason: string
    keys?: Record<string, string>
  }>
}

export function importCustomersApi(items: CustomerWritePayload[]) {
  return request.post<ImportBatchResult>('/customers/import', { items }, { silentError: true }).then((res) => {
    invalidateAllPrintPdfCaches()
    return res
  })
}
