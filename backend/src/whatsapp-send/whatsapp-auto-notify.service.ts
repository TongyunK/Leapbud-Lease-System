import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { SystemSettingsService } from '../system-settings/system-settings.service'
import { NumberingBizKey } from '@prisma/client'
import { NumberingRulesService } from '../numbering-rules/numbering-rules.service'
import { normalizeWhatsappPhone } from '../common/whatsapp-phone'
import { invoiceRoomSuffix } from '../common/room-lease'
import { isLateFeeScheduleDay } from '../system-settings/whatsapp-auto-notify.config'
import {
  INVOICE_TYPE_CHARGING_PERIOD,
  INVOICE_TYPE_HANDLING_FEE,
} from '../invoices/invoice-auto.service'
import {
  HANDLER_RENT_INVOICE_DUE,
  HANDLER_WHATSAPP_RECEIPT_CONFIRM,
} from '../scheduled-jobs/scheduled-job.handlers'
import {
  isSendEnabled,
  parseTaskParamsJson,
  resolveWhatsappCategoryCode,
  type ScheduledJobTaskParams,
} from '../scheduled-jobs/scheduled-job-task-params'
import {
  isNotifyChannelOpen,
  occupantWantsNotifyChannel,
  resolveOccupantSendChannels,
} from '../common/notify-channels'
import { parseWhatsappParamRecipe, pickWhatsappTemplateByLanguage } from './whatsapp-param-recipe'
import { WhatsappSendDocumentService } from './whatsapp-send-document.service'
import { WhatsappSendService } from './whatsapp-send.service'
import { MailService } from '../mail/mail.service'
import { MailTemplatesService } from '../mail-templates/mail-templates.service'
import {
  MAIL_TEMPLATE_MONTHLY_INVOICE,
  MAIL_TEMPLATE_OVERDUE_HANDLING_FEE,
  MAIL_TEMPLATE_PAYMENT_REMINDER,
  MAIL_TEMPLATE_RECEIPT_CONFIRM,
} from '../mail/mail-template.codes'
import { formatMailDateYmd } from '../mail/mail-template-render'
import { ReceiptPrintService } from '../document-templates/receipt-print.service'
import { InvoicePrintService } from '../document-templates/invoice-print.service'
import {
  classifyNotifyOutcome,
  formatNotifyReasonEntry,
  isNotifySkipReason,
  summarizeNotifyChannelResults,
} from './notify-result'

export const WA_CAT_RECEIPT = 'receipt_confirm'
export const WA_CAT_MONTHLY = 'monthly_invoice'
export const WA_CAT_REMINDER = 'payment_reminder'
export const WA_CAT_LATE_FEE = 'overdue_handling_fee'

export const BILLING_KIND_LATE_FEE = 'late_fee'
/** 逾期手续费票类型存储值（展示走 i18n → 手續費／Handling fee） */
export const INVOICE_TYPE_LATE_FEE = INVOICE_TYPE_HANDLING_FEE

/** 仅「缴费期」源票可开逾期手续费（按金等其它类型不开） */
function isLateFeeEligibleSourceType(invoiceType?: string | null) {
  return String(invoiceType || '').trim() === INVOICE_TYPE_CHARGING_PERIOD
}

function utcToday(): Date {
  const n = new Date()
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()))
}

function ymd(d: Date): string {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 日历日差：a - b（UTC date-only） */
function diffDays(a: Date, b: Date): number {
  const ms = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()) -
    Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate())
  return Math.round(ms / 86400000)
}

/**
 * 旧系统 daynum 文案：拼「在 {{daynum}} 天内缴费」。
 * - 收款期限当天（daysToDue=0）→「今」→「今日内」
 * - 期限前（daysToDue>0）→ 数字字符串
 * - 已逾期／无期限 → 兜底「今」，避免模板 body 缺参直接失败（测发或非末日票）
 */
export function formatWhatsappDaynum(
  paymentDueDate: Date | null | undefined,
  today = utcToday(),
): string {
  if (!paymentDueDate) return '今'
  const daysToDue = diffDays(paymentDueDate, today)
  if (daysToDue === 0) return '今'
  if (daysToDue > 0) return String(daysToDue)
  return '今'
}

/** 已逾期天数文案：优先用手续费票上的 lateFeeDays，否则按收款期限推算 */
export function formatWhatsappDaysLate(input: {
  lateFeeDays?: number | null
  paymentDueDate?: Date | null
  today?: Date
}): string {
  const stored = input.lateFeeDays
  if (stored != null && Number.isFinite(stored) && stored > 0) {
    return String(Math.trunc(stored))
  }
  const due = input.paymentDueDate
  if (!due) return ''
  const daysLate = diffDays(input.today ?? utcToday(), due)
  return daysLate > 0 ? String(daysLate) : ''
}

/** 逾期手续费金额文案：优先用手续费票金额，否则 天数×基数 */
export function formatWhatsappLateFeeAmount(input: {
  invoiceAmount?: string | number | null
  lateFeeDays?: number | null
  baseAmount?: number | null
  isLateFeeInvoice?: boolean
}): string {
  if (input.isLateFeeInvoice) {
    const amt = String(input.invoiceAmount ?? '').trim()
    if (amt) return amt
  }
  const days = input.lateFeeDays
  const base = input.baseAmount
  if (
    days != null &&
    base != null &&
    Number.isFinite(days) &&
    Number.isFinite(base) &&
    days > 0 &&
    base > 0
  ) {
    const n = Math.trunc(days) * Number(base)
    return String(Math.round(n * 100) / 100)
  }
  return ''
}

function dec(n: number) {
  return new Prisma.Decimal(Math.round(n * 100) / 100)
}

/** 提取可读错误文案（优先 Nest HttpException 业务 message） */
function formatCaughtError(e: unknown): string {
  if (e instanceof HttpException) {
    const res = e.getResponse()
    if (typeof res === 'string' && res.trim()) return res.trim()
    if (res && typeof res === 'object') {
      const msg = (res as { message?: string | string[] }).message
      if (Array.isArray(msg) && msg.length) return msg.map(String).join('；')
      if (typeof msg === 'string' && msg.trim()) return msg.trim()
    }
    if (e.message?.trim()) return e.message.trim()
  }
  if (e instanceof Error && e.message.trim()) return e.message.trim()
  return String(e || '未知错误')
}

/** 大厦未开通知：属预期跳过，勿打 WARN */
function isBuildingNotifyOffMessage(msg: string): boolean {
  return msg.includes('未啟用通知') || msg.includes('未启用通知')
}

@Injectable()
export class WhatsappAutoNotifyService {
  private readonly logger = new Logger(WhatsappAutoNotifyService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly send: WhatsappSendService,
    private readonly numberingRules: NumberingRulesService,
    private readonly config: ConfigService,
    private readonly sendDocuments: WhatsappSendDocumentService,
    private readonly mail: MailService,
    private readonly mailTemplates: MailTemplatesService,
    private readonly receiptPrint: ReceiptPrintService,
    private readonly invoicePrint: InvoicePrintService,
  ) {}

  /**
   * 解析页眉 PDF：显式 URL → 按次归档列印件（不可变）→ 测发固定 URL。
   * 返回 documentUrl + 可选 documentFileName（渠道展示用）。
   */
  private async resolveInvoiceDocument(params: {
    invoiceId: string
    invoiceCode?: string | null
    explicitUrl?: string | null
    needHeader: boolean
  }): Promise<{ documentUrl: string; documentFileName: string }> {
    const explicit = String(params.explicitUrl || '').trim()
    if (explicit) {
      return { documentUrl: explicit, documentFileName: '' }
    }
    if (!params.needHeader) {
      return { documentUrl: '', documentFileName: '' }
    }
    try {
      const archived = await this.sendDocuments.archiveInvoicePdf(
        params.invoiceId,
        params.invoiceCode || undefined,
      )
      return {
        documentUrl: archived.publicUrl,
        documentFileName: archived.fileName,
      }
    } catch (e) {
      const fallback = String(
        this.config.get<string>('WHATSAPP_TEST_DOCUMENT_URL') ||
          process.env.WHATSAPP_TEST_DOCUMENT_URL ||
          '',
      ).trim()
      if (fallback) {
        this.logger.warn(
          `Invoice PDF archive failed ${params.invoiceId}, fallback test URL: ${formatCaughtError(e)}`,
        )
        return { documentUrl: fallback, documentFileName: '' }
      }
      throw e
    }
  }

  private async resolveReceiptDocument(params: {
    receiptId: string
    receiptCode?: string | null
    explicitUrl?: string | null
    needHeader: boolean
  }): Promise<{ documentUrl: string; documentFileName: string }> {
    const explicit = String(params.explicitUrl || '').trim()
    if (explicit) {
      return { documentUrl: explicit, documentFileName: '' }
    }
    if (!params.needHeader) {
      return { documentUrl: '', documentFileName: '' }
    }
    try {
      const archived = await this.sendDocuments.archiveReceiptPdf(
        params.receiptId,
        params.receiptCode || undefined,
      )
      return {
        documentUrl: archived.publicUrl,
        documentFileName: archived.fileName,
      }
    } catch (e) {
      const fallback = String(
        this.config.get<string>('WHATSAPP_TEST_DOCUMENT_URL') ||
          process.env.WHATSAPP_TEST_DOCUMENT_URL ||
          '',
      ).trim()
      if (fallback) {
        this.logger.warn(
          `Receipt PDF archive failed ${params.receiptId}, fallback test URL: ${formatCaughtError(e)}`,
        )
        return { documentUrl: fallback, documentFileName: '' }
      }
      throw e
    }
  }

  /** 读取大厦在指定分类下已选的启用模板（按语言选型，无英文回退中文） */
  private async resolveBuildingCategoryTemplate(
    buildingId: string,
    categoryCode: string,
    locale?: string | null,
  ) {
    const bindings = await this.prisma.buildingWhatsappCategoryTemplate.findMany({
      where: {
        buildingId,
        category: { code: categoryCode, active: true },
        template: { active: true },
      },
      select: {
        template: {
          select: {
            code: true,
            languageCode: true,
            category: { select: { paramRecipe: true, label: true } },
          },
        },
      },
    })
    const candidates = bindings.map((b) => b.template).filter(Boolean)
    return pickWhatsappTemplateByLanguage(candidates, locale)
  }

  /**
   * 读取自动任务发送门控（任务启用 + sendEnabled）。
   * 具体渠道由调用方按 hasChannel 自行判断（收据已接通 Email）。
   * 无对应任务行时回退为允许（兼容未迁移环境），由调用方再叠系统／大厦开关。
   */
  private async resolveAutoTaskSendGate(handlerKey: string): Promise<{
    allowed: boolean
    reason?: string
    params?: ScheduledJobTaskParams
  }> {
    const job = await this.prisma.scheduledJob.findFirst({
      where: { handlerKey },
      select: { enabled: true, taskParams: true },
      orderBy: { sortOrder: 'asc' },
    })
    if (!job) return { allowed: true, params: { sendEnabled: true, channels: ['whatsapp'] } }
    if (!job.enabled) return { allowed: false, reason: 'job_disabled' }
    const params = parseTaskParamsJson(job.taskParams)
    if (!isSendEnabled(params)) return { allowed: false, reason: 'send_off', params }
    return { allowed: true, params }
  }

  private isPlausibleEmail(raw?: string | null): string {
    const email = String(raw || '').trim()
    if (!email || !email.includes('@') || email.length < 5) return ''
    return email
  }

  /** 月度账单开票成功后尝试发送（门控由租金自动开票任务负责；此处再校验任务行） */
  async notifyMonthlyInvoice(
    invoiceId: string,
    opts?: { categoryCode?: string },
  ) {
    const gate = await this.resolveAutoTaskSendGate(HANDLER_RENT_INVOICE_DUE)
    if (!gate.allowed) return { skipped: true as const, reason: gate.reason || 'job_off' }
    // 大厦未开通知：静默跳过，避免每张发票打 WARN
    const invGate = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        room: { select: { building: { select: { whatsappAutoSendEnabled: true } } } },
        customer: {
          select: { primaryOccupant: { select: { notifyChannels: true } } },
        },
      },
    })
    if (!invGate?.room?.building?.whatsappAutoSendEnabled) {
      return { skipped: true as const, reason: 'building_off' }
    }
    const openChannels = await this.settings.getOpenNotifyChannels()
    const sendCh = resolveOccupantSendChannels(
      gate.params,
      invGate.customer?.primaryOccupant?.notifyChannels,
      openChannels,
    )
    const wantWa = sendCh.whatsapp
    const wantEmail = sendCh.email
    if (!wantWa && !wantEmail) {
      return { skipped: true as const, reason: 'channel_off' }
    }
    const categoryCode = String(opts?.categoryCode || '').trim() || WA_CAT_MONTHLY
    const results: {
      whatsapp?: { ok?: boolean; skipped?: boolean; reason?: string; error?: string }
      email?: { ok?: boolean; skipped?: boolean; reason?: string; error?: string; to?: string }
    } = {}
    await Promise.all([
      (async () => {
        if (!wantWa) return
        try {
          const r = await this.sendForInvoice(invoiceId, categoryCode, 'monthly', {})
          if (r && typeof r === 'object' && 'skipped' in r && r.skipped) {
            results.whatsapp = { ok: false, skipped: true, reason: String((r as { reason?: string }).reason || 'skipped') }
          } else {
            results.whatsapp = { ok: true }
          }
        } catch (e) {
          const msg = formatCaughtError(e)
          if (isBuildingNotifyOffMessage(msg)) {
            results.whatsapp = { ok: false, skipped: true, reason: 'building_off' }
            return
          }
          this.logger.warn(`Monthly invoice WhatsApp failed ${invoiceId}: ${msg}`)
          results.whatsapp = { ok: false, error: msg }
        }
      })(),
      (async () => {
        if (!wantEmail) return
        const externalId = `email:${categoryCode}:${invoiceId}`
        if (await this.alreadySent(externalId)) {
          results.email = { ok: true, skipped: true, reason: 'already_sent' }
          return
        }
        try {
          const r = await this.sendInvoiceEmailManual(invoiceId, {
            actorId: null,
            externalId,
          })
          results.email = { ok: true, to: r.to }
        } catch (e) {
          const msg = formatCaughtError(e)
          if (isBuildingNotifyOffMessage(msg)) {
            results.email = { ok: false, skipped: true, reason: 'building_off' }
            return
          }
          this.logger.warn(`Monthly invoice Email failed ${invoiceId}: ${msg}`)
          results.email = { ok: false, error: msg }
        }
      })(),
    ])
    const anyOk = results.whatsapp?.ok === true || results.email?.ok === true
    if (anyOk) return { ok: true as const, results }

    const hardError =
      results.whatsapp?.error ||
      results.email?.error ||
      ''
    const softReason =
      results.whatsapp?.reason ||
      results.email?.reason ||
      ''
    const primary = String(hardError || softReason || 'send_failed').trim() || 'send_failed'
    // 大厦关闭／已发送等：跳过，不记任务失败
    if (!hardError && isNotifySkipReason(primary)) {
      return { skipped: true as const, reason: primary, results }
    }
    if (hardError && isBuildingNotifyOffMessage(hardError)) {
      return { skipped: true as const, reason: 'building_off', results }
    }
    return {
      ok: false as const,
      error: primary,
      results,
    }
  }

  /**
   * 发票列表手动／测试发送：优先合约客户主使用者 WhatsApp，
   * 其次发票上的 whatsappNumber／手机。
   * documentUrl 可显式传入；否则按次列印归档不可变 PDF（需 PUBLIC_FILE_BASE_URL）；
   * 归档失败时回退 WHATSAPP_TEST_DOCUMENT_URL。
   * categoryCode 可强制指定模板分类（测发：周期／最后缴费日／逾期）；不传则按发票类型自动选。
   */
  async sendInvoiceManual(
    invoiceId: string,
    opts?: {
      documentUrl?: string
      categoryCode?: string
      actorId?: string | null
      locale?: string | null
    },
  ): Promise<{ ok: true; to: string; categoryCode: string; templateCode?: string }> {
    const id = String(invoiceId || '').trim()
    if (!id) throw new BadRequestException('發票 ID 無效')

    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceCode: true,
        status: true,
        invoiceDate: true,
        paymentDueDate: true,
        amount: true,
        whatsappNumber: true,
        billingKind: true,
        lateFeeSourceInvoiceId: true,
        lateFeeDays: true,
        roomNameText: true,
        customerId: true,
        contractId: true,
        roomId: true,
        customer: {
          select: {
            id: true,
            name: true,
            status: true,
            primaryOccupant: {
              select: { whatsapp: true, mobilePhone: true, contactPhone: true },
            },
          },
        },
        room: {
          select: {
            id: true,
            roomCode: true,
            name: true,
            buildingId: true,
            building: {
              select: {
                id: true,
                name: true,
                whatsappAutoSendEnabled: true,
              },
            },
          },
        },
      },
    })
    if (!inv) throw new NotFoundException('發票不存在')
    if (inv.status === '已取消') {
      throw new BadRequestException('已取消的發票不可發送')
    }
    const building = inv.room?.building
    if (!building) throw new BadRequestException('發票未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const occupant = inv.customer.primaryOccupant
    const to = this.resolvePhone(
      occupant?.whatsapp,
      inv.whatsappNumber,
      occupant?.mobilePhone,
      occupant?.contactPhone,
    )
    if (!to) {
      throw new BadRequestException(
        '未找到可發送的 WhatsApp 號碼（請檢查客戶主使用者 WhatsApp 或發票上的號碼）',
      )
    }

    const isLateFeeInvoice =
      inv.billingKind === BILLING_KIND_LATE_FEE || !!inv.lateFeeSourceInvoiceId
    const allowedCats = new Set([WA_CAT_MONTHLY, WA_CAT_REMINDER, WA_CAT_LATE_FEE])
    const forced = String(opts?.categoryCode || '').trim()
    if (forced && !allowedCats.has(forced)) {
      throw new BadRequestException(
        `不支持的模板分類：${forced}（可選 ${[...allowedCats].join('／')}）`,
      )
    }
    const categoryCode =
      forced || (isLateFeeInvoice ? WA_CAT_LATE_FEE : WA_CAT_MONTHLY)

    // 模板若啟用了頁眉媒體，必須帶可訪問的 PDF／圖片 URL
    const boundTemplate = await this.resolveBuildingCategoryTemplate(
      building.id,
      categoryCode,
      opts?.locale,
    )
    if (!boundTemplate) {
      throw new NotFoundException(
        `大廈「${building.name}」在分類「${categoryCode}」下未選擇發送模板`,
      )
    }
    const recipe = parseWhatsappParamRecipe(boundTemplate.category?.paramRecipe)
    const { documentUrl, documentFileName } = await this.resolveInvoiceDocument({
      invoiceId: inv.id,
      invoiceCode: inv.invoiceCode,
      explicitUrl: opts?.documentUrl,
      needHeader: !!recipe.header,
    })
    if (recipe.header && !documentUrl) {
      throw new BadRequestException(
        `分類「${boundTemplate.category?.label || categoryCode}」啟用了頁眉媒體，但缺少 documentUrl。` +
          `請在系統設置 → WhatsApp → 公網文件根配置站點根以歸檔列印 PDF，或設置 WHATSAPP_TEST_DOCUMENT_URL 測發。`,
      )
    }

    const daysLateText = formatWhatsappDaysLate({
      lateFeeDays: inv.lateFeeDays,
      paymentDueDate: inv.paymentDueDate,
    })
    let lateFeeBase: number | null = null
    if (categoryCode === WA_CAT_LATE_FEE && !isLateFeeInvoice) {
      const cfg = await this.settings.getWhatsappAutoNotify()
      lateFeeBase = cfg.lateFeeBaseAmount
    }
    const daysLateNum = daysLateText ? Number(daysLateText) : inv.lateFeeDays
    const externalId = `wa:manual:${categoryCode}:${inv.id}:${Date.now()}`
    const result = await this.send.sendByBuildingCategory(
      {
        buildingId: building.id,
        categoryCode,
        to,
        externalId,
        locale: opts?.locale || undefined,
        context: {
          customerName: inv.customer.name,
          invoiceCode: inv.invoiceCode || '',
          invoiceDate: inv.invoiceDate ? ymd(inv.invoiceDate) : '',
          dueDate: inv.paymentDueDate ? ymd(inv.paymentDueDate) : '',
          daynum: formatWhatsappDaynum(inv.paymentDueDate),
          daysLate: daysLateText,
          lateFeeAmount: formatWhatsappLateFeeAmount({
            invoiceAmount: inv.amount != null ? String(inv.amount) : '',
            lateFeeDays: daysLateNum,
            baseAmount: lateFeeBase,
            // 仅真实手续费票用票面金额；测发「逾期」模板时按 天数×基數
            isLateFeeInvoice,
          }),
          amount: String(inv.amount ?? ''),
          buildingName: building.name,
          roomCode: inv.room?.roomCode || '',
          roomName: inv.room?.name || inv.roomNameText || '',
          documentUrl,
          documentFileName,
        },
        meta: {
          customerId: inv.customerId || inv.customer.id,
          contractId: inv.contractId || undefined,
          roomId: inv.roomId || inv.room?.id,
          invoiceId: inv.id,
          customerName: inv.customer.name,
        },
      },
      opts?.actorId || null,
    )

    return {
      ok: true,
      to,
      categoryCode,
      templateCode: result?.templateCode,
    }
  }

  /**
   * 发票列表手动发送 Email：收件人取客户主使用者电邮；附件为列印 PDF。
   * 正文取系统邮件模板 monthly_invoice（字段与列印模板对齐：customerName／roomCode／paymentDueDate）。
   */
  async sendInvoiceEmailManual(
    invoiceId: string,
    opts?: { actorId?: string | null; externalId?: string; locale?: string | null },
  ): Promise<{ ok: true; to: string }> {
    const id = String(invoiceId || '').trim()
    if (!id) throw new BadRequestException('發票 ID 無效')

    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceCode: true,
        status: true,
        paymentDueDate: true,
        roomNameText: true,
        customerId: true,
        contractId: true,
        roomId: true,
        customer: {
          select: {
            id: true,
            name: true,
            primaryOccupant: { select: { email: true, name: true } },
          },
        },
        room: {
          select: {
            id: true,
            roomCode: true,
            name: true,
            buildingId: true,
            building: {
              select: { id: true, name: true, whatsappAutoSendEnabled: true },
            },
          },
        },
      },
    })
    if (!inv) throw new NotFoundException('發票不存在')
    if (inv.status === '已取消') {
      throw new BadRequestException('已取消的發票不可發送')
    }
    const building = inv.room?.building
    if (!building) throw new BadRequestException('發票未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const to = this.isPlausibleEmail(inv.customer.primaryOccupant?.email)
    if (!to) {
      throw new BadRequestException('未找到可發送的電郵（請檢查客戶主使用者「電郵」）')
    }

    const roomCode =
      String(inv.room?.roomCode || '').trim() ||
      String(inv.room?.name || '').trim() ||
      String(inv.roomNameText || '').trim() ||
      '—'
    const paymentDueDate = inv.paymentDueDate ? formatMailDateYmd(inv.paymentDueDate) : ''

    await this.dispatchInvoiceRentEmail({
      invoiceId: inv.id,
      invoiceCode: inv.invoiceCode || '',
      customerName: inv.customer.name,
      customerId: inv.customerId || inv.customer.id,
      contractId: inv.contractId || null,
      roomId: inv.roomId || inv.room?.id || null,
      buildingId: building.id,
      roomCode,
      paymentDueDate,
      buildingName: building.name || '',
      to,
      externalId:
        String(opts?.externalId || '').trim() ||
        `email:manual:${WA_CAT_MONTHLY}:${inv.id}:${Date.now()}`,
      actorId: opts?.actorId || null,
      locale: opts?.locale,
    })

    return { ok: true, to }
  }

  private async dispatchInvoiceRentEmail(input: {
    invoiceId: string
    invoiceCode: string
    customerName: string
    customerId: string
    contractId: string | null
    roomId: string | null
    buildingId: string
    roomCode: string
    paymentDueDate: string
    buildingName: string
    to: string
    externalId: string
    actorId?: string | null
    locale?: string | null
  }) {
    const printed = await this.invoicePrint.print({
      invoiceId: input.invoiceId,
      format: 'pdf',
    })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '發票 PDF 生成失敗（請確認本機已配置 LibreOffice／列印轉 PDF）',
      )
    }
    const { subject, text, languageCode } = await this.mailTemplates.resolveRendered(
      MAIL_TEMPLATE_MONTHLY_INVOICE,
      {
        customerName: input.customerName,
        roomCode: input.roomCode,
        paymentDueDate: input.paymentDueDate,
        invoiceCode: input.invoiceCode,
        buildingName: input.buildingName,
      },
      { locale: input.locale },
    )
    const fileName = printed.fileName || `${input.invoiceCode || input.invoiceId}.pdf`
    const archived = await this.sendDocuments.archiveEmailPrintedPdf({
      kind: 'invoice',
      bizCode: input.invoiceCode || input.invoiceId,
      buffer: printed.buffer,
      displayName: fileName,
    })

    await this.mail.sendMail({
      to: input.to,
      subject,
      text,
      locale: languageCode,
      attachments: [
        {
          filename: fileName,
          content: printed.buffer,
          contentType: 'application/pdf',
        },
      ],
    })

    try {
      const sendCode = await this.numberingRules.nextCode(NumberingBizKey.whatsappSend, {
        isTaken: async (code) =>
          !!(await this.prisma.whatsappSendLog.findFirst({
            where: { sendCode: code },
            select: { id: true },
          })),
      })
      await this.prisma.whatsappSendLog.create({
        data: {
          sendCode,
          buildingId: input.buildingId,
          templateCode: 'monthly_invoice_email',
          categoryCode: WA_CAT_MONTHLY,
          sendType: 'Email',
          toNumber: input.to,
          content: text,
          attachment: archived.storageKey,
          customerName: input.customerName,
          customerId: input.customerId || null,
          contractId: input.contractId,
          roomId: input.roomId,
          invoiceId: input.invoiceId,
          externalId: input.externalId,
          sendMode: 'direct',
          status: 'sent',
          createdById: input.actorId || null,
        },
      })
    } catch (e) {
      this.logger.warn(
        `Invoice email log failed ${input.invoiceId}: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  /**
   * 最後繳費日提醒 Email：正文取系統郵件模板 payment_reminder（customerName／roomCode／daynum／lateFeeBaseAmount）。
   */
  async sendInvoicePaymentReminderEmail(
    invoiceId: string,
    opts?: {
      actorId?: string | null
      externalId?: string
      lateFeeBaseAmount?: number
      locale?: string | null
    },
  ): Promise<{ ok: true; to: string }> {
    const id = String(invoiceId || '').trim()
    if (!id) throw new BadRequestException('發票 ID 無效')

    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceCode: true,
        status: true,
        paymentDueDate: true,
        roomNameText: true,
        customerId: true,
        contractId: true,
        roomId: true,
        customer: {
          select: {
            id: true,
            name: true,
            primaryOccupant: { select: { email: true, name: true } },
          },
        },
        room: {
          select: {
            id: true,
            roomCode: true,
            name: true,
            buildingId: true,
            building: {
              select: { id: true, name: true, whatsappAutoSendEnabled: true },
            },
          },
        },
      },
    })
    if (!inv) throw new NotFoundException('發票不存在')
    if (inv.status === '已取消') {
      throw new BadRequestException('已取消的發票不可發送')
    }
    const building = inv.room?.building
    if (!building) throw new BadRequestException('發票未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const to = this.isPlausibleEmail(inv.customer.primaryOccupant?.email)
    if (!to) {
      throw new BadRequestException('未找到可發送的電郵（請檢查客戶主使用者「電郵」）')
    }

    const cfg = await this.settings.getWhatsappAutoNotify()
    const feeRaw =
      opts?.lateFeeBaseAmount != null && Number.isFinite(Number(opts.lateFeeBaseAmount))
        ? Number(opts.lateFeeBaseAmount)
        : cfg.lateFeeBaseAmount
    const lateFeeBaseAmount = Number.isFinite(feeRaw) ? String(feeRaw) : '100'
    const roomCode =
      String(inv.room?.roomCode || '').trim() ||
      String(inv.room?.name || '').trim() ||
      String(inv.roomNameText || '').trim() ||
      '—'

    await this.dispatchPaymentReminderEmail({
      invoiceId: inv.id,
      invoiceCode: inv.invoiceCode || '',
      customerName: inv.customer.name,
      customerId: inv.customerId || inv.customer.id,
      contractId: inv.contractId || null,
      roomId: inv.roomId || inv.room?.id || null,
      buildingId: building.id,
      buildingName: building.name || '',
      roomCode,
      daynum: formatWhatsappDaynum(inv.paymentDueDate),
      lateFeeBaseAmount,
      paymentDueDate: inv.paymentDueDate ? formatMailDateYmd(inv.paymentDueDate) : '',
      to,
      externalId:
        String(opts?.externalId || '').trim() ||
        `email:manual:${WA_CAT_REMINDER}:${inv.id}:${Date.now()}`,
      actorId: opts?.actorId || null,
      locale: opts?.locale,
    })

    return { ok: true, to }
  }

  private async dispatchPaymentReminderEmail(input: {
    invoiceId: string
    invoiceCode: string
    customerName: string
    customerId: string
    contractId: string | null
    roomId: string | null
    buildingId: string
    buildingName: string
    roomCode: string
    daynum: string
    lateFeeBaseAmount: string
    paymentDueDate: string
    to: string
    externalId: string
    actorId?: string | null
    locale?: string | null
  }) {
    const printed = await this.invoicePrint.print({
      invoiceId: input.invoiceId,
      format: 'pdf',
    })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '發票 PDF 生成失敗（請確認本機已配置 LibreOffice／列印轉 PDF）',
      )
    }
    const { subject, text, languageCode } = await this.mailTemplates.resolveRendered(
      MAIL_TEMPLATE_PAYMENT_REMINDER,
      {
        customerName: input.customerName,
        roomCode: input.roomCode,
        daynum: input.daynum,
        lateFeeBaseAmount: input.lateFeeBaseAmount,
        paymentDueDate: input.paymentDueDate,
        invoiceCode: input.invoiceCode,
        buildingName: input.buildingName,
      },
      { locale: input.locale },
    )
    const fileName = printed.fileName || `${input.invoiceCode || input.invoiceId}.pdf`
    const archived = await this.sendDocuments.archiveEmailPrintedPdf({
      kind: 'invoice',
      bizCode: input.invoiceCode || input.invoiceId,
      buffer: printed.buffer,
      displayName: fileName,
    })

    await this.mail.sendMail({
      to: input.to,
      subject,
      text,
      locale: languageCode,
      attachments: [
        {
          filename: fileName,
          content: printed.buffer,
          contentType: 'application/pdf',
        },
      ],
    })

    try {
      const sendCode = await this.numberingRules.nextCode(NumberingBizKey.whatsappSend, {
        isTaken: async (code) =>
          !!(await this.prisma.whatsappSendLog.findFirst({
            where: { sendCode: code },
            select: { id: true },
          })),
      })
      await this.prisma.whatsappSendLog.create({
        data: {
          sendCode,
          buildingId: input.buildingId,
          templateCode: 'payment_reminder_email',
          categoryCode: WA_CAT_REMINDER,
          sendType: 'Email',
          toNumber: input.to,
          content: text,
          attachment: archived.storageKey,
          customerName: input.customerName,
          customerId: input.customerId || null,
          contractId: input.contractId,
          roomId: input.roomId,
          invoiceId: input.invoiceId,
          externalId: input.externalId,
          sendMode: 'direct',
          status: 'sent',
          createdById: input.actorId || null,
        },
      })
    } catch (e) {
      this.logger.warn(
        `Payment reminder email log failed ${input.invoiceId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      )
    }
  }

  /**
   * 逾期手续费提醒 Email：正文取系统邮件模板 overdue_handling_fee。
   * 通常对新建的手续费票发送；vars 含 daysLate／lateFeeAmount／lateFeeBaseAmount。
   */
  async sendInvoiceLateFeeEmail(
    invoiceId: string,
    opts?: {
      actorId?: string | null
      externalId?: string
      daysLate?: number
      lateFeeBaseAmount?: number
      locale?: string | null
    },
  ): Promise<{ ok: true; to: string }> {
    const id = String(invoiceId || '').trim()
    if (!id) throw new BadRequestException('發票 ID 無效')

    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceCode: true,
        status: true,
        amount: true,
        lateFeeDays: true,
        paymentDueDate: true,
        roomNameText: true,
        customerId: true,
        contractId: true,
        roomId: true,
        lateFeeSourceInvoiceId: true,
        customer: {
          select: {
            id: true,
            name: true,
            primaryOccupant: { select: { email: true, name: true } },
          },
        },
        room: {
          select: {
            id: true,
            roomCode: true,
            name: true,
            buildingId: true,
            building: {
              select: { id: true, name: true, whatsappAutoSendEnabled: true },
            },
          },
        },
      },
    })
    if (!inv) throw new NotFoundException('發票不存在')
    if (inv.status === '已取消') {
      throw new BadRequestException('已取消的發票不可發送')
    }
    const building = inv.room?.building
    if (!building) throw new BadRequestException('發票未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const to = this.isPlausibleEmail(inv.customer.primaryOccupant?.email)
    if (!to) {
      throw new BadRequestException('未找到可發送的電郵（請檢查客戶主使用者「電郵」）')
    }

    const cfg = await this.settings.getWhatsappAutoNotify()
    const baseRaw =
      opts?.lateFeeBaseAmount != null && Number.isFinite(Number(opts.lateFeeBaseAmount))
        ? Number(opts.lateFeeBaseAmount)
        : cfg.lateFeeBaseAmount
    const lateFeeBaseAmount = Number.isFinite(baseRaw) ? String(baseRaw) : '100'
    const daysLateText = formatWhatsappDaysLate({
      lateFeeDays: opts?.daysLate ?? inv.lateFeeDays,
      paymentDueDate: inv.paymentDueDate,
    })
    const lateFeeAmount = formatWhatsappLateFeeAmount({
      invoiceAmount: inv.amount != null ? String(inv.amount) : null,
      lateFeeDays: opts?.daysLate ?? inv.lateFeeDays,
      baseAmount: Number.isFinite(baseRaw) ? baseRaw : 100,
      isLateFeeInvoice: true,
    })
    const roomCode =
      String(inv.room?.roomCode || '').trim() ||
      String(inv.room?.name || '').trim() ||
      String(inv.roomNameText || '').trim() ||
      '—'

    await this.dispatchLateFeeEmail({
      invoiceId: inv.id,
      invoiceCode: inv.invoiceCode || '',
      customerName: inv.customer.name,
      customerId: inv.customerId || inv.customer.id,
      contractId: inv.contractId || null,
      roomId: inv.roomId || inv.room?.id || null,
      buildingId: building.id,
      buildingName: building.name || '',
      roomCode,
      daysLate: daysLateText,
      lateFeeAmount,
      lateFeeBaseAmount,
      to,
      externalId:
        String(opts?.externalId || '').trim() ||
        `email:manual:${WA_CAT_LATE_FEE}:${inv.id}:${Date.now()}`,
      actorId: opts?.actorId || null,
      locale: opts?.locale,
    })

    return { ok: true, to }
  }

  private async dispatchLateFeeEmail(input: {
    invoiceId: string
    invoiceCode: string
    customerName: string
    customerId: string
    contractId: string | null
    roomId: string | null
    buildingId: string
    buildingName: string
    roomCode: string
    daysLate: string
    lateFeeAmount: string
    lateFeeBaseAmount: string
    to: string
    externalId: string
    actorId?: string | null
    locale?: string | null
  }) {
    const printed = await this.invoicePrint.print({
      invoiceId: input.invoiceId,
      format: 'pdf',
    })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '發票 PDF 生成失敗（請確認本機已配置 LibreOffice／列印轉 PDF）',
      )
    }
    const { subject, text, languageCode } = await this.mailTemplates.resolveRendered(
      MAIL_TEMPLATE_OVERDUE_HANDLING_FEE,
      {
        customerName: input.customerName,
        roomCode: input.roomCode,
        daysLate: input.daysLate,
        daynum: input.daysLate,
        lateFeeAmount: input.lateFeeAmount,
        lateFeeBaseAmount: input.lateFeeBaseAmount,
        invoiceCode: input.invoiceCode,
        buildingName: input.buildingName,
      },
      { locale: input.locale },
    )
    const fileName = printed.fileName || `${input.invoiceCode || input.invoiceId}.pdf`
    const archived = await this.sendDocuments.archiveEmailPrintedPdf({
      kind: 'invoice',
      bizCode: input.invoiceCode || input.invoiceId,
      buffer: printed.buffer,
      displayName: fileName,
    })

    await this.mail.sendMail({
      to: input.to,
      subject,
      text,
      locale: languageCode,
      attachments: [
        {
          filename: fileName,
          content: printed.buffer,
          contentType: 'application/pdf',
        },
      ],
    })

    try {
      const sendCode = await this.numberingRules.nextCode(NumberingBizKey.whatsappSend, {
        isTaken: async (code) =>
          !!(await this.prisma.whatsappSendLog.findFirst({
            where: { sendCode: code },
            select: { id: true },
          })),
      })
      await this.prisma.whatsappSendLog.create({
        data: {
          sendCode,
          buildingId: input.buildingId,
          templateCode: 'overdue_handling_fee_email',
          categoryCode: WA_CAT_LATE_FEE,
          sendType: 'Email',
          toNumber: input.to,
          content: text,
          attachment: archived.storageKey,
          customerName: input.customerName,
          customerId: input.customerId || null,
          contractId: input.contractId,
          roomId: input.roomId,
          invoiceId: input.invoiceId,
          externalId: input.externalId,
          sendMode: 'direct',
          status: 'sent',
          createdById: input.actorId || null,
        },
      })
    } catch (e) {
      this.logger.warn(
        `Late fee email log failed ${input.invoiceId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      )
    }
  }

  /**
   * 收据列表手动发送：优先客户主使用者 WhatsApp，
   * 其次关联发票 whatsappNumber／手机。
   * documentUrl 可显式传入；否则按次列印归档不可变 PDF。
   */
  async sendReceiptManual(
    receiptId: string,
    opts?: { documentUrl?: string; actorId?: string | null; locale?: string | null },
  ): Promise<{ ok: true; to: string; categoryCode: string; templateCode?: string }> {
    const id = String(receiptId || '').trim()
    if (!id) throw new BadRequestException('收據 ID 無效')

    const receipt = await this.prisma.receipt.findUnique({
      where: { id },
      select: {
        id: true,
        receiptCode: true,
        paymentDate: true,
        amount: true,
        customerId: true,
        contractId: true,
        invoiceId: true,
        customer: {
          select: {
            id: true,
            name: true,
            status: true,
            buildingId: true,
            primaryOccupant: {
              select: { whatsapp: true, mobilePhone: true, contactPhone: true },
            },
          },
        },
        invoice: {
          select: {
            id: true,
            whatsappNumber: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomCode: true,
                name: true,
                buildingId: true,
                building: { select: { id: true, name: true, whatsappAutoSendEnabled: true } },
              },
            },
          },
        },
        contract: {
          select: {
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomCode: true,
                name: true,
                buildingId: true,
                building: { select: { id: true, name: true, whatsappAutoSendEnabled: true } },
              },
            },
          },
        },
      },
    })
    if (!receipt) throw new NotFoundException('收據不存在')

    const buildingId =
      receipt.invoice?.room?.buildingId ||
      receipt.contract?.room?.buildingId ||
      receipt.customer.buildingId ||
      ''
    if (!buildingId) throw new BadRequestException('收據未關聯大廈，無法發送')

    const building =
      receipt.invoice?.room?.building ||
      receipt.contract?.room?.building ||
      (await this.prisma.building.findUnique({
        where: { id: buildingId },
        select: { id: true, name: true, whatsappAutoSendEnabled: true },
      }))
    if (!building) throw new BadRequestException('收據未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const occupant = receipt.customer.primaryOccupant
    const to = this.resolvePhone(
      occupant?.whatsapp,
      receipt.invoice?.whatsappNumber,
      occupant?.mobilePhone,
      occupant?.contactPhone,
    )
    if (!to) {
      throw new BadRequestException(
        '未找到可發送的 WhatsApp 號碼（請檢查客戶主使用者 WhatsApp 或關聯發票上的號碼）',
      )
    }

    const categoryCode = WA_CAT_RECEIPT

    const boundTemplate = await this.resolveBuildingCategoryTemplate(
      building.id,
      categoryCode,
      opts?.locale,
    )
    if (!boundTemplate) {
      throw new NotFoundException(
        `大廈「${building.name}」在分類「${categoryCode}」下未選擇發送模板`,
      )
    }
    const recipe = parseWhatsappParamRecipe(boundTemplate.category?.paramRecipe)
    const { documentUrl, documentFileName } = await this.resolveReceiptDocument({
      receiptId: receipt.id,
      receiptCode: receipt.receiptCode,
      explicitUrl: opts?.documentUrl,
      needHeader: !!recipe.header,
    })
    if (recipe.header && !documentUrl) {
      throw new BadRequestException(
        `分類「${boundTemplate.category?.label || categoryCode}」啟用了頁眉媒體，但缺少 documentUrl。` +
          `請在系統設置 → WhatsApp → 公網文件根配置站點根以歸檔列印 PDF，或設置 WHATSAPP_TEST_DOCUMENT_URL 測發。`,
      )
    }

    const roomCode =
      receipt.invoice?.room?.roomCode || receipt.contract?.room?.roomCode || ''
    const roomName = receipt.invoice?.room?.name || receipt.contract?.room?.name || ''
    const buildingName = building.name
    const externalId = `wa:manual:${categoryCode}:${receipt.id}:${Date.now()}`
    const result = await this.send.sendByBuildingCategory(
      {
        buildingId: building.id,
        categoryCode,
        to,
        externalId,
        locale: opts?.locale || undefined,
        context: {
          customerName: receipt.customer.name,
          receiptCode: receipt.receiptCode || '',
          receiptDate: receipt.paymentDate ? ymd(receipt.paymentDate) : '',
          amount: String(receipt.amount ?? ''),
          buildingName,
          roomCode,
          roomName,
          documentUrl,
          documentFileName,
        },
        meta: {
          customerId: receipt.customerId || receipt.customer.id,
          contractId: receipt.contractId || receipt.contract?.id || undefined,
          roomId:
            receipt.invoice?.roomId ||
            receipt.invoice?.room?.id ||
            receipt.contract?.roomId ||
            receipt.contract?.room?.id ||
            undefined,
          invoiceId: receipt.invoiceId || receipt.invoice?.id || undefined,
          receiptId: receipt.id,
          customerName: receipt.customer.name,
        },
      },
      opts?.actorId || null,
    )

    return {
      ok: true,
      to,
      categoryCode,
      templateCode: result?.templateCode,
    }
  }

  /**
   * 收据列表手动发送 Email：收件人取客户主使用者电邮；附件为列印 PDF。
   * 正文取系统邮件模板 receipt_confirm（字段与列印模板对齐：customerName／paymentDate／receiptCode）。
   */
  async sendReceiptEmailManual(
    receiptId: string,
    opts?: { actorId?: string | null; locale?: string | null },
  ): Promise<{ ok: true; to: string }> {
    const id = String(receiptId || '').trim()
    if (!id) throw new BadRequestException('收據 ID 無效')

    const receipt = await this.prisma.receipt.findUnique({
      where: { id },
      select: {
        id: true,
        receiptCode: true,
        paymentDate: true,
        customerId: true,
        contractId: true,
        invoiceId: true,
        customer: {
          select: {
            id: true,
            name: true,
            buildingId: true,
            primaryOccupant: { select: { email: true, name: true } },
          },
        },
        invoice: {
          select: {
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                buildingId: true,
                building: { select: { id: true, name: true, whatsappAutoSendEnabled: true } },
              },
            },
          },
        },
        contract: {
          select: {
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                buildingId: true,
                building: { select: { id: true, name: true, whatsappAutoSendEnabled: true } },
              },
            },
          },
        },
      },
    })
    if (!receipt) throw new NotFoundException('收據不存在')

    const buildingId =
      receipt.invoice?.room?.buildingId ||
      receipt.contract?.room?.buildingId ||
      receipt.customer.buildingId ||
      ''
    if (!buildingId) throw new BadRequestException('收據未關聯大廈，無法發送')

    const building =
      receipt.invoice?.room?.building ||
      receipt.contract?.room?.building ||
      (await this.prisma.building.findUnique({
        where: { id: buildingId },
        select: { id: true, name: true, whatsappAutoSendEnabled: true },
      }))
    if (!building) throw new BadRequestException('收據未關聯大廈，無法發送')
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }

    const to = this.isPlausibleEmail(receipt.customer.primaryOccupant?.email)
    if (!to) {
      throw new BadRequestException('未找到可發送的電郵（請檢查客戶主使用者「電郵」）')
    }

    await this.dispatchReceiptConfirmEmail({
      receiptId: receipt.id,
      receiptCode: receipt.receiptCode || '',
      paymentDate: receipt.paymentDate,
      customerName: receipt.customer.name,
      customerId: receipt.customerId || receipt.customer.id,
      contractId: receipt.contractId || receipt.contract?.id || null,
      invoiceId: receipt.invoiceId || receipt.invoice?.id || null,
      roomId:
        receipt.invoice?.roomId ||
        receipt.invoice?.room?.id ||
        receipt.contract?.roomId ||
        receipt.contract?.room?.id ||
        null,
      buildingId: building.id,
      to,
      externalId: `email:manual:${WA_CAT_RECEIPT}:${receipt.id}:${Date.now()}`,
      actorId: opts?.actorId || null,
      locale: opts?.locale,
    })

    return { ok: true, to }
  }

  /** 收据确认发送（门控：自动任务 whatsapp_receipt_confirm + 大厦开关；按渠道发 WhatsApp／Email） */
  async notifyReceiptConfirm(receiptId: string) {
    const gate = await this.resolveAutoTaskSendGate(HANDLER_WHATSAPP_RECEIPT_CONFIRM)
    if (!gate.allowed) return { skipped: true as const, reason: gate.reason || 'job_off' }

    const categoryCode =
      resolveWhatsappCategoryCode(HANDLER_WHATSAPP_RECEIPT_CONFIRM, gate.params) || WA_CAT_RECEIPT

    const receipt = await this.prisma.receipt.findUnique({
      where: { id: receiptId },
      select: {
        id: true,
        receiptCode: true,
        paymentDate: true,
        amount: true,
        customerId: true,
        contractId: true,
        invoiceId: true,
        customer: {
          select: {
            id: true,
            name: true,
            status: true,
            buildingId: true,
            primaryOccupant: {
              select: {
                whatsapp: true,
                mobilePhone: true,
                contactPhone: true,
                email: true,
                name: true,
                notifyChannels: true,
              },
            },
          },
        },
        invoice: {
          select: {
            id: true,
            invoiceCode: true,
            whatsappNumber: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomCode: true,
                name: true,
                buildingId: true,
                building: { select: { name: true } },
              },
            },
          },
        },
        contract: {
          select: {
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomCode: true,
                name: true,
                buildingId: true,
                building: { select: { name: true } },
              },
            },
          },
        },
      },
    })
    if (!receipt) return { skipped: true as const, reason: 'not_found' }

    const openChannels = await this.settings.getOpenNotifyChannels()
    const sendCh = resolveOccupantSendChannels(
      gate.params,
      receipt.customer.primaryOccupant?.notifyChannels,
      openChannels,
    )
    const wantWa = sendCh.whatsapp
    const wantEmail = sendCh.email
    if (!wantWa && !wantEmail) {
      return { skipped: true as const, reason: 'channel_off' }
    }

    const buildingId =
      receipt.invoice?.room?.buildingId ||
      receipt.contract?.room?.buildingId ||
      receipt.customer.buildingId ||
      ''
    if (!buildingId) return { skipped: true as const, reason: 'no_building' }

    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
      select: {
        id: true,
        name: true,
        whatsappAutoSendEnabled: true,
      },
    })
    // 场景跟随系统自动任务；大厦仅保留通知总开关
    if (!building?.whatsappAutoSendEnabled) {
      return { skipped: true as const, reason: 'building_off' }
    }

    const roomCode =
      receipt.invoice?.room?.roomCode || receipt.contract?.room?.roomCode || ''
    const roomName = receipt.invoice?.room?.name || receipt.contract?.room?.name || ''
    const buildingName =
      receipt.invoice?.room?.building?.name ||
      receipt.contract?.room?.building?.name ||
      building.name
    const meta = {
      customerId: receipt.customerId || receipt.customer.id,
      contractId: receipt.contractId || receipt.contract?.id || undefined,
      roomId:
        receipt.invoice?.roomId ||
        receipt.invoice?.room?.id ||
        receipt.contract?.roomId ||
        receipt.contract?.room?.id ||
        undefined,
      invoiceId: receipt.invoiceId || receipt.invoice?.id || undefined,
      receiptId: receipt.id,
      customerName: receipt.customer.name,
    }

    const results: {
      whatsapp?: { ok: boolean; skipped?: boolean; reason?: string; error?: string }
      email?: { ok: boolean; skipped?: boolean; reason?: string; error?: string; to?: string }
    } = {}

    // WhatsApp／Email 并行，缩短收款后双渠道通知耗时
    await Promise.all([
      (async () => {
        if (!wantWa) return
        const to = this.resolvePhone(
          receipt.invoice?.whatsappNumber,
          receipt.customer.primaryOccupant?.whatsapp,
          receipt.customer.primaryOccupant?.mobilePhone,
          receipt.customer.primaryOccupant?.contactPhone,
        )
        if (!to) {
          results.whatsapp = { ok: false, skipped: true, reason: 'no_phone' }
          return
        }
        const externalId = `wa:${categoryCode}:${receipt.id}`
        if (await this.alreadySent(externalId)) {
          results.whatsapp = { ok: true, skipped: true, reason: 'already_sent' }
          return
        }
        try {
          const { documentUrl, documentFileName } = await this.resolveReceiptDocument({
            receiptId: receipt.id,
            receiptCode: receipt.receiptCode,
            needHeader: true,
          })
          await this.send.sendByBuildingCategory(
            {
              buildingId,
              categoryCode,
              to,
              externalId,
              context: {
                customerName: receipt.customer.name,
                receiptCode: receipt.receiptCode || '',
                receiptDate: receipt.paymentDate ? ymd(receipt.paymentDate) : '',
                amount: String(receipt.amount ?? ''),
                buildingName,
                roomCode,
                roomName,
                documentUrl,
                documentFileName,
              },
              meta,
            },
            null,
          )
          results.whatsapp = { ok: true }
        } catch (e) {
          const msg = formatCaughtError(e)
          this.logger.warn(`Receipt WhatsApp failed ${receipt.id}: ${msg}`)
          results.whatsapp = { ok: false, error: msg }
        }
      })(),
      (async () => {
        if (!wantEmail) return
        const to = this.isPlausibleEmail(receipt.customer.primaryOccupant?.email)
        if (!to) {
          results.email = { ok: false, skipped: true, reason: 'no_email' }
          return
        }
        const externalId = `email:${categoryCode}:${receipt.id}`
        if (await this.alreadySent(externalId)) {
          results.email = { ok: true, skipped: true, reason: 'already_sent', to }
          return
        }
        try {
          await this.dispatchReceiptConfirmEmail({
            receiptId: receipt.id,
            receiptCode: receipt.receiptCode || '',
            paymentDate: receipt.paymentDate,
            customerName: receipt.customer.name,
            customerId: meta.customerId,
            contractId: meta.contractId || null,
            invoiceId: meta.invoiceId || null,
            roomId: meta.roomId || null,
            buildingId,
            to,
            externalId,
            actorId: null,
          })
          results.email = { ok: true, to }
        } catch (e) {
          const msg = formatCaughtError(e)
          this.logger.warn(`Receipt Email failed ${receipt.id}: ${msg}`)
          results.email = { ok: false, error: msg, to }
        }
      })(),
    ])

    const anyAttempted = wantWa || wantEmail
    if (!anyAttempted) return { skipped: true as const, reason: 'channel_off' }
    const summary = summarizeNotifyChannelResults([
      ...(results.whatsapp ? [results.whatsapp] : []),
      ...(results.email ? [results.email] : []),
    ])
    if (summary.kind === 'ok') return { ok: true as const, results }
    if (summary.kind === 'skip') {
      return { skipped: true as const, reason: summary.reason || 'skipped', results }
    }
    return { ok: false as const, error: summary.reason || 'send_failed', results }
  }

  private async dispatchReceiptConfirmEmail(input: {
    receiptId: string
    receiptCode: string
    paymentDate: Date | null
    customerName: string
    customerId: string
    contractId: string | null
    invoiceId: string | null
    roomId: string | null
    buildingId: string
    to: string
    externalId: string
    actorId?: string | null
    locale?: string | null
  }) {
    const printed = await this.receiptPrint.print({
      receiptId: input.receiptId,
      format: 'pdf',
    })
    if (printed.format !== 'pdf' || !printed.buffer?.length) {
      throw new BadRequestException(
        '收據 PDF 生成失敗（請確認本機已配置 LibreOffice／列印轉 PDF）',
      )
    }
    const receiptCode = input.receiptCode || input.receiptId
    const paymentDate = input.paymentDate ? formatMailDateYmd(input.paymentDate) : ''
    const { subject, text, languageCode } = await this.mailTemplates.resolveRendered(
      MAIL_TEMPLATE_RECEIPT_CONFIRM,
      {
        customerName: input.customerName,
        paymentDate,
        receiptCode,
      },
      { locale: input.locale },
    )
    const fileName = printed.fileName || `${receiptCode}.pdf`
    const archived = await this.sendDocuments.archiveEmailPrintedPdf({
      kind: 'receipt',
      bizCode: receiptCode,
      buffer: printed.buffer,
      displayName: fileName,
    })

    await this.mail.sendMail({
      to: input.to,
      subject,
      text,
      locale: languageCode,
      attachments: [
        {
          filename: fileName,
          content: printed.buffer,
          contentType: 'application/pdf',
        },
      ],
    })

    // 复用发送日志表做幂等／审计（toNumber 存邮箱；sendType=Email）
    try {
      const sendCode = await this.numberingRules.nextCode(NumberingBizKey.whatsappSend, {
        isTaken: async (code) =>
          !!(await this.prisma.whatsappSendLog.findFirst({
            where: { sendCode: code },
            select: { id: true },
          })),
      })
      await this.prisma.whatsappSendLog.create({
        data: {
          sendCode,
          buildingId: input.buildingId,
          templateCode: 'receipt_confirm_email',
          categoryCode: WA_CAT_RECEIPT,
          sendType: 'Email',
          toNumber: input.to,
          content: text,
          attachment: archived.storageKey,
          customerName: input.customerName,
          customerId: input.customerId || null,
          contractId: input.contractId,
          roomId: input.roomId,
          invoiceId: input.invoiceId,
          receiptId: input.receiptId,
          externalId: input.externalId,
          sendMode: 'direct',
          status: 'sent',
          createdById: input.actorId || null,
        },
      })
    } catch (e) {
      this.logger.warn(
        `Receipt email log failed ${input.receiptId}: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  /** 未取消且仍有应收的源发票（催缴／逾期手续费日任务共用） */
  private async listUnpaidSourceInvoicesForDailyWa() {
    return this.prisma.invoice.findMany({
      where: {
        status: { not: '已取消' },
        lateFeeSourceInvoiceId: null,
        invoiceDate: { not: null },
        paymentDueDate: { not: null },
        receivables: { some: { receivableAmount: { gt: 0 } } },
      },
      select: {
        id: true,
        invoiceCode: true,
        invoiceType: true,
        invoiceDate: true,
        paymentDueDate: true,
        amount: true,
        whatsappNumber: true,
        description: true,
        roomNameText: true,
        customerId: true,
        contractId: true,
        roomId: true,
        customer: {
          select: {
            id: true,
            name: true,
            status: true,
            primaryOccupant: {
              select: {
                whatsapp: true,
                mobilePhone: true,
                contactPhone: true,
                email: true,
                notifyChannels: true,
              },
            },
          },
        },
        room: {
          select: {
            id: true,
            roomCode: true,
            name: true,
            buildingId: true,
            building: {
              select: {
                id: true,
                name: true,
                whatsappAutoSendEnabled: true,
              },
            },
          },
        },
        contract: {
          select: {
            occupancyMode: true,
            partLabel: true,
            room: { select: { roomCode: true, leaseCapability: true } },
          },
        },
      },
    })
  }

  /**
   * 日任务：期限前催缴（不含收款日）。
   * N = reminderDaysBeforeDue → daysToDue ∈ [1, N]；
   * WhatsApp「周期缴费发票」／Email 模板 monthly_invoice + PDF。
   */
  async runBeforeDuePaymentReminders(
    today = utcToday(),
    opts?: {
      reminderDaysBeforeDue?: number
      sendWhatsapp?: boolean
      sendEmail?: boolean
      categoryCode?: string
    },
  ) {
    const cfg = await this.settings.getWhatsappAutoNotify()
    let reminders = 0
    let failed = 0
    let notifySkipped = 0
    const errors: string[] = []
    const skipReasons: string[] = []
    const beforeDueDays = Math.max(
      1,
      opts?.reminderDaysBeforeDue != null && Number.isFinite(Number(opts.reminderDaysBeforeDue))
        ? Math.min(30, Math.max(1, Math.trunc(Number(opts.reminderDaysBeforeDue))))
        : cfg.reminderDaysBeforeDue || 2,
    )
    const sendWhatsapp = opts?.sendWhatsapp !== false
    const sendEmail = opts?.sendEmail === true
    const categoryCode = String(opts?.categoryCode || '').trim() || WA_CAT_MONTHLY
    const unpaidInvoices = await this.listUnpaidSourceInvoicesForDailyWa()
    const openChannels = await this.settings.getOpenNotifyChannels()

    const noteFail = (invoiceCode: string | null | undefined, id: string, error?: string) => {
      failed += 1
      if (errors.length < 8) errors.push(formatNotifyReasonEntry(invoiceCode, id, error))
    }
    const noteSkip = (invoiceCode: string | null | undefined, id: string, reason?: string) => {
      notifySkipped += 1
      if (skipReasons.length < 8) {
        skipReasons.push(formatNotifyReasonEntry(invoiceCode, id, reason || 'skipped'))
      }
    }

    for (const inv of unpaidInvoices) {
      const building = inv.room?.building
      if (!building) continue
      const dueDate = inv.paymentDueDate!
      const daysToDue = diffDays(dueDate, today)

      // 期限前 N 天（不含收款日）：daysToDue ∈ [1, N]
      if (daysToDue < 1 || daysToDue > beforeDueDays) continue
      const occChannels = (
        inv.customer.primaryOccupant as { notifyChannels?: string | null } | null
      )?.notifyChannels
      const doWa =
        sendWhatsapp &&
        isNotifyChannelOpen(openChannels, 'whatsapp') &&
        occupantWantsNotifyChannel(occChannels, 'whatsapp')
      const doEmail =
        sendEmail &&
        isNotifyChannelOpen(openChannels, 'email') &&
        occupantWantsNotifyChannel(occChannels, 'email')
      if (!doWa && !doEmail) continue
      if (!building.whatsappAutoSendEnabled) {
        noteSkip(inv.invoiceCode, inv.id, 'building_off')
        continue
      }

      const channelResults: Array<{
        ok?: boolean
        skipped?: boolean
        error?: string
        reason?: string
      }> = []
      await Promise.all([
        (async () => {
          if (!doWa) return
          const r = await this.sendForInvoice(
            inv.id,
            categoryCode,
            `before_due:${daysToDue}:${ymd(today)}`,
            { preloaded: inv },
          )
          if ('ok' in r && r.ok) channelResults.push({ ok: true })
          else if ('skipped' in r && r.skipped) {
            channelResults.push({ skipped: true, reason: r.reason })
          } else if ('ok' in r && r.ok === false) {
            channelResults.push({ ok: false, error: r.error })
          }
        })(),
        (async () => {
          if (!doEmail) return
          const to = this.isPlausibleEmail(
            (inv.customer.primaryOccupant as { email?: string | null } | null)?.email,
          )
          if (!to) {
            channelResults.push({ ok: false, error: 'no_email' })
            return
          }
          const externalId = `email:${categoryCode}:${inv.id}:before_due:${daysToDue}:${ymd(today)}`
          if (await this.alreadySent(externalId)) {
            channelResults.push({ skipped: true, reason: 'already_sent' })
            return
          }
          try {
            await this.sendInvoiceEmailManual(inv.id, {
              externalId,
              actorId: null,
            })
            channelResults.push({ ok: true })
          } catch (e) {
            channelResults.push({ ok: false, error: formatCaughtError(e) })
          }
        })(),
      ])

      const summary = summarizeNotifyChannelResults(channelResults)
      if (summary.kind === 'ok') reminders += 1
      else if (summary.kind === 'skip') noteSkip(inv.invoiceCode, inv.id, summary.reason)
      else noteFail(inv.invoiceCode, inv.id, summary.reason)
    }

    this.logger.log(
      `Before-due reminders=${reminders}, skipped=${notifySkipped}, failed=${failed}`,
    )
    return { reminders, failed, errors, notifySkipped, skipReasons }
  }

  /**
   * 日任务：最后缴费日（收款期限当天仍未缴）。
   * daysToDue === 0；WhatsApp「最后缴费日模板」／Email 模板 payment_reminder。
   */
  async runFinalDuePaymentReminders(
    today = utcToday(),
    opts?: {
      sendWhatsapp?: boolean
      sendEmail?: boolean
      categoryCode?: string
      lateFeeBaseAmount?: number
    },
  ) {
    let reminders = 0
    let failed = 0
    let notifySkipped = 0
    const errors: string[] = []
    const skipReasons: string[] = []
    const sendWhatsapp = opts?.sendWhatsapp !== false
    const sendEmail = opts?.sendEmail === true
    const categoryCode = String(opts?.categoryCode || '').trim() || WA_CAT_REMINDER
    const unpaidInvoices = await this.listUnpaidSourceInvoicesForDailyWa()
    const openChannels = await this.settings.getOpenNotifyChannels()
    const cfg = sendEmail ? await this.settings.getWhatsappAutoNotify() : null
    const lateFeeBaseAmount =
      opts?.lateFeeBaseAmount != null && Number.isFinite(Number(opts.lateFeeBaseAmount))
        ? Number(opts.lateFeeBaseAmount)
        : cfg?.lateFeeBaseAmount

    const noteFail = (invoiceCode: string | null | undefined, id: string, error?: string) => {
      failed += 1
      if (errors.length < 8) errors.push(formatNotifyReasonEntry(invoiceCode, id, error))
    }
    const noteSkip = (invoiceCode: string | null | undefined, id: string, reason?: string) => {
      notifySkipped += 1
      if (skipReasons.length < 8) {
        skipReasons.push(formatNotifyReasonEntry(invoiceCode, id, reason || 'skipped'))
      }
    }

    for (const inv of unpaidInvoices) {
      const building = inv.room?.building
      if (!building) continue
      const dueDate = inv.paymentDueDate!
      const daysToDue = diffDays(dueDate, today)

      if (daysToDue !== 0) continue
      const occChannels = (
        inv.customer.primaryOccupant as { notifyChannels?: string | null } | null
      )?.notifyChannels
      const doWa =
        sendWhatsapp &&
        isNotifyChannelOpen(openChannels, 'whatsapp') &&
        occupantWantsNotifyChannel(occChannels, 'whatsapp')
      const doEmail =
        sendEmail &&
        isNotifyChannelOpen(openChannels, 'email') &&
        occupantWantsNotifyChannel(occChannels, 'email')
      if (!doWa && !doEmail) continue
      if (!building.whatsappAutoSendEnabled) {
        noteSkip(inv.invoiceCode, inv.id, 'building_off')
        continue
      }

      const channelResults: Array<{
        ok?: boolean
        skipped?: boolean
        error?: string
        reason?: string
      }> = []
      await Promise.all([
        (async () => {
          if (!doWa) return
          const r = await this.sendForInvoice(
            inv.id,
            categoryCode,
            `final_due:${ymd(today)}`,
            { preloaded: inv },
          )
          if ('ok' in r && r.ok) channelResults.push({ ok: true })
          else if ('skipped' in r && r.skipped) {
            channelResults.push({ skipped: true, reason: r.reason })
          } else if ('ok' in r && r.ok === false) {
            channelResults.push({ ok: false, error: r.error })
          }
        })(),
        (async () => {
          if (!doEmail) return
          const to = this.isPlausibleEmail(
            (inv.customer.primaryOccupant as { email?: string | null } | null)?.email,
          )
          if (!to) {
            channelResults.push({ ok: false, error: 'no_email' })
            return
          }
          const externalId = `email:${categoryCode}:${inv.id}:final_due:${ymd(today)}`
          if (await this.alreadySent(externalId)) {
            channelResults.push({ skipped: true, reason: 'already_sent' })
            return
          }
          try {
            await this.sendInvoicePaymentReminderEmail(inv.id, {
              externalId,
              lateFeeBaseAmount,
              actorId: null,
            })
            channelResults.push({ ok: true })
          } catch (e) {
            channelResults.push({ ok: false, error: formatCaughtError(e) })
          }
        })(),
      ])

      const summary = summarizeNotifyChannelResults(channelResults)
      if (summary.kind === 'ok') reminders += 1
      else if (summary.kind === 'skip') noteSkip(inv.invoiceCode, inv.id, summary.reason)
      else noteFail(inv.invoiceCode, inv.id, summary.reason)
    }

    this.logger.log(
      `Final-due reminders=${reminders}, skipped=${notifySkipped}, failed=${failed}`,
    )
    return { reminders, failed, errors, notifySkipped, skipReasons }
  }

  /** @deprecated 兼容旧调用：先后跑期限前 + 最后缴费日 */
  async runDailyPaymentReminders(
    today = utcToday(),
    opts?: {
      reminderDaysBeforeDue?: number
      sendWhatsapp?: boolean
    },
  ) {
    const before = await this.runBeforeDuePaymentReminders(today, opts)
    const final = await this.runFinalDuePaymentReminders(today, {
      sendWhatsapp: opts?.sendWhatsapp,
    })
    return {
      reminders: before.reminders + final.reminders,
      failed: before.failed + final.failed,
      errors: [...before.errors, ...final.errors].slice(0, 8),
      notifySkipped: before.notifySkipped + final.notifySkipped,
      skipReasons: [...before.skipReasons, ...final.skipReasons].slice(0, 8),
    }
  }

  /**
   * 日任务（逾期手续费）：仅对「缴费期」源票，收款期限后每隔 n 日开手续费票，并可发「逾期手续费提醒」。
   * 按金等其它类型不开逾期手续费。
   */
  async runDailyLateFees(
    today = utcToday(),
    opts?: {
      lateFeeIntervalDays?: number
      lateFeeBaseAmount?: number
      lateFeeNotifyEnabled?: boolean
      sendWhatsapp?: boolean
      sendEmail?: boolean
      categoryCode?: string
    },
  ) {
    const cfg = await this.settings.getWhatsappAutoNotify()
    let lateFees = 0
    let lateFeeWa = 0
    let lateFeeEmail = 0
    let failed = 0
    let notifySkipped = 0
    const errors: string[] = []
    const skipReasons: string[] = []
    const intervalDays =
      opts?.lateFeeIntervalDays != null && Number.isFinite(Number(opts.lateFeeIntervalDays))
        ? Math.min(90, Math.max(1, Math.trunc(Number(opts.lateFeeIntervalDays))))
        : cfg.lateFeeIntervalDays
    const baseAmount =
      opts?.lateFeeBaseAmount != null && Number.isFinite(Number(opts.lateFeeBaseAmount))
        ? Math.max(0, Number(opts.lateFeeBaseAmount))
        : cfg.lateFeeBaseAmount
    const notifyEnabled =
      opts?.lateFeeNotifyEnabled != null ? !!opts.lateFeeNotifyEnabled : cfg.lateFeeNotifyEnabled
    const sendWhatsapp = opts?.sendWhatsapp === true
    const sendEmail = opts?.sendEmail === true
    const categoryCode = String(opts?.categoryCode || '').trim() || WA_CAT_LATE_FEE
    const unpaidInvoices = await this.listUnpaidSourceInvoicesForDailyWa()
    const openChannels = await this.settings.getOpenNotifyChannels()

    const noteFail = (invoiceCode: string | null | undefined, id: string, error?: string) => {
      failed += 1
      if (errors.length < 8) errors.push(formatNotifyReasonEntry(invoiceCode, id, error))
    }
    const noteSkip = (invoiceCode: string | null | undefined, id: string, reason?: string) => {
      notifySkipped += 1
      if (skipReasons.length < 8) {
        skipReasons.push(formatNotifyReasonEntry(invoiceCode, id, reason || 'skipped'))
      }
    }

    for (const inv of unpaidInvoices) {
      const building = inv.room?.building
      if (!building) continue
      if (!isLateFeeEligibleSourceType(inv.invoiceType)) continue
      const dueDate = inv.paymentDueDate!
      const daysLate = diffDays(today, dueDate)

      if (daysLate <= 0 || !isLateFeeScheduleDay(daysLate, intervalDays)) {
        continue
      }
      try {
        const created = await this.ensureLateFeeInvoice(inv, daysLate, baseAmount, today)
        if (!created) continue
        lateFees += 1
        const occChannels = (
          inv.customer.primaryOccupant as { notifyChannels?: string | null } | null
        )?.notifyChannels
        const doWa =
          sendWhatsapp &&
          isNotifyChannelOpen(openChannels, 'whatsapp') &&
          occupantWantsNotifyChannel(occChannels, 'whatsapp')
        const doEmail =
          sendEmail &&
          isNotifyChannelOpen(openChannels, 'email') &&
          occupantWantsNotifyChannel(occChannels, 'email')
        const channelsOn = doWa || doEmail
        if (!notifyEnabled || !channelsOn) continue
        if (!building.whatsappAutoSendEnabled) {
          noteSkip(inv.invoiceCode, created.invoiceId, 'building_off')
          continue
        }

        const channelResults: Array<{
          ok?: boolean
          skipped?: boolean
          error?: string
          reason?: string
        }> = []
        let waChannelOk = false
        let emailChannelOk = false
        await Promise.all([
          (async () => {
            if (!doWa) return
            const wa = await this.sendForInvoice(
              created.invoiceId,
              categoryCode,
              `late_fee:${daysLate}:${ymd(today)}`,
              { daysLate },
            )
            if ('ok' in wa && wa.ok) {
              waChannelOk = true
              channelResults.push({ ok: true })
            } else if ('skipped' in wa && wa.skipped) {
              channelResults.push({ skipped: true, reason: wa.reason })
            } else if ('ok' in wa && wa.ok === false) {
              channelResults.push({ ok: false, error: wa.error })
            }
          })(),
          (async () => {
            if (!doEmail) return
            const externalId = `email:${categoryCode}:${created.invoiceId}:late_fee:${daysLate}:${ymd(today)}`
            if (await this.alreadySent(externalId)) {
              channelResults.push({ skipped: true, reason: 'already_sent' })
              return
            }
            try {
              await this.sendInvoiceLateFeeEmail(created.invoiceId, {
                externalId,
                daysLate,
                lateFeeBaseAmount: baseAmount,
                actorId: null,
              })
              emailChannelOk = true
              channelResults.push({ ok: true })
            } catch (e) {
              channelResults.push({ ok: false, error: formatCaughtError(e) })
            }
          })(),
        ])

        const summary = summarizeNotifyChannelResults(channelResults)
        if (summary.kind === 'ok') {
          if (waChannelOk) lateFeeWa += 1
          if (emailChannelOk) lateFeeEmail += 1
        } else if (summary.kind === 'skip') {
          noteSkip(inv.invoiceCode, created.invoiceId, summary.reason)
        } else if (channelResults.length) {
          noteFail(inv.invoiceCode, created.invoiceId, summary.reason)
        }
      } catch (e) {
        const msg = formatCaughtError(e)
        noteFail(inv.invoiceCode, inv.id, msg)
        this.logger.warn(`Late fee invoice failed ${inv.id}: ${msg}`)
      }
    }

    this.logger.log(
      `Late fee daily lateFees=${lateFees}, lateFeeWa=${lateFeeWa}, lateFeeEmail=${lateFeeEmail}, skipped=${notifySkipped}, failed=${failed}`,
    )
    return { lateFees, lateFeeWa, lateFeeEmail, failed, errors, notifySkipped, skipReasons }
  }

  private async sendForInvoice(
    invoiceId: string,
    categoryCode: string,
    ruleKey: string,
    opts: {
      /** 显式传入的已逾期天数（逾期手续费票发送时） */
      daysLate?: number
      preloaded?: {
        id: string
        invoiceCode: string | null
        invoiceDate: Date | null
        paymentDueDate: Date | null
        amount: Prisma.Decimal
        whatsappNumber: string
        customerId?: string
        contractId?: string | null
        roomId?: string
        lateFeeDays?: number | null
        roomNameText?: string | null
        customer: {
          id?: string
          name: string
          status?: string
          primaryOccupant: {
            whatsapp: string
            mobilePhone: string
            contactPhone: string
          } | null
        }
        room: {
          id?: string
          roomCode: string
          name: string
          buildingId: string
          building: {
            id: string
            name: string
            whatsappAutoSendEnabled: boolean
          } | null
        } | null
      }
    },
  ) {
    const inv =
      opts.preloaded ||
      (await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: {
          id: true,
          invoiceCode: true,
          invoiceDate: true,
          paymentDueDate: true,
          amount: true,
          whatsappNumber: true,
          customerId: true,
          contractId: true,
          roomId: true,
          lateFeeDays: true,
          roomNameText: true,
          customer: {
            select: {
              id: true,
              name: true,
              status: true,
              primaryOccupant: {
                select: { whatsapp: true, mobilePhone: true, contactPhone: true },
              },
            },
          },
          room: {
            select: {
              id: true,
              roomCode: true,
              name: true,
              buildingId: true,
              building: {
                select: {
                  id: true,
                  name: true,
                  whatsappAutoSendEnabled: true,
                },
              },
            },
          },
        },
      }))
    if (!inv?.room?.building) return { skipped: true as const, reason: 'not_found' }
    const building = inv.room.building
    // 场景跟随系统自动任务；大厦仅通知总开关
    if (!building.whatsappAutoSendEnabled) {
      return { skipped: true as const, reason: 'building_off' }
    }

    const to = this.resolvePhone(
      inv.whatsappNumber,
      inv.customer.primaryOccupant?.whatsapp,
      inv.customer.primaryOccupant?.mobilePhone,
      inv.customer.primaryOccupant?.contactPhone,
    )
    if (!to) return { skipped: true as const, reason: 'no_phone' }

    const externalId = `wa:${categoryCode}:${inv.id}:${ruleKey}`
    if (await this.alreadySent(externalId)) {
      return { skipped: true as const, reason: 'already_sent' }
    }

    try {
      const { documentUrl, documentFileName } = await this.resolveInvoiceDocument({
        invoiceId: inv.id,
        invoiceCode: inv.invoiceCode,
        needHeader: true,
      })
      await this.send.sendByBuildingCategory(
        {
          buildingId: building.id,
          categoryCode,
          to,
          externalId,
          context: {
            customerName: inv.customer.name,
            invoiceCode: inv.invoiceCode || '',
            invoiceDate: inv.invoiceDate ? ymd(inv.invoiceDate) : '',
            dueDate: inv.paymentDueDate ? ymd(inv.paymentDueDate) : '',
            daynum: formatWhatsappDaynum(inv.paymentDueDate),
            daysLate: formatWhatsappDaysLate({
              lateFeeDays: opts.daysLate ?? ('lateFeeDays' in inv ? inv.lateFeeDays : null),
              paymentDueDate: inv.paymentDueDate,
            }),
            lateFeeAmount: formatWhatsappLateFeeAmount({
              invoiceAmount: inv.amount != null ? String(inv.amount) : '',
              lateFeeDays: opts.daysLate ?? ('lateFeeDays' in inv ? inv.lateFeeDays : null),
              isLateFeeInvoice: categoryCode === WA_CAT_LATE_FEE,
            }),
            amount: String(inv.amount ?? ''),
            buildingName: building.name,
            roomCode: inv.room.roomCode || '',
            roomName:
              inv.room.name ||
              ('roomNameText' in inv ? String(inv.roomNameText || '') : '') ||
              '',
            documentUrl,
            documentFileName,
          },
          meta: {
            customerId: inv.customerId || inv.customer.id,
            contractId: inv.contractId || undefined,
            roomId: inv.roomId || inv.room.id,
            invoiceId: inv.id,
            customerName: inv.customer.name,
          },
        },
        null,
      )
      return { ok: true as const }
    } catch (e) {
      const msg = formatCaughtError(e)
      this.logger.warn(`WhatsApp ${categoryCode} failed ${inv.id}: ${msg}`)
      return { ok: false as const, error: msg }
    }
  }

  private resolvePhone(...raws: Array<string | null | undefined>): string {
    for (const raw of raws) {
      const p = normalizeWhatsappPhone(raw)
      if (p.startsWith('+') && p.length >= 8) return p
    }
    return ''
  }

  private async alreadySent(externalId: string) {
    const row = await this.prisma.whatsappSendLog.findFirst({
      where: {
        externalId,
        status: { notIn: ['failed'] },
      },
      select: { id: true },
    })
    return !!row
  }

  /**
   * 开逾期手续费发票：金额 = n × base；作废同来源更早的未取消手续费票（含 (n-1)×base 及更早档）。
   */
  private async ensureLateFeeInvoice(
    source: {
      id: string
      invoiceCode: string | null
      customer: { name: string }
      room: {
        roomCode: string
        buildingId: string
      } | null
      contract: {
        occupancyMode: string
        partLabel: string
        room: { roomCode: string; leaseCapability: string } | null
      } | null
      whatsappNumber: string
    },
    daysLate: number,
    baseAmount: number,
    today: Date,
  ): Promise<{ invoiceId: string } | null> {
    const existing = await this.prisma.invoice.findFirst({
      where: {
        lateFeeSourceInvoiceId: source.id,
        lateFeeDays: daysLate,
        status: { not: '已取消' },
      },
      select: { id: true },
    })
    if (existing) return null

    const amount = daysLate * baseAmount
    if (amount <= 0) return null

    // 作废更早档位（含字面 (n-1)×base 及序列中更早的票）
    const older = await this.prisma.invoice.findMany({
      where: {
        lateFeeSourceInvoiceId: source.id,
        status: { not: '已取消' },
        OR: [
          { lateFeeDays: { lt: daysLate } },
          // 兜底：同来源金额恰为 (n-1)*base 的未关联天数旧数据
          {
            AND: [
              { lateFeeDays: null },
              { amount: dec((daysLate - 1) * baseAmount) },
            ],
          },
        ],
      },
      select: { id: true },
    })
    if (older.length) {
      await this.prisma.$transaction([
        this.prisma.invoice.updateMany({
          where: { id: { in: older.map((o) => o.id) } },
          data: { status: '已取消' },
        }),
        this.prisma.receivable.updateMany({
          where: { invoiceId: { in: older.map((o) => o.id) } },
          data: {
            receivableAmount: dec(0),
            remark: '源發票超時手續費已遞進作廢',
          },
        }),
      ])
    }

    const full = await this.prisma.invoice.findUnique({
      where: { id: source.id },
      select: {
        customerId: true,
        roomId: true,
        contractId: true,
        salesManagerId: true,
        roomNameText: true,
        whatsappNumber: true,
        contract: {
          select: {
            occupancyMode: true,
            partLabel: true,
            room: { select: { roomCode: true, leaseCapability: true } },
          },
        },
        room: { select: { roomCode: true, leaseCapability: true } },
      },
    })
    if (!full) return null

    const room = full.contract?.room || full.room
    const suffix = invoiceRoomSuffix({
      roomCode: room?.roomCode || '',
      leaseCapability: room?.leaseCapability || 'flexible',
      occupancyMode: full.contract?.occupancyMode || 'whole',
      partLabel: full.contract?.partLabel || '',
    })
    const auto = await this.numberingRules.nextCode(NumberingBizKey.invoice, {
      isTaken: async (code) => {
        const fullCode = suffix ? `${code}-${suffix}` : code
        return !!(await this.prisma.invoice.findFirst({
          where: { invoiceCode: fullCode },
          select: { id: true },
        }))
      },
    })
    const invoiceCode = suffix ? `${auto}-${suffix}` : auto
    const receivableCode = await this.numberingRules.nextCode(NumberingBizKey.receivable, {
      isTaken: async (code) =>
        !!(await this.prisma.receivable.findFirst({
          where: { receivableCode: code },
          select: { id: true },
        })),
    })

    const desc = `超時手續費（遲交 ${daysLate} 天 × ${baseAmount}；源票 ${source.invoiceCode || source.id}）`
    const created = await this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.create({
        data: {
          invoiceCode,
          contractId: full.contractId,
          customerId: full.customerId,
          roomId: full.roomId,
          invoiceType: INVOICE_TYPE_LATE_FEE,
          billingKind: BILLING_KIND_LATE_FEE,
          description: desc,
          amount: dec(amount),
          status: '已開票',
          invoiceDate: today,
          paymentDueDate: today,
          salesManagerId: full.salesManagerId,
          roomNameText: full.roomNameText || '',
          whatsappNumber: full.whatsappNumber || source.whatsappNumber || '',
          lateFeeSourceInvoiceId: source.id,
          lateFeeDays: daysLate,
          remark: desc,
          serviceDetails: {
            create: [
              {
                description: desc,
                quantity: dec(1),
                unitAmount: dec(amount),
                subtotal: dec(amount),
                sortOrder: 0,
              },
            ],
          },
        },
        select: { id: true },
      })
      await tx.receivable.create({
        data: {
          receivableCode,
          invoiceId: inv.id,
          contractId: full.contractId,
          customerId: full.customerId,
          invoiceDate: today,
          paymentDueDate: today,
          invoiceAmount: dec(amount),
          receivedAmount: dec(0),
          refundedAmount: dec(0),
          receivableAmount: dec(amount),
          remark: desc,
        },
      })
      return inv
    })

    return { invoiceId: created.id }
  }
}
