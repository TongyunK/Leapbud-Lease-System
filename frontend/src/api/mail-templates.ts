import request from './request'
import type { MailFieldCatalogItem, MailTemplateRecord } from '@/types/mail-template'

export function fetchMailTemplates(params?: {
  activeOnly?: boolean
  fieldDomain?: string
  languageCode?: string
}) {
  const query: Record<string, string> = {}
  if (params?.activeOnly !== undefined) query.activeOnly = String(params.activeOnly)
  if (params?.fieldDomain) query.fieldDomain = params.fieldDomain
  if (params?.languageCode) query.languageCode = params.languageCode
  return request.get<MailTemplateRecord[]>('/mail-templates', {
    params: query,
    silentError: true,
  })
}

export function fetchMailFieldCatalog(domain?: string) {
  const query: Record<string, string> = {}
  if (domain) query.domain = domain
  return request.get<MailFieldCatalogItem[]>('/mail-templates/field-catalog', {
    params: query,
    silentError: true,
  })
}

export function createMailTemplateApi(payload: {
  code: string
  languageCode?: string
  name: string
  subject?: string
  bodyText?: string
  fieldDomain?: string
  remark?: string
  sortOrder?: number
  active?: boolean
}) {
  return request.post<MailTemplateRecord>('/mail-templates', payload, {
    silentError: true,
  })
}

export function updateMailTemplateApi(
  id: string,
  payload: {
    code?: string
    languageCode?: string
    name?: string
    subject?: string
    bodyText?: string
    fieldDomain?: string
    remark?: string
    sortOrder?: number
    active?: boolean
  },
) {
  return request.patch<MailTemplateRecord>(`/mail-templates/${id}`, payload, {
    silentError: true,
  })
}

export function deleteMailTemplateApi(id: string) {
  return request.delete<{ success: boolean }>(`/mail-templates/${id}`, {
    silentError: true,
  })
}

export function reorderMailTemplatesApi(items: Array<{ id: string; sortOrder: number }>) {
  return request.patch<{ success: boolean }>(
    '/mail-templates/reorder',
    { items },
    { silentError: true },
  )
}
