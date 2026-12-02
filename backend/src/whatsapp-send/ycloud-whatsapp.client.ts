import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { ycloudMessagesCollectionUrl } from '../system-settings/system-settings.constants'
import { SystemSettingsService } from '../system-settings/system-settings.service'
import type { YCloudTemplateComponent } from './whatsapp-component-assembler'

/** 从 YCloud／Meta 错误体抽出可读原因（含 error_data.details） */
function extractYCloudErrorMessage(
  obj: Record<string, unknown>,
  rawText: string,
  statusCode: number,
): string {
  const wa = (obj.whatsappApiError && typeof obj.whatsappApiError === 'object'
    ? obj.whatsappApiError
    : null) as Record<string, unknown> | null
  const errData = (wa?.error_data && typeof wa.error_data === 'object'
    ? wa.error_data
    : obj.error_data && typeof obj.error_data === 'object'
      ? obj.error_data
      : null) as Record<string, unknown> | null
  const details = String(errData?.details ?? '').trim()
  const primary = String(
    wa?.message || obj.message || obj.error || obj.errorMessage || '',
  ).trim()
  if (primary && details && !primary.includes(details)) {
    return `${primary}（${details}）`
  }
  if (primary) return primary
  if (details) return details
  const t = String(rawText || '').trim()
  if (t && t !== '[object Object]') return t.slice(0, 500)
  return `HTTP ${statusCode}`
}

export type YCloudSendTemplatePayload = {
  from: string
  to: string
  /** Meta／YCloud template name（本系统模板编码） */
  code: string
  languageCode: string
  components: YCloudTemplateComponent[]
  externalId?: string
}

export type YCloudSendResult = {
  ok: boolean
  statusCode: number
  providerMessageId: string
  status: string
  raw: unknown
  errorMessage: string
}

export type YCloudRetrieveMessageResult = {
  ok: boolean
  statusCode: number
  providerMessageId: string
  status: string
  raw: unknown
  errorMessage: string
}

@Injectable()
export class YCloudWhatsappClient {
  private readonly logger = new Logger(YCloudWhatsappClient.name)

  constructor(private readonly settings: SystemSettingsService) {}

  private async sendUrl(): Promise<string> {
    return this.settings.getYCloudApiUrl()
  }

  private async messagesUrl(): Promise<string> {
    return ycloudMessagesCollectionUrl(await this.sendUrl())
  }

  private async apiKey(): Promise<string> {
    const cfg = await this.settings.getWhatsappApi()
    const key = String(cfg.apiToken || '').trim()
    if (!key) throw new BadRequestException('尚未配置 WhatsApp API 密鑰（系統設置 → WhatsApp → 接入）')
    return key
  }

  private buildBody(payload: YCloudSendTemplatePayload) {
    return {
      from: payload.from,
      to: payload.to,
      type: 'template',
      ...(payload.externalId ? { externalId: payload.externalId } : {}),
      template: {
        name: payload.code,
        language: {
          code: payload.languageCode || 'zh_HK',
          policy: 'deterministic',
        },
        ...(payload.components.length ? { components: payload.components } : {}),
      },
    }
  }

  async sendTemplate(
    payload: YCloudSendTemplatePayload,
    mode: 'enqueue' | 'direct',
  ): Promise<YCloudSendResult> {
    const key = await this.apiKey()
    const url = mode === 'enqueue' ? await this.messagesUrl() : await this.sendUrl()
    const body = this.buildBody(payload)

    let statusCode = 0
    let raw: unknown = null
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': key,
        },
        body: JSON.stringify(body),
      })
      statusCode = res.status
      const text = await res.text()
      try {
        raw = text ? JSON.parse(text) : null
      } catch {
        raw = { rawText: text }
      }
      const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      const providerMessageId = String(obj.id || obj.messageId || '').trim()
      const status = String(obj.status || (res.ok ? 'accepted' : 'failed')).trim() || 'accepted'
      if (!res.ok) {
        const errMsg = extractYCloudErrorMessage(obj, text, statusCode)
        this.logger.warn(`YCloud send failed ${statusCode}: ${errMsg}`)
        return {
          ok: false,
          statusCode,
          providerMessageId,
          status: 'failed',
          raw,
          errorMessage: errMsg,
        }
      }
      return {
        ok: true,
        statusCode,
        providerMessageId,
        status,
        raw,
        errorMessage: '',
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e)
      this.logger.error(`YCloud send error: ${errMsg}`)
      return {
        ok: false,
        statusCode,
        providerMessageId: '',
        status: 'failed',
        raw,
        errorMessage: errMsg,
      }
    }
  }

  /** GET /whatsapp/messages/{id}：检索单条消息送达／阅读状态 */
  async retrieveMessage(messageId: string): Promise<YCloudRetrieveMessageResult> {
    const id = String(messageId || '').trim()
    if (!id) {
      return {
        ok: false,
        statusCode: 0,
        providerMessageId: '',
        status: '',
        raw: null,
        errorMessage: '發送 ID 為空',
      }
    }
    const key = await this.apiKey()
    const url = `${await this.messagesUrl()}/${encodeURIComponent(id)}`
    let statusCode = 0
    let raw: unknown = null
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'X-API-Key': key,
        },
      })
      statusCode = res.status
      const text = await res.text()
      try {
        raw = text ? JSON.parse(text) : null
      } catch {
        raw = { rawText: text }
      }
      const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      const providerMessageId = String(obj.id || id).trim()
      const status = String(obj.status || '').trim()
      if (!res.ok) {
        const errMsg = extractYCloudErrorMessage(obj, text, statusCode)
        this.logger.warn(`YCloud retrieve message failed ${statusCode}: ${errMsg}`)
        return {
          ok: false,
          statusCode,
          providerMessageId,
          status: status || 'failed',
          raw,
          errorMessage: errMsg,
        }
      }
      return {
        ok: true,
        statusCode,
        providerMessageId,
        status: status || 'accepted',
        raw,
        errorMessage: '',
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e)
      this.logger.error(`YCloud retrieve message error: ${errMsg}`)
      return {
        ok: false,
        statusCode,
        providerMessageId: id,
        status: '',
        raw,
        errorMessage: errMsg,
      }
    }
  }
}
