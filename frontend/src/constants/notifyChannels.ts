/** 联络人通知接收方式（与后端 occupants.notify_channels 一致） */
export const OCCUPANT_NOTIFY_CHANNELS = ['email', 'sms', 'whatsapp'] as const

export type OccupantNotifyChannel = (typeof OCCUPANT_NOTIFY_CHANNELS)[number]

/**
 * 表单可选渠道（已接通才展示；顺序：电邮 → WhatsApp）。
 * SMS 未接通，暂不出现在 UI；最终还须落在系统「已开放」集合内。
 */
export const OCCUPANT_NOTIFY_CHANNEL_OPTIONS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
]

/** 系统开放管理可选的全部渠道（含尚未接通的 SMS） */
export const SYSTEM_OPEN_NOTIFY_CHANNEL_OPTIONS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
  'sms',
]

/** 新建默认：Email + WhatsApp */
export const DEFAULT_OCCUPANT_NOTIFY_CHANNELS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
]

/** 系统未配置时默认开放 */
export const DEFAULT_OPEN_NOTIFY_CHANNELS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
]

export function parseOccupantNotifyChannels(raw: unknown): OccupantNotifyChannel[] {
  const parts: string[] = []
  if (Array.isArray(raw)) {
    for (const x of raw) parts.push(String(x ?? ''))
  } else if (typeof raw === 'string') {
    parts.push(...raw.split(/[,，;\s|]+/))
  } else if (raw == null) {
    return []
  } else {
    parts.push(String(raw))
  }
  const out: OccupantNotifyChannel[] = []
  for (const p of parts) {
    const s = p.trim().toLowerCase()
    if (
      (s === 'email' || s === 'sms' || s === 'whatsapp') &&
      !out.includes(s)
    ) {
      out.push(s)
    }
  }
  return out
}

export function formatOccupantNotifyChannels(
  channels: OccupantNotifyChannel[] | null | undefined,
  labelOf: (ch: OccupantNotifyChannel) => string,
): string {
  const list = channels || []
  if (!list.length) return ''
  return list.map(labelOf).join(' / ')
}

/** 联络人表单：已接通选项 ∩ 系统已开放（open 为 [] 表示全部关闭） */
export function occupantNotifyChannelOptionsForOpen(
  open: readonly OccupantNotifyChannel[] | null | undefined,
): OccupantNotifyChannel[] {
  const set = new Set(open == null ? DEFAULT_OPEN_NOTIFY_CHANNELS : open)
  return OCCUPANT_NOTIFY_CHANNEL_OPTIONS.filter((ch) => set.has(ch))
}

/** 新建默认 ∩ 已开放 */
export function defaultOccupantNotifyChannelsForOpen(
  open: readonly OccupantNotifyChannel[] | null | undefined,
): OccupantNotifyChannel[] {
  const set = new Set(open == null ? DEFAULT_OPEN_NOTIFY_CHANNELS : open)
  return DEFAULT_OCCUPANT_NOTIFY_CHANNELS.filter((ch) => set.has(ch))
}
