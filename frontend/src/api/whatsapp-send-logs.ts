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
