/** 系统设置键：WhatsApp 自动通知（JSON） */
export const SETTING_WHATSAPP_AUTO_NOTIFY = 'whatsapp_auto_notify'

export type WhatsappAutoNotifyConfig = {
  /** 系统总开关：收据确认 */
  receiptConfirmEnabled: boolean
  /** 系统总开关：周期缴费发票（开票首发 + 收款期限前非末日催缴） */
  monthlyInvoiceEnabled: boolean
  /** 系统总开关：最后缴费日（收款期限当天） */
  paymentReminderEnabled: boolean
  /** 系统总开关：超时手续费通知（开票仍看大厦 lateFee；本项控制是否发 WhatsApp） */
  lateFeeNotifyEnabled: boolean
  /**
   * 开票提前天数（发送任务维护；保存时同步 rent_invoice_lead_days，供自动开票／首发共用）
   */
  monthlyLeadDays: number
  /**
   * 收款期限前几天起每日催缴（不含收款日；最后缴费日由独立自动任务处理）。
   * 例 2 → due-2／due-1 发周期缴费发票
   */
  reminderDaysBeforeDue: number
  /**
   * 收款期限过后，每隔 n 日开手续费票／发通知（从逾期第 1 天起）。
   * 例 n=3 → 迟交天数 1,4,7,10…；金额 = 迟交天数 × 基数
   */
  lateFeeIntervalDays: number
  /** 手续费基数；金额 = 迟交天数 × 基数 */
  lateFeeBaseAmount: number
}

export const DEFAULT_WHATSAPP_AUTO_NOTIFY: WhatsappAutoNotifyConfig = {
  receiptConfirmEnabled: true,
  monthlyInvoiceEnabled: true,
  paymentReminderEnabled: true,
  lateFeeNotifyEnabled: true,
  monthlyLeadDays: 7,
  /** 期限前催缴天数（不含收款日）；旧值「含收款日」已在迁移中减 1 */
  reminderDaysBeforeDue: 2,
  lateFeeIntervalDays: 3,
  lateFeeBaseAmount: 100,
}

function asBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'true' || s === '1') return true
  if (s === 'false' || s === '0') return false
  return fallback
}

function asInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** 是否为逾期开手续费／通知日：迟交天数 ∈ {1, 1+n, 1+2n, …} */
export function isLateFeeScheduleDay(daysLate: number, intervalDays: number): boolean {
  const n = Math.max(1, Math.trunc(intervalDays) || 1)
  const d = Math.trunc(daysLate)
  if (!Number.isFinite(d) || d < 1) return false
  return (d - 1) % n === 0
}

/** 旧版 lateFeeDayOffsets → 间隔；无法推断则用默认 */
function intervalFromLegacyOffsets(raw: unknown, fallback: number): number {
  let list: number[] = []
  if (Array.isArray(raw)) {
    list = raw
      .map((x) => Math.trunc(Number(x)))
      .filter((x) => Number.isFinite(x) && x >= 1)
      .sort((a, b) => a - b)
  } else if (typeof raw === 'string') {
    list = raw
      .split(/[,，\s]+/)
      .map((x) => Math.trunc(Number(x)))
      .filter((x) => Number.isFinite(x) && x >= 1)
      .sort((a, b) => a - b)
  }
  if (list.length >= 2) {
    const gap = list[1]! - list[0]!
    if (gap >= 1 && gap <= 90) return gap
  }
  return fallback
}

export function parseWhatsappAutoNotifyConfig(raw: string | null | undefined): WhatsappAutoNotifyConfig {
  const base = { ...DEFAULT_WHATSAPP_AUTO_NOTIFY }
  const text = String(raw ?? '').trim()
  if (!text) return base
  try {
    const obj = JSON.parse(text) as Record<string, unknown>
    let lateFeeIntervalDays = base.lateFeeIntervalDays
    if (obj.lateFeeIntervalDays != null && String(obj.lateFeeIntervalDays).trim() !== '') {
      lateFeeIntervalDays = asInt(obj.lateFeeIntervalDays, base.lateFeeIntervalDays, 1, 90)
    } else if (obj.lateFeeDayOffsets != null) {
      lateFeeIntervalDays = intervalFromLegacyOffsets(obj.lateFeeDayOffsets, base.lateFeeIntervalDays)
    }
    return {
      receiptConfirmEnabled: asBool(obj.receiptConfirmEnabled, base.receiptConfirmEnabled),
      monthlyInvoiceEnabled: asBool(obj.monthlyInvoiceEnabled, base.monthlyInvoiceEnabled),
      paymentReminderEnabled: asBool(obj.paymentReminderEnabled, base.paymentReminderEnabled),
      lateFeeNotifyEnabled: asBool(obj.lateFeeNotifyEnabled, base.lateFeeNotifyEnabled),
      monthlyLeadDays: asInt(obj.monthlyLeadDays, base.monthlyLeadDays, 1, 90),
      reminderDaysBeforeDue: asInt(obj.reminderDaysBeforeDue, base.reminderDaysBeforeDue, 1, 30),
      lateFeeIntervalDays,
      lateFeeBaseAmount: asInt(obj.lateFeeBaseAmount, base.lateFeeBaseAmount, 1, 100000),
    }
  } catch {
    return base
  }
}

export function normalizeWhatsappAutoNotifyInput(
  input: Partial<WhatsappAutoNotifyConfig> | null | undefined,
): WhatsappAutoNotifyConfig {
  return parseWhatsappAutoNotifyConfig(JSON.stringify(input ?? {}))
}
