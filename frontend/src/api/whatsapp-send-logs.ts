import request from './request'
import type { ImportBatchResult } from './customers'
import type { PaginatedResult } from '@/types/pagination'
import type { WhatsappSendLogListQuery, WhatsappSendLogRecord } from '@/types/whatsapp-send-log'
import type { WhatsappSendLogImportPayload } from '@/utils/whatsappSendLogExport'

export function fetchWhatsappSendLogs(params?: WhatsappSendLogListQuery) {
  const query: Record<string, string | number> = {}
  if (params?.keyword) query.keyword = params.keyword
  if (params?.status) query.status = params.status
  if (params?.statuses) query.statuses = params.statuses
  if (params?.categoryCode) query.categoryCode = params.categoryCode
  if (params?.categoryCodes) query.categoryCodes = params.categoryCodes
  if (params?.channels) query.channels = params.channels
  if (params?.sendCodes) query.sendCodes = params.sendCodes
  if (params?.toNumbers) query.toNumbers = params.toNumbers
  if (params?.customerNames) query.customerNames = params.customerNames
  if (params?.contractCodes) query.contractCodes = params.contractCodes
  if (params?.templateCodes) query.templateCodes = params.templateCodes
  if (params?.invoiceCodes) query.invoiceCodes = params.invoiceCodes
  if (params?.receiptCodes) query.receiptCodes = params.receiptCodes
  if (params?.createdAtFrom) query.createdAtFrom = params.createdAtFrom
  if (params?.createdAtTo) query.createdAtTo = params.createdAtTo
  if (params?.updatedAtFrom) query.updatedAtFrom = params.updatedAtFrom
  if (params?.updatedAtTo) query.updatedAtTo = params.updatedAtTo
  if (params?.sortBy) query.sortBy = params.sortBy
  if (params?.sortDir) query.sortDir = params.sortDir
  if (params?.page != null) query.page = params.page
  if (params?.pageSize != null) query.pageSize = params.pageSize
  return request.get<PaginatedResult<WhatsappSendLogRecord>>('/whatsapp-send/logs', {
    params: Object.keys(query).length ? query : undefined,
  })
}

export function fetchWhatsappSendLog(id: string) {
  return request.get<WhatsappSendLogRecord>(`/whatsapp-send/logs/${id}`, { silentError: true })
}

/** 按 YCloud 发送 ID 检索并回写送达／阅读状态 */
export function refreshWhatsappSendLogStatus(id: string) {
  return request.post<WhatsappSendLogRecord>(
    `/whatsapp-send/logs/${encodeURIComponent(id)}/refresh-status`,
    undefined,
    { silentError: true },
  )
}

export type WhatsappSendLogRefreshBatchResult = {
  total: number
  ok: number
  fail: number
  failures: Array<{ id: string; message: string }>
}

/** 批量检索状态（后端并发限流，单批最多 100 条） */
export function refreshWhatsappSendLogStatusBatch(ids: string[]) {
  return request.post<WhatsappSendLogRefreshBatchResult>(
    '/whatsapp-send/logs/refresh-status-batch',
    { ids },
    { silentError: true },
  )
}

export function importWhatsappSendLogsApi(items: WhatsappSendLogImportPayload[]) {
  return request.post<ImportBatchResult>(
    '/whatsapp-send/logs/import-batch',
    { items },
    { silentError: true },
  )
}
