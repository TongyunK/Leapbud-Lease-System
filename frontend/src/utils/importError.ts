import { extractApiErrorMessage } from '@/utils/apiErrorMessage'

const FIELD_LABELS: Record<string, { zh: string; en: string }> = {
  accountManagerId: { zh: '客戶經理', en: 'Account manager' },
  buildingId: { zh: '所屬大廈', en: 'Building' },
  customerCode: { zh: '客戶編號', en: 'Customer code' },
  name: { zh: '名稱', en: 'Name' },
  roomCode: { zh: '房間編號', en: 'Room code' },
  contractCode: { zh: '合約編號', en: 'Contract code' },
}

function fieldLabel(field: string, locale: string) {
  const hit = FIELD_LABELS[field]
  if (!hit) return field
  return locale.startsWith('en') ? hit.en : hit.zh
}

function humanizeOne(part: string, locale: string): string {
  const text = part.trim()
  if (!text) return ''
  const en = locale.startsWith('en')
  const item = text.match(/^items\.(\d+)\.(.+)$/i)
  const prefix = item ? (en ? `Row ${Number(item[1]) + 1}: ` : `第 ${Number(item[1]) + 1} 條：`) : ''
  const rest = item ? item[2] : text

  let m = rest.match(/^(\w+) must be a string$/i)
  if (m) {
    const label = fieldLabel(m[1], locale)
    return prefix + (en ? `${label} must be text` : `${label}格式不正確`)
  }
  m = rest.match(/^(\w+) must be longer than or equal to (\d+) characters$/i)
  if (m) {
    const label = fieldLabel(m[1], locale)
    return prefix + (en ? `${label} is required` : `${label}不能為空`)
  }
  m = rest.match(/^(\w+) should not be empty$/i)
  if (m) {
    const label = fieldLabel(m[1], locale)
    return prefix + (en ? `${label} is required` : `${label}不能為空`)
  }
  m = rest.match(/^(\w+) is required$/i)
  if (m) {
    const label = fieldLabel(m[1], locale)
    return prefix + (en ? `${label} is required` : `${label}不能為空`)
  }
  return prefix + rest
}

/** 把导入接口校验／业务错误整理成可读原因 */
export function humanizeImportErrorMessage(raw: string, locale = 'zh-TW'): string {
  const parts = raw
    .split(/[；;]/)
    .map((p) => humanizeOne(p, locale))
    .filter(Boolean)
  const unique: string[] = []
  const seen = new Set<string>()
  for (const p of parts) {
    const key = p.replace(/^第 \d+ 條：/, '').replace(/^Row \d+: /, '')
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(p)
  }
  return unique.slice(0, 8).join(locale.startsWith('en') ? '; ' : '；')
}

export function importCatchReason(e: unknown, fallback: string, locale = 'zh-TW'): string {
  const raw = extractApiErrorMessage(e, '')
  if (!raw) return fallback
  return humanizeImportErrorMessage(raw, locale) || fallback
}
