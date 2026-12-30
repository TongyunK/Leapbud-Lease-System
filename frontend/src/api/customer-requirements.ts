import request from './request'
import type { CustomerRequirementRecord } from '@/types/customer-requirement'
import type { PaginatedResult } from '@/types/pagination'

export type CustomerRequirementWritePayload = {
  requirementCode?: string
  customerId: string
  salesManagerId?: string | null
  requirementDate?: string | null
  status?: string
  rentalType?: string
  leaseDuration?: string
  budget?: number | null
  content?: string
  remark?: string
  attachment?: string
  sizeConfigId?: string | null
  acConfigId?: string | null
  windowConfigId?: string | null
}

export type CustomerRequirementListQuery = {
  keyword?: string
  status?: string
  statuses?: string[]
  rentalTypes?: string[]
  customerId?: string
  customerNames?: string[]
  salesManagers?: string[]
  requirementCodes?: string[]
  leaseDurations?: string[]
  budgets?: string[]
  sizeConfigLabels?: string[]
  acConfigLabels?: string[]
  windowConfigLabels?: string[]
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  requirementDateFrom?: string
  requirementDateTo?: string
  requirementDateEmpty?: boolean
  createdAtFrom?: string
  createdAtTo?: string
  createdAtEmpty?: boolean
  createdBys?: string[]
  page?: number
  pageSize?: number
}

export type CustomerRequirementListPage = PaginatedResult<CustomerRequirementRecord>

export function fetchCustomerRequirements(params?: CustomerRequirementListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.status) query.status = params.status
  if (params?.statuses?.length) query.statuses = params.statuses.join(',')
  if (params?.rentalTypes?.length) query.rentalTypes = params.rentalTypes.join(',')
  if (params?.customerId) query.customerId = params.customerId
  if (params?.customerNames?.length) query.customerNames = params.customerNames.join(',')
  if (params?.salesManagers?.length) query.salesManagers = params.salesManagers.join(',')
  if (params?.requirementCodes?.length) query.requirementCodes = params.requirementCodes.join(',')
  if (params?.leaseDurations?.length) query.leaseDurations = params.leaseDurations.join(',')
  if (params?.budgets?.length) query.budgets = params.budgets.join(',')
  if (params?.sizeConfigLabels?.length) query.sizeConfigLabels = params.sizeConfigLabels.join(',')
  if (params?.acConfigLabels?.length) query.acConfigLabels = params.acConfigLabels.join(',')
  if (params?.windowConfigLabels?.length) {
    query.windowConfigLabels = params.windowConfigLabels.join(',')
  }
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.requirementDateFrom) query.requirementDateFrom = params.requirementDateFrom
  if (params?.requirementDateTo) query.requirementDateTo = params.requirementDateTo
  if (params?.requirementDateEmpty) query.requirementDateEmpty = 'true'
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.createdAtEmpty) query.createdAtEmpty = 'true'
  if (params?.createdBys?.length) query.createdBys = params.createdBys.join(',')
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<CustomerRequirementListPage>('/customer-requirements', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchCustomerRequirement(id: string) {
  return request.get<CustomerRequirementRecord>(`/customer-requirements/${id}`)
}

/** 预览下一个需求编号（不占用序号） */
export function previewRequirementCodeApi() {
  return request.get<{ code: string }>('/customer-requirements/code-preview')
}

export function createCustomerRequirementApi(payload: CustomerRequirementWritePayload) {
  return request.post<CustomerRequirementRecord>('/customer-requirements', payload)
}

export function updateCustomerRequirementApi(
  id: string,
  payload: Partial<CustomerRequirementWritePayload>,
) {
  return request.patch<CustomerRequirementRecord>(`/customer-requirements/${id}`, payload)
}

/** 软取消（状态 → 已取消） */
export function deleteCustomerRequirementApi(id: string) {
  return request.delete<{ success: boolean }>(`/customer-requirements/${id}`)
}

/** 批量软取消 */
export function batchDeleteCustomerRequirementsApi(ids: string[]) {
  return request.post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
    '/customer-requirements/batch-delete',
    { ids },
  )
}

/** 批量修改客户需求字段（仅 SuperAdmin；仅提交的字段会更新） */
export type CustomerRequirementBatchUpdatePayload = {
  ids: string[]
  salesManagerId?: string | null
  requirementDate?: string | null
  rentalType?: string
  leaseDuration?: string
  budget?: number | null
  content?: string
  remark?: string
  sizeConfigId?: string | null
  acConfigId?: string | null
  windowConfigId?: string | null
}

export function batchUpdateCustomerRequirementsApi(payload: CustomerRequirementBatchUpdatePayload) {
  return request.post<{ updated: number; requested: number }>(
    '/customer-requirements/batch-update',
    payload,
  )
}

/** 物理删除 */
export function purgeCustomerRequirementApi(id: string) {
  return request.post<{ success: boolean }>(`/customer-requirements/${id}/purge`)
}

/** 批量物理删除 */
export function batchPurgeCustomerRequirementsApi(ids: string[]) {
  return request.post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
    '/customer-requirements/batch-purge',
    { ids },
  )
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

export type CustomerRequirementImportItem = {
  requirementCode?: string
  customerCode?: string
  customerName?: string
  salesManager?: string
  requirementDate?: string | null
  status?: string
  rentalType?: string
  leaseDuration?: string
  budget?: number | null
  content?: string
  remark?: string
  attachment?: string
  sizeConfig?: string
  acConfig?: string
  windowConfig?: string
}

export function importCustomerRequirementsApi(items: CustomerRequirementImportItem[]) {
  return request.post<ImportBatchResult>('/customer-requirements/import', { items }, { silentError: true })
}
