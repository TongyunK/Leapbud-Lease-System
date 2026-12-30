import request from './request'
import type { OccupantRecord } from '@/types/customer'
import type { ImportBatchResult } from './customers'
import type { PaginatedResult } from '@/types/pagination'
import { invalidateAgreementPdfCache } from './document-templates'

export type OccupantListQuery = {
  keyword?: string
  customerId?: string
  customerNames?: string[]
  names?: string[]
  mobilePhones?: string[]
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  createdAtFrom?: string
  createdAtTo?: string
  page?: number
  pageSize?: number
  /** @deprecated 兼容旧调用；等同 pageSize */
  limit?: number
  lite?: boolean
}

export type OccupantListPage = PaginatedResult<OccupantRecord>

export function fetchOccupants(params?: OccupantListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.customerId) query.customerId = params.customerId
  if (params?.customerNames?.length) query.customerNames = params.customerNames.join(',')
  if (params?.names?.length) query.names = params.names.join(',')
  if (params?.mobilePhones?.length) query.mobilePhones = params.mobilePhones.join(',')
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  else if (params?.limit != null) query.pageSize = params.limit
  if (params?.lite) query.lite = '1'
  return request.get<OccupantListPage>('/occupants', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchOccupant(id: string) {
  return request.get<OccupantRecord>(`/occupants/${id}`)
}

export type OccupantPastCustomer = {
  id: string
  customerId: string
  customerCode: string
  customerName: string
  startedAt: string
  endedAt: string
}

/** 使用者过往所属客户（已结束归属） */
export function fetchOccupantPastCustomers(occupantId: string) {
  return request.get<OccupantPastCustomer[]>(`/occupants/${occupantId}/past-customers`)
}

export type OccupantWritePayload = Partial<
  Omit<
    OccupantRecord,
    'id' | 'customerName' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
  >
> & { name: string }

export function createOccupantApi(
  payload: OccupantWritePayload,
  opts?: { silentError?: boolean },
) {
  return request.post<OccupantRecord>('/occupants', payload, { silentError: opts?.silentError })
}

export function updateOccupantApi(id: string, payload: Partial<OccupantWritePayload>) {
  return request.patch<OccupantRecord>(`/occupants/${id}`, payload).then((res) => {
    invalidateAgreementPdfCache()
    return res
  })
}

export function deleteOccupantApi(id: string) {
  return request.delete<{ success: boolean }>(`/occupants/${id}`)
}

export function batchDeleteOccupantsApi(ids: string[]) {
  return request.post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
    '/occupants/batch-delete',
    { ids },
  )
}

/** 批量修改使用者字段（仅 SuperAdmin；仅提交的字段会更新） */
export type OccupantBatchUpdatePayload = {
  ids: string[]
  name?: string
  whatsapp?: string
  mobilePhone?: string
  contactPhone?: string
  email?: string
  fax?: string
  address?: string
  notifyChannels?: Array<'email' | 'sms' | 'whatsapp'>
  idCardNo?: string
  remark?: string
}

export function batchUpdateOccupantsApi(payload: OccupantBatchUpdatePayload) {
  return request
    .post<{ updated: number; requested: number }>('/occupants/batch-update', payload)
    .then((res) => {
      invalidateAgreementPdfCache()
      return res
    })
}

export function importOccupantsApi(items: OccupantWritePayload[]) {
  return request.post<ImportBatchResult>('/occupants/import', { items }, { silentError: true }).then((res) => {
    invalidateAgreementPdfCache()
    return res
  })
}
