export type ExpiringSoonUnit = 'day' | 'month'
export type ExpiringSoonStatusMode = 'all' | 'include' | 'exclude'

export type ContractExpiringSoonConfig = {
  amount: number
  unit: ExpiringSoonUnit
  statusMode: ExpiringSoonStatusMode
  statuses: string[]
}

/** 对应 system_settings 一键一值：mail_sending_email_* */
export type MailSmtpConfig = {
  host: string
  port: number
  secure: boolean
  email: string
  /** 已配置时接口回传 ********；保存时留空或掩码表示不改 */
  password: string
  fromName: string
  hasPassword: boolean
}

/** 对应 brand_* 一键一值；公开接口与设置页共用 */
export type BrandingConfig = {
  logoKey: string
  logoUrl: string
  themeColor: string
  title: string
  subtitle: string
}

/** WhatsApp 接入：API 密钥 + Webhook（敏感字段入库加密） */
export type WhatsappApiConfig = {
  /** YCloud／网关发送接口完整 URL，如 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly */
  ycloudApiUrl: string
  /** 已配置时管理端回传明文便于核对；保存时留空或掩码表示不改 */
  apiToken: string
  hasApiToken: boolean
  /** Webhook 回调完整 HTTPS 网址或路径（可编辑） */
  webhookCallbackUrl: string
  webhookVerifyToken: string
  hasWebhookVerifyToken: boolean
  webhookAppSecret: string
  hasWebhookAppSecret: boolean
  /** 公网文件根（无尾斜杠），附件归档 URL = {根}/files/whatsapp-send/... */
  publicFileBaseUrl: string
}

/** WhatsApp 自动通知：系统开关与参数 */
export type WhatsappAutoNotifyConfig = {
  receiptConfirmEnabled: boolean
  monthlyInvoiceEnabled: boolean
  paymentReminderEnabled: boolean
  lateFeeNotifyEnabled: boolean
  monthlyLeadDays: number
  reminderDaysBeforeDue: number
  /** 收款期限过后每隔 n 日开罰金／通知 */
  lateFeeIntervalDays: number
  lateFeeBaseAmount: number
}

export type SystemSettings = {
  rentInvoiceLeadDays: number
  loginMaxFailedAttempts: number
  loginLockoutMinutes: number
  loginCaptchaEnabled: boolean
  contractExpiringSoon: ContractExpiringSoonConfig
  mailSmtp: MailSmtpConfig
  branding: BrandingConfig
  whatsappApi: WhatsappApiConfig
  whatsappAutoNotify: WhatsappAutoNotifyConfig
  updatedAt: string | null
  updatedBy: string | null
}

export type UpdateSystemSettingsPayload = {
  rentInvoiceLeadDays: number
  loginMaxFailedAttempts: number
  loginLockoutMinutes: number
  loginCaptchaEnabled: boolean
  mailSmtp?: UpdateMailSmtpPayload
  branding?: UpdateBrandingPayload
  whatsappApi?: UpdateWhatsappApiPayload
}

export type UpdateWhatsappApiPayload = {
  ycloudApiUrl?: string
  apiToken?: string
  webhookCallbackUrl?: string
  webhookVerifyToken?: string
  webhookAppSecret?: string
  publicFileBaseUrl?: string
}

export type UpdateBrandingPayload = {
  logoKey?: string
  themeColor: string
  title: string
  subtitle: string
}

export type UpdateMailSmtpPayload = {
  host: string
  port: number
  secure: boolean
  email: string
  password?: string
  fromName?: string
}

export type UpdateContractExpiringSoonPayload = ContractExpiringSoonConfig
