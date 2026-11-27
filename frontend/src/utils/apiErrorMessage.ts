/**
 * 从 axios／Nest 错误中抽出可读文案（避免弹窗出现 [object Object]）。
 */
export function extractApiErrorMessage(e: unknown, fallback = 'Request failed'): string {
  const ax = e as {
    response?: { data?: unknown }
    message?: unknown
  }
  const data = ax?.response?.data
  const fromData = coerceMessage(data)
  if (fromData) return fromData

  if (e instanceof Error && e.message.trim()) return e.message.trim()
  if (typeof ax?.message === 'string' && ax.message.trim()) return ax.message.trim()
  return fallback
}

function coerceMessage(raw: unknown, depth = 0): string {
  if (raw == null || depth > 4) return ''
  if (typeof raw === 'string') {
    const t = raw.trim()
    return t && t !== '[object Object]' ? t : ''
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw)
  if (Array.isArray(raw)) {
    const parts = raw.map((x) => coerceMessage(x, depth + 1)).filter(Boolean)
    return parts.join('；')
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    // Nest / YCloud 常见字段
    const nested =
      coerceMessage(obj.message, depth + 1) ||
      coerceMessage(obj.errorMessage, depth + 1) ||
      coerceMessage(obj.error_message, depth + 1) ||
      coerceMessage(obj.details, depth + 1) ||
      coerceMessage((obj.error_data as Record<string, unknown> | undefined)?.details, depth + 1) ||
      coerceMessage(obj.whatsappApiError, depth + 1) ||
      coerceMessage(obj.error, depth + 1)
    if (nested) return nested
  }
  return ''
}
