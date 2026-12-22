import request from './request'
import type {
  BrandingConfig,
  SystemSettings,
  UpdateBrandingPayload,
  UpdateContractExpiringSoonPayload,
  UpdateMailSmtpPayload,
  UpdateMcpPayload,
  UpdateSystemSettingsPayload,
  UpdateWhatsappApiPayload,
} from '@/types/system-setting'

export function fetchSystemSettings() {
  return request.get<SystemSettings>('/system-settings')
}

/** 公开：登录页／侧栏品牌（无需登录） */
export function fetchPublicBrandingApi() {
  return request.get<BrandingConfig>('/system-settings/branding', { silentError: true })
}

export function updateSystemSettingsApi(payload: UpdateSystemSettingsPayload) {
  return request.put<SystemSettings>('/system-settings', payload)
}

/** SuperAdmin：更新合約「即將到期」篩選條件 */
export function updateContractExpiringSoonApi(payload: UpdateContractExpiringSoonPayload) {
  return request.put<SystemSettings>('/system-settings/contract-expiring-soon', payload)
}

/** SuperAdmin：更新 MCP 公网服务地址与名称 */
export function updateMcpPublicUrlApi(payload: UpdateMcpPayload) {
  return request.put<SystemSettings>('/system-settings/mcp', payload, { silentError: true })
}

export function updateMailSmtpApi(payload: UpdateMailSmtpPayload) {
  return request.put<SystemSettings>('/system-settings/mail-smtp', payload)
}

export function updateBrandingApi(payload: UpdateBrandingPayload) {
  return request.put<SystemSettings>('/system-settings/branding', payload)
}

export function updateWhatsappApiApi(payload: UpdateWhatsappApiPayload) {
  return request.put<SystemSettings>('/system-settings/whatsapp-api', payload, {
    silentError: true,
  })
}

export function updateWhatsappAutoNotifyApi(payload: import('@/types/system-setting').WhatsappAutoNotifyConfig) {
  return request.put<SystemSettings>('/system-settings/whatsapp-auto-notify', payload, {
    silentError: true,
  })
}

/** 轻量：已开放通知渠道（登录即可；表单筛选用） */
export function fetchOpenNotifyChannelsApi() {
  return request.get<{ channels: Array<'email' | 'sms' | 'whatsapp'> }>(
    '/system-settings/open-notify-channels',
    { silentError: true },
  )
}

/** 轻量：发票收款期限偏移天数（登录即可；勿拉完整系统设置） */
export function fetchBillingDefaultsApi() {
  return request.get<{ rentPaymentDueOffsetDays: number }>(
    '/system-settings/billing-defaults',
    { silentError: true },
  )
}

export function updateOpenNotifyChannelsApi(payload: {
  channels: Array<'email' | 'sms' | 'whatsapp'>
}) {
  return request.put<SystemSettings>('/system-settings/open-notify-channels', payload, {
    silentError: true,
  })
}
