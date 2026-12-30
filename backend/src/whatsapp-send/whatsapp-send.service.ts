import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { NumberingBizKey, Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { NumberingRulesService } from '../numbering-rules/numbering-rules.service'
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
  type PaginatedResult,
} from '../common/pagination'
import { relatedStringInOrEmpty, stringFieldInOrEmpty } from '../common/column-filter'
import { auditActorLabel, auditUserSelect } from '../common/audit'
import {
  pushImportIssue,
  type ImportBatchStats,
  type ImportIssue,
} from '../common/import-result'
import { normalizeWhatsappPhone } from '../common/whatsapp-phone'
import { assembleWhatsappTemplateComponents } from './whatsapp-component-assembler'
import { listWhatsappFields, type WhatsappFieldDomain } from './whatsapp-field-catalog'
import {
  normalizeWhatsappLanguageCode,
  pickWhatsappTemplateByLanguage,
  parseWhatsappParamRecipe,
} from './whatsapp-param-recipe'
import { YCloudWhatsappClient } from './ycloud-whatsapp.client'
import { BuildingAccessService } from '../building-access/building-access.service'
import {
  ImportWhatsappSendLogItemDto,
  ImportWhatsappSendLogsDto,
  SendWhatsappTemplateDto,
} from './dto/whatsapp-send.dto'

/** 批量检索时对 YCloud 的并发上限，避免打爆上游 */
const REFRESH_STATUS_CONCURRENCY = 5

const ALLOWED_IMPORT_STATUSES = new Set([
  'accepted',
  'sent',
  'delivered',
  'read',
  'failed',
])

/** 发送内容（业务用途文案；按模板分类） */
const SEND_CONTENT_BY_CATEGORY: Record<string, string> = {
  receipt_confirm: '發送收據',
  monthly_invoice: '提前7天發送發票給客戶',
  payment_reminder: '收款期限前提醒客戶繳費',
  overdue_handling_fee: '逾期手續費提醒模板',
}

function sendContentOf(categoryCode?: string | null, sendType?: string | null) {
  const code = s(categoryCode)
  if (code && SEND_CONTENT_BY_CATEGORY[code]) return SEND_CONTENT_BY_CATEGORY[code]
  const type = s(sendType)
  return type || code || ''
}

function s(v?: string | null) {
  return String(v ?? '').trim()
}

function iso(d?: Date | null) {
  return d ? d.toISOString() : ''
}

@Injectable()
export class WhatsappSendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ycloud: YCloudWhatsappClient,
    private readonly numbering: NumberingRulesService,
    private readonly access: BuildingAccessService,
  ) {}

  fieldCatalog(domain?: WhatsappFieldDomain) {
    return listWhatsappFields(domain).map((f) => ({
      key: f.key,
      labelZh: f.labelZh,
      labelEn: f.labelEn,
      domains: f.domains,
      media: !!f.media,
    }))
  }

  /**
   * 按大厦 + 分类编码发送模板消息。
   * 不论成功／失败均写入 whatsapp_send_logs；失败记录 API 返回原因。
   */
  async sendByBuildingCategory(dto: SendWhatsappTemplateDto, actorId?: string | null) {
    const buildingId = s(dto.buildingId)
    const categoryCode = s(dto.categoryCode)
    const toRaw = s(dto.to)
    if (!buildingId) throw new BadRequestException('buildingId 必填')
    if (!categoryCode) throw new BadRequestException('categoryCode 必填')
    if (!toRaw) throw new BadRequestException('to 必填')

    const to = normalizeWhatsappPhone(toRaw)
    if (!to.startsWith('+') || to.length < 8) {
      throw new BadRequestException('接收方號碼格式無效，請使用含區號的國際格式')
    }

    const building = await this.prisma.building.findUnique({
      where: { id: buildingId },
      select: {
        id: true,
        name: true,
        whatsappAutoSendEnabled: true,
        whatsappBusinessNumberId: true,
        whatsappBusinessNumberRef: {
          select: { id: true, phoneNumber: true, active: true, label: true },
        },
      },
    })
    if (!building) throw new NotFoundException(`大廈不存在：${buildingId}`)
    if (!building.whatsappAutoSendEnabled) {
      throw new BadRequestException(`大廈「${building.name}」未啟用通知`)
    }
    const fromNumber = normalizeWhatsappPhone(
      building.whatsappBusinessNumberRef?.phoneNumber || '',
    )
    if (!fromNumber || !building.whatsappBusinessNumberRef?.active) {
      throw new BadRequestException(`大廈「${building.name}」未配置啟用的 WhatsApp 發送號碼`)
    }

    const bindings = await this.prisma.buildingWhatsappCategoryTemplate.findMany({
      where: {
        buildingId,
        category: { code: categoryCode, active: true },
        template: { active: true },
      },
      include: {
        template: {
          include: {
            category: {
              select: {
                code: true,
                label: true,
                paramRecipe: true,
              },
            },
          },
        },
      },
    })
    const candidates = bindings.map((b) => b.template).filter(Boolean)
    const template = pickWhatsappTemplateByLanguage(candidates, dto.locale)
    if (!template) {
      throw new NotFoundException(
        `大廈「${building.name}」在分類「${categoryCode}」下未選擇發送模板`,
      )
    }
    const cat = template.category

    const recipe = parseWhatsappParamRecipe(cat?.paramRecipe)
    const languageCode = normalizeWhatsappLanguageCode(template.languageCode)
    const sendMode = 'direct' as const
    const components = assembleWhatsappTemplateComponents(recipe, dto.context || {})
    const externalId = s(dto.externalId)
    const meta = dto.meta || {}
    const attachment = s(dto.context?.documentUrl)
    // 与 YCloud POST body 同构，方便从详情复制到 Postman 重测
    const contentPayload = {
      from: fromNumber,
      to,
      type: 'template' as const,
      template: {
        name: template.code,
        language: { code: languageCode },
        ...(components.length ? { components } : {}),
      },
    }
    const content = JSON.stringify(contentPayload)
    const sendType = s(meta.sendType) || s(cat?.label) || categoryCode
    const customerName = s(meta.customerName) || s(dto.context?.customerName)

    const requestSummary = {
      ...contentPayload,
      ...(externalId ? { externalId } : {}),
      sendMode,
    }

    const sendCode = await this.numbering.nextCode(NumberingBizKey.whatsappSend, {
      isTaken: async (code) =>
        !!(await this.prisma.whatsappSendLog.findFirst({
          where: { sendCode: code },
          select: { id: true },
        })),
    })

    const result = await this.ycloud.sendTemplate(
      {
        from: fromNumber,
        to,
        code: template.code,
        languageCode,
        components,
        externalId: externalId || undefined,
      },
      sendMode,
    )

    const providerMessageId = s(result.providerMessageId)
    const status = result.ok ? result.status || 'accepted' : 'failed'
    const failMsg = result.ok ? '' : s(result.errorMessage) || 'WhatsApp 發送失敗'
    const responseData = JSON.stringify(result.raw ?? {})
    const responseStatus = String(result.statusCode || (result.ok ? 200 : 0))

    const log = await this.prisma.whatsappSendLog.create({
      data: {
        sendCode,
        buildingId,
        templateId: template.id,
        templateCode: template.code,
        categoryCode: cat?.code || categoryCode,
        sendType,
        fromNumber,
        toNumber: to,
        content,
        attachment,
        customerName,
        customerId: s(meta.customerId) || null,
        contractId: s(meta.contractId) || null,
        roomId: s(meta.roomId) || null,
        invoiceId: s(meta.invoiceId) || null,
        receiptId: s(meta.receiptId) || null,
        externalId,
        providerMessageId,
        sendMode,
        status,
        requestJson: JSON.stringify(requestSummary),
        responseJson: responseData,
        responseStatus,
        responseData,
        createdById: actorId || null,
      },
    })

    if (!result.ok) {
      throw new BadRequestException(
        failMsg || `WhatsApp 發送失敗（log=${log.id}）`,
      )
    }

    return {
      logId: log.id,
      sendCode,
      providerMessageId,
      status: result.status,
      sendMode,
      templateId: template.id,
      templateCode: template.code,
      from: fromNumber,
      to,
    }
  }

  /** Webhook：按 provider message id 更新状态 */
  async applyProviderStatusUpdate(input: {
    providerMessageId?: string
    externalId?: string
    status?: string
    errorMessage?: string
    raw?: unknown
  }) {
    const providerMessageId = s(input.providerMessageId)
    const externalId = s(input.externalId)
    const status = s(input.status)
    if (!providerMessageId && !externalId) return { updated: 0 }
    if (!status) return { updated: 0 }

    const where = providerMessageId
      ? { providerMessageId }
      : { externalId }
    const rows = await this.prisma.whatsappSendLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5,
    })
    if (!rows.length) return { updated: 0 }

    const err = s(input.errorMessage)
    const rawJson =
      input.raw != null
        ? JSON.stringify(input.raw)
        : err
          ? JSON.stringify({ status, errorMessage: err })
          : undefined
    await this.prisma.whatsappSendLog.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: {
        status,
        ...(providerMessageId ? { providerMessageId } : {}),
        ...(rawJson
          ? {
              responseJson: rawJson,
              responseData: rawJson,
            }
          : {}),
      },
    })
    return { updated: rows.length }
  }

  async findLogs(params: {
    keyword?: string
    status?: string
    statuses?: string[]
    categoryCode?: string
    categoryCodes?: string[]
    /** whatsapp | email */
    channels?: string[]
    sendCodes?: string[]
    toNumbers?: string[]
    customerNames?: string[]
    contractCodes?: string[]
    templateCodes?: string[]
    invoiceCodes?: string[]
    receiptCodes?: string[]
    createdAtFrom?: string
    createdAtTo?: string
    updatedAtFrom?: string
    updatedAtTo?: string
    sortBy?: string
    sortDir?: 'asc' | 'desc' | string
    page?: number | string
    pageSize?: number | string
  }): Promise<PaginatedResult<Record<string, unknown>>> {
    const page = parsePage(params.page)
    const pageSize = parsePageSize(params.pageSize, { allowAll: false, defaultSize: 30 })
    const { skip, take } = paginateArgs(page, pageSize)
    const where: Prisma.WhatsappSendLogWhereInput = {}
    const and: Prisma.WhatsappSendLogWhereInput[] = []

    const kw = s(params.keyword)
    if (kw) {
      and.push({
        OR: [
          { sendCode: { contains: kw, mode: 'insensitive' } },
          { toNumber: { contains: kw, mode: 'insensitive' } },
          { customerName: { contains: kw, mode: 'insensitive' } },
          { templateCode: { contains: kw, mode: 'insensitive' } },
          { sendType: { contains: kw, mode: 'insensitive' } },
          { categoryCode: { contains: kw, mode: 'insensitive' } },
          { providerMessageId: { contains: kw, mode: 'insensitive' } },
          { responseJson: { contains: kw, mode: 'insensitive' } },
          { invoice: { invoiceCode: { contains: kw, mode: 'insensitive' } } },
          { receipt: { receiptCode: { contains: kw, mode: 'insensitive' } } },
          { contract: { contractCode: { contains: kw, mode: 'insensitive' } } },
          { room: { roomCode: { contains: kw, mode: 'insensitive' } } },
        ],
      })
    }

    const statuses =
      params.statuses?.map((x) => s(x)).filter(Boolean) ||
      (s(params.status) ? [s(params.status)] : [])
    if (statuses.length === 1) and.push({ status: statuses[0] })
    else if (statuses.length > 1) and.push({ status: { in: statuses } })

    const categoryCodes =
      params.categoryCodes?.map((x) => s(x)).filter(Boolean) ||
      (s(params.categoryCode) ? [s(params.categoryCode)] : [])
    if (categoryCodes.length === 1) and.push({ categoryCode: categoryCodes[0] })
    else if (categoryCodes.length > 1) and.push({ categoryCode: { in: categoryCodes } })

    // Email 复用本表：sendType=Email；其余视为 WhatsApp
    const channels = [
      ...new Set(
        (params.channels || [])
          .map((x) => s(x).toLowerCase())
          .filter((x): x is 'whatsapp' | 'email' => x === 'whatsapp' || x === 'email'),
      ),
    ]
    if (channels.length === 1) {
      if (channels[0] === 'email') {
        and.push({ sendType: { equals: 'Email', mode: 'insensitive' } })
      } else {
        and.push({ NOT: { sendType: { equals: 'Email', mode: 'insensitive' } } })
      }
    }

    const sendCodeClause = stringFieldInOrEmpty('sendCode', params.sendCodes)
    if (sendCodeClause) and.push(sendCodeClause as Prisma.WhatsappSendLogWhereInput)
    const toNumberClause = stringFieldInOrEmpty('toNumber', params.toNumbers)
    if (toNumberClause) and.push(toNumberClause as Prisma.WhatsappSendLogWhereInput)
    const customerNameClause = stringFieldInOrEmpty('customerName', params.customerNames)
    if (customerNameClause) and.push(customerNameClause as Prisma.WhatsappSendLogWhereInput)
    const templateCodeClause = stringFieldInOrEmpty('templateCode', params.templateCodes)
    if (templateCodeClause) and.push(templateCodeClause as Prisma.WhatsappSendLogWhereInput)

    const contractCodeClause = relatedStringInOrEmpty(
      'contract',
      'contractCode',
      'contractId',
      params.contractCodes,
    )
    if (contractCodeClause) {
      and.push(contractCodeClause as Prisma.WhatsappSendLogWhereInput)
    }
    const invoiceCodeClause = relatedStringInOrEmpty(
      'invoice',
      'invoiceCode',
      'invoiceId',
      params.invoiceCodes,
      { fieldNullable: true },
    )
    if (invoiceCodeClause) {
      and.push(invoiceCodeClause as Prisma.WhatsappSendLogWhereInput)
    }
    const receiptCodeClause = relatedStringInOrEmpty(
      'receipt',
      'receiptCode',
      'receiptId',
      params.receiptCodes,
    )
    if (receiptCodeClause) {
      and.push(receiptCodeClause as Prisma.WhatsappSendLogWhereInput)
    }

    const createdRange = dateRangeFilter(params.createdAtFrom, params.createdAtTo, true)
    if (createdRange) and.push({ createdAt: createdRange })
    const updatedRange = dateRangeFilter(params.updatedAtFrom, params.updatedAtTo, true)
    if (updatedRange) and.push({ updatedAt: updatedRange })

    if (and.length === 1) Object.assign(where, and[0])
    else if (and.length > 1) where.AND = and
    await this.access.constrainWhatsappLogs(where)

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.whatsappSendLog.count({ where }),
      this.prisma.whatsappSendLog.findMany({
        where,
        orderBy: this.buildLogListOrderBy(params.sortBy, params.sortDir),
        skip,
        take: take ?? 30,
        include: this.logInclude(),
      }),
    ])

    return {
      items: rows.map((r) => this.toLogDto(r)),
      total,
      page,
      pageSize: pageSize ?? total,
    }
  }

  private buildLogListOrderBy(
    sortBy?: string,
    sortDir?: string,
  ): Prisma.WhatsappSendLogOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'desc'
    const key = s(sortBy)
    if (key === 'sendCode') return [{ sendCode: dir }]
    if (key === 'sendContent' || key === 'categoryCode') {
      return [{ categoryCode: dir }, { createdAt: 'desc' }]
    }
    if (key === 'channel' || key === 'sendType') {
      return [{ sendType: dir }, { createdAt: 'desc' }]
    }
    if (key === 'status') return [{ status: dir }, { createdAt: 'desc' }]
    if (key === 'toNumber') return [{ toNumber: dir }]
    if (key === 'customerName') return [{ customerName: dir }]
    if (key === 'contractCode') return [{ contract: { contractCode: dir } }]
    if (key === 'templateCode') return [{ templateCode: dir }]
    if (key === 'invoiceCode') return [{ invoice: { invoiceCode: dir } }]
    if (key === 'receiptCode') return [{ receipt: { receiptCode: dir } }]
    if (key === 'createdAt') return [{ createdAt: dir }]
    if (key === 'updatedAt') return [{ updatedAt: dir }]
    return [{ createdAt: 'desc' }, { sendCode: 'desc' }]
  }

  async findLog(id: string) {
    const row = await this.prisma.whatsappSendLog.findUnique({
      where: { id },
      include: this.logInclude(),
    })
    if (!row) throw new NotFoundException('發送記錄不存在')
    return this.toLogDto(row)
  }

  /**
   * 调用 YCloud GET /whatsapp/messages/{发送ID} 检索送达／阅读状态并回写本记录。
   */
  async refreshLogStatus(id: string) {
    const logId = s(id)
    if (!logId) throw new BadRequestException('發送記錄 ID 無效')
    const row = await this.prisma.whatsappSendLog.findUnique({ where: { id: logId } })
    if (!row) throw new NotFoundException('發送記錄不存在')
    const providerMessageId = s(row.providerMessageId)
    if (!providerMessageId) {
      throw new BadRequestException('該記錄無發送 ID，無法向 YCloud 檢索狀態')
    }

    const result = await this.ycloud.retrieveMessage(providerMessageId)
    if (!result.ok) {
      throw new BadRequestException(
        result.errorMessage || `檢索發送狀態失敗（HTTP ${result.statusCode || 0}）`,
      )
    }

    const status = s(result.status) || row.status
    const responseData = JSON.stringify(result.raw ?? {})
    const responseStatus = String(result.statusCode || 200)
    await this.prisma.whatsappSendLog.update({
      where: { id: logId },
      data: {
        status,
        providerMessageId: s(result.providerMessageId) || providerMessageId,
        responseJson: responseData,
        responseData,
        responseStatus,
      },
    })

    return this.findLog(logId)
  }

  /**
   * 批量检索状态：固定并发池调用 YCloud，单条失败不中断整批。
   */
  async refreshLogStatusBatch(ids: string[]) {
    const unique = [...new Set((ids || []).map((id) => s(id)).filter(Boolean))]
    let ok = 0
    let fail = 0
    const failures: Array<{ id: string; message: string }> = []

    let cursor = 0
    const workerCount = Math.min(REFRESH_STATUS_CONCURRENCY, unique.length || 1)
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < unique.length) {
        const id = unique[cursor]
        cursor += 1
        if (!id) continue
        try {
          await this.refreshLogStatus(id)
          ok += 1
        } catch (e) {
          fail += 1
          failures.push({ id, message: this.batchErrorMessage(e) })
        }
      }
    })
    if (unique.length) await Promise.all(workers)

    return { total: unique.length, ok, fail, failures }
  }

  /**
   * 导入发送记录：有发送编号且已存在则更新快照；否则新建（自动编号）。
   */
  async importLogsBatch(
    dto: ImportWhatsappSendLogsDto,
    actorId?: string | null,
  ): Promise<ImportBatchStats> {
    const items = dto.items || []
    let created = 0
    let updated = 0
    let skipped = 0
    let failed = 0
    const issues: ImportIssue[] = []

    for (const item of items) {
      const keys = {
        发送编号: s(item.sendCode),
        接收方号码: s(item.toNumber),
      }
      try {
        const result = await this.importOneLog(item, actorId)
        if (result === 'created') created += 1
        else if (result === 'updated') updated += 1
        else {
          skipped += 1
          pushImportIssue(issues, 'skipped', '跳过', keys)
        }
      } catch (e) {
        failed += 1
        pushImportIssue(issues, 'failed', this.batchErrorMessage(e), keys)
      }
    }

    return { created, updated, skipped, failed, issues }
  }

  private async importOneLog(
    item: ImportWhatsappSendLogItemDto,
    actorId?: string | null,
  ): Promise<'created' | 'updated' | 'skipped'> {
    const toNumber = normalizeWhatsappPhone(s(item.toNumber)) || s(item.toNumber)
    if (!toNumber || toNumber.length < 5) {
      throw new BadRequestException('接收方號碼無效')
    }

    const sendCode = s(item.sendCode)
    const statusRaw = s(item.status).toLowerCase()
    const status = ALLOWED_IMPORT_STATUSES.has(statusRaw) ? statusRaw : 'accepted'
    const sendMode = s(item.sendMode).toLowerCase() === 'enqueue' ? 'enqueue' : 'direct'

    const customerCode = s(item.customerCode)
    const contractCode = s(item.contractCode)
    const roomCode = s(item.roomCode)
    const invoiceCode = s(item.invoiceCode)
    const receiptCode = s(item.receiptCode)

    const [customer, contract, room, invoice, receipt] = await Promise.all([
      customerCode
        ? this.prisma.customer.findFirst({
            where: { customerCode },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      contractCode
        ? this.prisma.contract.findFirst({
            where: { contractCode },
            select: { id: true },
          })
        : Promise.resolve(null),
      roomCode
        ? this.prisma.room.findFirst({
            where: { roomCode },
            select: { id: true, buildingId: true },
          })
        : Promise.resolve(null),
      invoiceCode
        ? this.prisma.invoice.findFirst({
            where: { invoiceCode },
            select: { id: true },
          })
        : Promise.resolve(null),
      receiptCode
        ? this.prisma.receipt.findFirst({
            where: { receiptCode },
            select: { id: true },
          })
        : Promise.resolve(null),
    ])

    const data = {
      toNumber,
      fromNumber: s(item.fromNumber),
      providerMessageId: s(item.providerMessageId),
      status,
      templateCode: s(item.templateCode),
      categoryCode: s(item.categoryCode),
      sendType: s(item.sendType),
      sendMode,
      customerName: s(item.customerName) || customer?.name || '',
      customerId: customer?.id || null,
      contractId: contract?.id || null,
      roomId: room?.id || null,
      buildingId: room?.buildingId || null,
      invoiceId: invoice?.id || null,
      receiptId: receipt?.id || null,
      content: s(item.content),
      attachment: s(item.attachment),
    }

    if (sendCode) {
      const existing = await this.prisma.whatsappSendLog.findFirst({
        where: { sendCode },
        select: { id: true },
      })
      if (existing) {
        await this.prisma.whatsappSendLog.update({
          where: { id: existing.id },
          data,
        })
        return 'updated'
      }
    }

    const newCode =
      sendCode ||
      (await this.numbering.nextCode(NumberingBizKey.whatsappSend, {
        isTaken: async (code) =>
          !!(await this.prisma.whatsappSendLog.findFirst({
            where: { sendCode: code },
            select: { id: true },
          })),
      }))

    await this.prisma.whatsappSendLog.create({
      data: {
        ...data,
        sendCode: newCode,
        createdById: actorId || null,
      },
    })
    return 'created'
  }

  private batchErrorMessage(e: unknown): string {
    if (e instanceof HttpException) {
      const r = e.getResponse()
      if (typeof r === 'string') return r
      if (r && typeof r === 'object' && 'message' in r) {
        const m = (r as { message?: string | string[] }).message
        if (Array.isArray(m)) return m.join('; ')
        if (typeof m === 'string') return m
      }
      return e.message
    }
    if (e instanceof Error) return e.message
    return String(e)
  }

  private logInclude() {
    return {
      customer: {
        select: {
          id: true,
          customerCode: true,
          name: true,
          primaryOccupant: { select: { id: true, name: true } },
        },
      },
      contract: { select: { id: true, contractCode: true } },
      room: { select: { id: true, roomCode: true } },
      invoice: { select: { id: true, invoiceCode: true } },
      receipt: { select: { id: true, receiptCode: true } },
      createdByUser: { select: auditUserSelect },
    } as const
  }

  private toLogDto(row: {
    id: string
    sendCode: string
    buildingId: string | null
    templateId: string | null
    templateCode: string
    categoryCode: string
    sendType: string
    fromNumber: string
    toNumber: string
    content: string
    attachment: string
    customerName: string
    customerId: string | null
    contractId: string | null
    roomId: string | null
    invoiceId: string | null
    receiptId: string | null
    externalId: string
    providerMessageId: string
    sendMode: string
    status: string
    requestJson: string
    responseJson: string
    responseStatus: string
    responseData: string
    createdById: string | null
    createdAt: Date
    updatedAt: Date
    customer?: {
      id: string
      customerCode: string
      name: string
      primaryOccupant?: { id: string; name: string } | null
    } | null
    contract?: { id: string; contractCode: string } | null
    room?: { id: string; roomCode: string } | null
    invoice?: { id: string; invoiceCode: string | null } | null
    receipt?: { id: string; receiptCode: string } | null
    createdByUser?: { id: string; account: string; displayName: string } | null
  }) {
    const contact = row.customer?.primaryOccupant
    return {
      id: row.id,
      sendCode: row.sendCode || row.id,
      buildingId: row.buildingId || '',
      templateId: row.templateId || '',
      templateCode: row.templateCode,
      categoryCode: row.categoryCode,
      sendType: row.sendType,
      /** 发送内容（业务用途：發送收據／提前开票／催缴等） */
      sendContent: sendContentOf(row.categoryCode, row.sendType),
      fromNumber: row.fromNumber,
      toNumber: row.toNumber,
      content: row.content,
      attachment: row.attachment,
      customerName: row.customerName,
      customerId: row.customerId || '',
      customerCode: row.customer?.customerCode || '',
      contactId: contact?.id || '',
      contactName: contact?.name || '',
      contractId: row.contractId || '',
      contractCode: row.contract?.contractCode || '',
      roomId: row.roomId || '',
      roomCode: row.room?.roomCode || '',
      invoiceId: row.invoiceId || '',
      invoiceCode: row.invoice?.invoiceCode || '',
      receiptId: row.receiptId || '',
      receiptCode: row.receipt?.receiptCode || '',
      externalId: row.externalId,
      providerMessageId: row.providerMessageId,
      sendMode: row.sendMode,
      status: row.status,
      requestJson: row.requestJson,
      responseJson: row.responseJson,
      responseStatus: row.responseStatus,
      responseData: row.responseData || row.responseJson,
      createdById: row.createdById || '',
      createdBy: auditActorLabel(row.createdByUser),
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    }
  }
}
