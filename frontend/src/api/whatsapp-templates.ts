import request from './request'
import type { WhatsappTemplate } from '@/types/whatsapp'

export function fetchWhatsappTemplates(params?: {
  activeOnly?: boolean
  categoryId?: string
  categoryCode?: string
}) {
  const query: Record<string, string> = {}
  if (params?.activeOnly !== undefined) query.activeOnly = String(params.activeOnly)
  if (params?.categoryId) query.categoryId = params.categoryId
  if (params?.categoryCode) query.categoryCode = params.categoryCode
  return request.get<WhatsappTemplate[]>('/whatsapp-templates', {
    params: query,
    silentError: true,
  })
}

export function createWhatsappTemplateApi(payload: {
  categoryId: string
  name: string
  code: string
  languageCode?: string
  remark?: string
  diagramKey?: string
  sortOrder?: number
  active?: boolean
}) {
  return request.post<WhatsappTemplate>('/whatsapp-templates', payload, {
    silentError: true,
  })
}

export function updateWhatsappTemplateApi(
  id: string,
  payload: {
    categoryId?: string
    name?: string
    code?: string
    languageCode?: string
    remark?: string
    diagramKey?: string
    sortOrder?: number
    active?: boolean
  },
) {
  return request.patch<WhatsappTemplate>(`/whatsapp-templates/${id}`, payload, {
    silentError: true,
  })
}

export function deleteWhatsappTemplateApi(id: string) {
  return request.delete<{ success: boolean }>(`/whatsapp-templates/${id}`, {
    silentError: true,
  })
}

export function reorderWhatsappTemplatesApi(items: Array<{ id: string; sortOrder: number }>) {
  return request.patch<{ success: boolean }>(
    '/whatsapp-templates/reorder',
    { items },
    { silentError: true },
  )
}
