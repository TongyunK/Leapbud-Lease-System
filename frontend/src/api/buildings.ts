import request from './request'
import type { BuildingRecord } from '@/types/building'
import type { ImportBatchResult } from './customers'
import type { PaginatedResult } from '@/types/pagination'
import { invalidateAllPrintPdfCaches } from './document-templates'

export type BuildingWritePayload = {
  name: string
  address?: string
  addressEn?: string
  manager?: string
  managerPhone?: string
  email?: string
  workingHours?: string
  fpsId?: string
  bankAccountHolder?: string
  bankAccount?: string
  whatsappBusinessNumberId?: string | null
  whatsappAutoSendEnabled?: boolean
  whatsappReceiptConfirmEnabled?: boolean
  whatsappMonthlyInvoiceEnabled?: boolean
  whatsappPaymentReminderEnabled?: boolean
  whatsappLateFeeEnabled?: boolean
  chequePaymentBy?: string
  paymentAdvice?: string
  agreementTemplateId?: string | null
  invoiceTemplateId?: string | null
  receiptTemplateId?: string | null
  /** 按分类选择的 WhatsApp 发送模板 */
  whatsappCategoryTemplates?: Array<{ categoryId: string; templateId?: string | null }>
  active?: boolean
}

export type BuildingListQuery = {
  keyword?: string
  activeOnly?: boolean
  names?: string[]
  managers?: string[]
  active?: string[]
  whatsappAutoSendEnabled?: string[]
  createdBys?: string[]
  updatedBys?: string[]
  createdAtEmpty?: boolean
  updatedAtEmpty?: boolean
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  createdAtFrom?: string
  createdAtTo?: string
  updatedAtFrom?: string
  updatedAtTo?: string
  page?: number
  pageSize?: number
}

export type BuildingListPage = PaginatedResult<BuildingRecord>

export function fetchBuildings(params?: BuildingListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.activeOnly === true) query.activeOnly = 'true'
  if (params?.activeOnly === false) query.activeOnly = 'false'
  if (params?.names?.length) query.names = params.names.join(',')
  if (params?.managers?.length) query.managers = params.managers.join(',')
  if (params?.active?.length) query.active = params.active.join(',')
  if (params?.whatsappAutoSendEnabled?.length) {
    query.whatsappAutoSendEnabled = params.whatsappAutoSendEnabled.join(',')
  }
  if (params?.createdBys?.length) query.createdBys = params.createdBys.join(',')
  if (params?.updatedBys?.length) query.updatedBys = params.updatedBys.join(',')
  if (params?.createdAtEmpty) query.createdAtEmpty = 'true'
  if (params?.updatedAtEmpty) query.updatedAtEmpty = 'true'
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.updatedAtFrom) query.updatedAtFrom = params.updatedAtFrom
  if (params?.updatedAtTo) query.updatedAtTo = params.updatedAtTo
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<BuildingListPage>('/buildings', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchBuilding(id: string) {
  return request.get<BuildingRecord>(`/buildings/${id}`)
}

export function createBuildingApi(payload: BuildingWritePayload) {
  return request.post<BuildingRecord>('/buildings', payload)
}

export function updateBuildingApi(id: string, payload: Partial<BuildingWritePayload>) {
  return request.patch<BuildingRecord>(`/buildings/${id}`, payload).then((res) => {
    invalidateAllPrintPdfCaches()
    return res
  })
}

/** 列印模板 + WhatsApp 发送配置（buildings:otherSettings） */
export type BuildingNotifyConfigPayload = {
  agreementTemplateId?: string | null
  invoiceTemplateId?: string | null
  receiptTemplateId?: string | null
  whatsappBusinessNumberId?: string | null
  whatsappAutoSendEnabled?: boolean
  whatsappReceiptConfirmEnabled?: boolean
  whatsappMonthlyInvoiceEnabled?: boolean
  whatsappPaymentReminderEnabled?: boolean
  whatsappLateFeeEnabled?: boolean
  whatsappCategoryTemplates?: Array<{ categoryId: string; templateId?: string | null }>
}

export function updateBuildingNotifyConfigApi(id: string, payload: BuildingNotifyConfigPayload) {
  return request.patch<BuildingRecord>(`/buildings/${id}/notify-config`, payload).then((res) => {
    invalidateAllPrintPdfCaches()
    return res
  })
}

export function deleteBuildingApi(id: string) {
  return request.delete<{ success: boolean }>(`/buildings/${id}`)
}

export function batchDeleteBuildingsApi(ids: string[]) {
  return request.post<{ deleted: number; failed: number; failures: Array<{ id: string; message: string }> }>(
    '/buildings/batch-delete',
    { ids },
  )
}

/** 批量修改大厦字段（仅 SuperAdmin；仅提交的字段会更新） */
export type BuildingBatchUpdatePayload = {
  ids: string[]
  name?: string
  address?: string
  addressEn?: string
  manager?: string
  managerPhone?: string
  email?: string
  workingHours?: string
  fpsId?: string
  bankAccountHolder?: string
  bankAccount?: string
  chequePaymentBy?: string
  paymentAdvice?: string
  active?: boolean
}

export function batchUpdateBuildingsApi(payload: BuildingBatchUpdatePayload) {
  return request
    .post<{ updated: number; requested: number }>('/buildings/batch-update', payload)
    .then((res) => {
      invalidateAllPrintPdfCaches()
      return res
    })
}

export function importBuildingsApi(items: BuildingWritePayload[]) {
  return request.post<ImportBatchResult>('/buildings/import', { items }, { silentError: true }).then((res) => {
    invalidateAllPrintPdfCaches()
    return res
  })
}
