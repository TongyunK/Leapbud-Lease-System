/** 邮件模板语言（暂定两种，与 WhatsApp 常用码对齐） */

export const MAIL_LANGUAGE_ZH_HK = 'zh_HK'
export const MAIL_LANGUAGE_EN_US = 'en_US'

export const MAIL_LANGUAGE_CODES = [MAIL_LANGUAGE_ZH_HK, MAIL_LANGUAGE_EN_US] as const

export type MailLanguageCode = (typeof MAIL_LANGUAGE_CODES)[number]

export type MailTemplateNameSuffix = 'zh' | 'en'

/** 创建／更新模板时只接受精确语言码 */
export function parseMailLanguageCodeStrict(raw?: string | null): MailLanguageCode | null {
  const v = String(raw || '').trim()
  if (v === MAIL_LANGUAGE_ZH_HK || v === MAIL_LANGUAGE_EN_US) return v
  return null
}

/**
 * 将系统 UI 语言／请求 locale／模板语言码归一为邮件模板语言。
 * zh-TW／zh／zh_HK／zh_TW → zh_HK；en／en_US／en-US → en_US。
 */
export function normalizeMailLanguageCode(raw?: string | null): MailLanguageCode {
  const v = String(raw || '')
    .trim()
    .replace(/-/g, '_')
  if (!v) return MAIL_LANGUAGE_ZH_HK
  const lower = v.toLowerCase()
  if (lower === 'en' || lower === 'en_us' || lower.startsWith('en_')) {
    return MAIL_LANGUAGE_EN_US
  }
  return MAIL_LANGUAGE_ZH_HK
}

/** 模板编码语言后缀：zh_HK→_zh，en_US→_en */
export function mailTemplateNameSuffix(lang: MailLanguageCode): MailTemplateNameSuffix {
  return lang === MAIL_LANGUAGE_EN_US ? 'en' : 'zh'
}

/** 去掉末尾 _zh／_en，得到场景基名（如 password_reset） */
export function stripMailTemplateNameSuffix(code: string): string {
  return String(code || '')
    .trim()
    .replace(/_(zh|en)$/i, '')
}

/**
 * 模板编码 = 场景基名 + _zh／_en。
 * 入参可为基名或已带后缀的编码；会按语言重写后缀。
 */
export function buildMailTemplateName(
  sceneOrName: string,
  lang: MailLanguageCode,
): string {
  const base = stripMailTemplateNameSuffix(sceneOrName)
  if (!base) return ''
  return `${base}_${mailTemplateNameSuffix(lang)}`
}

/**
 * 按邮件语言选择发件显示名：en_US 优先英文名，空则回退中文／默认。
 */
export function pickMailFromName(
  cfg: { fromName?: string | null; fromNameEn?: string | null },
  locale?: string | null,
): string {
  const zh = String(cfg.fromName || '').trim()
  const en = String(cfg.fromNameEn || '').trim()
  if (normalizeMailLanguageCode(locale) === MAIL_LANGUAGE_EN_US) {
    return en || zh
  }
  return zh || en
}
