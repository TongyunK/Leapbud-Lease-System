import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  forwardRef,
} from '@nestjs/common'
import * as nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'
import * as mimeFuncs from 'nodemailer/lib/mime-funcs'
import { PrismaService } from '../prisma/prisma.service'
import { decryptSecret } from '../common/secret-box'
import {
  MAIL_SETTING_KEYS,
  mailSmtpFromValueMap,
  type MailSmtpConfig,
} from '../system-settings/system-settings.constants'
import { MailTemplatesService } from '../mail-templates/mail-templates.service'
import { MAIL_TEMPLATE_PASSWORD_RESET } from './mail-template.codes'
import { apiKeyViewMailContent, normalizeMailLocale } from './mail.i18n'
import { pickMailFromName } from './mail-language'

/** 附件名含中文时做 RFC2047 编码，避免 Outlook／网易等显示乱码 */
function encodeAttachmentFilename(name: string): string {
  const raw = String(name || 'attachment').trim() || 'attachment'
  if (/^[\x20-\x7E]+$/.test(raw)) return raw
  return mimeFuncs.encodeWord(raw, 'B')
}

/** transport 缓存键不含显示名（显示名按每封邮件语言选择） */
function smtpConfigKey(cfg: MailSmtpConfig): string {
  return [cfg.host, cfg.port, cfg.secure ? '1' : '0', cfg.email, cfg.password].join('|')
}

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name)
  /** 批量发送时复用同一 SMTP 连接，避免每封信重建 transport */
  private cachedTransport: Transporter | null = null
  private cachedTransportKey = ''

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => MailTemplatesService))
    private readonly mailTemplates: MailTemplatesService,
  ) {}

  onModuleDestroy() {
    this.closeCachedTransport()
  }

  async getMailSmtp(): Promise<MailSmtpConfig> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...MAIL_SETTING_KEYS] } },
      select: { key: true, value: true },
    })
    const map: Record<string, string> = {}
    for (const r of rows) map[r.key] = r.value
    const cfg = mailSmtpFromValueMap(map)
    try {
      return { ...cfg, password: decryptSecret(cfg.password) }
    } catch (e) {
      this.logger.error(
        `decrypt mail password failed: ${e instanceof Error ? e.message : String(e)}`,
      )
      return { ...cfg, password: '' }
    }
  }

  private closeCachedTransport() {
    if (!this.cachedTransport) return
    try {
      this.cachedTransport.close()
    } catch {
      /* ignore */
    }
    this.cachedTransport = null
    this.cachedTransportKey = ''
  }

  private createTransport(cfg: MailSmtpConfig): Transporter {
    if (!cfg.host || !cfg.email) {
      throw new BadRequestException('郵件 SMTP 未配置完整（主機／發件郵箱），請在系統設置中維護')
    }
    if (!cfg.password) {
      throw new BadRequestException('郵件 SMTP 密碼未配置，請在系統設置中填寫後再發送')
    }
    return nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      pool: true,
      maxConnections: 3,
      maxMessages: 100,
      auth: {
        user: cfg.email,
        pass: cfg.password,
      },
    })
  }

  private async getTransport(locale?: string | null): Promise<{ transport: Transporter; from: string }> {
    const cfg = await this.getMailSmtp()
    const key = smtpConfigKey(cfg)
    if (!this.cachedTransport || this.cachedTransportKey !== key) {
      this.closeCachedTransport()
      this.cachedTransport = this.createTransport(cfg)
      this.cachedTransportKey = key
    }
    const fromName = pickMailFromName(cfg, locale)
    const from = fromName
      ? `"${fromName.replace(/"/g, '')}" <${cfg.email}>`
      : cfg.email
    return { transport: this.cachedTransport, from }
  }

  async sendMail(params: {
    to: string
    subject: string
    text: string
    html?: string
    /** 与邮件模板语言一致；决定发件显示名中／英 */
    locale?: string | null
    attachments?: Array<{
      filename: string
      content: Buffer
      contentType?: string
    }>
  }): Promise<void> {
    const { transport, from } = await this.getTransport(params.locale)
    const mail = {
      from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html || params.text.replace(/\n/g, '<br/>'),
      attachments: params.attachments?.map((a) => {
        const filename = encodeAttachmentFilename(a.filename)
        return {
          filename,
          content: a.content,
          contentType: a.contentType || 'application/pdf',
          contentDisposition: 'attachment' as const,
        }
      }),
    }
    try {
      await transport.sendMail(mail)
    } catch (e) {
      // 连接失效时丢弃缓存并重试一次
      this.closeCachedTransport()
      try {
        const retry = await this.getTransport(params.locale)
        await retry.transport.sendMail({ ...mail, from: retry.from })
        return
      } catch (e2) {
        this.logger.error(`sendMail failed: ${e2 instanceof Error ? e2.message : String(e2)}`)
        throw new BadRequestException('郵件發送失敗，請稍後再試或聯繫管理員檢查 SMTP 設置')
      }
    }
  }

  async sendPasswordResetCode(
    to: string,
    code: string,
    accountLabel: string,
    localeRaw?: string | null,
  ): Promise<void> {
    const { subject, text, languageCode } = await this.mailTemplates.resolveRendered(
      MAIL_TEMPLATE_PASSWORD_RESET,
      { code, accountLabel },
      { locale: localeRaw },
    )
    await this.sendMail({ to, subject, text, locale: languageCode })
  }

  /** 查看个人 API Key 明文：发送邮箱验证码（内置文案，不走邮件模板库） */
  async sendApiKeyViewCode(
    to: string,
    code: string,
    accountLabel: string,
    keyPrefix: string,
    localeRaw?: string | null,
  ): Promise<void> {
    const locale = normalizeMailLocale(localeRaw)
    const { subject, text } = apiKeyViewMailContent(locale, {
      code,
      accountLabel,
      keyPrefix,
    })
    await this.sendMail({ to, subject, text, locale })
  }
}
