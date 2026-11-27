/** 与后端 scheduled-job-result-message 对齐的结果摘要结构 */

export type ScheduledJobResultPart =
  | { k: 'rentCreated'; n: number }
  | { k: 'rentBlockedSigning'; n: number }
  | { k: 'monthlyWa'; n: number }
  | { k: 'waFailed'; n: number }
  | { k: 'paymentReminders'; n: number }
  | { k: 'finalDueReminders'; n: number }
  | { k: 'lateFeeInvoices'; n: number }
  | { k: 'lateFeeWa'; n: number }
  | { k: 'failed'; n: number }
  | { k: 'failReasons'; text: string }
  | { k: 'eventOnly'; text: string }

export type ScheduledJobResultPayload = {
  v: 1
  parts: ScheduledJobResultPart[]
}

export type ScheduledJobResultChip = {
  text: string
  fail?: boolean
}

function isResultPart(v: unknown): v is ScheduledJobResultPart {
  if (!v || typeof v !== 'object') return false
  const k = (v as { k?: unknown }).k
  return typeof k === 'string' && k.length > 0
}

export function parseScheduledJobResultPayload(
  message: string | null | undefined,
): ScheduledJobResultPayload | null {
  const raw = String(message || '').trim()
  if (!raw.startsWith('{')) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ScheduledJobResultPayload>
    if (parsed?.v !== 1 || !Array.isArray(parsed.parts)) return null
    const parts = parsed.parts.filter(isResultPart)
    if (!parts.length) return null
    return { v: 1, parts }
  } catch {
    return null
  }
}

type Translate = (key: string, params?: Record<string, unknown>) => string

/** 将结构化结果转为展示芯片；旧纯文本按「；」拆分兜底 */
export function formatScheduledJobResultChips(
  message: string | null | undefined,
  t: Translate,
): ScheduledJobResultChip[] {
  const payload = parseScheduledJobResultPayload(message)
  if (payload) {
    return payload.parts.map((part) => {
      switch (part.k) {
        case 'rentCreated':
          return { text: t('scheduledJob.result.rentCreated', { n: part.n }) }
        case 'rentBlockedSigning':
          return { text: t('scheduledJob.result.rentBlockedSigning', { n: part.n }) }
        case 'monthlyWa':
          return { text: t('scheduledJob.result.monthlyWa', { n: part.n }) }
        case 'waFailed':
          return { text: t('scheduledJob.result.waFailed', { n: part.n }), fail: true }
        case 'paymentReminders':
          return { text: t('scheduledJob.result.paymentReminders', { n: part.n }) }
        case 'finalDueReminders':
          return { text: t('scheduledJob.result.finalDueReminders', { n: part.n }) }
        case 'lateFeeInvoices':
          return { text: t('scheduledJob.result.lateFeeInvoices', { n: part.n }) }
        case 'lateFeeWa':
          return { text: t('scheduledJob.result.lateFeeWa', { n: part.n }) }
        case 'failed':
          return { text: t('scheduledJob.result.failed', { n: part.n }), fail: true }
        case 'failReasons':
          return {
            text: t('scheduledJob.result.failReasons', { text: part.text }),
            fail: true,
          }
        case 'eventOnly':
          return { text: part.text || t('scheduledJob.result.eventOnly') }
        default:
          return { text: String((part as { k: string }).k) }
      }
    })
  }

  const raw = String(message || '').trim()
  if (!raw) return []
  return raw
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text) => ({
      text,
      fail: /失敗|失败|原因|error|Error|Exception/i.test(text),
    }))
}
