import request from './request'
import type { WhatsappFieldCatalogItem } from '@/types/whatsapp'

export function fetchWhatsappFieldCatalog(domain?: string) {
  const params: Record<string, string> = {}
  if (domain) params.domain = domain
  return request.get<WhatsappFieldCatalogItem[]>('/whatsapp-send/field-catalog', {
    params,
    silentError: true,
  })
}
