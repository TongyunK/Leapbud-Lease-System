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
      throw new BadRequestException('paramRecipe 須為合法 JSON')
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new BadRequestException('paramRecipe 須為物件')
  }
  const rec = obj as Record<string, unknown>
  const bodyRaw = rec.body
  const body = Array.isArray(bodyRaw)
    ? bodyRaw.map((v) => String(v ?? '').trim()).filter(Boolean)
    : []
  for (const key of body) {
    if (!isWhatsappFieldKey(key)) {
      throw new BadRequestException(`paramRecipe.body 含未知欄位：${key}`)
    }
  }

  let header: WhatsappParamHeaderRecipe | null = null
  if (rec.header != null && rec.header !== '') {
    if (typeof rec.header !== 'object' || Array.isArray(rec.header)) {
      throw new BadRequestException('paramRecipe.header 須為物件或 null')
    }
    const h = rec.header as Record<string, unknown>
    const type = String(h.type || '').trim() as WhatsappHeaderMediaType
    const field = String(h.field || '').trim()
    if (type !== 'document' && type !== 'image') {
      throw new BadRequestException('paramRecipe.header.type 須為 document 或 image')
    }
    if (!field || !isWhatsappFieldKey(field)) {
      throw new BadRequestException(`paramRecipe.header.field 無效：${field || '(空)'}`)
    }
    const def = whatsappFieldByKey(field)
    if (!def?.media) {
      throw new BadRequestException(`欄位「${field}」不可用作 header 媒體`)
    }
    header = { type, field }
  }

  return { body, header }
}

export function normalizeWhatsappSendMode(raw?: string | null): WhatsappSendMode {
  const v = String(raw || '').trim().toLowerCase()
  return v === 'enqueue' ? 'enqueue' : 'direct'
}

/** 与邮件模板语言对齐的常用码 */
export const WHATSAPP_LANGUAGE_ZH_HK = 'zh_HK'
export const WHATSAPP_LANGUAGE_EN_US = 'en_US'

/**
 * 归一 WhatsApp／Meta language.code。
 * zh* → zh_HK；en* → en_US；空 → zh_HK；其它原样保留（兼容自定义语言码）。
 */
export function normalizeWhatsappLanguageCode(raw?: string | null): string {
  const v = String(raw || '')
    .trim()
    .replace(/-/g, '_')
  if (!v) return WHATSAPP_LANGUAGE_ZH_HK
  const lower = v.toLowerCase()
  if (lower === 'en' || lower === 'en_us' || lower.startsWith('en_')) {
    return WHATSAPP_LANGUAGE_EN_US
  }
  if (lower === 'zh' || lower === 'zh_hk' || lower === 'zh_tw' || lower === 'zh_cn' || lower.startsWith('zh_')) {
    return WHATSAPP_LANGUAGE_ZH_HK
  }
  return v
}

/** 在已绑定模板中按界面／请求语言选型；无匹配则回退 zh_HK，再回退第一条 */
export function pickWhatsappTemplateByLanguage<T extends { languageCode?: string | null }>(
  templates: T[],
  locale?: string | null,
): T | null {
  if (!templates.length) return null
  const preferred = normalizeWhatsappLanguageCode(locale)
  const exact = templates.find((t) => normalizeWhatsappLanguageCode(t.languageCode) === preferred)
  if (exact) return exact
  const zh = templates.find(
    (t) => normalizeWhatsappLanguageCode(t.languageCode) === WHATSAPP_LANGUAGE_ZH_HK,
  )
  return zh || templates[0] || null
}
