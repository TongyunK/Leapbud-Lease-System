import { BadRequestException } from '@nestjs/common'
import { isWhatsappFieldKey, whatsappFieldByKey } from './whatsapp-field-catalog'

export type WhatsappSendMode = 'enqueue' | 'direct'

export type WhatsappHeaderMediaType = 'document' | 'image'

export type WhatsappParamHeaderRecipe = {
  type: WhatsappHeaderMediaType
  /** 白名单字段键，值须为可访问的媒体 URL */
  field: string
}

export type WhatsappParamRecipe = {
  /** body 文本参数字段键（顺序 = Meta 模板 {{1}}..{{n}}） */
  body: string[]
  /** 可选 header 媒体 */
  header?: WhatsappParamHeaderRecipe | null
}

export const DEFAULT_WHATSAPP_PARAM_RECIPE: WhatsappParamRecipe = {
  body: [],
  header: null,
}

export function parseWhatsappParamRecipe(raw: unknown): WhatsappParamRecipe {
  if (raw == null || raw === '') return { ...DEFAULT_WHATSAPP_PARAM_RECIPE, body: [] }
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text || text === '{}') return { ...DEFAULT_WHATSAPP_PARAM_RECIPE, body: [] }
    try {
      obj = JSON.parse(text)
    } catch {
      throw new BadRequestException('paramRecipe 须为合法 JSON')
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new BadRequestException('paramRecipe 须为对象')
  }
  const rec = obj as Record<string, unknown>
  const bodyRaw = rec.body
  const body = Array.isArray(bodyRaw)
    ? bodyRaw.map((v) => String(v ?? '').trim()).filter(Boolean)
    : []
  for (const key of body) {
    if (!isWhatsappFieldKey(key)) {
      throw new BadRequestException(`paramRecipe.body 含未知字段：${key}`)
    }
  }

  let header: WhatsappParamHeaderRecipe | null = null
  if (rec.header != null && rec.header !== '') {
    if (typeof rec.header !== 'object' || Array.isArray(rec.header)) {
      throw new BadRequestException('paramRecipe.header 须为对象或 null')
    }
    const h = rec.header as Record<string, unknown>
    const type = String(h.type || '').trim() as WhatsappHeaderMediaType
    const field = String(h.field || '').trim()
    if (type !== 'document' && type !== 'image') {
      throw new BadRequestException('paramRecipe.header.type 须为 document 或 image')
    }
    if (!field || !isWhatsappFieldKey(field)) {
      throw new BadRequestException(`paramRecipe.header.field 无效：${field || '(空)'}`)
    }
    const def = whatsappFieldByKey(field)
    if (!def?.media) {
      throw new BadRequestException(`字段「${field}」不可用作 header 媒体`)
    }
    header = { type, field }
  }

  return { body, header }
}

export function normalizeWhatsappSendMode(raw?: string | null): WhatsappSendMode {
  const v = String(raw || '').trim().toLowerCase()
  return v === 'enqueue' ? 'enqueue' : 'direct'
}

export function normalizeWhatsappLanguageCode(raw?: string | null): string {
  const v = String(raw || '').trim()
  return v || 'zh_HK'
}
