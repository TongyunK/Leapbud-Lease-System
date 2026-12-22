import { splitAutoRemarkLines } from './autoRemark'

/**
 * 发票系统备注展示（库内可存繁体／旧简体；列表／详情按当前语言格式化）。
 * 用户手填备注原样返回。自动备注多段按行展示。
 */

export type InvoiceRemarkTranslate = (
  key: string,
  values?: Record<string, string | number>,
) => string

/** 超时手续费备注：简／繁均可识别 */
const LATE_FEE_RE =
  /^(?:超时手续费|超時手續費)[（(](?:迟交|遲交)\s*(\d+)\s*天\s*[×xX]\s*(\d+)\s*[；;]\s*源票\s*(.+?)\s*[）)]\s*$/

/** 自动开票备注：僅「自動開票」，或舊數據「自動開票 + 编号／日期」 */
const AUTO_ISSUED_RE = /^(?:自動開票|自动开票)(?:\s+.+)?$/

const LATE_FEE_VOIDED = new Set([
  '源发票超时手续费已递进作废',
  '源發票超時手續費已遞進作廢',
])

function formatInvoiceRemarkLine(
  text: string,
  t: InvoiceRemarkTranslate,
): string {
  const late = text.match(LATE_FEE_RE)
  if (late) {
    return t('invoice.remarkTemplates.lateFee', {
      days: late[1]!,
      base: late[2]!,
      source: late[3]!.trim(),
    })
  }

  if (LATE_FEE_VOIDED.has(text)) {
    return t('invoice.remarkTemplates.lateFeeVoided')
  }

  if (AUTO_ISSUED_RE.test(text)) {
    return t('invoice.remarkTemplates.autoIssued')
  }

  return text
}

export function formatInvoiceRemark(
  raw: string | null | undefined,
  t: InvoiceRemarkTranslate,
): string {
  const lines = splitAutoRemarkLines(raw)
  if (!lines.length) return ''
  return lines.map((line) => formatInvoiceRemarkLine(line, t)).join('\n')
}

/** 发票／应收列表：系统备注按语言格式化后仍保持单行 */
export function formatInvoiceRemarkInline(
  raw: string | null | undefined,
  t: InvoiceRemarkTranslate,
): string {
  return formatInvoiceRemark(raw, t).replace(/\n/g, '｜')
}
