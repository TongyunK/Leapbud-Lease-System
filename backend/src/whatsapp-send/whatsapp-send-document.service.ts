import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { randomBytes } from 'crypto'
import * as fs from 'fs/promises'
import * as path from 'path'
import { InvoicePrintService } from '../document-templates/invoice-print.service'
import { ReceiptPrintService } from '../document-templates/receipt-print.service'
import { SystemSettingsService } from '../system-settings/system-settings.service'

function s(v?: string | null) {
  return String(v ?? '').trim()
}

function uploadsRoot() {
  return path.join(process.cwd(), 'uploads')
}

function safeFilePart(v: string) {
  return v.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'doc'
}

/**
 * WhatsApp 发送附件归档：每次发送落一份不可变 PDF（唯一文件名，不覆盖），
 * 返回渠道可拉取的公网 HTTPS URL，写入发送记录 attachment。
 */
@Injectable()
export class WhatsappSendDocumentService {
  private readonly logger = new Logger(WhatsappSendDocumentService.name)

  constructor(
    private readonly settings: SystemSettingsService,
    private readonly invoicePrint: InvoicePrintService,
    private readonly receiptPrint: ReceiptPrintService,
  ) {}

  /**
   * 公网文件根（不含尾斜杠），例如 https://erp.example.com
   * 优先系统设置「WhatsApp 公网文件根」，其次环境变量 PUBLIC_FILE_BASE_URL。
   * 最终 URL = {base}/files/whatsapp-send/...
   */
  async publicFileBaseUrl(): Promise<string> {
    return this.settings.getPublicFileBaseUrl()
  }

  /** 相对 uploads 的键 → 绝对公网 URL；无公网根则返回空（调用方再决定是否回退测发 URL） */
  async toPublicUrl(storageKey: string): Promise<string> {
    const key = s(storageKey).replace(/^\/+/, '')
    if (!key) return ''
    const base = await this.publicFileBaseUrl()
    if (!base) return ''
    return `${base}/files/${key}`
  }

  /**
   * 列印发票 PDF 并按次归档；返回公网 URL。
   * 文件名含时间戳+随机段，同发票多次发送互不覆盖。
   */
  async archiveInvoicePdf(invoiceId: string, invoiceCode?: string): Promise<{
    publicUrl: string
    storageKey: string
    fileName: string
  }> {
    const printed = await this.invoicePrint.print({ invoiceId, format: 'pdf' })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '发票 PDF 生成失败（请确认本机已配置 LibreOffice／列印转 PDF）',
      )
    }
    const biz = safeFilePart(s(invoiceCode) || 'invoice')
    return this.persistImmutablePdf({
      kind: 'invoice',
      bizCode: biz,
      buffer: printed.buffer,
      displayName: printed.fileName || `${biz}.pdf`,
    })
  }

  /** 列印收据 PDF 并按次归档 */
  async archiveReceiptPdf(receiptId: string, receiptCode?: string): Promise<{
    publicUrl: string
    storageKey: string
    fileName: string
  }> {
    const printed = await this.receiptPrint.print({ receiptId, format: 'pdf' })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '收据 PDF 生成失败（请确认本机已配置 LibreOffice／列印转 PDF）',
      )
    }
    const biz = safeFilePart(s(receiptCode) || 'receipt')
    return this.persistImmutablePdf({
      kind: 'receipt',
      bizCode: biz,
      buffer: printed.buffer,
      displayName: printed.fileName || `${biz}.pdf`,
    })
  }

  private async persistImmutablePdf(params: {
    kind: 'invoice' | 'receipt'
    bizCode: string
    buffer: Buffer
    displayName: string
  }) {
    const base = await this.publicFileBaseUrl()
    if (!base) {
      throw new BadRequestException(
        '未配置公网文件根（系统设置 → WhatsApp → 公网文件根，或环境变量 PUBLIC_FILE_BASE_URL），' +
          '无法归档 WhatsApp 附件供渠道拉取。本地测发可临时设 WHATSAPP_TEST_DOCUMENT_URL。',
      )
    }

    const now = new Date()
    const yyyy = String(now.getUTCFullYear())
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
    const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
    const rand = randomBytes(4).toString('hex')
    const fileName = `${params.kind}_${params.bizCode}_${stamp}_${rand}.pdf`
    const relDir = path.join('whatsapp-send', yyyy, mm)
    const storageKey = path.posix.join('whatsapp-send', yyyy, mm, fileName)
    const absDir = path.join(uploadsRoot(), relDir)
    const absPath = path.join(absDir, fileName)

    await fs.mkdir(absDir, { recursive: true })
    // wx：已存在则失败，避免任何覆盖
    try {
      await fs.writeFile(absPath, params.buffer, { flag: 'wx' })
    } catch (e: unknown) {
      const code = e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : ''
      if (code === 'EEXIST') {
        throw new BadRequestException('附件归档文件名冲突，请重试发送')
      }
      throw e
    }

    const publicUrl = await this.toPublicUrl(storageKey)
    this.logger.log(
      `WhatsApp PDF archived kind=${params.kind} key=${storageKey} display=${params.displayName}`,
    )
    return { publicUrl, storageKey, fileName: params.displayName.endsWith('.pdf') ? params.displayName : fileName }
  }
}
