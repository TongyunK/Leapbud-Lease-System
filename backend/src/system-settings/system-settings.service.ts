import { BadRequestException, Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { auditActorLabel, auditUserSelect } from '../common/audit'
import { roomImagePublicUrl } from '../common/dto-mappers'
import { decryptSecret, encryptSecret } from '../common/secret-box'
import {
  BRAND_SETTING_KEYS,
  BRAND_SETTING_META,
  DEFAULT_BRANDING,
  DEFAULT_CONTRACT_EXPIRING_SOON,
  DEFAULT_MAIL_SMTP,
  DEFAULT_RENT_INVOICE_LEAD_DAYS,
  DEFAULT_RENT_PAYMENT_DUE_OFFSET_DAYS,
  LOGIN_SETTING_KEYS,
  LOGIN_SETTING_META,
  MAIL_SETTING_KEYS,
  MAIL_SETTING_META,
  SETTING_WHATSAPP_API_TOKEN,
  SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL,
  SETTING_WHATSAPP_WEBHOOK_APP_SECRET,
  SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL,
  SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN,
  SETTING_WHATSAPP_YCLOUD_API_URL,
  normalizePublicFileBaseUrl,
  normalizeYCloudApiUrl,
  WHATSAPP_SETTING_KEYS,
  WHATSAPP_SETTING_META,
  WHATSAPP_WEBHOOK_CALLBACK_PATH,
  whatsappApiFromValueMap,
  SETTING_BRAND_LOGO,
  SETTING_BRAND_SUBTITLE,
  SETTING_BRAND_SUBTITLE_EN,
  SETTING_BRAND_THEME_COLOR,
  SETTING_BRAND_TITLE,
  SETTING_CONTRACT_EXPIRING_SOON,
  SETTING_LOGIN_CAPTCHA_ENABLED,
  SETTING_LOGIN_IDLE_LOGOUT_ENABLED,
  SETTING_LOGIN_IDLE_LOGOUT_MINUTES,
  SETTING_LOGIN_LOCKOUT_MINUTES,
  SETTING_LOGIN_MAX_FAILED_ATTEMPTS,
  SETTING_MCP_PUBLIC_URL,
  SETTING_MCP_SERVER_NAME,
  MCP_SETTING_KEYS,
  MCP_SETTING_META,
  isValidMcpServerName,
  normalizeMcpPublicUrl,
  normalizeMcpServerName,
  resolveMcpPublicUrlValue,
  SETTING_MAIL_SENDING_EMAIL,
  SETTING_MAIL_SENDING_EMAIL_HOST,
  SETTING_MAIL_SENDING_EMAIL_PASSWORD,
  SETTING_MAIL_SENDING_EMAIL_PORT,
  SETTING_MAIL_SENDING_EMAIL_SECURE,
  SETTING_MAIL_SENDING_FROM_NAME,
  SETTING_MAIL_SENDING_FROM_NAME_EN,
  SETTING_MAIL_SMTP_LEGACY,
  SETTING_NOTIFY_CHANNELS_OPEN,
  SETTING_RENT_INVOICE_LEAD_DAYS,
  SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS,
  brandingFromValueMap,
  mailSmtpFromValueMap,
  normalizeThemeColor,
  parseLoginCaptchaEnabled,
  parseLoginIdleLogoutEnabled,
  parseLoginIdleLogoutMinutes,
  parseLoginLockoutMinutes,
  parseLoginMaxFailedAttempts,
  type BrandingConfig,
  type ContractExpiringSoonConfig,
  type ExpiringSoonStatusMode,
  type ExpiringSoonUnit,
  type MailSmtpConfig,
  type MailSmtpConfigView,
  type WhatsappApiConfig,
  type WhatsappApiConfigView,
} from './system-settings.constants'
import {
  SETTING_WHATSAPP_AUTO_NOTIFY,
  normalizeWhatsappAutoNotifyInput,
  parseWhatsappAutoNotifyConfig,
  type WhatsappAutoNotifyConfig,
} from './whatsapp-auto-notify.config'
import {
  parseOccupantNotifyChannels,
  parseOpenNotifyChannels,
  serializeOpenNotifyChannels,
  type OccupantNotifyChannel,
} from '../common/notify-channels'
import {
  UpdateBrandingDto,
  UpdateContractExpiringSoonDto,
  UpdateMailSmtpDto,
  UpdateMcpDto,
  UpdateOpenNotifyChannelsDto,
  UpdateSystemSettingsDto,
  UpdateWhatsappApiDto,
  UpdateWhatsappAutoNotifyDto,
} from './dto/system-setting.dto'

export type SystemSettingsView = {
  rentInvoiceLeadDays: number
  /** 收款期限相对发票日期／缴费期起日的延后天数（与自动开票任务参数同步） */
  rentPaymentDueOffsetDays: number
  loginMaxFailedAttempts: number
  loginLockoutMinutes: number
  loginCaptchaEnabled: boolean
  loginIdleLogoutEnabled: boolean
  loginIdleLogoutMinutes: number
  contractExpiringSoon: ContractExpiringSoonConfig
  mailSmtp: MailSmtpConfigView
  branding: BrandingConfig
  whatsappApi: WhatsappApiConfigView
  whatsappAutoNotify: WhatsappAutoNotifyConfig
  /** 系统层已开放的通知发送方式 */
  openNotifyChannels: OccupantNotifyChannel[]
  /** MCP 公网服务地址（无尾斜杠）；空则个人 Key 页回退环境变量 */
  mcpPublicUrl: string
  /** MCP 名称（配置 JSON 键名）；空则 leapbud */
  mcpServerName: string
  updatedAt: string | null
  updatedBy: string | null
}

const PASSWORD_MASK = '********'

@Injectable()
export class SystemSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private parseLeadDays(raw: string | null | undefined): number {
    const n = Number.parseInt(String(raw ?? '').trim(), 10)
    if (!Number.isFinite(n) || n < 1) return DEFAULT_RENT_INVOICE_LEAD_DAYS
    return Math.min(90, n)
  }

  private parsePaymentDueOffsetDays(raw: string | null | undefined): number {
    const n = Number.parseInt(String(raw ?? '').trim(), 10)
    if (!Number.isFinite(n) || n < 0) return DEFAULT_RENT_PAYMENT_DUE_OFFSET_DAYS
    return Math.min(90, n)
  }

  parseExpiringSoon(raw: string | null | undefined): ContractExpiringSoonConfig {
    const fallback = { ...DEFAULT_CONTRACT_EXPIRING_SOON, statuses: [...DEFAULT_CONTRACT_EXPIRING_SOON.statuses] }
    try {
      const o = JSON.parse(String(raw || '{}')) as Partial<ContractExpiringSoonConfig>
      if (!o || typeof o !== 'object') return fallback
      const unit: ExpiringSoonUnit = o.unit === 'month' ? 'month' : 'day'
      const amountMax = unit === 'month' ? 36 : 365
      let amount = Math.trunc(Number(o.amount))
      if (!Number.isFinite(amount) || amount < 1) amount = fallback.amount
      amount = Math.min(amountMax, amount)
      const statusMode: ExpiringSoonStatusMode =
        o.statusMode === 'include' || o.statusMode === 'exclude' || o.statusMode === 'all'
          ? o.statusMode
          : fallback.statusMode
      const statuses = Array.isArray(o.statuses)
        ? [...new Set(o.statuses.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 32)
        : [...fallback.statuses]
      return { amount, unit, statusMode, statuses }
    } catch {
      return fallback
    }
  }

  private toMailSmtpView(cfg: MailSmtpConfig): MailSmtpConfigView {
    /** cfg.password 可能是 enc:v1 密文；管理端回传明文便于核对 */
    const hasPassword = Boolean(String(cfg.password || '').trim())
    let password = ''
    if (hasPassword) {
      try {
        password = decryptSecret(cfg.password)
      } catch {
        password = ''
      }
    }
    return {
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      email: cfg.email,
      fromName: cfg.fromName,
      fromNameEn: cfg.fromNameEn,
      hasPassword,
      password,
    }
  }

  /** 业务侧明文密码（发信用） */
  private withDecryptedMailPassword(cfg: MailSmtpConfig): MailSmtpConfig {
    try {
      return { ...cfg, password: decryptSecret(cfg.password) }
    } catch {
      return { ...cfg, password: '' }
    }
  }

  /** 业务侧读取：租金开票提前天数 */
  async getRentInvoiceLeadDays(): Promise<number> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_RENT_INVOICE_LEAD_DAYS },
      select: { value: true },
    })
    return this.parseLeadDays(row?.value)
  }

  /** 业务侧写入：租金开票提前天数（由 WhatsApp 发送任务维护） */
  async updateRentInvoiceLeadDays(days: number, actorId?: string | null): Promise<number> {
    const n = Math.trunc(Number(days))
    if (!Number.isFinite(n) || n < 1 || n > 90) {
      throw new BadRequestException('rentInvoiceLeadDays must be an integer between 1 and 90')
    }
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_RENT_INVOICE_LEAD_DAYS },
      create: {
        key: SETTING_RENT_INVOICE_LEAD_DAYS,
        value: String(n),
        label: '租金自動開票提前天數',
        remark: '距下一繳費週期開始日還有多少天時，自動開立該期租金發票（含當天）。預設 7。',
        sortOrder: 10,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value: String(n),
        updatedById: actorId || null,
      },
    })
    return n
  }

  /** 业务侧读取：租金发票收款期限相对缴费期起日的偏移天数 */
  async getRentPaymentDueOffsetDays(): Promise<number> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS },
      select: { value: true },
    })
    return this.parsePaymentDueOffsetDays(row?.value)
  }

  /** 业务侧写入：收款期限偏移天数（由租金自动开票任务维护） */
  async updateRentPaymentDueOffsetDays(days: number, actorId?: string | null): Promise<number> {
    const n = Math.trunc(Number(days))
    if (!Number.isFinite(n) || n < 0 || n > 90) {
      throw new BadRequestException('paymentDueOffsetDays must be an integer between 0 and 90')
    }
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS },
      create: {
        key: SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS,
        value: String(n),
        label: '租金發票收款期限偏移天數',
        remark: '相對繳費期起日（發票日期）向後延遲多少天作為收款期限。預設 3。',
        sortOrder: 11,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value: String(n),
        updatedById: actorId || null,
      },
    })
    return n
  }

  /** 业务侧读取：登录锁定参数 */
  async getLoginLockoutConfig(): Promise<{
    maxFailedAttempts: number
    lockoutMinutes: number
  }> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...LOGIN_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    return {
      maxFailedAttempts: parseLoginMaxFailedAttempts(map[SETTING_LOGIN_MAX_FAILED_ATTEMPTS]),
      lockoutMinutes: parseLoginLockoutMinutes(map[SETTING_LOGIN_LOCKOUT_MINUTES]),
    }
  }

  /** 业务侧／公开：登录是否开启图形验证码 */
  async isLoginCaptchaEnabled(): Promise<boolean> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_LOGIN_CAPTCHA_ENABLED },
      select: { value: true },
    })
    return parseLoginCaptchaEnabled(row?.value)
  }

  /** 业务侧读取：合约「即将到期」筛选条件 */
  async getContractExpiringSoon(): Promise<ContractExpiringSoonConfig> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_CONTRACT_EXPIRING_SOON },
      select: { value: true },
    })
    return this.parseExpiringSoon(row?.value)
  }

  /** 业务侧读取：完整 SMTP（密码已解密；一键一值拼装） */
  async getMailSmtp(): Promise<MailSmtpConfig> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...MAIL_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    return this.withDecryptedMailPassword(mailSmtpFromValueMap(map))
  }

  private decryptStoredSecret(raw: string | null | undefined): string {
    const stored = String(raw || '').trim()
    if (!stored) return ''
    try {
      return decryptSecret(stored)
    } catch {
      return ''
    }
  }

  private toWhatsappApiView(cfg: WhatsappApiConfig): WhatsappApiConfigView {
    const apiToken = this.decryptStoredSecret(cfg.apiToken)
    const webhookVerifyToken = this.decryptStoredSecret(cfg.webhookVerifyToken)
    const webhookAppSecret = this.decryptStoredSecret(cfg.webhookAppSecret)
    return {
      ycloudApiUrl: normalizeYCloudApiUrl(cfg.ycloudApiUrl),
      hasApiToken: Boolean(apiToken),
      apiToken,
      webhookCallbackUrl:
        String(cfg.webhookCallbackUrl || '').trim() || WHATSAPP_WEBHOOK_CALLBACK_PATH,
      hasWebhookVerifyToken: Boolean(webhookVerifyToken),
      webhookVerifyToken,
      hasWebhookAppSecret: Boolean(webhookAppSecret),
      webhookAppSecret,
      publicFileBaseUrl: normalizePublicFileBaseUrl(cfg.publicFileBaseUrl),
    }
  }

  private keepOrEncryptSecret(incoming: string | undefined, existingStored: string): string {
    const value = String(incoming ?? '')
    const keep = !value.trim() || value === PASSWORD_MASK || value === '••••••••'
    return keep ? encryptSecret(existingStored) : encryptSecret(value)
  }

  /**
   * 缺键时写入 WhatsApp 设置默认行（密钥类空串），便于云端库可见；不覆盖已有值。
   */
  private async ensureWhatsappSettingKeys(actorId?: string | null) {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...WHATSAPP_SETTING_KEYS] } },
      select: { key: true },
    })
    const have = new Set(rows.map((r) => r.key))
    const missing = WHATSAPP_SETTING_KEYS.filter((k) => !have.has(k))
    if (!missing.length) return
    await Promise.all(
      missing.map((key) => {
        const meta = WHATSAPP_SETTING_META[key]
        return this.prisma.systemSetting.upsert({
          where: { key },
          create: {
            id: `sysset_${key}`,
            key,
            value: meta.defaultValue,
            label: meta.label,
            remark: meta.remark,
            sortOrder: meta.sortOrder,
            createdById: actorId || null,
            updatedById: actorId || null,
          },
          // 已存在则只补 label／remark，不改 value
          update: {
            label: meta.label,
            remark: meta.remark,
            sortOrder: meta.sortOrder,
          },
        })
      }),
    )
  }

  /** 业务侧读取：WhatsApp API／Webhook 凭证（已解密） */
  async getWhatsappApi(): Promise<WhatsappApiConfig> {
    await this.ensureWhatsappSettingKeys()
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...WHATSAPP_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    const cfg = whatsappApiFromValueMap(map)
    return {
      ycloudApiUrl: normalizeYCloudApiUrl(cfg.ycloudApiUrl),
      apiToken: this.decryptStoredSecret(cfg.apiToken),
      webhookCallbackUrl:
        String(cfg.webhookCallbackUrl || '').trim() || WHATSAPP_WEBHOOK_CALLBACK_PATH,
      webhookVerifyToken: this.decryptStoredSecret(cfg.webhookVerifyToken),
      webhookAppSecret: this.decryptStoredSecret(cfg.webhookAppSecret),
      publicFileBaseUrl: normalizePublicFileBaseUrl(cfg.publicFileBaseUrl),
    }
  }

  /**
   * YCloud 发送完整 URL：系统设置优先，其次 YCLOUD_API_URL／旧 YCLOUD_API_BASE，最后默认官方地址。
   */
  async getYCloudApiUrl(): Promise<string> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_WHATSAPP_YCLOUD_API_URL },
      select: { value: true },
    })
    const fromSetting = normalizePublicFileBaseUrl(row?.value)
    if (fromSetting) return normalizeYCloudApiUrl(fromSetting)
    const fromEnv = normalizePublicFileBaseUrl(
      process.env.YCLOUD_API_URL || process.env.YCLOUD_API_BASE || '',
    )
    return normalizeYCloudApiUrl(fromEnv)
  }

  /** @deprecated 使用 getYCloudApiUrl */
  async getYCloudApiBase(): Promise<string> {
    return this.getYCloudApiUrl()
  }

  /**
   * WhatsApp 附件公网根：系统设置优先，其次环境变量 PUBLIC_FILE_BASE_URL。
   */
  async getPublicFileBaseUrl(): Promise<string> {
    const cfg = await this.getWhatsappApi()
    const fromSetting = normalizePublicFileBaseUrl(cfg.publicFileBaseUrl)
    if (fromSetting) return fromSetting
    return normalizePublicFileBaseUrl(process.env.PUBLIC_FILE_BASE_URL || '')
  }

  private async loadBrandingMap(): Promise<Record<string, string>> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...BRAND_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    return map
  }

  /** 公开：登录页／侧栏品牌（无敏感字段） */
  async getBranding(): Promise<BrandingConfig> {
    const map = await this.loadBrandingMap()
    return brandingFromValueMap(map, roomImagePublicUrl)
  }

  async getWhatsappAutoNotify(): Promise<WhatsappAutoNotifyConfig> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_WHATSAPP_AUTO_NOTIFY },
      select: { value: true },
    })
    return parseWhatsappAutoNotifyConfig(row?.value)
  }

  /** 系统已开放的通知渠道（表单／自动发送共用） */
  async getOpenNotifyChannels(): Promise<OccupantNotifyChannel[]> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_NOTIFY_CHANNELS_OPEN },
      select: { value: true },
    })
    return parseOpenNotifyChannels(row?.value)
  }

  async getView(): Promise<SystemSettingsView> {
    await this.ensureWhatsappSettingKeys()
    const [
      leadRow,
      dueOffsetRow,
      expiringRow,
      mailRows,
      brandRows,
      loginRows,
      waRows,
      autoNotifyRow,
      openChannelsRow,
      mcpUrlRow,
      mcpNameRow,
    ] = await Promise.all([
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_RENT_INVOICE_LEAD_DAYS },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_RENT_PAYMENT_DUE_OFFSET_DAYS },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_CONTRACT_EXPIRING_SOON },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findMany({
        where: { key: { in: [...MAIL_SETTING_KEYS] } },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findMany({
        where: { key: { in: [...BRAND_SETTING_KEYS] } },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findMany({
        where: { key: { in: [...LOGIN_SETTING_KEYS] } },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findMany({
        where: { key: { in: [...WHATSAPP_SETTING_KEYS] } },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_WHATSAPP_AUTO_NOTIFY },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_NOTIFY_CHANNELS_OPEN },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_MCP_PUBLIC_URL },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_MCP_SERVER_NAME },
        include: { updatedByUser: { select: auditUserSelect } },
      }),
    ])

    const mailMap: Record<string, string> = {}
    for (const r of mailRows) mailMap[r.key] = r.value
    const brandMap: Record<string, string> = {}
    for (const r of brandRows) brandMap[r.key] = r.value
    const loginMap: Record<string, string> = {}
    for (const r of loginRows) loginMap[r.key] = r.value
    const waMap: Record<string, string> = {}
    for (const r of waRows) waMap[r.key] = r.value

    const candidates = [
      leadRow,
      dueOffsetRow,
      expiringRow,
      autoNotifyRow,
      openChannelsRow,
      mcpUrlRow,
      mcpNameRow,
      ...mailRows,
      ...brandRows,
      ...loginRows,
      ...waRows,
    ].filter(Boolean) as Array<NonNullable<typeof leadRow>>
    const newer = candidates.reduce<(typeof leadRow) | null>((acc, row) => {
      if (!row?.updatedAt) return acc
      if (!acc?.updatedAt) return row
      return row.updatedAt >= acc.updatedAt ? row : acc
    }, null)

    const rentInvoiceLeadDays = this.parseLeadDays(leadRow?.value)
    const rentPaymentDueOffsetDays = this.parsePaymentDueOffsetDays(dueOffsetRow?.value)
    const whatsappAutoNotify = parseWhatsappAutoNotifyConfig(autoNotifyRow?.value)
    // 开票提前天数以 rent_invoice_lead_days 为准；发送任务 UI 编辑后会回写该键
    whatsappAutoNotify.monthlyLeadDays = rentInvoiceLeadDays
    return {
      rentInvoiceLeadDays,
      rentPaymentDueOffsetDays,
      loginMaxFailedAttempts: parseLoginMaxFailedAttempts(
        loginMap[SETTING_LOGIN_MAX_FAILED_ATTEMPTS],
      ),
      loginLockoutMinutes: parseLoginLockoutMinutes(loginMap[SETTING_LOGIN_LOCKOUT_MINUTES]),
      loginCaptchaEnabled: parseLoginCaptchaEnabled(loginMap[SETTING_LOGIN_CAPTCHA_ENABLED]),
      loginIdleLogoutEnabled: parseLoginIdleLogoutEnabled(
        loginMap[SETTING_LOGIN_IDLE_LOGOUT_ENABLED],
      ),
      loginIdleLogoutMinutes: parseLoginIdleLogoutMinutes(
        loginMap[SETTING_LOGIN_IDLE_LOGOUT_MINUTES],
      ),
      contractExpiringSoon: this.parseExpiringSoon(expiringRow?.value),
      mailSmtp: this.toMailSmtpView(mailSmtpFromValueMap(mailMap)),
      branding: brandingFromValueMap(brandMap, roomImagePublicUrl),
      whatsappApi: this.toWhatsappApiView(whatsappApiFromValueMap(waMap)),
      whatsappAutoNotify,
      openNotifyChannels: parseOpenNotifyChannels(openChannelsRow?.value),
      mcpPublicUrl: normalizeMcpPublicUrl(mcpUrlRow?.value),
      mcpServerName: normalizeMcpServerName(mcpNameRow?.value),
      updatedAt: newer?.updatedAt ? newer.updatedAt.toISOString() : null,
      updatedBy: auditActorLabel(newer?.updatedByUser) || null,
    }
  }

  /** 解析对外 MCP URL（设置 → 环境变量 → 公网文件根+/mcp → 本地默认） */
  async resolveMcpPublicUrl(): Promise<string> {
    const [mcpRow, fileBaseRow] = await Promise.all([
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_MCP_PUBLIC_URL },
        select: { value: true },
      }),
      this.prisma.systemSetting.findUnique({
        where: { key: SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL },
        select: { value: true },
      }),
    ])
    return resolveMcpPublicUrlValue({
      setting: mcpRow?.value,
      publicFileBase: fileBaseRow?.value,
    })
  }

  /** 解析 MCP 名称（设置空则 leapbud） */
  async resolveMcpServerName(): Promise<string> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_MCP_SERVER_NAME },
      select: { value: true },
    })
    return normalizeMcpServerName(row?.value)
  }

  async updateMcpPublicUrl(
    dto: UpdateMcpDto,
    actorId?: string | null,
  ): Promise<SystemSettingsView> {
    const mcpPublicUrl = normalizeMcpPublicUrl(dto.mcpPublicUrl)
    if (mcpPublicUrl && !/^https?:\/\//i.test(mcpPublicUrl)) {
      throw new BadRequestException('MCP 服務地址須以 http:// 或 https:// 開頭')
    }
    const mcpServerName = normalizeMcpServerName(dto.mcpServerName)
    if (!isValidMcpServerName(mcpServerName)) {
      throw new BadRequestException(
        'MCP 名稱須以字母或數字開頭，僅可含字母、數字、底線、連字號，最長 64',
      )
    }
    await this.upsertOneSetting(SETTING_MCP_PUBLIC_URL, mcpPublicUrl, actorId)
    await this.upsertOneSetting(SETTING_MCP_SERVER_NAME, mcpServerName, actorId)
    return this.getView()
  }

  async update(dto: UpdateSystemSettingsDto, actorId?: string | null): Promise<SystemSettingsView> {
    // 开票提前天数改由 updateWhatsappAutoNotify（发送任务）维护，此处不再写入
    const maxFailed = Math.trunc(Number(dto.loginMaxFailedAttempts))
    if (!Number.isFinite(maxFailed) || maxFailed < 1 || maxFailed > 30) {
      throw new BadRequestException('loginMaxFailedAttempts must be an integer between 1 and 30')
    }
    const lockMinutes = Math.trunc(Number(dto.loginLockoutMinutes))
    if (!Number.isFinite(lockMinutes) || lockMinutes < 1 || lockMinutes > 1440) {
      throw new BadRequestException('loginLockoutMinutes must be an integer between 1 and 1440')
    }
    const idleMinutes = Math.trunc(Number(dto.loginIdleLogoutMinutes))
    if (!Number.isFinite(idleMinutes) || idleMinutes < 1 || idleMinutes > 1440) {
      throw new BadRequestException('loginIdleLogoutMinutes must be an integer between 1 and 1440')
    }

    await Promise.all([
      this.upsertOneSetting(SETTING_LOGIN_MAX_FAILED_ATTEMPTS, String(maxFailed), actorId),
      this.upsertOneSetting(SETTING_LOGIN_LOCKOUT_MINUTES, String(lockMinutes), actorId),
      this.upsertOneSetting(
        SETTING_LOGIN_CAPTCHA_ENABLED,
        dto.loginCaptchaEnabled === true ? 'true' : 'false',
        actorId,
      ),
      this.upsertOneSetting(
        SETTING_LOGIN_IDLE_LOGOUT_ENABLED,
        dto.loginIdleLogoutEnabled === true ? 'true' : 'false',
        actorId,
      ),
      this.upsertOneSetting(SETTING_LOGIN_IDLE_LOGOUT_MINUTES, String(idleMinutes), actorId),
    ])

    if (dto.mailSmtp) {
      await this.upsertMailSmtp(dto.mailSmtp, actorId)
    }
    if (dto.branding) {
      await this.upsertBranding(dto.branding, actorId)
    }
    if (dto.whatsappApi) {
      await this.upsertWhatsappApi(dto.whatsappApi, actorId)
    }

    return this.getView()
  }

  async updateWhatsappApi(
    dto: UpdateWhatsappApiDto,
    actorId?: string | null,
  ): Promise<SystemSettingsView> {
    await this.upsertWhatsappApi(dto, actorId)
    return this.getView()
  }

  async updateWhatsappAutoNotify(
    dto: UpdateWhatsappAutoNotifyDto,
    actorId?: string | null,
  ): Promise<SystemSettingsView> {
    const existing = await this.getWhatsappAutoNotify()
    const cfg = normalizeWhatsappAutoNotifyInput({ ...existing, ...dto })
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_WHATSAPP_AUTO_NOTIFY },
      create: {
        id: `sysset_${SETTING_WHATSAPP_AUTO_NOTIFY}`,
        key: SETTING_WHATSAPP_AUTO_NOTIFY,
        value: JSON.stringify(cfg),
        label: 'WhatsApp 自动通知',
        remark: '收据确认／月度账单／缴费提醒／超时手续费的系统开关与参数（JSON）',
        sortOrder: 70,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value: JSON.stringify(cfg),
        updatedById: actorId || null,
      },
    })
    // 开票提前天数以「发送任务」为准，同步写入实际开票所用的 rent_invoice_lead_days
    if (dto.monthlyLeadDays != null) {
      await this.updateRentInvoiceLeadDays(cfg.monthlyLeadDays, actorId)
    }
    return this.getView()
  }

  async updateOpenNotifyChannels(
    dto: UpdateOpenNotifyChannelsDto,
    actorId?: string | null,
  ): Promise<SystemSettingsView> {
    const channels = parseOccupantNotifyChannels(dto.channels ?? [])
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_NOTIFY_CHANNELS_OPEN },
      create: {
        id: `sysset_${SETTING_NOTIFY_CHANNELS_OPEN}`,
        key: SETTING_NOTIFY_CHANNELS_OPEN,
        value: serializeOpenNotifyChannels(channels),
        label: '通知发送方式开放',
        remark:
          '系统层已开放的发送方式（JSON 数组：email/sms/whatsapp）；未开放不可选用、不自动发送',
        sortOrder: 55,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value: serializeOpenNotifyChannels(channels),
        updatedById: actorId || null,
      },
    })
    return this.getView()
  }

  async updateBranding(dto: UpdateBrandingDto, actorId?: string | null): Promise<SystemSettingsView> {
    await this.upsertBranding(dto, actorId)
    return this.getView()
  }

  async updateMailSmtp(dto: UpdateMailSmtpDto, actorId?: string | null): Promise<SystemSettingsView> {
    await this.upsertMailSmtp(dto, actorId)
    return this.getView()
  }

  private async upsertWhatsappApi(dto: UpdateWhatsappApiDto, actorId?: string | null) {
    const existingRows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...WHATSAPP_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const existingMap: Record<string, string> = {}
    for (const r of existingRows) existingMap[r.key] = r.value

    const ycloudApiUrl =
      dto.ycloudApiUrl !== undefined
        ? normalizeYCloudApiUrl(dto.ycloudApiUrl)
        : normalizeYCloudApiUrl(existingMap[SETTING_WHATSAPP_YCLOUD_API_URL])
    const apiToken = this.keepOrEncryptSecret(
      dto.apiToken,
      String(existingMap[SETTING_WHATSAPP_API_TOKEN] ?? ''),
    )
    const webhookCallbackUrl =
      String(dto.webhookCallbackUrl ?? '').trim() || WHATSAPP_WEBHOOK_CALLBACK_PATH
    const webhookVerifyToken = this.keepOrEncryptSecret(
      dto.webhookVerifyToken,
      String(existingMap[SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN] ?? ''),
    )
    const webhookAppSecret = this.keepOrEncryptSecret(
      dto.webhookAppSecret,
      String(existingMap[SETTING_WHATSAPP_WEBHOOK_APP_SECRET] ?? ''),
    )
    const publicFileBaseUrl =
      dto.publicFileBaseUrl !== undefined
        ? normalizePublicFileBaseUrl(dto.publicFileBaseUrl)
        : normalizePublicFileBaseUrl(existingMap[SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL])

    await Promise.all([
      this.upsertOneSetting(SETTING_WHATSAPP_YCLOUD_API_URL, ycloudApiUrl, actorId),
      this.upsertOneSetting(SETTING_WHATSAPP_API_TOKEN, apiToken, actorId),
      this.upsertOneSetting(SETTING_WHATSAPP_WEBHOOK_CALLBACK_URL, webhookCallbackUrl, actorId),
      this.upsertOneSetting(SETTING_WHATSAPP_WEBHOOK_VERIFY_TOKEN, webhookVerifyToken, actorId),
      this.upsertOneSetting(SETTING_WHATSAPP_WEBHOOK_APP_SECRET, webhookAppSecret, actorId),
      this.upsertOneSetting(SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL, publicFileBaseUrl, actorId),
    ])
  }

  private async upsertOneSetting(
    key:
      | (typeof MAIL_SETTING_KEYS)[number]
      | (typeof BRAND_SETTING_KEYS)[number]
      | (typeof LOGIN_SETTING_KEYS)[number]
      | (typeof WHATSAPP_SETTING_KEYS)[number]
      | (typeof MCP_SETTING_KEYS)[number],
    value: string,
    actorId?: string | null,
  ) {
    const meta =
      key in MAIL_SETTING_META
        ? MAIL_SETTING_META[key as (typeof MAIL_SETTING_KEYS)[number]]
        : key in LOGIN_SETTING_META
          ? LOGIN_SETTING_META[key as (typeof LOGIN_SETTING_KEYS)[number]]
          : key in WHATSAPP_SETTING_META
            ? WHATSAPP_SETTING_META[key as (typeof WHATSAPP_SETTING_KEYS)[number]]
            : key in MCP_SETTING_META
              ? MCP_SETTING_META[key as (typeof MCP_SETTING_KEYS)[number]]
              : BRAND_SETTING_META[key as (typeof BRAND_SETTING_KEYS)[number]]
    await this.prisma.systemSetting.upsert({
      where: { key },
      create: {
        id: `sysset_${key}`,
        key,
        value,
        label: meta.label,
        remark: meta.remark,
        sortOrder: meta.sortOrder,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value,
        label: meta.label,
        remark: meta.remark,
        sortOrder: meta.sortOrder,
        updatedById: actorId || null,
      },
    })
  }

  private async upsertBranding(dto: UpdateBrandingDto, actorId?: string | null) {
    const themeColor = normalizeThemeColor(dto.themeColor)
    if (themeColor !== String(dto.themeColor || '').trim().toLowerCase()) {
      throw new BadRequestException('主題色須為 #RRGGBB 格式')
    }
    const title = String(dto.title || '').trim()
    const subtitle = String(dto.subtitle || '').trim()
    const subtitleEn = String(dto.subtitleEn ?? '').trim()
    if (!title) throw new BadRequestException('請填寫公司名稱')
    if (!subtitle) throw new BadRequestException('請填寫系統名稱')

    let logoKey = String(dto.logoKey ?? '').trim()
    if (logoKey.includes('..')) {
      throw new BadRequestException('Logo 路徑無效')
    }
    if (logoKey && /^https?:\/\//i.test(logoKey)) {
      throw new BadRequestException('Logo 請上傳後使用系統路徑，勿填外部 URL')
    }
    logoKey = logoKey.replace(/^\/+/, '').replace(/^files\//, '')

    await Promise.all([
      this.upsertOneSetting(SETTING_BRAND_LOGO, logoKey, actorId),
      this.upsertOneSetting(SETTING_BRAND_THEME_COLOR, themeColor, actorId),
      this.upsertOneSetting(SETTING_BRAND_TITLE, title || DEFAULT_BRANDING.title, actorId),
      this.upsertOneSetting(SETTING_BRAND_SUBTITLE, subtitle || DEFAULT_BRANDING.subtitle, actorId),
      this.upsertOneSetting(
        SETTING_BRAND_SUBTITLE_EN,
        subtitleEn || DEFAULT_BRANDING.subtitleEn,
        actorId,
      ),
    ])
  }

  private async upsertMailSmtp(dto: UpdateMailSmtpDto, actorId?: string | null) {
    const host = String(dto.host || '').trim()
    const email = String(dto.email || '').trim()
    const fromName = String(dto.fromName || '').trim()
    const fromNameEn = String(dto.fromNameEn || '').trim()
    const port = Math.trunc(Number(dto.port))
    if (!host) throw new BadRequestException('請填寫 SMTP 主機')
    if (!email || !email.includes('@')) {
      throw new BadRequestException('請填寫有效的發件郵箱')
    }
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      throw new BadRequestException('SMTP 端口須為 1–65535')
    }

    const existingRows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...MAIL_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const existingMap: Record<string, string> = {}
    for (const r of existingRows) existingMap[r.key] = r.value
    const existingStoredPassword = String(existingMap[SETTING_MAIL_SENDING_EMAIL_PASSWORD] ?? '')

    const incomingPassword = String(dto.password ?? '')
    const keepPassword =
      !incomingPassword || incomingPassword === PASSWORD_MASK || incomingPassword === '••••••••'
    /** 新密码加密入库；保留时若仍是历史明文则顺带加密 */
    const password = keepPassword
      ? encryptSecret(existingStoredPassword)
      : encryptSecret(incomingPassword)

    await Promise.all([
      this.upsertOneSetting(SETTING_MAIL_SENDING_EMAIL_HOST, host, actorId),
      this.upsertOneSetting(SETTING_MAIL_SENDING_EMAIL, email, actorId),
      this.upsertOneSetting(SETTING_MAIL_SENDING_EMAIL_PASSWORD, password, actorId),
      this.upsertOneSetting(SETTING_MAIL_SENDING_EMAIL_PORT, String(port), actorId),
      this.upsertOneSetting(
        SETTING_MAIL_SENDING_EMAIL_SECURE,
        dto.secure === true ? 'true' : 'false',
        actorId,
      ),
      this.upsertOneSetting(
        SETTING_MAIL_SENDING_FROM_NAME,
        fromName || DEFAULT_MAIL_SMTP.fromName,
        actorId,
      ),
      this.upsertOneSetting(
        SETTING_MAIL_SENDING_FROM_NAME_EN,
        fromNameEn || DEFAULT_MAIL_SMTP.fromNameEn,
        actorId,
      ),
    ])

    // 清理旧 JSON 整包键（若仍存在）
    await this.prisma.systemSetting.deleteMany({ where: { key: SETTING_MAIL_SMTP_LEGACY } })
  }

  async updateContractExpiringSoon(
    dto: UpdateContractExpiringSoonDto,
    actorId?: string | null,
  ): Promise<SystemSettingsView> {
    const unit: ExpiringSoonUnit = dto.unit === 'month' ? 'month' : 'day'
    const amountMax = unit === 'month' ? 36 : 365
    const amount = Math.trunc(Number(dto.amount))
    if (!Number.isFinite(amount) || amount < 1 || amount > amountMax) {
      throw new BadRequestException(
        unit === 'month'
          ? 'amount must be an integer between 1 and 36 for month'
          : 'amount must be an integer between 1 and 365 for day',
      )
    }
    const statusMode: ExpiringSoonStatusMode =
      dto.statusMode === 'include' || dto.statusMode === 'exclude' || dto.statusMode === 'all'
        ? dto.statusMode
        : 'all'
    if ((statusMode === 'include' || statusMode === 'exclude') && !(dto.statuses?.length > 0)) {
      throw new BadRequestException('statuses required when statusMode is include or exclude')
    }
    const cfg: ContractExpiringSoonConfig = {
      amount,
      unit,
      statusMode,
      statuses: [...new Set((dto.statuses || []).map((s) => String(s || '').trim()).filter(Boolean))].slice(
        0,
        32,
      ),
    }
    const value = JSON.stringify(cfg)
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_CONTRACT_EXPIRING_SOON },
      create: {
        key: SETTING_CONTRACT_EXPIRING_SOON,
        value,
        label: '合約即將到期篩選條件',
        remark:
          '合約列表「即將到期」：到期日前多久 + 狀態含/排；僅 SuperAdmin 可改。預設 30 天、含租賃中/退租中。',
        sortOrder: 20,
        createdById: actorId || null,
        updatedById: actorId || null,
      },
      update: {
        value,
        updatedById: actorId || null,
      },
    })
    return this.getView()
  }
}
