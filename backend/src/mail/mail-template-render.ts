/**
 * 邮件主题／正文占位渲染。
 * 支持列印模板风格 {key} 与双花括号 {{key}}；未知键保留原样。
 */

export type MailTemplateVars = Record<string, string | number | null | undefined>

/** 兼容旧占位名 → 列印字段名 */
const LEGACY_ALIASES: Record<string, string> = {
  name: 'customerName',
  room: 'roomCode',
  limitdate: 'paymentDueDate',
  date: 'paymentDate',
  receiptnum: 'receiptCode',
  /** 业务图示拼写 handing_fee → 逾期手續費合計 */
  handing_fee: 'lateFeeAmount',
  handling_fee: 'lateFeeAmount',
}

function resolveVar(vars: MailTemplateVars, rawKey: string): string {
  const key = String(rawKey || '').trim()
  if (!key) return ''
  const mapped = LEGACY_ALIASES[key] || key
  const v = vars[mapped] ?? vars[key]
  if (v === null || v === undefined) return ''
  return String(v)
}

export function renderMailTemplateText(template: string, vars: MailTemplateVars): string {
  const src = String(template ?? '')
  if (!src) return ''
  // {{key}} 优先，再 {key}（避免把 {{x}} 拆成两次）
  return src
    .replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_m, k: string) => resolveVar(vars, k))
    .replace(/\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}/g, (_m, k: string) => resolveVar(vars, k))
}

export function renderMailTemplate(
  subject: string,
  bodyText: string,
  vars: MailTemplateVars,
): { subject: string; text: string } {
  return {
    subject: renderMailTemplateText(subject, vars).trim() || '—',
    text: renderMailTemplateText(bodyText, vars),
  }
}

/** 邮件日期 YYYY-MM-DD（如 2026-11-30） */
export function formatMailDateYmd(d: Date | null | undefined): string {
  if (!d || Number.isNaN(d.getTime())) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** @deprecated 使用 formatMailDateYmd */
export const formatMailDateDmy = formatMailDateYmd
