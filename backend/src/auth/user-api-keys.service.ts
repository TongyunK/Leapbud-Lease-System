import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  forwardRef,
} from '@nestjs/common'
import * as bcrypt from 'bcrypt'
import { createHash, randomBytes, randomInt } from 'crypto'
import { encryptSecret, decryptSecret } from '../common/secret-box'
import { MailService } from '../mail/mail.service'
import {
  apiKeyViewUiMessage,
  normalizeMailLocale,
} from '../mail/mail.i18n'
import { PrismaService } from '../prisma/prisma.service'
import {
  SETTING_MCP_PUBLIC_URL,
  SETTING_MCP_SERVER_NAME,
  SETTING_WHATSAPP_PUBLIC_FILE_BASE_URL,
  normalizeMcpServerName,
  resolveMcpPublicUrlValue,
} from '../system-settings/system-settings.constants'
import type { JwtPayload } from './jwt-auth.guard'

const KEY_PREFIX = 'lbk_'
const MAX_ACTIVE_KEYS = 10
const MAX_NAME_LEN = 64
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const VIEW_CODE_TTL_MS = 15 * 60 * 1000
const VIEW_CODE_COOLDOWN_MS = 60 * 1000

export type UserApiKeyListItem = {
  id: string
  name: string
  keyPrefix: string
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
  /** 是否可经邮箱验证查看明文（有 keyCipher） */
  viewable: boolean
}

export type UserApiKeyCreated = UserApiKeyListItem & {
  /** 明文密钥，创建响应返回；之后可经邮箱验证再次查看 */
  apiKey: string
}

function hashApiKey(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex')
}

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null
}

function maskEmail(email: string): string {
  const e = email.trim()
  const at = e.indexOf('@')
  if (at <= 0) return '***'
  const name = e.slice(0, at)
  const domain = e.slice(at + 1)
  const head = name.slice(0, Math.min(2, name.length))
  return `${head}***@${domain}`
}

@Injectable()
export class UserApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => MailService))
    private readonly mail: MailService,
  ) {}

  /** Agent 配置用的 MCP 公网地址（设置 → 环境变量 → 公网文件根+/mcp → 本地默认） */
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

  /** Agent 配置 JSON 用的 MCP 名称（设置空则 leapbud） */
  async resolveMcpServerName(): Promise<string> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_MCP_SERVER_NAME },
      select: { value: true },
    })
    return normalizeMcpServerName(row?.value)
  }

  async listForUser(userId: string): Promise<{
    items: UserApiKeyListItem[]
    mcpUrl: string
    mcpName: string
    maxActive: number
  }> {
    const rows = await this.prisma.userApiKey.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    const [mcpUrl, mcpName] = await Promise.all([
      this.resolveMcpPublicUrl(),
      this.resolveMcpServerName(),
    ])
    return {
      items: rows.map((r) => this.toListItem(r)),
      mcpUrl,
      mcpName,
      maxActive: MAX_ACTIVE_KEYS,
    }
  }

  async createForUser(userId: string, name?: string): Promise<UserApiKeyCreated> {
    const label = String(name ?? '')
      .trim()
      .slice(0, MAX_NAME_LEN)
    const active = await this.prisma.userApiKey.count({
      where: { userId, revokedAt: null },
    })
    if (active >= MAX_ACTIVE_KEYS) {
      throw new BadRequestException(
        `最多可同時保留 ${MAX_ACTIVE_KEYS} 把有效 API Key，請先作廢不用的 Key`,
      )
    }

    const secret = randomBytes(24).toString('hex')
    const apiKey = `${KEY_PREFIX}${secret}`
    const keyHash = hashApiKey(apiKey)
    const keyPrefix = apiKey.slice(0, 12)
    const keyCipher = encryptSecret(apiKey)

    const row = await this.prisma.userApiKey.create({
      data: {
        userId,
        name: label,
        keyPrefix,
        keyHash,
        keyCipher,
      },
    })

    return {
      ...this.toListItem(row),
      apiKey,
    }
  }

  async revokeForUser(userId: string, id: string): Promise<{ success: true }> {
    const row = await this.prisma.userApiKey.findFirst({
      where: { id, userId },
    })
    if (!row) throw new NotFoundException('API Key 不存在')
    // 硬删除：列表不再保留已作废记录；密文一并清除
    await this.prisma.userApiKey.delete({ where: { id } })
    return { success: true }
  }

  /**
   * 向当前用户已绑定邮箱发送「查看 API Key 明文」验证码。
   */
  async sendViewCode(
    userId: string,
    apiKeyId: string,
    localeRaw?: string | null,
  ): Promise<{
    success: true
    sent: true
    emailMasked: string
    message: string
  }> {
    const locale = normalizeMailLocale(localeRaw)
    const key = await this.prisma.userApiKey.findFirst({
      where: { id: apiKeyId, userId },
    })
    if (!key) throw new NotFoundException(apiKeyViewUiMessage(locale, 'keyMissing'))
    if (!key.keyCipher) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'notViewable'))
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, account: true, email: true, status: true },
    })
    if (!user || user.status !== 'active') {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'accountMissing'))
    }
    const email = (user.email || '').trim()
    if (!email || !EMAIL_RE.test(email)) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'emailNotBound'))
    }

    const latest = await this.prisma.userApiKeyViewToken.findFirst({
      where: { userId, apiKeyId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    if (
      latest &&
      Date.now() - latest.createdAt.getTime() < VIEW_CODE_COOLDOWN_MS
    ) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'sendTooFrequent'))
    }

    const code = String(randomInt(100000, 1000000))
    const codeHash = await bcrypt.hash(code, 10)
    const expiresAt = new Date(Date.now() + VIEW_CODE_TTL_MS)

    await this.prisma.$transaction([
      this.prisma.userApiKeyViewToken.updateMany({
        where: { userId, apiKeyId, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.userApiKeyViewToken.create({
        data: {
          userId,
          apiKeyId,
          codeHash,
          expiresAt,
        },
      }),
    ])

    await this.mail.sendApiKeyViewCode(email, code, user.account, key.keyPrefix, locale)

    const emailMasked = maskEmail(email)
    return {
      success: true,
      sent: true,
      emailMasked,
      message: apiKeyViewUiMessage(locale, 'codeSent', { emailMasked }),
    }
  }

  /**
   * 校验邮箱验证码并返回明文 API Key。
   */
  async revealWithCode(
    userId: string,
    apiKeyId: string,
    codeRaw: string,
    localeRaw?: string | null,
  ): Promise<{ apiKey: string }> {
    const locale = normalizeMailLocale(localeRaw)
    const code = String(codeRaw || '').trim()
    if (!code) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'codeInvalid'))
    }

    const key = await this.prisma.userApiKey.findFirst({
      where: { id: apiKeyId, userId },
    })
    if (!key) throw new NotFoundException(apiKeyViewUiMessage(locale, 'keyMissing'))
    if (!key.keyCipher) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'notViewable'))
    }

    const token = await this.prisma.userApiKeyViewToken.findFirst({
      where: {
        userId,
        apiKeyId,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    })
    if (!token) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'codeInvalid'))
    }
    const ok = await bcrypt.compare(code, token.codeHash)
    if (!ok) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'codeWrong'))
    }

    let apiKey: string
    try {
      apiKey = decryptSecret(key.keyCipher)
    } catch {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'decryptFailed'))
    }
    if (!apiKey || !apiKey.startsWith(KEY_PREFIX)) {
      throw new BadRequestException(apiKeyViewUiMessage(locale, 'decryptFailed'))
    }

    await this.prisma.$transaction([
      this.prisma.userApiKeyViewToken.update({
        where: { id: token.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.userApiKeyViewToken.updateMany({
        where: { userId, apiKeyId, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
    ])

    return { apiKey }
  }

  /**
   * 用 Bearer 明文 Key 解析为与 JWT 同构的 payload；无效则抛 Unauthorized。
   * 成功时异步更新 lastUsedAt（不阻塞鉴权）。
   */
  async resolveBearerToPayload(token: string): Promise<JwtPayload> {
    if (!token.startsWith(KEY_PREFIX) || token.length < KEY_PREFIX.length + 16) {
      throw new UnauthorizedException('Invalid token')
    }
    const keyHash = hashApiKey(token)
    const row = await this.prisma.userApiKey.findUnique({
      where: { keyHash },
      include: {
        user: { select: { id: true, account: true, role: true, status: true } },
      },
    })
    if (!row || row.revokedAt) {
      throw new UnauthorizedException('Invalid API key')
    }
    if (row.user.status !== 'active') {
      throw new UnauthorizedException('User disabled')
    }

    void this.prisma.userApiKey
      .update({
        where: { id: row.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined)

    return {
      sub: row.user.id,
      account: row.user.account,
      role: row.user.role,
    }
  }

  private toListItem(row: {
    id: string
    name: string
    keyPrefix: string
    keyCipher?: string | null
    lastUsedAt: Date | null
    createdAt: Date
    revokedAt: Date | null
  }): UserApiKeyListItem {
    return {
      id: row.id,
      name: row.name,
      keyPrefix: row.keyPrefix,
      lastUsedAt: iso(row.lastUsedAt),
      createdAt: row.createdAt.toISOString(),
      revokedAt: iso(row.revokedAt),
      viewable: Boolean(row.keyCipher && String(row.keyCipher).trim()),
    }
  }
}
