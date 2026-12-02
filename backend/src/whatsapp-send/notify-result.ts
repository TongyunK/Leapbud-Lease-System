/** 自动通知结果原因码：跳过 vs 失败（供任务结果摘要展示） */

/** 视为「跳过」：不拉红任务、不计入发送失败 */
export const NOTIFY_SKIP_REASONS = new Set([
  'building_off',
  'already_sent',
  'job_off',
  'channel_off',
  'not_found',
  'no_building',
  'skipped',
])

/** 视为「失败」：缺联系方式等业务阻断 */
export const NOTIFY_FAIL_REASONS = new Set(['no_phone', 'no_email', 'send_failed', 'unknown'])

export function isNotifySkipReason(raw?: string | null): boolean {
  const v = String(raw || '')
    .trim()
    .toLowerCase()
  if (!v) return false
  if (NOTIFY_FAIL_REASONS.has(v)) return false
  return NOTIFY_SKIP_REASONS.has(v)
}

export function isNotifyFailReason(raw?: string | null): boolean {
  const v = String(raw || '')
    .trim()
    .toLowerCase()
  if (!v) return false
  if (NOTIFY_FAIL_REASONS.has(v)) return true
  // 非已知跳过码的异常文案一律当失败
  return !NOTIFY_SKIP_REASONS.has(v)
}

export function invoiceNotifyLabel(
  invoiceCode: string | null | undefined,
  id: string,
): string {
  return String(invoiceCode || '').trim() || id
}

/** 结果摘要条目：發票編號:reason_key（前端按语言翻译 reason） */
export function formatNotifyReasonEntry(
  invoiceCode: string | null | undefined,
  id: string,
  reason?: string | null,
): string {
  const label = invoiceNotifyLabel(invoiceCode, id)
  const key = String(reason || 'unknown').trim() || 'unknown'
  return `${label}:${key}`
}

export type NotifyOutcomeKind = 'ok' | 'skip' | 'fail'

/**
 * 归一单次发送结果（sendForInvoice／渠道结果）。
 * no_phone 虽可能带 skipped，仍记为失败。
 */
export function classifyNotifyOutcome(r: {
  ok?: boolean
  skipped?: boolean
  error?: string
  reason?: string
}): { kind: NotifyOutcomeKind; reason: string } {
  if (r.ok === true && !r.skipped) return { kind: 'ok', reason: '' }
  const reason = String(r.error || r.reason || (r.skipped ? 'skipped' : 'send_failed')).trim() ||
    'send_failed'
  if (r.ok === true && r.skipped) {
    if (isNotifyFailReason(reason)) return { kind: 'fail', reason }
    return { kind: 'skip', reason: reason || 'already_sent' }
  }
  if (r.skipped) {
    if (isNotifyFailReason(reason)) return { kind: 'fail', reason }
    return { kind: 'skip', reason }
  }
  if (r.ok === false || r.error) {
    if (!r.error && isNotifySkipReason(reason)) return { kind: 'skip', reason }
    return { kind: 'fail', reason }
  }
  return { kind: 'fail', reason }
}

/** 多渠道汇总：任一真实成功 → ok；否则有失败 → fail；全跳过 → skip */
export function summarizeNotifyChannelResults(
  results: Array<{ ok?: boolean; skipped?: boolean; error?: string; reason?: string }>,
): { kind: NotifyOutcomeKind; reason: string } {
  if (!results.length) return { kind: 'fail', reason: 'send_failed' }
  let hasOk = false
  let hasFail = false
  let hasSkip = false
  let failReason = ''
  let skipReason = ''
  for (const r of results) {
    const c = classifyNotifyOutcome(r)
    if (c.kind === 'ok') hasOk = true
    else if (c.kind === 'fail') {
      hasFail = true
      if (!failReason) failReason = c.reason
    } else {
      hasSkip = true
      if (!skipReason) skipReason = c.reason
    }
  }
  if (hasOk) return { kind: 'ok', reason: '' }
  if (hasFail) return { kind: 'fail', reason: failReason || 'send_failed' }
  if (hasSkip) return { kind: 'skip', reason: skipReason || 'skipped' }
  return { kind: 'fail', reason: 'send_failed' }
}
