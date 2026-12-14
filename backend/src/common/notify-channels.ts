import {
  hasChannel,
  type ScheduledJobChannel,
  type ScheduledJobTaskParams,
} from '../scheduled-jobs/scheduled-job-task-params'

/** 联络人通知接收方式（与定时任务 channels 编码一致） */
export const OCCUPANT_NOTIFY_CHANNELS = ['email', 'sms', 'whatsapp'] as const
export type OccupantNotifyChannel = (typeof OCCUPANT_NOTIFY_CHANNELS)[number]

/** 新建联络人默认：已接通的 Email + WhatsApp */
export const DEFAULT_OCCUPANT_NOTIFY_CHANNELS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
]

/**
 * 系统层默认开放的发送方式（未配置库键时）。
 * SMS 未接通，默认不开放。
 */
export const DEFAULT_OPEN_NOTIFY_CHANNELS: OccupantNotifyChannel[] = [
  'email',
  'whatsapp',
]

function isChannel(v: string): v is OccupantNotifyChannel {
  return (OCCUPANT_NOTIFY_CHANNELS as readonly string[]).includes(v)
}

/** 解析库内／接口入参：逗号串、空格串或数组 → 去重有序列表 */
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
    if (isChannel(s) && !out.includes(s)) out.push(s)
  }
  return out
}

export function serializeOccupantNotifyChannels(
  channels: OccupantNotifyChannel[] | null | undefined,
): string {
  return (channels || []).join(',')
}

/**
 * 解析系统「已开放发送方式」。
 * - 未配置／空串 → 默认 Email + WhatsApp
 * - JSON `[]` → 明确全部关闭
 */
export function parseOpenNotifyChannels(raw: string | null | undefined): OccupantNotifyChannel[] {
  const text = String(raw ?? '').trim()
  if (!text) return [...DEFAULT_OPEN_NOTIFY_CHANNELS]
  try {
    const parsed = JSON.parse(text) as unknown
    if (Array.isArray(parsed)) return parseOccupantNotifyChannels(parsed)
  } catch {
    /* 兼容逗号串 */
  }
  return parseOccupantNotifyChannels(text)
}

export function serializeOpenNotifyChannels(
  channels: OccupantNotifyChannel[] | null | undefined,
): string {
  return JSON.stringify(parseOccupantNotifyChannels(channels ?? []))
}

/** 渠道是否在系统层开放（未传 open 时按默认开放集） */
export function isNotifyChannelOpen(
  openChannels: readonly OccupantNotifyChannel[] | null | undefined,
  channel: OccupantNotifyChannel,
): boolean {
  const open =
    openChannels == null ? DEFAULT_OPEN_NOTIFY_CHANNELS : (openChannels as OccupantNotifyChannel[])
  return open.includes(channel)
}

/** 默认联络人渠道 ∩ 系统已开放 */
export function defaultOccupantNotifyChannelsForOpen(
  openChannels: readonly OccupantNotifyChannel[] | null | undefined,
): OccupantNotifyChannel[] {
  const open =
    openChannels == null ? DEFAULT_OPEN_NOTIFY_CHANNELS : (openChannels as OccupantNotifyChannel[])
  return DEFAULT_OCCUPANT_NOTIFY_CHANNELS.filter((ch) => open.includes(ch))
}

/**
 * 校验并返回允许写入的渠道；含未开放项时抛错文案用 closed。
 * 返回 { ok, channels, closed }
 */
export function filterNotifyChannelsAgainstOpen(
  requested: OccupantNotifyChannel[],
  openChannels: readonly OccupantNotifyChannel[],
): { channels: OccupantNotifyChannel[]; closed: OccupantNotifyChannel[] } {
  const openSet = new Set(openChannels)
  const channels: OccupantNotifyChannel[] = []
  const closed: OccupantNotifyChannel[] = []
  for (const ch of requested) {
    if (openSet.has(ch)) {
      if (!channels.includes(ch)) channels.push(ch)
    } else if (!closed.includes(ch)) {
      closed.push(ch)
    }
  }
  return { channels, closed }
}

/**
 * 联络人是否接收该渠道。
 * 库内空串（旧数据未配置）→ 不限制，沿用任务渠道（兼容）。
 */
export function occupantWantsNotifyChannel(
  stored: string | null | undefined,
  channel: OccupantNotifyChannel,
): boolean {
  const list = parseOccupantNotifyChannels(stored)
  if (!list.length) return true
  return list.includes(channel)
}

/** 任务渠道 ∩ 联络人偏好 ∩ 系统开放 */
export function resolveOccupantSendChannels(
  jobParams: ScheduledJobTaskParams | null | undefined,
  occupantStored: string | null | undefined,
  openChannels?: readonly OccupantNotifyChannel[] | null,
): Record<ScheduledJobChannel, boolean> {
  const open =
    openChannels == null ? DEFAULT_OPEN_NOTIFY_CHANNELS : (openChannels as OccupantNotifyChannel[])
  const openSet = new Set(open)
  return {
    whatsapp:
      openSet.has('whatsapp') &&
      hasChannel(jobParams, 'whatsapp') &&
      occupantWantsNotifyChannel(occupantStored, 'whatsapp'),
    email:
      openSet.has('email') &&
      hasChannel(jobParams, 'email') &&
      occupantWantsNotifyChannel(occupantStored, 'email'),
    sms:
      openSet.has('sms') &&
      hasChannel(jobParams, 'sms') &&
      occupantWantsNotifyChannel(occupantStored, 'sms'),
  }
}
