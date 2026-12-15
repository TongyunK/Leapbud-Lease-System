import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { auditActorLabel, auditUserSelect, type AuditUserRef } from '../common/audit'
import {
  HANDLER_RENT_INVOICE_DUE,
  HANDLER_WHATSAPP_PAYMENT_REMINDER,
  HANDLER_WHATSAPP_FINAL_DUE,
  HANDLER_WHATSAPP_LATE_FEE,
  HANDLER_WHATSAPP_RECEIPT_CONFIRM,
  SCHEDULED_JOB_HANDLER_META,
  type ScheduledJobHandler,
  type ScheduledJobHandlerResult,
} from './scheduled-job.handlers'
import {
  encodeScheduledJobResultMessage,
  type ScheduledJobResultPart,
} from './scheduled-job-result-message'
import { UpdateScheduledJobDto, type ScheduledJobTaskParamsDto } from './dto/scheduled-job.dto'
import {
  hasChannel,
  isSendEnabled,
  mergeTaskParamsForHandler,
  resolveTaskParamsForHandler,
  resolveWhatsappCategoryCode,
  type ScheduledJobTaskParams,
  type ScheduledJobTaskParamsFallback,
} from './scheduled-job-task-params'
import {
  formatHkDateTime,
  hkParts,
  hkWallToUtcDate,
  matchesScheduleNow,
  nextRecurringRunAt,
  parseRunTime,
} from './schedule-time'
import { InvoiceAutoService } from '../invoices/invoice-auto.service'
import { WhatsappAutoNotifyService } from '../whatsapp-send/whatsapp-auto-notify.service'
import { SystemSettingsService } from '../system-settings/system-settings.service'
import {
  filterNotifyChannelsAgainstOpen,
  isNotifyChannelOpen,
  parseOccupantNotifyChannels,
} from '../common/notify-channels'

@Injectable()
export class ScheduledJobsService implements OnModuleInit {
  private readonly logger = new Logger(ScheduledJobsService.name)
  private readonly handlers = new Map<string, ScheduledJobHandler>()
  /** 防同分钟重复触发：jobId -> ymdHm */
  private readonly firedKeys = new Map<string, string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoiceAuto: InvoiceAutoService,
    private readonly whatsappAutoNotify: WhatsappAutoNotifyService,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  onModuleInit() {
    this.handlers.set(HANDLER_RENT_INVOICE_DUE, async (ctx) => {
      const leadDays = ctx.taskParams.rentInvoiceLeadDays ?? 7
      const paymentDueOffsetDays = ctx.taskParams.paymentDueOffsetDays ?? 3
      const openChannels = await this.systemSettings.getOpenNotifyChannels()
      const sendNotify =
        isSendEnabled(ctx.taskParams) &&
        ((isNotifyChannelOpen(openChannels, 'whatsapp') &&
          hasChannel(ctx.taskParams, 'whatsapp')) ||
          (isNotifyChannelOpen(openChannels, 'email') && hasChannel(ctx.taskParams, 'email')))
      this.logSkippedChannels(ctx.taskParams, 'rent_invoice_due', ['whatsapp', 'email'])

      // 阶段 1：先开票并落库（与通知完全解耦；单期失败不阻断其它期）
      const { created, blockedSigning, invoiceIds, createFailed, createErrors } =
        await this.invoiceAuto.runDueRentInvoices(undefined, { leadDays, paymentDueOffsetDays })

      // 阶段 2：再通知；发送失败／大厦未启用等不影响已开出发票
      let waSent = 0
      let waFailed = 0
      let notifySkipped = 0
      const waErrors: string[] = []
      const skipReasons: string[] = []
      if (sendNotify && invoiceIds?.length) {
        const categoryCode = resolveWhatsappCategoryCode(
          HANDLER_RENT_INVOICE_DUE,
          ctx.taskParams,
        )
        const codeRows = await this.prisma.invoice.findMany({
          where: { id: { in: invoiceIds } },
          select: { id: true, invoiceCode: true },
        })
        const codeById = new Map(
          codeRows.map((r) => [r.id, String(r.invoiceCode || '').trim() || r.id]),
        )
        for (const id of invoiceIds) {
          const label = codeById.get(id) || id
          try {
            const r = await this.whatsappAutoNotify.notifyMonthlyInvoice(id, { categoryCode })
            if ('ok' in r && r.ok) {
              waSent += 1
            } else if ('skipped' in r && r.skipped) {
              notifySkipped += 1
              const reason = String(r.reason || 'skipped').trim() || 'skipped'
              if (skipReasons.length < 8) skipReasons.push(`${label}:${reason}`)
            } else if ('ok' in r && r.ok === false) {
              waFailed += 1
              const reason = String(r.error || 'unknown').trim() || 'unknown'
              if (waErrors.length < 8) waErrors.push(`${label}:${reason}`)
            }
          } catch (e) {
            waFailed += 1
            const reason = e instanceof Error ? e.message : String(e || 'unknown')
            if (waErrors.length < 8) waErrors.push(`${label}:${reason}`)
            this.logger.warn(`rent_invoice_due notify failed ${label}: ${reason}`)
          }
        }
      }
      const parts: ScheduledJobResultPart[] = [
        { k: 'rentCreated', n: created },
        { k: 'rentBlockedSigning', n: blockedSigning },
        { k: 'monthlyWa', n: waSent },
      ]
      if (createFailed > 0) {
        parts.push({ k: 'rentCreateFailed', n: createFailed })
        if (createErrors.length) parts.push({ k: 'failReasons', text: createErrors.join('; ') })
      }
      if (notifySkipped > 0) {
        parts.push({ k: 'notifySkipped', n: notifySkipped })
        if (skipReasons.length) parts.push({ k: 'skipReasons', text: skipReasons.join('; ') })
      }
      if (waFailed > 0) {
        parts.push({ k: 'waFailed', n: waFailed })
        if (waErrors.length) {
          // 开票失败原因优先保留；通知失败另附，避免冲掉开票错误
          const notifyText = waErrors.join('; ')
          const existingFail = parts.find((p) => p.k === 'failReasons')
          if (existingFail && existingFail.k === 'failReasons') {
            existingFail.text = `${existingFail.text} | notify: ${notifyText}`.slice(0, 1800)
          } else {
            parts.push({ k: 'failReasons', text: notifyText })
          }
        }
      }
      return {
        message: encodeScheduledJobResultMessage(parts),
        // 仅开票失败判任务失败；通知失败只写入摘要，不影响发票已落库
        failed: createFailed > 0,
      }
    })

    this.handlers.set(HANDLER_WHATSAPP_PAYMENT_REMINDER, async (ctx) => {
      const openChannels = await this.systemSettings.getOpenNotifyChannels()
      const notify = isSendEnabled(ctx.taskParams)
      const sendWa =
        notify &&
        isNotifyChannelOpen(openChannels, 'whatsapp') &&
        hasChannel(ctx.taskParams, 'whatsapp')
      const sendEmail =
        notify &&
        isNotifyChannelOpen(openChannels, 'email') &&
        hasChannel(ctx.taskParams, 'email')
      this.logSkippedChannels(ctx.taskParams, 'whatsapp_payment_reminder', ['whatsapp', 'email'])
      const { reminders, failed, errors, notifySkipped, skipReasons } =
        await this.whatsappAutoNotify.runBeforeDuePaymentReminders(undefined, {
          reminderDaysBeforeDue: ctx.taskParams.reminderDaysBeforeDue,
          sendWhatsapp: sendWa,
          sendEmail,
          categoryCode: resolveWhatsappCategoryCode(
            HANDLER_WHATSAPP_PAYMENT_REMINDER,
            ctx.taskParams,
          ),
        })
      const parts: ScheduledJobResultPart[] = [{ k: 'paymentReminders', n: reminders }]
      if (notifySkipped > 0) {
        parts.push({ k: 'notifySkipped', n: notifySkipped })
        if (skipReasons.length) parts.push({ k: 'skipReasons', text: skipReasons.join('; ') })
      }
      if (failed > 0) {
        parts.push({ k: 'failed', n: failed })
        if (errors.length) parts.push({ k: 'failReasons', text: errors.join('; ') })
      }
      return {
        message: encodeScheduledJobResultMessage(parts),
        failed: failed > 0,
      }
    })

    this.handlers.set(HANDLER_WHATSAPP_FINAL_DUE, async (ctx) => {
      const openChannels = await this.systemSettings.getOpenNotifyChannels()
      const notify = isSendEnabled(ctx.taskParams)
      const sendWa =
        notify &&
        isNotifyChannelOpen(openChannels, 'whatsapp') &&
        hasChannel(ctx.taskParams, 'whatsapp')
      const sendEmail =
        notify &&
        isNotifyChannelOpen(openChannels, 'email') &&
        hasChannel(ctx.taskParams, 'email')
      this.logSkippedChannels(ctx.taskParams, 'whatsapp_final_due', ['whatsapp', 'email'])
      const { reminders, failed, errors, notifySkipped, skipReasons } =
        await this.whatsappAutoNotify.runFinalDuePaymentReminders(undefined, {
          sendWhatsapp: sendWa,
          sendEmail,
          categoryCode: resolveWhatsappCategoryCode(HANDLER_WHATSAPP_FINAL_DUE, ctx.taskParams),
          lateFeeBaseAmount: ctx.taskParams.lateFeeBaseAmount,
        })
      const parts: ScheduledJobResultPart[] = [{ k: 'finalDueReminders', n: reminders }]
      if (notifySkipped > 0) {
        parts.push({ k: 'notifySkipped', n: notifySkipped })
        if (skipReasons.length) parts.push({ k: 'skipReasons', text: skipReasons.join('; ') })
      }
      if (failed > 0) {
        parts.push({ k: 'failed', n: failed })
        if (errors.length) parts.push({ k: 'failReasons', text: errors.join('; ') })
      }
      return {
        message: encodeScheduledJobResultMessage(parts),
        failed: failed > 0,
      }
    })

    this.handlers.set(HANDLER_WHATSAPP_RECEIPT_CONFIRM, async () => {
      return {
        message: encodeScheduledJobResultMessage([
          { k: 'eventOnly', text: '收據確認由收款事件觸發，手動運行不發送' },
        ]),
      }
    })

    this.handlers.set(HANDLER_WHATSAPP_LATE_FEE, async (ctx) => {
      const openChannels = await this.systemSettings.getOpenNotifyChannels()
      const notify = isSendEnabled(ctx.taskParams)
      const sendWa =
        notify &&
        isNotifyChannelOpen(openChannels, 'whatsapp') &&
        hasChannel(ctx.taskParams, 'whatsapp')
      const sendEmail =
        notify &&
        isNotifyChannelOpen(openChannels, 'email') &&
        hasChannel(ctx.taskParams, 'email')
      this.logSkippedChannels(ctx.taskParams, 'whatsapp_late_fee', ['whatsapp', 'email'])
      const { lateFees, lateFeeWa, lateFeeEmail, failed, errors, notifySkipped, skipReasons } =
        await this.whatsappAutoNotify.runDailyLateFees(undefined, {
          lateFeeIntervalDays: ctx.taskParams.lateFeeIntervalDays,
          lateFeeBaseAmount: ctx.taskParams.lateFeeBaseAmount,
          lateFeeNotifyEnabled: notify,
          sendWhatsapp: sendWa,
          sendEmail,
          categoryCode: resolveWhatsappCategoryCode(HANDLER_WHATSAPP_LATE_FEE, ctx.taskParams),
        })
      const parts: ScheduledJobResultPart[] = [
        { k: 'lateFeeInvoices', n: lateFees },
        { k: 'lateFeeWa', n: lateFeeWa },
        { k: 'lateFeeEmail', n: lateFeeEmail },
      ]
      if (notifySkipped > 0) {
        parts.push({ k: 'notifySkipped', n: notifySkipped })
        if (skipReasons.length) parts.push({ k: 'skipReasons', text: skipReasons.join('; ') })
      }
      if (failed > 0) {
        parts.push({ k: 'failed', n: failed })
        if (errors.length) parts.push({ k: 'failReasons', text: errors.join('; ') })
      }
      return {
        message: encodeScheduledJobResultMessage(parts),
        failed: failed > 0,
      }
    })
  }

  private logSkippedChannels(
    params: ScheduledJobTaskParams,
    jobCode: string,
    implemented: string[] = ['whatsapp'],
  ) {
    if (!isSendEnabled(params)) {
      this.logger.log(`Scheduled job ${jobCode}: sendEnabled=false, skip all channels`)
      return
    }
    const channels = params.channels || []
    const ready = new Set(implemented)
    for (const ch of channels) {
      if (ready.has(ch)) continue
      this.logger.log(`Scheduled job ${jobCode}: channel=${ch} not implemented, skipped`)
    }
  }

  /** 从异常中提取可读失败原因（优先 Nest HttpException.message） */
  private formatJobError(e: unknown): string {
    if (e instanceof HttpException) {
      const res = e.getResponse()
      if (typeof res === 'string' && res.trim()) return res.trim()
      if (res && typeof res === 'object') {
        const msg = (res as { message?: string | string[] }).message
        if (Array.isArray(msg) && msg.length) return msg.map(String).join('；')
        if (typeof msg === 'string' && msg.trim()) return msg.trim()
      }
      const plain = e.message?.trim()
      if (plain) return plain
    }
    if (e instanceof Error && e.message.trim()) return e.message.trim()
    return String(e || '未知错误')
  }

  listHandlers() {
    return Object.entries(SCHEDULED_JOB_HANDLER_META).map(([key, meta]) => ({
      key,
      label: meta.labelZh,
      description: meta.descriptionZh,
      scheduleKind: meta.scheduleKind,
      whatsappCategoryCode: meta.whatsappCategoryCode || '',
      whatsappCategoryLabel: meta.whatsappCategoryLabel || '',
    }))
  }

  private async loadFallbackParams(): Promise<ScheduledJobTaskParamsFallback> {
    const [leadDays, paymentDueOffsetDays, wa] = await Promise.all([
      this.systemSettings.getRentInvoiceLeadDays(),
      this.systemSettings.getRentPaymentDueOffsetDays(),
      this.systemSettings.getWhatsappAutoNotify(),
    ])
    return {
      rentInvoiceLeadDays: leadDays,
      paymentDueOffsetDays,
      reminderDaysBeforeDue: wa.reminderDaysBeforeDue,
      lateFeeIntervalDays: wa.lateFeeIntervalDays,
      lateFeeBaseAmount: wa.lateFeeBaseAmount,
      lateFeeNotifyEnabled: wa.lateFeeNotifyEnabled,
    }
  }

  private resolveRowTaskParams(
    handlerKey: string,
    raw: unknown,
    fallback: ScheduledJobTaskParamsFallback,
  ): ScheduledJobTaskParams {
    return resolveTaskParamsForHandler(handlerKey, raw, fallback)
  }

  private async loadCategoryLabelMap(): Promise<Map<string, string>> {
    const rows = await this.prisma.whatsappTemplateCategory.findMany({
      where: { active: true },
      select: { code: true, label: true },
      orderBy: { sortOrder: 'asc' },
    })
    return new Map(rows.map((r) => [r.code, r.label]))
  }

  private async assertWhatsappCategoryCode(code: string | undefined | null) {
    const c = String(code || '')
      .trim()
      .toLowerCase()
    if (!c) return
    const row = await this.prisma.whatsappTemplateCategory.findFirst({
      where: { code: c, active: true },
      select: { id: true },
    })
    if (!row) {
      throw new BadRequestException(`WhatsApp 模板分類「${c}」不存在或未啟用`)
    }
  }

  private toDto(
    row: {
      id: string
      code: string
      name: string
      handlerKey: string
      enabled: boolean
      scheduleKind: string
      recurrence: string
      runTime: string
      recurrenceConfig: string
      onceAt: Date | null
      lastRunAt: Date | null
      lastRunStatus: string
      lastRunMessage: string
      nextRunAt: Date | null
      sortOrder: number
      remark: string
      taskParams?: unknown
      createdAt: Date
      updatedAt: Date
      createdByUser?: AuditUserRef | null
      updatedByUser?: AuditUserRef | null
    },
    taskParams: ScheduledJobTaskParams,
    categoryLabels?: Map<string, string>,
  ) {
    const meta = SCHEDULED_JOB_HANDLER_META[row.handlerKey]
    const categoryCode =
      resolveWhatsappCategoryCode(row.handlerKey, taskParams) || meta?.whatsappCategoryCode || ''
    const categoryLabel =
      (categoryLabels && categoryCode ? categoryLabels.get(categoryCode) : '') ||
      (categoryCode === meta?.whatsappCategoryCode ? meta?.whatsappCategoryLabel || '' : '') ||
      categoryCode
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      handlerKey: row.handlerKey,
      handlerLabel: meta?.labelZh || row.handlerKey,
      handlerDescription: meta?.descriptionZh || '',
      whatsappCategoryCode: categoryCode,
      whatsappCategoryLabel: categoryLabel,
      enabled: row.enabled,
      scheduleKind: row.scheduleKind,
      recurrence: row.recurrence,
      runTime: row.runTime,
      recurrenceConfig: row.recurrenceConfig,
      onceAt: row.onceAt ? row.onceAt.toISOString() : null,
      lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
      lastRunAtDisplay: formatHkDateTime(row.lastRunAt),
      lastRunStatus: row.lastRunStatus,
      lastRunMessage: row.lastRunMessage,
      nextRunAt: row.nextRunAt ? row.nextRunAt.toISOString() : null,
      nextRunAtDisplay: formatHkDateTime(row.nextRunAt),
      sortOrder: row.sortOrder,
      remark: row.remark,
      taskParams,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      createdBy: auditActorLabel(row.createdByUser),
      updatedBy: auditActorLabel(row.updatedByUser),
    }
  }

  /** 写入任务 JSON，并同步旧系统设置键（兼容其它读取路径） */
  private async applyTaskParams(
    handlerKey: string,
    existingRaw: unknown,
    patch: ScheduledJobTaskParamsDto,
    actorId?: string | null,
  ): Promise<Prisma.InputJsonValue> {
    const merged = mergeTaskParamsForHandler(handlerKey, existingRaw, patch)
    if (patch.channels != null) {
      const open = await this.systemSettings.getOpenNotifyChannels()
      const requested = parseOccupantNotifyChannels(patch.channels)
      const { closed } = filterNotifyChannelsAgainstOpen(requested, open)
      if (closed.length) {
        throw new BadRequestException(
          `发送渠道未开放：${closed.join('、')}。请在系统设置中开放后再选用`,
        )
      }
    }
    try {
      if (handlerKey === HANDLER_RENT_INVOICE_DUE) {
        if (patch.rentInvoiceLeadDays != null) {
          await this.systemSettings.updateRentInvoiceLeadDays(patch.rentInvoiceLeadDays, actorId)
          await this.systemSettings.updateWhatsappAutoNotify(
            { monthlyLeadDays: patch.rentInvoiceLeadDays },
            actorId,
          )
        }
        if (patch.paymentDueOffsetDays != null) {
          await this.systemSettings.updateRentPaymentDueOffsetDays(
            patch.paymentDueOffsetDays,
            actorId,
          )
        }
      }
      if (
        handlerKey === HANDLER_WHATSAPP_PAYMENT_REMINDER &&
        patch.reminderDaysBeforeDue != null
      ) {
        await this.systemSettings.updateWhatsappAutoNotify(
          { reminderDaysBeforeDue: patch.reminderDaysBeforeDue },
          actorId,
        )
      }
      if (handlerKey === HANDLER_WHATSAPP_LATE_FEE) {
        const dto: {
          lateFeeIntervalDays?: number
          lateFeeBaseAmount?: number
          lateFeeNotifyEnabled?: boolean
        } = {}
        if (patch.lateFeeIntervalDays != null) dto.lateFeeIntervalDays = patch.lateFeeIntervalDays
        if (patch.lateFeeBaseAmount != null) dto.lateFeeBaseAmount = patch.lateFeeBaseAmount
        const notify =
          patch.sendEnabled != null
            ? patch.sendEnabled
            : patch.lateFeeNotifyEnabled != null
              ? patch.lateFeeNotifyEnabled
              : undefined
        if (notify != null) dto.lateFeeNotifyEnabled = notify
        if (Object.keys(dto).length) {
          await this.systemSettings.updateWhatsappAutoNotify(dto, actorId)
        }
      }
    } catch (e) {
      this.logger.warn(
        `Sync system settings from job taskParams failed: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
    return merged as Prisma.InputJsonValue
  }

  async ensureNextRunTimes() {
    const rows = await this.prisma.scheduledJob.findMany({
      where: { scheduleKind: 'recurring', enabled: true },
      select: {
        id: true,
        recurrence: true,
        runTime: true,
        recurrenceConfig: true,
        nextRunAt: true,
      },
    })
    const now = new Date()
    for (const row of rows) {
      const next = nextRecurringRunAt(row.recurrence, row.runTime, row.recurrenceConfig, now)
      if (!row.nextRunAt || Math.abs(row.nextRunAt.getTime() - next.getTime()) > 1000) {
        await this.prisma.scheduledJob.update({
          where: { id: row.id },
          data: { nextRunAt: next },
        })
      }
    }
  }

  async findAll(scheduleKind?: string) {
    await this.ensureNextRunTimes()
    const kind = (scheduleKind || '').trim()
    const [rows, fallback, categoryLabels] = await Promise.all([
      this.prisma.scheduledJob.findMany({
        where: kind ? { scheduleKind: kind } : undefined,
        include: {
          createdByUser: { select: auditUserSelect },
          updatedByUser: { select: auditUserSelect },
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.loadFallbackParams(),
      this.loadCategoryLabelMap(),
    ])
    return rows.map((r) =>
      this.toDto(
        r,
        this.resolveRowTaskParams(r.handlerKey, r.taskParams, fallback),
        categoryLabels,
      ),
    )
  }

  async findOne(id: string) {
    const row = await this.prisma.scheduledJob.findUnique({
      where: { id },
      include: {
        createdByUser: { select: auditUserSelect },
        updatedByUser: { select: auditUserSelect },
      },
    })
    if (!row) throw new NotFoundException(`Scheduled job ${id} not found`)
    const [fallback, categoryLabels] = await Promise.all([
      this.loadFallbackParams(),
      this.loadCategoryLabelMap(),
    ])
    return this.toDto(
      row,
      this.resolveRowTaskParams(row.handlerKey, row.taskParams, fallback),
      categoryLabels,
    )
  }

  async update(id: string, dto: UpdateScheduledJobDto, actorId?: string | null) {
    const existing = await this.prisma.scheduledJob.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Scheduled job ${id} not found`)

    if (dto.runTime != null) {
      parseRunTime(dto.runTime)
    }

    let nextTaskParams: Prisma.InputJsonValue | undefined
    if (dto.taskParams) {
      await this.assertWhatsappCategoryCode(dto.taskParams.whatsappCategoryCode)
      nextTaskParams = await this.applyTaskParams(
        existing.handlerKey,
        existing.taskParams,
        dto.taskParams,
        actorId,
      )
    }

    const isEvent = existing.scheduleKind === 'event'
    const runTime = dto.runTime ?? existing.runTime
    const recurrence = dto.recurrence ?? existing.recurrence
    const recurrenceConfig =
      dto.recurrenceConfig !== undefined ? dto.recurrenceConfig : existing.recurrenceConfig
    const enabled = dto.enabled ?? existing.enabled
    const nextRunAt = isEvent
      ? null
      : existing.scheduleKind === 'recurring' && enabled
        ? nextRecurringRunAt(recurrence, runTime, recurrenceConfig)
        : enabled
          ? existing.nextRunAt
          : null

    const row = await this.prisma.scheduledJob.update({
      where: { id },
      data: {
        name: dto.name?.trim() || undefined,
        enabled: dto.enabled,
        // 事件任务不改周期／时刻
        ...(isEvent
          ? {}
          : {
              recurrence: dto.recurrence,
              runTime: dto.runTime,
              recurrenceConfig: dto.recurrenceConfig,
            }),
        remark: dto.remark,
        nextRunAt,
        ...(nextTaskParams !== undefined ? { taskParams: nextTaskParams } : {}),
        updatedById: actorId || null,
      },
      include: {
        createdByUser: { select: auditUserSelect },
        updatedByUser: { select: auditUserSelect },
      },
    })
    const [fallback, categoryLabels] = await Promise.all([
      this.loadFallbackParams(),
      this.loadCategoryLabelMap(),
    ])
    return this.toDto(
      row,
      this.resolveRowTaskParams(row.handlerKey, row.taskParams, fallback),
      categoryLabels,
    )
  }

  async setEnabled(id: string, enabled: boolean, actorId?: string | null) {
    return this.update(id, { enabled }, actorId)
  }

  async listLogs(jobId: string, limit = 50) {
    await this.findOne(jobId)
    const take = Math.min(200, Math.max(1, Math.floor(limit) || 50))
    const rows = await this.prisma.scheduledJobLog.findMany({
      where: { jobId },
      orderBy: { startedAt: 'desc' },
      take,
    })
    return rows.map((r) => ({
      id: r.id,
      jobId: r.jobId,
      trigger: r.trigger,
      startedAt: r.startedAt.toISOString(),
      startedAtDisplay: formatHkDateTime(r.startedAt),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      finishedAtDisplay: formatHkDateTime(r.finishedAt),
      status: r.status,
      message: r.message,
    }))
  }

  async runJob(id: string, trigger: 'auto' | 'manual' = 'manual', actorId?: string | null) {
    const job = await this.prisma.scheduledJob.findUnique({ where: { id } })
    if (!job) throw new NotFoundException(`Scheduled job ${id} not found`)

    if (job.scheduleKind === 'event' && trigger === 'manual') {
      throw new BadRequestException('事件觸發任務不可手動運行，請由業務事件自動觸發')
    }

    const handler = this.handlers.get(job.handlerKey)
    if (!handler) {
      throw new BadRequestException(`No handler registered for ${job.handlerKey}`)
    }

    const fallback = await this.loadFallbackParams()
    const taskParams = this.resolveRowTaskParams(job.handlerKey, job.taskParams, fallback)

    const startedAt = new Date()
    const log = await this.prisma.scheduledJobLog.create({
      data: {
        jobId: job.id,
        trigger,
        startedAt,
        status: 'running',
        message: '',
      },
    })

    let status = 'success'
    let message = ''
    try {
      const result: ScheduledJobHandlerResult = await handler({
        jobId: job.id,
        taskParams,
      })
      message = (result.message || 'OK').slice(0, 2000)
      if (result.failed) {
        status = 'failed'
        if (!message || message === 'OK') message = '執行失敗（未返回原因）'
      }
    } catch (e) {
      status = 'failed'
      message = this.formatJobError(e).slice(0, 2000)
      this.logger.error(`Job ${job.code} failed: ${message}`)
    }

    const finishedAt = new Date()
    await this.prisma.$transaction([
      this.prisma.scheduledJobLog.update({
        where: { id: log.id },
        data: { finishedAt, status, message },
      }),
      this.prisma.scheduledJob.update({
        where: { id: job.id },
        data: {
          lastRunAt: finishedAt,
          lastRunStatus: status,
          lastRunMessage: message,
          nextRunAt:
            job.scheduleKind === 'recurring' && job.enabled
              ? nextRecurringRunAt(job.recurrence, job.runTime, job.recurrenceConfig, finishedAt)
              : job.nextRunAt,
          updatedById: actorId || undefined,
        },
      }),
    ])

    return this.findOne(id)
  }

  /**
   * 跨进程抢占本 HK 分钟的自动执行权（蓝绿双 backend 共用同一库时只跑一次）。
   * 内存 firedKeys 只能防单进程内重复；此处用 last_run_at 原子 UPDATE 做分布式去重。
   */
  private async claimAutoSlot(jobId: string, now: Date): Promise<boolean> {
    const p = hkParts(now)
    const slotStart = hkWallToUtcDate(p.y, p.m, p.d, p.hour, p.minute, 0)
    const n = await this.prisma.$executeRaw`
      UPDATE "scheduled_jobs"
      SET
        "last_run_at" = ${now},
        "last_run_status" = 'running',
        "last_run_message" = ${'執行中…'},
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = ${jobId}
        AND (
          "last_run_at" IS NULL
          OR "last_run_at" < ${slotStart}
        )
    `
    return Number(n) > 0
  }

  /** 每分钟由 runner 调用 */
  async tickAuto(now = new Date()) {
    const jobs = await this.prisma.scheduledJob.findMany({
      where: { enabled: true, scheduleKind: 'recurring' },
    })
    for (const job of jobs) {
      if (!matchesScheduleNow(job.recurrence, job.runTime, job.recurrenceConfig, now)) continue
      const p = hkParts(now)
      const key = `${p.y}${String(p.m).padStart(2, '0')}${String(p.d).padStart(2, '0')}${String(p.hour).padStart(2, '0')}${String(p.minute).padStart(2, '0')}`
      if (this.firedKeys.get(job.id) === key) continue
      this.firedKeys.set(job.id, key)
      try {
        const claimed = await this.claimAutoSlot(job.id, now)
        if (!claimed) {
          this.logger.debug(`Skip auto job ${job.code}: slot ${key} already claimed`)
          continue
        }
        await this.runJob(job.id, 'auto', null)
      } catch (e) {
        this.logger.error(
          `Auto tick job ${job.code}: ${e instanceof Error ? e.message : String(e)}`,
        )
      }
    }
  }
}
