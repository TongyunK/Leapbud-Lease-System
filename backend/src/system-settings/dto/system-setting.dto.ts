import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'
import { ApiPropertyOptional } from '@nestjs/swagger'

export class UpdateMailSmtpDto {
  /** SMTP 主机，如 mail.wisesystemtech.com */
  @IsString()
  @MaxLength(200)
  host!: string

  /** SMTP 端口 */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  port!: number

  /** true=SSL（465）；false=STARTTLS（587） */
  @IsBoolean()
  secure!: boolean

  /** 发件／登录邮箱（对应键 mail_sending_email） */
  @IsString()
  @MaxLength(200)
  email!: string

  /**
   * SMTP 密码。留空或 ******** 表示不修改已保存密码。
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string

  /** 发件人显示名（中文） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fromName?: string

  /** 发件人显示名（英文） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fromNameEn?: string
}

export class UpdateWhatsappAutoNotifyDto {
  @ApiPropertyOptional({ description: '系统：收据确认' })
  @IsOptional()
  @IsBoolean()
  receiptConfirmEnabled?: boolean

  @ApiPropertyOptional({ description: '系统：周期缴费发票（开票首发 + 临期非末日）' })
  @IsOptional()
  @IsBoolean()
  monthlyInvoiceEnabled?: boolean

  @ApiPropertyOptional({ description: '系统：最后缴费日（收款期限当天）' })
  @IsOptional()
  @IsBoolean()
  paymentReminderEnabled?: boolean

  @ApiPropertyOptional({ description: '系统：超时手续费 WhatsApp 通知' })
  @IsOptional()
  @IsBoolean()
  lateFeeNotifyEnabled?: boolean

  @ApiPropertyOptional({
    description: '开票提前天数 1–90（发送任务维护；同步写入 rent_invoice_lead_days，供自动开票使用）',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  monthlyLeadDays?: number

  @ApiPropertyOptional({
    description: '收款期限前几天起每日催缴（含收款日）；末日发最后缴费日，其余发周期缴费发票',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  reminderDaysBeforeDue?: number

  @ApiPropertyOptional({
    description: '收款期限过后每隔 n 日开手续费票／通知（从逾期第 1 天起；1–90）',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  lateFeeIntervalDays?: number

  @ApiPropertyOptional({ description: '手续费基数（金额 = 迟交天数 × 基数）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  lateFeeBaseAmount?: number
}

export class UpdateWhatsappApiDto {
  /**
   * YCloud／网关发送接口完整 URL，
   * 如 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly。
   * 按所填原样请求（不自动补路径）；留空则恢复默认官方地址。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  ycloudApiUrl?: string

  /**
   * WhatsApp API 密钥／Access Token。
   * 留空或 ******** 表示不修改已保存密钥。
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  apiToken?: string

  /**
   * Webhook 回调完整 HTTPS 网址或路径（可从 Meta／网关复制）。
   * 留空则恢复默认路径 /api/whatsapp/webhook。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  webhookCallbackUrl?: string

  /**
   * Webhook Verify Token（与 Meta 后台一致）。
   * 留空或 ******** 表示不修改。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  webhookVerifyToken?: string

  /**
   * Meta App Secret（校验 Webhook 签名）。
   * 留空或 ******** 表示不修改。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  webhookAppSecret?: string

  /**
   * 公网文件根（无尾斜杠），如 https://erp.example.com。
   * 用于 WhatsApp 附件归档 URL；空字符串表示清空（可回退环境变量）。
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  publicFileBaseUrl?: string
}

export class UpdateBrandingDto {
  /** uploads 相对键；空字符串表示恢复默认 Logo */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  logoKey?: string

  /** 主题色 #RRGGBB */
  @IsString()
  @MaxLength(7)
  themeColor!: string

  /** 公司名称（登录小字 / 侧栏主名） */
  @IsString()
  @MaxLength(80)
  title!: string

  /** 系统名称（中文；侧栏副标；登录大标题 = 公司名称 + 空格 + 系统名称） */
  @IsString()
  @MaxLength(120)
  subtitle!: string

  /** 系统名称（英文；界面英文时优先；可空则回退中文） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subtitleEn?: string
}

export class UpdateSystemSettingsDto {
  /** 租金自动开票提前天数（距下一缴费周期开始日；含当天；1–90） */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  rentInvoiceLeadDays!: number

  /** 登录：连续密码错误锁定次数（1–30） */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  loginMaxFailedAttempts!: number

  /** 登录：锁定冷却分钟数（1–1440） */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  loginLockoutMinutes!: number

  /** 登录：是否开启图形验证码（防机器人） */
  @IsBoolean()
  loginCaptchaEnabled!: boolean

  /** 登录：是否开启无操作自动登出 */
  @IsBoolean()
  loginIdleLogoutEnabled!: boolean

  /** 登录：无操作自动登出分钟数（1–1440） */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  loginIdleLogoutMinutes!: number

  /** 可选：一并保存邮件 SMTP */
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateMailSmtpDto)
  mailSmtp?: UpdateMailSmtpDto

  /** 可选：一并保存品牌外观 */
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateBrandingDto)
  branding?: UpdateBrandingDto

  /** 可选：一并保存 WhatsApp API 密钥 */
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateWhatsappApiDto)
  whatsappApi?: UpdateWhatsappApiDto
}

export class UpdateContractExpiringSoonDto {
  /** 提前量：1–365（天）或 1–36（月） */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  amount!: number

  @IsIn(['day', 'month'])
  unit!: 'day' | 'month'

  @IsIn(['all', 'include', 'exclude'])
  statusMode!: 'all' | 'include' | 'exclude'

  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  statuses!: string[]
}

const OPEN_NOTIFY_CHANNEL_VALUES = ['email', 'sms', 'whatsapp'] as const

/** MCP 公网服务地址与名称（仅 SuperAdmin） */
export class UpdateMcpDto {
  @ApiPropertyOptional({
    description: 'MCP Streamable HTTP 公网 URL（无尾斜杠），如 https://erp.example.com/mcp',
    example: 'https://erp.example.com/mcp',
  })
  @IsString()
  @MaxLength(500)
  mcpPublicUrl!: string

  @ApiPropertyOptional({
    description: 'MCP 名称（配置 JSON 的 mcpServers 键名）。空则回默认 leapbud',
    example: 'leapbud',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  mcpServerName?: string
}

/** 系统层开放的通知发送方式 */
export class UpdateOpenNotifyChannelsDto {
  @ApiPropertyOptional({
    description: '已开放渠道（email / sms / whatsapp）；未列入者不可选用、不自动发送',
    enum: OPEN_NOTIFY_CHANNEL_VALUES,
    isArray: true,
  })
  @IsArray()
  @ArrayMaxSize(8)
  @IsIn(OPEN_NOTIFY_CHANNEL_VALUES, { each: true })
  channels!: Array<(typeof OPEN_NOTIFY_CHANNEL_VALUES)[number]>
}
