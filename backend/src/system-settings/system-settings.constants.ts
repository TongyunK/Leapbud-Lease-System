/** 租金自动开票：距缴费周期开始日提前多少天开票（含当天） */
export const SETTING_RENT_INVOICE_LEAD_DAYS = 'rent_invoice_lead_days'

/** 默认提前天数（与历史硬编码一致） */
export const DEFAULT_RENT_INVOICE_LEAD_DAYS = 7

/** 租金自动开票：收款期限相对缴费期起日（发票日期）向后偏移天数 */
export const SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS = 'rent_payment_due_offset_days'

/** 默认收款期限偏移天数 */
export const DEFAULT_RENT_PAYMENT_DUE_OFFSET_DAYS = 3

/** 登录：连续密码错误达到此次数后锁定 */
export const SETTING_LOGIN_MAX_FAILED_ATTEMPTS = 'login_max_failed_attempts'
/** 登录：锁定冷却分钟数 */
export const SETTING_LOGIN_LOCKOUT_MINUTES = 'login_lockout_minutes'
/** 登录：是否开启图形验证码（防机器人） */
export const SETTING_LOGIN_CAPTCHA_ENABLED = 'login_captcha_enabled'
/** 登录：是否开启无操作自动登出 */
export const SETTING_LOGIN_IDLE_LOGOUT_ENABLED = 'login_idle_logout_enabled'
/** 登录：无操作自动登出分钟数 */
export const SETTING_LOGIN_IDLE_LOGOUT_MINUTES = 'login_idle_logout_minutes'

export const DEFAULT_LOGIN_MAX_FAILED_ATTEMPTS = 5
export const DEFAULT_LOGIN_LOCKOUT_MINUTES = 15
export const DEFAULT_LOGIN_CAPTCHA_ENABLED = false
export const DEFAULT_LOGIN_IDLE_LOGOUT_ENABLED = false
export const DEFAULT_LOGIN_IDLE_LOGOUT_MINUTES = 30

export const LOGIN_SETTING_KEYS = [
  SETTING_LOGIN_MAX_FAILED_ATTEMPTS,
  SETTING_LOGIN_LOCKOUT_MINUTES,
  SETTING_LOGIN_CAPTCHA_ENABLED,
  SETTING_LOGIN_IDLE_LOGOUT_ENABLED,
  SETTING_LOGIN_IDLE_LOGOUT_MINUTES,
] as const

export const LOGIN_SETTING_META: Record<
  (typeof LOGIN_SETTING_KEYS)[number],
  { label: string; remark: string; sortOrder: number; defaultValue: string }
> = {
  [SETTING_LOGIN_MAX_FAILED_ATTEMPTS]: {
    label: '登入密碼連續錯誤鎖定次數',
    remark: '同一帳號連續輸錯密碼達到此次數後進入冷卻鎖定。範圍 1–30，預設 5。',
    sortOrder: 50,
    defaultValue: String(DEFAULT_LOGIN_MAX_FAILED_ATTEMPTS),
  },
  [SETTING_LOGIN_LOCKOUT_MINUTES]: {
    label: '登入鎖定冷卻分鐘數',
    remark: '觸發鎖定後須等待多少分鐘才能再次嘗試登入。範圍 1–1440，預設 15。',
    sortOrder: 51,
    defaultValue: String(DEFAULT_LOGIN_LOCKOUT_MINUTES),
  },
  [SETTING_LOGIN_CAPTCHA_ENABLED]: {
    label: '登入機器人驗證',
    remark: '開啟後登入頁須輸入圖形驗證碼。預設關閉。',
    sortOrder: 52,
    defaultValue: DEFAULT_LOGIN_CAPTCHA_ENABLED ? 'true' : 'false',
  },
  [SETTING_LOGIN_IDLE_LOGOUT_ENABLED]: {
    label: '無操作自動登出',
    remark: '開啟後，使用者連續無操作達到設定時長將自動登出。預設關閉。',
    sortOrder: 53,
    defaultValue: DEFAULT_LOGIN_IDLE_LOGOUT_ENABLED ? 'true' : 'false',
  },
  [SETTING_LOGIN_IDLE_LOGOUT_MINUTES]: {
    label: '無操作自動登出分鐘數',
    remark: '連續無鍵盤／滑鼠等操作達到此分鐘數後自動登出。範圍 1–1440，預設 30。',
    sortOrder: 54,
    defaultValue: String(DEFAULT_LOGIN_IDLE_LOGOUT_MINUTES),
  },
}

export function parseLoginMaxFailedAttempts(raw: string | null | undefined): number {
  const n = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LOGIN_MAX_FAILED_ATTEMPTS
  return Math.min(30, n)
}

export function parseLoginLockoutMinutes(raw: string | null | undefined): number {
  const n = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LOGIN_LOCKOUT_MINUTES
  return Math.min(1440, n)
}

export function parseLoginCaptchaEnabled(raw: string | null | undefined): boolean {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return DEFAULT_LOGIN_CAPTCHA_ENABLED
  return s === 'true' || s === '1' || s === 'yes' || s === 'on'
}

export function parseLoginIdleLogoutEnabled(raw: string | null | undefined): boolean {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return DEFAULT_LOGIN_IDLE_LOGOUT_ENABLED
  return s === 'true' || s === '1' || s === 'yes' || s === 'on'
}

export function parseLoginIdleLogoutMinutes(raw: string | null | undefined): number {
  const n = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LOGIN_IDLE_LOGOUT_MINUTES
  return Math.min(1440, n)
}

/**
 * MCP 公网服务地址（Streamable HTTP，无尾斜杠）
 * 个人设置「MCP API Key」页展示给 Agent 配置；仅 SuperAdmin 可改。
 * 未填时回退：环境变量 → 公网文件根+/mcp → 本地默认 http://127.0.0.1:{PORT}/mcp
 */
export const SETTING_MCP_PUBLIC_URL = 'mcp_public_url'

/** MCP 在 Agent 配置 JSON 与握手中的名称；默认 leapbud */
export const SETTING_MCP_SERVER_NAME = 'mcp_server_name'

/** 路径后缀：站点根 + /mcp（业界常见挂载点） */
export const MCP_PATH_SUFFIX = '/mcp'

/** 本地开发默认（与 .env.example PORT=3410 对齐；运行时按 PORT 拼） */
export const DEFAULT_MCP_PUBLIC_URL = 'http://127.0.0.1:3410/mcp'

/** 个人 API Key 页配置 JSON 的 mcpServers 键名默认值 */
export const DEFAULT_MCP_SERVER_NAME = 'leapbud'

/** MCP 名称：字母或数字开头，其后可为字母、数字、下划线、连字符，最长 64 */
export const MCP_SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export const MCP_SETTING_KEYS = [SETTING_MCP_PUBLIC_URL, SETTING_MCP_SERVER_NAME] as const

export const MCP_SETTING_META: Record<
  (typeof MCP_SETTING_KEYS)[number],
  { label: string; remark: string; sortOrder: number; defaultValue: string }
> = {
  [SETTING_MCP_PUBLIC_URL]: {
    label: 'MCP 服务地址',
    remark:
      '对外 Agent（Manus／Cursor／豆包等）接入用的完整 MCP URL。生产一般为 https://你的域名/mcp（无尾斜杠）。未填时依次回退：环境变量 MCP_PUBLIC_URL → 公网文件根+/mcp → 本地 http://127.0.0.1:{PORT}/mcp',
    sortOrder: 70,
    defaultValue: DEFAULT_MCP_PUBLIC_URL,
  },
  [SETTING_MCP_SERVER_NAME]: {
    label: 'MCP 名称',
    remark:
      '写入个人 API Key 页配置 JSON 的 mcpServers 键名，并作为 MCP 握手 server name。默认 leapbud。仅字母数字开头，可含下划线与连字符，最长 64。',
    sortOrder: 71,
    defaultValue: DEFAULT_MCP_SERVER_NAME,
  },
}

/** 规范化 MCP URL：去空白与尾斜杠 */
export function normalizeMcpPublicUrl(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/\/+$/, '')
}

/** 规范化 MCP 名称：去空白；空则回默认 leapbud */
export function normalizeMcpServerName(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim()
  return s || DEFAULT_MCP_SERVER_NAME
}

/** 校验 MCP 名称是否可作为配置 JSON 键名 */
export function isValidMcpServerName(raw: string | null | undefined): boolean {
  return MCP_SERVER_NAME_RE.test(String(raw ?? '').trim())
}

/** 由站点公网根拼出 MCP 地址 */
export function mcpUrlFromSiteRoot(siteRoot: string | null | undefined): string {
  const root = String(siteRoot ?? '')
    .trim()
    .replace(/\/+$/, '')
  if (!root) return ''
  if (/\/mcp$/i.test(root)) return root
  return `${root}${MCP_PATH_SUFFIX}`
}

/** 本地默认 MCP 地址（读 PORT，缺省 3410） */
export function defaultLocalMcpPublicUrl(): string {
  const port = Number.parseInt(String(process.env.PORT || '3410'), 10)
  const p = Number.isFinite(port) && port > 0 ? port : 3410
  return `http://127.0.0.1:${p}${MCP_PATH_SUFFIX}`
}

/**
 * 解析最终对外 MCP URL（个人 Key 页／配置 JSON 用）
 * 优先级：系统设置 → 环境变量 → 公网文件根+/mcp → 本地默认
 */
export function resolveMcpPublicUrlValue(opts: {
  setting?: string | null
  publicFileBase?: string | null
}): string {
  const fromSetting = normalizeMcpPublicUrl(opts.setting)
  if (fromSetting) return fromSetting
  const fromEnv = normalizeMcpPublicUrl(process.env.MCP_PUBLIC_URL || process.env.PUBLIC_MCP_URL)
  if (fromEnv) return fromEnv
  const fromSite = mcpUrlFromSiteRoot(
    opts.publicFileBase || process.env.PUBLIC_FILE_BASE_URL || '',
  )
  if (fromSite) return fromSite
  return defaultLocalMcpPublicUrl()
}

/** 合约列表「即将到期」快捷筛选条件（JSON） */
export const SETTING_CONTRACT_EXPIRING_SOON = 'contract_expiring_soon'

/**
 * 系统层已开放的通知发送方式（JSON 数组：email / sms / whatsapp）。
 * 未开放的方式不可用于联络人偏好、定时任务渠道，也不会自动发送。
 */
export const SETTING_NOTIFY_CHANNELS_OPEN = 'notify_channels_open'

/**
 * 系统发信 SMTP（与其它系统参数一样：一键一值）
 * 命名对齐运营侧 data_backup_sending_email_* 风格
 */
export const SETTING_MAIL_SENDING_EMAIL_HOST = 'mail_sending_email_host'
export const SETTING_MAIL_SENDING_EMAIL = 'mail_sending_email'
export const SETTING_MAIL_SENDING_EMAIL_PASSWORD = 'mail_sending_email_password'
export const SETTING_MAIL_SENDING_EMAIL_PORT = 'mail_sending_email_port'
export const SETTING_MAIL_SENDING_EMAIL_SECURE = 'mail_sending_email_secure'
export const SETTING_MAIL_SENDING_FROM_NAME = 'mail_sending_from_name'
export const SETTING_MAIL_SENDING_FROM_NAME_EN = 'mail_sending_from_name_en'

/** @deprecated 旧 JSON 整包键；迁移后删除 */
export const SETTING_MAIL_SMTP_LEGACY = 'mail_smtp'

export const MAIL_SETTING_KEYS = [
  SETTING_MAIL_SENDING_EMAIL_HOST,
  SETTING_MAIL_SENDING_EMAIL,
  SETTING_MAIL_SENDING_EMAIL_PASSWORD,
  SETTING_MAIL_SENDING_EMAIL_PORT,
  SETTING_MAIL_SENDING_EMAIL_SECURE,
  SETTING_MAIL_SENDING_FROM_NAME,
  SETTING_MAIL_SENDING_FROM_NAME_EN,
] as const

/** 品牌外观：Logo / 主题色 / 公司名称（一键一值） */
export const SETTING_BRAND_LOGO = 'brand_logo'
export const SETTING_BRAND_THEME_COLOR = 'brand_theme_color'
export const SETTING_BRAND_TITLE = 'brand_title'
export const SETTING_BRAND_SUBTITLE = 'brand_subtitle'
export const SETTING_BRAND_SUBTITLE_EN = 'brand_subtitle_en'

export const BRAND_SETTING_KEYS = [
  SETTING_BRAND_LOGO,
  SETTING_BRAND_THEME_COLOR,
  SETTING_BRAND_TITLE,
  SETTING_BRAND_SUBTITLE,
  SETTING_BRAND_SUBTITLE_EN,
] as const

/** 默认 Logo 使用前端 public 静态资源（非 uploads） */
export const DEFAULT_BRAND_LOGO_URL = '/leapbud_logo.png'

export type BrandingConfig = {
  /** uploads 相对键；空表示使用默认 Logo */
  logoKey: string
  /** 浏览器可直链的 Logo URL */
  logoUrl: string
  /** 主题色（#RRGGBB） */
  themeColor: string
  /** 公司名称（登录小字 / 侧栏主名） */
  title: string
  /** 系统名称（中文；侧栏副标；登录大标题 = 公司名称 + 空格 + 系统名称） */
  subtitle: string
  /** 系统名称（英文；界面为英文时优先使用） */
  subtitleEn: string
}

export const DEFAULT_BRANDING: BrandingConfig = {
  logoKey: '',
  logoUrl: DEFAULT_BRAND_LOGO_URL,
  themeColor: '#0f4a32',
  title: 'leapbud',
  subtitle: '租賃管理系統',
  subtitleEn: 'Lease Management System',
}

export const BRAND_SETTING_META: Record<
  (typeof BRAND_SETTING_KEYS)[number],
  { label: string; remark: string; sortOrder: number; defaultValue: string }
> = {
  [SETTING_BRAND_LOGO]: {
    label: '系统 Logo',
    remark: '登录页与侧栏 Logo；存 uploads 相对键，空则用默认 /leapbud_logo.png',
    sortOrder: 40,
    defaultValue: '',
  },
  [SETTING_BRAND_THEME_COLOR]: {
    label: '系统主题色',
    remark: '侧栏与登录品牌区主色；影响 --lb-brand / Element Plus 主色',
    sortOrder: 41,
    defaultValue: DEFAULT_BRANDING.themeColor,
  },
  [SETTING_BRAND_TITLE]: {
    label: '公司名称',
    remark: '登录页小字（kicker）与侧栏主名',
    sortOrder: 42,
    defaultValue: DEFAULT_BRANDING.title,
  },
  [SETTING_BRAND_SUBTITLE]: {
    label: '系统名称',
    remark: '侧栏副标（中文）；登录大标题自动拼接为「公司名称 + 空格 + 系统名称」',
    sortOrder: 43,
    defaultValue: DEFAULT_BRANDING.subtitle,
  },
  [SETTING_BRAND_SUBTITLE_EN]: {
    label: '系统名称（英文）',
    remark: '侧栏副标与登录大标题在界面语言为英文时使用；空则回退中文系统名称',
    sortOrder: 44,
    defaultValue: DEFAULT_BRANDING.subtitleEn,
  },
}

const HEX_COLOR_RE = /^#([0-9A-Fa-f]{6})$/

export function normalizeThemeColor(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim()
  if (HEX_COLOR_RE.test(s)) return s.toLowerCase()
  return DEFAULT_BRANDING.themeColor
}

export function brandingFromValueMap(
  map: Record<string, string | undefined | null>,
  logoPublicUrl: (key: string) => string | undefined,
): BrandingConfig {
  const logoKey = String(map[SETTING_BRAND_LOGO] ?? '').trim()
  const fromUpload = logoKey ? logoPublicUrl(logoKey) : undefined
  return {
    logoKey,
    logoUrl: fromUpload || DEFAULT_BRAND_LOGO_URL,
    themeColor: normalizeThemeColor(map[SETTING_BRAND_THEME_COLOR]),
    title: String(map[SETTING_BRAND_TITLE] ?? '').trim() || DEFAULT_BRANDING.title,
    subtitle: String(map[SETTING_BRAND_SUBTITLE] ?? '').trim() || DEFAULT_BRANDING.subtitle,
    subtitleEn:
      String(map[SETTING_BRAND_SUBTITLE_EN] ?? '').trim() || DEFAULT_BRANDING.subtitleEn,
  }
}

export type ExpiringSoonUnit = 'day' | 'month'
export type ExpiringSoonStatusMode = 'all' | 'include' | 'exclude'

export type ContractExpiringSoonConfig = {
  /** 距合约到期日的提前量（含当天） */
  amount: number
  /** 时间单位 */
  unit: ExpiringSoonUnit
  /** 状态：全部 / 仅含 / 排除 */
  statusMode: ExpiringSoonStatusMode
  /** 配合 statusMode 的状态列表 */
  statuses: string[]
}

export const DEFAULT_CONTRACT_EXPIRING_SOON: ContractExpiringSoonConfig = {
  amount: 30,
  unit: 'day',
  statusMode: 'include',
  statuses: ['租賃中', '退租中'],
}

/** 邮件 SMTP（由多条 system_settings 键拼装） */
export type MailSmtpConfig = {
  /** SMTP 主机 */
  host: string
  /** SMTP 端口（常见 587 / 465） */
  port: number
  /** true=SSL（多为 465）；false=STARTTLS（多为 587） */
  secure: boolean
  /** 发件／登录邮箱（同键 mail_sending_email） */
  email: string
  /** SMTP 密码 */
  password: string
  /** 发件人显示名（中文） */
  fromName: string
  /** 发件人显示名（英文；邮件模板语言为 en_US 时优先） */
  fromNameEn: string
}

export const DEFAULT_MAIL_SMTP: MailSmtpConfig = {
  host: 'mail.wisesystemtech.com',
  port: 587,
  secure: false,
  email: 'rentalsystem@wisesystemtech.com',
  password: '',
  fromName: 'Leapbud 租賃系統',
  fromNameEn: 'Leapbud Lease System',
}

/** 管理端展示：密码明文仅给有系统设置权限的接口使用，便于管理员核对 */
export type MailSmtpConfigView = Omit<MailSmtpConfig, 'password'> & {
  /** 是否已配置 SMTP 密码 */
  hasPassword: boolean
  /** 解密后的明文密码（未配置则为空）；保存时留空或 ******** 表示不改密码 */
  password: string
}

/**
 * WhatsApp Cloud API／网关凭证与 Webhook（一键一值；敏感字段入库加密）
 * - api_token：Access Token／API Key
 * - webhook_callback_url：Webhook 回调 URL／路径（明文；可从 Meta／网关复制）
 * - webhook_verify_token：Meta Webhook 验证令牌（hub.verify_token）
 * - webhook_app_secret：Meta App Secret（校验 X-Hub-Signature-256）
 */
export const SETTING_WHATSAPP_API_TOKEN = 'whatsapp_api_token'
/** YCloud／网关发送接口完整 URL，对应环境变量 YCLOUD_API_URL（兼容旧 YCLOUD_API_BASE） */
export const SETTING_WHATSAPP_YCLOUD_API_URL = 'whatsapp_ycloud_api_url'
/** @deprecated 已迁移为 SETTING_WHATSAPP_YCLOUD_API_URL */
export const SETTING_WHATSAPP_YCLOUD_API_BASE = SETTING_WHATSAPP_YCLOUD_API_URL
export const SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL = 'whatsapp_webhook_callback_url'
export const SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'whatsapp_webhook_verify_token'
export const SETTING_WHATSAPP_WEBHOOK_APP_SECRET = 'whatsapp_webhook_app_secret'
/** 公网文件根：WhatsApp 附件归档 URL = {base}/files/whatsapp-send/... */
export const SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL = 'whatsapp_public_file_base_url'

/** Webhook 回调默认路径（含全局 api 前缀；可被设置覆盖） */
export const WHATSAPP_WEBHOOK_CALLBACK_PATH = '/api/whatsapp/webhook'

/** YCloud 默认完整发送 URL（sendDirectly） */
export const DEFAULT_YCLOUD_API_URL =
  'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly'
/** @deprecated 使用 DEFAULT_YCLOUD_API_URL */
export const DEFAULT_YCLOUD_API_BASE = DEFAULT_YCLOUD_API_URL

export const WHATSAPP_SETTING_KEYS = [
  SETTING_WHATSAPP_YCLOUD_API_URL,
  SETTING_WHATSAPP_API_TOKEN,
  SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL,
  SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN,
  SETTING_WHATSAPP_WEBHOOK_APP_SECRET,
  SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL,
] as const

export type WhatsappApiConfig = {
  /** YCloud／网关发送接口完整 URL（明文） */
  ycloudApiUrl: string
  /** API 密钥／Access Token（库内可能为 enc:v1 密文） */
  apiToken: string
  /** Webhook 回调 URL／路径（明文） */
  webhookCallbackUrl: string
  /** Webhook Verify Token（库内可能为 enc:v1 密文） */
  webhookVerifyToken: string
  /** Meta App Secret（库内可能为 enc:v1 密文） */
  webhookAppSecret: string
  /** 公网站点根（无尾斜杠），供 WhatsApp 拉取归档 PDF；明文 */
  publicFileBaseUrl: string
}

export type WhatsappApiConfigView = {
  /** YCloud／网关发送接口完整 URL */
  ycloudApiUrl: string
  /** 是否已配置 API 密钥 */
  hasApiToken: boolean
  /** 解密后的明文（未配置则为空）；保存时留空或 ******** 表示不改 */
  apiToken: string
  /** Webhook 回调 URL／路径（可编辑） */
  webhookCallbackUrl: string
  /** 是否已配置 Webhook Verify Token */
  hasWebhookVerifyToken: boolean
  /** 解密后的 Verify Token 明文 */
  webhookVerifyToken: string
  /** 是否已配置 App Secret */
  hasWebhookAppSecret: boolean
  /** 解密后的 App Secret 明文 */
  webhookAppSecret: string
  /** 公网文件根 URL */
  publicFileBaseUrl: string
}

export const DEFAULT_WHATSAPP_API: WhatsappApiConfig = {
  ycloudApiUrl: DEFAULT_YCLOUD_API_URL,
  apiToken: '',
  webhookCallbackUrl: WHATSAPP_WEBHOOK_CALLBACK_PATH,
  webhookVerifyToken: '',
  webhookAppSecret: '',
  publicFileBaseUrl: '',
}

/** 规范化公网根／API URL：去空白与尾斜杠 */
export function normalizePublicFileBaseUrl(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/\/+$/, '')
}

/**
 * 规范化 YCloud API URL：去空白与尾斜杠；空则回默认。
 * 非空原样保留，不自动补 `/sendDirectly` 等路径。
 */
export function normalizeYCloudApiUrl(raw: string | null | undefined): string {
  return normalizePublicFileBaseUrl(raw) || DEFAULT_YCLOUD_API_URL
}

/** @deprecated 使用 normalizeYCloudApiUrl */
export function normalizeYCloudApiBase(raw: string | null | undefined): string {
  return normalizeYCloudApiUrl(raw)
}

/** 由配置的发送 URL 推导 messages 集合路径（enqueue／retrieve） */
export function ycloudMessagesCollectionUrl(sendUrl: string): string {
  const v = normalizeYCloudApiUrl(sendUrl)
  if (/\/sendDirectly$/i.test(v)) return v.slice(0, -'/sendDirectly'.length)
  if (/\/whatsapp\/messages$/i.test(v)) return v
  return `${v}/whatsapp/messages`
}

export const WHATSAPP_SETTING_META: Record<
  (typeof WHATSAPP_SETTING_KEYS)[number],
  { label: string; remark: string; sortOrder: number; defaultValue: string }
> = {
  [SETTING_WHATSAPP_YCLOUD_API_URL]: {
    label: 'YCloud API URL',
    remark:
      'YCloud／WhatsApp 发送接口完整 URL（按所填原样请求，不自动补路径），默认 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly。留空恢复默认；未配置时可回退环境变量 YCLOUD_API_URL（或旧 YCLOUD_API_BASE）',
    sortOrder: 59,
    defaultValue: DEFAULT_YCLOUD_API_URL,
  },
  [SETTING_WHATSAPP_API_TOKEN]: {
    label: 'WhatsApp API 密钥',
    remark: 'WhatsApp Cloud API Access Token／网关 API Key；入库加密（enc:v1）；仅在系统设置中维护',
    sortOrder: 60,
    defaultValue: '',
  },
  [SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL]: {
    label: 'WhatsApp Webhook 回调 URL',
    remark: 'Webhook 回调完整 HTTPS 网址或路径；可从 Meta／网关后台复制；明文存储',
    sortOrder: 61,
    defaultValue: WHATSAPP_WEBHOOK_CALLBACK_PATH,
  },
  [SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN]: {
    label: 'WhatsApp Webhook Verify Token',
    remark: 'Meta 开发者后台 Webhook 校验令牌（hub.verify_token）；入库加密（enc:v1）',
    sortOrder: 62,
    defaultValue: '',
  },
  [SETTING_WHATSAPP_WEBHOOK_APP_SECRET]: {
    label: 'WhatsApp Webhook App Secret',
    remark: 'Meta App Secret，用于校验 Webhook 请求签名（X-Hub-Signature-256）；入库加密（enc:v1）',
    sortOrder: 63,
    defaultValue: '',
  },
  [SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL]: {
    label: 'WhatsApp 公网文件根',
    remark:
      '对外可访问的站点根（无尾斜杠），如 https://erp.example.com；发送附件归档为「站点根」/files/whatsapp-send/... 供渠道拉取。未填时可回退环境变量 PUBLIC_FILE_BASE_URL',
    sortOrder: 64,
    defaultValue: '',
  },
}

export function whatsappApiFromValueMap(
  map: Record<string, string | undefined | null>,
): WhatsappApiConfig {
  const callbackRaw = String(map[SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL] ?? '').trim()
  return {
    ycloudApiUrl: normalizeYCloudApiUrl(map[SETTING_WHATSAPP_YCLOUD_API_URL]),
    apiToken: String(map[SETTING_WHATSAPP_API_TOKEN] ?? ''),
    webhookCallbackUrl: callbackRaw || WHATSAPP_WEBHOOK_CALLBACK_PATH,
    webhookVerifyToken: String(map[SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN] ?? ''),
    webhookAppSecret: String(map[SETTING_WHATSAPP_WEBHOOK_APP_SECRET] ?? ''),
    publicFileBaseUrl: normalizePublicFileBaseUrl(map[SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL]),
  }
}

export type SystemSettingKey =
  | typeof SETTING_RENT_INVOICE_LEAD_DAYS
  | typeof SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS
  | typeof SETTING_CONTRACT_EXPIRING_SOON
  | typeof SETTING_MCP_PUBLIC_URL
  | typeof SETTING_MCP_SERVER_NAME
  | (typeof MAIL_SETTING_KEYS)[number]
  | (typeof BRAND_SETTING_KEYS)[number]
  | (typeof LOGIN_SETTING_KEYS)[number]
  | (typeof WHATSAPP_SETTING_KEYS)[number]
  | (typeof MCP_SETTING_KEYS)[number]

/** 从 key→value 映射拼装邮件配置（password 为库内原值，可能是 enc:v1 密文） */
export function mailSmtpFromValueMap(
  map: Record<string, string | undefined | null>,
): MailSmtpConfig {
  const fallback = { ...DEFAULT_MAIL_SMTP }
  const portRaw = Number.parseInt(String(map[SETTING_MAIL_SENDING_EMAIL_PORT] ?? ''), 10)
  const secureRaw = String(map[SETTING_MAIL_SENDING_EMAIL_SECURE] ?? '').trim().toLowerCase()
  return {
    host: String(map[SETTING_MAIL_SENDING_EMAIL_HOST] ?? '').trim() || fallback.host,
    port:
      Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : fallback.port,
    secure: secureRaw === 'true' || secureRaw === '1',
    email: String(map[SETTING_MAIL_SENDING_EMAIL] ?? '').trim() || fallback.email,
    password: String(map[SETTING_MAIL_SENDING_EMAIL_PASSWORD] ?? ''),
    fromName: String(map[SETTING_MAIL_SENDING_FROM_NAME] ?? '').trim() || fallback.fromName,
    fromNameEn:
      String(map[SETTING_MAIL_SENDING_FROM_NAME_EN] ?? '').trim() || fallback.fromNameEn,
  }
}

export const MAIL_SETTING_META: Record<
  (typeof MAIL_SETTING_KEYS)[number],
  { label: string; remark: string; sortOrder: number; defaultValue: string }
> = {
  [SETTING_MAIL_SENDING_EMAIL_HOST]: {
    label: '系统发信 SMTP 主机',
    remark: '忘记密码等系统邮件 SMTP 主机，如 mail.wisesystemtech.com',
    sortOrder: 30,
    defaultValue: DEFAULT_MAIL_SMTP.host,
  },
  [SETTING_MAIL_SENDING_EMAIL]: {
    label: '系统发信邮箱',
    remark: 'SMTP 登录账号与发件地址，如 rentalsystem@wisesystemtech.com',
    sortOrder: 31,
    defaultValue: DEFAULT_MAIL_SMTP.email,
  },
  [SETTING_MAIL_SENDING_EMAIL_PASSWORD]: {
    label: '系统发送邮箱密码',
    remark: 'SMTP 密码；入库加密（enc:v1）；仅在系统设置中维护，接口回传脱敏',
    sortOrder: 32,
    defaultValue: '',
  },
  [SETTING_MAIL_SENDING_EMAIL_PORT]: {
    label: '系统发信 SMTP 端口',
    remark: '常见 587（STARTTLS）或 465（SSL）',
    sortOrder: 33,
    defaultValue: String(DEFAULT_MAIL_SMTP.port),
  },
  [SETTING_MAIL_SENDING_EMAIL_SECURE]: {
    label: '系统发信 SMTP 使用 SSL',
    remark: 'true=SSL（多为 465）；false=STARTTLS（多为 587）',
    sortOrder: 34,
    defaultValue: DEFAULT_MAIL_SMTP.secure ? 'true' : 'false',
  },
  [SETTING_MAIL_SENDING_FROM_NAME]: {
    label: '系统发信显示名',
    remark: '收件箱中显示的发件人名称（中文／默认）',
    sortOrder: 35,
    defaultValue: DEFAULT_MAIL_SMTP.fromName,
  },
  [SETTING_MAIL_SENDING_FROM_NAME_EN]: {
    label: '系统发信显示名（英文）',
    remark: '邮件模板为英文时收件箱显示的发件人名称；空则回退中文显示名',
    sortOrder: 36,
    defaultValue: DEFAULT_MAIL_SMTP.fromNameEn,
  },
}
