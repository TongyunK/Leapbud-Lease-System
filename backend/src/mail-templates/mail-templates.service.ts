import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import {
  CreateMailTemplateDto,
  ReorderMailTemplatesDto,
  UpdateMailTemplateDto,
} from './dto/mail-template.dto'
import { mailTemplateAuditInclude, toMailTemplateDto } from './mail-template.mapper'
import { runBatchRemove } from '../common/batch-delete'
import { listMailFields } from '../mail/mail-field-catalog'
import {
  renderMailTemplate,
  type MailTemplateVars,
} from '../mail/mail-template-render'
import type { MailTemplateFieldDomain } from '../mail/mail-template.codes'
import {
  invoiceRentMailContent,
  normalizeMailLocale,
  overdueHandlingFeeMailContent,
  passwordResetMailContent,
  paymentReminderMailContent,
  receiptConfirmMailContent,
  type MailLocale,
} from '../mail/mail.i18n'
import {
  MAIL_TEMPLATE_MONTHLY_INVOICE,
  MAIL_TEMPLATE_OVERDUE_HANDLING_FEE,
  MAIL_TEMPLATE_PASSWORD_RESET,
  MAIL_TEMPLATE_PAYMENT_REMINDER,
  MAIL_TEMPLATE_RECEIPT_CONFIRM,
} from '../mail/mail-template.codes'
import {
  MAIL_LANGUAGE_ZH_HK,
  buildMailTemplateName,
  normalizeMailLanguageCode,
  parseMailLanguageCodeStrict,
  stripMailTemplateNameSuffix,
  type MailLanguageCode,
} from '../mail/mail-language'

function s(v?: string | null) {
  return (v ?? '').trim()
}

function normalizeFieldDomain(raw?: string | null): MailTemplateFieldDomain {
  const v = s(raw)
  if (v === 'invoice' || v === 'receipt' || v === 'system' || v === 'reminder') return v
  return 'system'
}

function requireMailLanguageCode(raw?: string | null): MailLanguageCode {
  const strict = parseMailLanguageCodeStrict(raw)
  if (strict) return strict
  if (!s(raw)) return MAIL_LANGUAGE_ZH_HK
  throw new BadRequestException('模板語言僅支援 zh_HK／en_US')
}

@Injectable()
export class MailTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(params?: { activeOnly?: boolean; fieldDomain?: string; languageCode?: string }) {
    const where: Prisma.MailTemplateWhereInput = {}
    if (params?.activeOnly) where.active = true
    const domain = s(params?.fieldDomain)
    if (domain) where.fieldDomain = domain
    const lang = s(params?.languageCode)
    if (lang) where.languageCode = requireMailLanguageCode(lang)

    const rows = await this.prisma.mailTemplate.findMany({
      where,
      include: mailTemplateAuditInclude,
      orderBy: [{ sortOrder: 'asc' }, { languageCode: 'asc' }, { name: 'asc' }],
    })
    return rows.map(toMailTemplateDto)
  }

  async findOne(id: string) {
    const row = await this.prisma.mailTemplate.findUnique({
      where: { id },
      include: mailTemplateAuditInclude,
    })
    if (!row) throw new NotFoundException(`Mail template ${id} not found`)
    return toMailTemplateDto(row)
  }

  fieldCatalog(domain?: string | null) {
    const d = s(domain)
    if (d === 'system' || d === 'invoice' || d === 'receipt' || d === 'reminder') {
      return listMailFields(d)
    }
    return listMailFields(null)
  }

  async create(dto: CreateMailTemplateDto, actor = '') {
    const name = s(dto.name)
    const languageCode = requireMailLanguageCode(dto.languageCode)
    const code = buildMailTemplateName(s(dto.code), languageCode)
    if (!code) throw new BadRequestException('請填寫模板編碼')
    if (!name) throw new BadRequestException('請填寫模板名稱')
    const actorId = actor || null
    try {
      const row = await this.prisma.mailTemplate.create({
        data: {
          code,
          languageCode,
          name,
          subject: s(dto.subject),
          bodyText: String(dto.bodyText ?? ''),
          fieldDomain: normalizeFieldDomain(dto.fieldDomain),
          system: false,
          remark: s(dto.remark),
          sortOrder: dto.sortOrder ?? 0,
          active: dto.active ?? true,
          createdById: actorId,
          updatedById: actorId,
        },
        include: mailTemplateAuditInclude,
      })
      return toMailTemplateDto(row)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('模板編碼或模板名稱已存在')
      }
      throw e
    }
  }

  async update(id: string, dto: UpdateMailTemplateDto, actor = '') {
    const existing = await this.prisma.mailTemplate.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Mail template ${id} not found`)

    // 使用 UncheckedUpdateInput，才能直接写 updatedById（UpdateInput 只认关系 connect）
    const data: Prisma.MailTemplateUncheckedUpdateInput = {
      ...(actor ? { updatedById: actor } : {}),
    }
    if (dto.name !== undefined) {
      const name = s(dto.name)
      if (!name) throw new BadRequestException('模板名稱不可為空')
      data.name = name
    }
    if (dto.subject !== undefined) data.subject = s(dto.subject)
    if (dto.bodyText !== undefined) data.bodyText = String(dto.bodyText ?? '')
    if (dto.fieldDomain !== undefined) data.fieldDomain = normalizeFieldDomain(dto.fieldDomain)
    if (dto.remark !== undefined) data.remark = s(dto.remark)
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder
    if (dto.active !== undefined) data.active = !!dto.active

    if (existing.system && (dto.code !== undefined || dto.languageCode !== undefined)) {
      throw new BadRequestException('系統預置模板不可修改模板編碼或語言')
    }

    const nextLang =
      dto.languageCode !== undefined
        ? requireMailLanguageCode(dto.languageCode)
        : normalizeMailLanguageCode(existing.languageCode)
    if (dto.languageCode !== undefined) data.languageCode = nextLang

    if (dto.code !== undefined || dto.languageCode !== undefined) {
      const rawName = dto.code !== undefined ? s(dto.code) : existing.code
      const code = buildMailTemplateName(rawName, nextLang)
      if (!code) throw new BadRequestException('模板編碼不可為空')
      data.code = code
    }

    try {
      const row = await this.prisma.mailTemplate.update({
        where: { id },
        data,
        include: mailTemplateAuditInclude,
      })
      return toMailTemplateDto(row)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('模板編碼或模板名稱已存在')
      }
      throw e
    }
  }

  async reorder(dto: ReorderMailTemplatesDto, actor = '') {
    const items = Array.isArray(dto.items) ? dto.items : []
    if (!items.length) return { success: true }
    const actorId = actor || null
    await this.prisma.$transaction(
      items.map((it) =>
        this.prisma.mailTemplate.update({
          where: { id: String(it.id) },
          data: { sortOrder: Number(it.sortOrder) || 0, updatedById: actorId },
        }),
      ),
    )
    return { success: true }
  }

  async remove(id: string) {
    const existing = await this.prisma.mailTemplate.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Mail template ${id} not found`)
    if (existing.system) {
      throw new BadRequestException('系統預置模板不可刪除')
    }
    await this.prisma.mailTemplate.delete({ where: { id } })
    return { success: true }
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, async (id) => {
      const existing = await this.prisma.mailTemplate.findUnique({ where: { id } })
      if (!existing) throw new NotFoundException(`Mail template ${id} not found`)
      if (existing.system) throw new BadRequestException('系統預置模板不可刪除')
      await this.prisma.mailTemplate.delete({ where: { id } })
    })
  }

  /**
   * 按场景基名＋系统语言拼模板名称（如 monthly_invoice_zh）取启用模板并渲染。
   * 优先匹配语言 → 回退 _zh → 同基名任一启用 → 内置文案。
   */
  async resolveRendered(
    code: string,
    vars: MailTemplateVars,
    opts?: { locale?: string | null; languageCode?: string | null },
  ): Promise<{
    subject: string
    text: string
    templateCode: string
    languageCode: MailLanguageCode
    fromDb: boolean
  }> {
    const scene = stripMailTemplateNameSuffix(s(code))
    const languageCode = normalizeMailLanguageCode(opts?.languageCode || opts?.locale)
    const primaryName = buildMailTemplateName(scene, languageCode)
    const zhName = buildMailTemplateName(scene, MAIL_LANGUAGE_ZH_HK)
    const select = { code: true, languageCode: true, subject: true, bodyText: true } as const

    const pick =
      (primaryName
        ? await this.prisma.mailTemplate.findFirst({
            where: { code: primaryName, active: true },
            select,
          })
        : null) ||
      (zhName && zhName !== primaryName
        ? await this.prisma.mailTemplate.findFirst({
            where: { code: zhName, active: true },
            select,
          })
        : null) ||
      (scene
        ? await this.prisma.mailTemplate.findFirst({
            where: {
              active: true,
              OR: [
                { code: { startsWith: `${scene}_` } },
                { code: scene },
              ],
            },
            select,
            orderBy: [{ languageCode: 'asc' }],
          })
        : null)

    if (pick && (pick.subject || pick.bodyText)) {
      const rendered = renderMailTemplate(pick.subject, pick.bodyText, vars)
      return {
        ...rendered,
        templateCode: pick.code,
        languageCode: normalizeMailLanguageCode(pick.languageCode),
        fromDb: true,
      }
    }
    const fallback = this.fallbackContent(scene, vars, opts?.locale || languageCode)
    return {
      ...fallback,
      templateCode: primaryName || scene,
      languageCode,
      fromDb: false,
    }
  }

  private fallbackContent(
    code: string,
    vars: MailTemplateVars,
    localeRaw?: string | null,
  ): { subject: string; text: string } {
    const scene = stripMailTemplateNameSuffix(code)
    const locale: MailLocale = normalizeMailLocale(localeRaw)
    if (scene === MAIL_TEMPLATE_PASSWORD_RESET) {
      return passwordResetMailContent(locale, {
        code: String(vars.code || ''),
        accountLabel: String(vars.accountLabel || ''),
      })
    }
    if (scene === MAIL_TEMPLATE_RECEIPT_CONFIRM) {
      return receiptConfirmMailContent(locale, {
        name: String(vars.customerName || vars.name || ''),
        date: String(vars.paymentDate || vars.date || ''),
        receiptnum: String(vars.receiptCode || vars.receiptnum || ''),
      })
    }
    if (scene === MAIL_TEMPLATE_MONTHLY_INVOICE) {
      return invoiceRentMailContent(locale, {
        name: String(vars.customerName || vars.name || ''),
        room: String(vars.roomCode || vars.room || ''),
        limitdate: String(vars.paymentDueDate || vars.limitdate || ''),
        invoiceCode: String(vars.invoiceCode || ''),
      })
    }
    if (scene === MAIL_TEMPLATE_PAYMENT_REMINDER) {
      return paymentReminderMailContent(locale, {
        name: String(vars.customerName || vars.name || ''),
        room: String(vars.roomCode || vars.room || ''),
        daynum: String(vars.daynum || ''),
        lateFeeBaseAmount: String(vars.lateFeeBaseAmount || ''),
        invoiceCode: String(vars.invoiceCode || ''),
      })
    }
    if (scene === MAIL_TEMPLATE_OVERDUE_HANDLING_FEE) {
      return overdueHandlingFeeMailContent(locale, {
        name: String(vars.customerName || vars.name || ''),
        room: String(vars.roomCode || vars.room || ''),
        daysLate: String(vars.daysLate || vars.daynum || ''),
        lateFeeAmount: String(vars.lateFeeAmount || vars.handing_fee || ''),
        lateFeeBaseAmount: String(vars.lateFeeBaseAmount || ''),
        invoiceCode: String(vars.invoiceCode || ''),
      })
    }
    return {
      subject: String(vars.subject || '—'),
      text: '',
    }
  }
}
