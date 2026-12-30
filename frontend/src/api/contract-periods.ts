import request from './request'
import type { ImportBatchResult } from './customers'
import type { ContractPeriodListRecord } from '@/types/contract-period'
import { invalidateAgreementPdfCache } from './document-templates'

export type ContractPeriodWritePayload = {
  contractId?: string
  contractCode?: string
  /** 无合约编号时按房间解析合约（旧系统导入） */
  roomCode?: string
  /** 可选：与 roomCode 一起缩小合约范围 */
  customerName?: string
  dateType: string
  dateUnit?: string
  dateValue?: number
  startDate: string
  endDate: string
  sortOrder?: number
}

export type ContractPeriodListQuery = {
  keyword?: string
  contractId?: string
  customerNames?: string[]
  dateTypes?: string[]
  contractCodes?: string[]
  roomCodes?: string[]
  dateValues?: number[]
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  startDateFrom?: string
  startDateTo?: string
  endDateFrom?: string
  endDateTo?: string
  createdAtFrom?: string
  createdAtTo?: string
  updatedAtFrom?: string
  updatedAtTo?: string
  page?: number
  pageSize?: number
}

export type ContractPeriodListPage = {
  items: ContractPeriodListRecord[]
  total: number
  page: number
  pageSize: number
}

export function fetchContractPeriods(params?: ContractPeriodListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.contractId) query.contractId = params.contractId
  if (params?.customerNames?.length) query.customerNames = params.customerNames.join(',')
  if (params?.dateTypes?.length) query.dateTypes = params.dateTypes.join(',')
  if (params?.contractCodes?.length) query.contractCodes = params.contractCodes.join(',')
  if (params?.roomCodes?.length) query.roomCodes = params.roomCodes.join(',')
  if (params?.dateValues?.length) query.dateValues = params.dateValues.join(',')
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.startDateFrom) query.startDateFrom = params.startDateFrom
  if (params?.startDateTo) query.startDateTo = params.startDateTo
  if (params?.endDateFrom) query.endDateFrom = params.endDateFrom
  if (params?.endDateTo) query.endDateTo = params.endDateTo
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.updatedAtFrom) query.updatedAtFrom = params.updatedAtFrom
  if (params?.updatedAtTo) query.updatedAtTo = params.updatedAtTo
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<ContractPeriodListPage>('/contract-periods', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchContractPeriod(id: string) {
  return request.get<ContractPeriodListRecord>(`/contract-periods/${id}`)
}

export function createContractPeriodApi(payload: ContractPeriodWritePayload) {
  return request.post<ContractPeriodListRecord>('/contract-periods', payload).then((res) => {
    invalidateAgreementPdfCache(res.data?.contractId || payload.contractId)
    return res
  })
}

export function updateContractPeriodApi(
  id: string,
  payload: Partial<ContractPeriodWritePayload>,
) {
  return request
    .patch<ContractPeriodListRecord>(`/contract-periods/${id}`, payload)
    .then((res) => {
      invalidateAgreementPdfCache(res.data?.contractId || payload.contractId)
      return res
    })
}

export function deleteContractPeriodApi(id: string) {
  return request.delete<{ success: boolean }>(`/contract-periods/${id}`).then((res) => {
    invalidateAgreementPdfCache()
    return res
  })
}

export function batchDeleteContractPeriodsApi(ids: string[]) {
  return request
    .post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
      '/contract-periods/batch-delete',
      { ids },
    )
    .then((res) => {
      invalidateAgreementPdfCache()
      return res
    })
}

export function importContractPeriodsApi(items: ContractPeriodWritePayload[]) {
  return request.post<ImportBatchResult>('/contract-periods/import', { items }, { silentError: true }).then((res) => {
    invalidateAgreementPdfCache()
    return res
  })
}
