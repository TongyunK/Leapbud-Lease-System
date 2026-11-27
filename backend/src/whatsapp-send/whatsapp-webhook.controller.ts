import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common'
import { ApiOkResponse, ApiTags } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import * as crypto from 'crypto'
import { SystemSettingsService } from '../system-settings/system-settings.service'
import { WhatsappSendService } from './whatsapp-send.service'

/**
 * Meta／YCloud Webhook 回调（无鉴权；用 Verify Token / App Secret 校验）。
 * 路径对齐系统设置展示的 /api/whatsapp/webhook
 */
@ApiTags('whatsapp-webhook')
@Controller('whatsapp/webhook')
export class WhatsappWebhookController {
  private readonly logger = new Logger(WhatsappWebhookController.name)

  constructor(
    private readonly settings: SystemSettingsService,
    private readonly send: WhatsappSendService,
  ) {}

  /** Meta 订阅校验：hub.mode=subscribe & hub.verify_token & hub.challenge */
  @Get()
  @ApiOkResponse({ description: 'Webhook verify (Meta hub.challenge)' })
  async verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
    @Res() res?: Response,
  ) {
    const cfg = await this.settings.getWhatsappApi()
    const expected = String(cfg.webhookVerifyToken || '').trim()
    if (mode === 'subscribe' && expected && token === expected && challenge) {
      res!.status(200).send(String(challenge))
      return
    }
    throw new BadRequestException('Webhook verify failed')
  }

  @Post()
  @ApiOkResponse({ description: 'Inbound WhatsApp / status webhook' })
  async receive(
    @Req() req: Request,
    @Headers('x-hub-signature-256') signature256?: string,
    @Body() body?: Record<string, unknown>,
  ) {
    const cfg = await this.settings.getWhatsappApi()
    const appSecret = String(cfg.webhookAppSecret || '').trim()
    if (appSecret) {
      const raw = (req as Request & { rawBody?: Buffer }).rawBody
      const payload = raw ? raw.toString('utf8') : JSON.stringify(body ?? {})
      const expected =
        'sha256=' + crypto.createHmac('sha256', appSecret).update(payload).digest('hex')
      const given = String(signature256 || '').trim()
      if (!given || !timingSafeEqualHex(expected, given)) {
        this.logger.warn('Webhook signature mismatch')
        throw new BadRequestException('Invalid webhook signature')
      }
    }

    // YCloud／Meta 状态事件：尽量宽松解析
    const events = flattenStatusEvents(body)
    let updated = 0
    for (const ev of events) {
      const r = await this.send.applyProviderStatusUpdate(ev)
      updated += r.updated
    }
    return { ok: true, updated, events: events.length }
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a)
    const bb = Buffer.from(b)
    if (ba.length !== bb.length) return false
    return crypto.timingSafeEqual(ba, bb)
  } catch {
    return false
  }
}

function flattenStatusEvents(
  body: Record<string, unknown> | undefined,
): Array<{
  providerMessageId?: string
  externalId?: string
  status?: string
  errorMessage?: string
  raw?: unknown
}> {
  if (!body || typeof body !== 'object') return []
  const out: Array<{
    providerMessageId?: string
    externalId?: string
    status?: string
    errorMessage?: string
    raw?: unknown
  }> = []

  // YCloud whatsapp.message.updated 常见形态
  const type = String(body.type || body.event || '').toLowerCase()
  const data = (body.data || body.whatsappMessage || body) as Record<string, unknown>
  if (type.includes('message') || data?.id || data?.status) {
    out.push({
      providerMessageId: String(data.id || body.id || '').trim() || undefined,
      externalId: String(data.externalId || body.externalId || '').trim() || undefined,
      status: String(data.status || body.status || '').trim() || undefined,
      errorMessage: String(
        data.errorMessage || data.error || body.errorMessage || '',
      ).trim(),
      raw: body,
    })
  }

  // Meta WABA nested entry.changes.value.statuses[]
  const entry = body.entry
  if (Array.isArray(entry)) {
    for (const ent of entry) {
      const changes = (ent as { changes?: unknown[] })?.changes
      if (!Array.isArray(changes)) continue
      for (const ch of changes) {
        const value = (ch as { value?: { statuses?: unknown[] } })?.value
        const statuses = value?.statuses
        if (!Array.isArray(statuses)) continue
        for (const st of statuses) {
          const s = st as Record<string, unknown>
          out.push({
            providerMessageId: String(s.id || '').trim() || undefined,
            status: String(s.status || '').trim() || undefined,
            errorMessage: Array.isArray(s.errors)
              ? JSON.stringify(s.errors)
              : '',
            raw: st,
          })
        }
      }
    }
  }

  return out.filter((e) => e.providerMessageId || e.externalId)
}
