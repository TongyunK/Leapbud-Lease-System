import {
  HANDLER_RENT_INVOICE_DUE,
  HANDLER_WHATSAPP_FINAL_DUE,
  HANDLER_WHATSAPP_LATE_FEE,
  HANDLER_WHATSAPP_PAYMENT_REMINDER,
  HANDLER_WHATSAPP_RECEIPT_CONFIRM,
  SCHEDULED_JOB_HANDLER_META,
} from './scheduled-job.handlers'

/** 发送渠道（本阶段仅 whatsapp 接通） */
export const SCHEDULED_JOB_CHANNELS = ['whatsapp', 'email', 'sms'] as const
export type ScheduledJobChannel = (typeof SCHEDULED_JOB_CHANNELS)[number]

export type ScheduledJobTaskParams = {
  rentInvoiceLeadDays?: number
  /** 收款期限相对缴费期起日（发票日期）向后偏移天数 0–90 */
  paymentDueOffsetDays?: number
  /** 期限前催缴天数（不含收款日）：daysToDue ∈ [1, N] */
  reminderDaysBeforeDue?: number
  lateFeeIntervalDays?: number
  lateFeeBaseAmount?: number
  /** @deprecated 与 sendEnabled 同义；兼容旧 JSON */
  lateFeeNotifyEnabled?: boolean
  /** 是否走发送渠道（关则只跑开票／扫描，不发消息） */
  sendEnabled?: boolean
  channels?: ScheduledJobChannel[]
  /** WhatsApp 模板分类编码（可改；缺省用 handler 默认） */
  whatsappCategoryCode?: string
}

export type ScheduledJobTaskParamsFallback = {
  rentInvoiceLeadDays: number
  paymentDueOffsetDays: number
  reminderDaysBeforeDue: number
  lateFeeIntervalDays: number
  lateFeeBaseAmount: number
  lateFeeNotifyEnabled: boolean
}

const DEFAULT_CHANNELS: ScheduledJobChannel[] = ['whatsapp']

function asInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function asNum(v: unknown, fallback: number, min: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, n)
}

function asBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'true' || s === '1') return true
  if (s === 'false' || s === '0') return false
  return fallback
}

export function parseChannels(raw: unknown): ScheduledJobChannel[] {
  const list = Array.isArray(raw) ? raw : []
  const out: ScheduledJobChannel[] = []
  for (const x of list) {
    const s = String(x || '').trim().toLowerCase()
    if (
      (s === 'whatsapp' || s === 'email' || s === 'sms') &&
      !out.includes(s as ScheduledJobChannel)
    ) {
      out.push(s as ScheduledJobChannel)
    }
  }
  return out.length ? out : [...DEFAULT_CHANNELS]
}

export function hasChannel(
  params: ScheduledJobTaskParams | null | undefined,
  channel: ScheduledJobChannel,
): boolean {
  return parseChannels(params?.channels).includes(channel)
}

/** 是否允许发送：优先 sendEnabled，否则回退 lateFeeNotifyEnabled（旧逾期任务） */
export function isSendEnabled(params: ScheduledJobTaskParams | null | undefined): boolean {
  if (!params) return true
  if (params.sendEnabled != null) return !!params.sendEnabled
  if (params.lateFeeNotifyEnabled != null) return !!params.lateFeeNotifyEnabled
  return true
}

export function parseTaskParamsJson(raw: unknown): ScheduledJobTaskParams {
  let obj: Record<string, unknown> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const p = JSON.parse(raw)
      if (p && typeof p === 'object' && !Array.isArray(p)) obj = p as Record<string, unknown>
    } catch {
      obj = {}
    }
  }
  const out: ScheduledJobTaskParams = {}
  if (obj.rentInvoiceLeadDays != null || obj.monthlyLeadDays != null) {
    out.rentInvoiceLeadDays = asInt(
      obj.rentInvoiceLeadDays ?? obj.monthlyLeadDays,
      7,
      1,
      90,
    )
  }
  if (obj.paymentDueOffsetDays != null) {
    out.paymentDueOffsetDays = asInt(obj.paymentDueOffsetDays, 3, 0, 90)
  }
  if (obj.reminderDaysBeforeDue != null) {
    out.reminderDaysBeforeDue = asInt(obj.reminderDaysBeforeDue, 2, 1, 30)
  }
  if (obj.lateFeeIntervalDays != null) {
    out.lateFeeIntervalDays = asInt(obj.lateFeeIntervalDays, 3, 1, 90)
  }
  if (obj.lateFeeBaseAmount != null) {
    out.lateFeeBaseAmount = asNum(obj.lateFeeBaseAmount, 100, 0)
  }
  if (obj.sendEnabled != null) {
    out.sendEnabled = asBool(obj.sendEnabled, true)
  } else if (obj.lateFeeNotifyEnabled != null) {
    out.sendEnabled = asBool(obj.lateFeeNotifyEnabled, true)
  }
  if (obj.lateFeeNotifyEnabled != null) {
    out.lateFeeNotifyEnabled = asBool(obj.lateFeeNotifyEnabled, true)
  }
  if (obj.channels != null) {
    out.channels = parseChannels(obj.channels)
  }
  if (obj.whatsappCategoryCode != null) {
    const code = String(obj.whatsappCategoryCode || '')
      .trim()
      .toLowerCase()
    if (code) out.whatsappCategoryCode = code
  }
  return out
}

/** handler 默认 WhatsApp 模板分类 */
export function defaultWhatsappCategoryForHandler(handlerKey: string): string {
  return SCHEDULED_JOB_HANDLER_META[handlerKey]?.whatsappCategoryCode || ''
}

/** 任务参数中的分类，缺省回退 handler 默认 */
export function resolveWhatsappCategoryCode(
  handlerKey: string,
  params: ScheduledJobTaskParams | null | undefined,
): string {
  const fromParams = String(params?.whatsappCategoryCode || '')
    .trim()
    .toLowerCase()
  if (fromParams) return fromParams
  return defaultWhatsappCategoryForHandler(handlerKey)
}

/** 按 handler 合并任务 JSON + 系统设置回退，得到运行时完整参数 */
export function resolveTaskParamsForHandler(
  handlerKey: string,
  raw: unknown,
  fallback: ScheduledJobTaskParamsFallback,
): ScheduledJobTaskParams {
  const parsed = parseTaskParamsJson(raw)
  const channels = parsed.channels?.length ? parsed.channels : [...DEFAULT_CHANNELS]

  const sendEnabled =
    parsed.sendEnabled ??
    parsed.lateFeeNotifyEnabled ??
    (handlerKey === HANDLER_WHATSAPP_LATE_FEE ? fallback.lateFeeNotifyEnabled : true)

  const whatsappCategoryCode =
    parsed.whatsappCategoryCode || defaultWhatsappCategoryForHandler(handlerKey) || undefined

  if (handlerKey === HANDLER_RENT_INVOICE_DUE) {
    return {
      rentInvoiceLeadDays: parsed.rentInvoiceLeadDays ?? fallback.rentInvoiceLeadDays,
      paymentDueOffsetDays: parsed.paymentDueOffsetDays ?? fallback.paymentDueOffsetDays,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  if (handlerKey === HANDLER_WHATSAPP_PAYMENT_REMINDER) {
    return {
      reminderDaysBeforeDue: parsed.reminderDaysBeforeDue ?? fallback.reminderDaysBeforeDue,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  if (handlerKey === HANDLER_WHATSAPP_FINAL_DUE) {
    return { sendEnabled, channels, whatsappCategoryCode }
  }
  if (handlerKey === HANDLER_WHATSAPP_LATE_FEE) {
    return {
      lateFeeIntervalDays: parsed.lateFeeIntervalDays ?? fallback.lateFeeIntervalDays,
      lateFeeBaseAmount: parsed.lateFeeBaseAmount ?? fallback.lateFeeBaseAmount,
      lateFeeNotifyEnabled: sendEnabled,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  if (handlerKey === HANDLER_WHATSAPP_RECEIPT_CONFIRM) {
    return { sendEnabled, channels, whatsappCategoryCode }
  }
  return { sendEnabled, channels, whatsappCategoryCode }
}

/** 合并写入：保留未知键，按 handler 更新已知字段 */
export function mergeTaskParamsForHandler(
  handlerKey: string,
  existingRaw: unknown,
  patch: ScheduledJobTaskParams,
): Record<string, unknown> {
  const base =
    existingRaw && typeof existingRaw === 'object' && !Array.isArray(existingRaw)
      ? { ...(existingRaw as Record<string, unknown>) }
      : {}
  const next = { ...base }

  if (patch.channels != null) {
    next.channels = parseChannels(patch.channels)
  }
  if (patch.sendEnabled != null) {
    next.sendEnabled = asBool(patch.sendEnabled, true)
  } else if (patch.lateFeeNotifyEnabled != null) {
    next.sendEnabled = asBool(patch.lateFeeNotifyEnabled, true)
  }
  if (patch.whatsappCategoryCode != null) {
    const code = String(patch.whatsappCategoryCode || '')
      .trim()
      .toLowerCase()
    if (code) next.whatsappCategoryCode = code
    else delete next.whatsappCategoryCode
  }

  if (handlerKey === HANDLER_RENT_INVOICE_DUE) {
    if (patch.rentInvoiceLeadDays != null) {
      next.rentInvoiceLeadDays = asInt(patch.rentInvoiceLeadDays, 7, 1, 90)
    }
    if (patch.paymentDueOffsetDays != null) {
      next.paymentDueOffsetDays = asInt(patch.paymentDueOffsetDays, 3, 0, 90)
    }
    delete next.monthlyLeadDays
    delete next.reminderDaysBeforeDue
    delete next.lateFeeIntervalDays
    delete next.lateFeeBaseAmount
    delete next.lateFeeNotifyEnabled
  } else if (handlerKey === HANDLER_WHATSAPP_PAYMENT_REMINDER) {
    if (patch.reminderDaysBeforeDue != null) {
      next.reminderDaysBeforeDue = asInt(patch.reminderDaysBeforeDue, 2, 1, 30)
    }
    delete next.rentInvoiceLeadDays
    delete next.paymentDueOffsetDays
    delete next.monthlyLeadDays
    delete next.lateFeeIntervalDays
    delete next.lateFeeBaseAmount
    delete next.lateFeeNotifyEnabled
  } else if (handlerKey === HANDLER_WHATSAPP_FINAL_DUE) {
    delete next.rentInvoiceLeadDays
    delete next.paymentDueOffsetDays
    delete next.monthlyLeadDays
    delete next.reminderDaysBeforeDue
    delete next.lateFeeIntervalDays
    delete next.lateFeeBaseAmount
    delete next.lateFeeNotifyEnabled
  } else if (handlerKey === HANDLER_WHATSAPP_LATE_FEE) {
    if (patch.lateFeeIntervalDays != null) {
      next.lateFeeIntervalDays = asInt(patch.lateFeeIntervalDays, 3, 1, 90)
    }
    if (patch.lateFeeBaseAmount != null) {
      next.lateFeeBaseAmount = asNum(patch.lateFeeBaseAmount, 100, 0)
    }
    const notify =
      patch.sendEnabled != null
        ? asBool(patch.sendEnabled, true)
        : patch.lateFeeNotifyEnabled != null
          ? asBool(patch.lateFeeNotifyEnabled, true)
          : undefined
    if (notify != null) {
      next.sendEnabled = notify
      next.lateFeeNotifyEnabled = notify
    }
    delete next.rentInvoiceLeadDays
    delete next.paymentDueOffsetDays
    delete next.monthlyLeadDays
    delete next.reminderDaysBeforeDue
  } else if (handlerKey === HANDLER_WHATSAPP_RECEIPT_CONFIRM) {
    delete next.rentInvoiceLeadDays
    delete next.paymentDueOffsetDays
    delete next.monthlyLeadDays
    delete next.reminderDaysBeforeDue
    delete next.lateFeeIntervalDays
    delete next.lateFeeBaseAmount
    delete next.lateFeeNotifyEnabled
  }

  if (!next.channels) next.channels = [...DEFAULT_CHANNELS]
  if (next.sendEnabled == null) next.sendEnabled = true
  return next
}
