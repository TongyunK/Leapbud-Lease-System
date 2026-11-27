import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import {
  CreateWhatsappTemplateDto,
  ReorderWhatsappTemplatesDto,
  UpdateWhatsappTemplateDto,
} from './dto/whatsapp-template.dto'
import {
  sanitizeWhatsappDiagramKey,
  toWhatsappTemplateDto,
  whatsappTemplateAuditInclude,
} from './whatsapp-template.mapper'
import { runBatchRemove } from '../common/batch-delete'
import {
  normalizeWhatsappLanguageCode,
  parseWhatsappParamRecipe,
} from '../whatsapp-send/whatsapp-param-recipe'

function s(v?: string | null) {
  return (v ?? '').trim()
}

@Injectable()
export class WhatsappTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(params: { activeOnly?: boolean; categoryId?: string; categoryCode?: string }) {
    const where: Prisma.WhatsappTemplateWhereInput = {}
    if (params.activeOnly) where.active = true
    if (params.categoryId) where.categoryId = params.categoryId
    if (params.categoryCode) {
      where.category = { code: String(params.categoryCode).trim() }
    }

    const rows = await this.prisma.whatsappTemplate.findMany({
      where,
      include: whatsappTemplateAuditInclude,
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    })
    return rows.map(toWhatsappTemplateDto)
  }

  async findOne(id: string) {
    const row = await this.prisma.whatsappTemplate.findUnique({
      where: { id },
      include: whatsappTemplateAuditInclude,
    })
    if (!row) throw new NotFoundException(`WhatsApp template ${id} not found`)
    return toWhatsappTemplateDto(row)
  }

  private async assertCategory(categoryId: string) {
    const category = await this.prisma.whatsappTemplateCategory.findUnique({
      where: { id: categoryId },
      select: {
        id: true,
        label: true,
        active: true,
        languageCode: true,
        paramRecipe: true,
      },
    })
    if (!category) throw new BadRequestException(`模板分類不存在：${categoryId}`)
    return category
  }

  /** 兼容列：从分类复制语言／配方；投递固定 direct */
  private legacyFieldsFromCategory(category: {
    languageCode: string
    paramRecipe: unknown
  }) {
    return {
      languageCode: normalizeWhatsappLanguageCode(category.languageCode),
      sendMode: 'direct' as const,
      paramRecipe: parseWhatsappParamRecipe(category.paramRecipe),
    }
  }

  async create(dto: CreateWhatsappTemplateDto, actor = '') {
    const label = s(dto.label)
    const templateName = s(dto.templateName)
    const categoryId = s(dto.categoryId)
    if (!categoryId) throw new BadRequestException('Category is required')
    if (!label) throw new BadRequestException('Label is required')
    if (!templateName) throw new BadRequestException('Template name is required')
    const category = await this.assertCategory(categoryId)
    const legacy = this.legacyFieldsFromCategory(category)
    const actorId = actor || null

    try {
      const row = await this.prisma.whatsappTemplate.create({
        data: {
          categoryId,
          label,
          templateName,
          languageCode: legacy.languageCode,
          sendMode: legacy.sendMode,
          paramRecipe: legacy.paramRecipe,
          remark: s(dto.remark),
          diagramKey: sanitizeWhatsappDiagramKey(dto.diagramKey),
          sortOrder: dto.sortOrder ?? 0,
          active: dto.active ?? true,
          createdById: actorId,
          updatedById: actorId,
        },
        include: whatsappTemplateAuditInclude,
      })
      return toWhatsappTemplateDto(row)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('WhatsApp 模板顯示名或模板名稱已存在')
      }
      throw e
    }
  }

  async update(id: string, dto: UpdateWhatsappTemplateDto, actor = '') {
    const existing = await this.prisma.whatsappTemplate.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`WhatsApp template ${id} not found`)

    const nextCategoryId =
      dto.categoryId !== undefined ? s(dto.categoryId) : existing.categoryId
    if (!nextCategoryId) throw new BadRequestException('Category is required')

    const category =
      dto.categoryId !== undefined ? await this.assertCategory(nextCategoryId) : null
    const legacy = category ? this.legacyFieldsFromCategory(category) : null

    try {
      const row = await this.prisma.whatsappTemplate.update({
        where: { id },
        data: {
          categoryId: dto.categoryId !== undefined ? nextCategoryId : undefined,
          label: dto.label !== undefined ? s(dto.label) : undefined,
          templateName: dto.templateName !== undefined ? s(dto.templateName) : undefined,
          ...(legacy
            ? {
                languageCode: legacy.languageCode,
                sendMode: legacy.sendMode,
                paramRecipe: legacy.paramRecipe,
              }
            : {}),
          remark: dto.remark !== undefined ? s(dto.remark) : undefined,
          diagramKey:
            dto.diagramKey !== undefined
              ? sanitizeWhatsappDiagramKey(dto.diagramKey)
              : undefined,
          sortOrder: dto.sortOrder,
          active: dto.active,
          ...(actor ? { updatedById: actor } : {}),
        },
        include: whatsappTemplateAuditInclude,
      })
      return toWhatsappTemplateDto(row)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('WhatsApp 模板顯示名或模板名稱已存在')
      }
      throw e
    }
  }

  async remove(id: string) {
    const existing = await this.prisma.whatsappTemplate.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`WhatsApp template ${id} not found`)
    const used = await this.prisma.buildingWhatsappCategoryTemplate.count({
      where: { templateId: id },
    })
    if (used > 0) {
      throw new BadRequestException(`該模板已被 ${used} 座大廈選用，請先在大廈中改選其它模板`)
    }
    await this.prisma.whatsappTemplate.delete({ where: { id } })
    return { success: true }
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id))
  }

  /** 批量更新 sortOrder（拖拽排序） */
  async reorder(dto: ReorderWhatsappTemplatesDto, actor = '') {
    const items = dto.items || []
    if (!items.length) return { success: true }

    const ids = items.map((i) => i.id)
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Duplicate WhatsApp template ids in reorder payload')
    }

    const rows = await this.prisma.whatsappTemplate.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    })
    if (rows.length !== ids.length) {
      throw new BadRequestException('One or more WhatsApp template ids are invalid')
    }

    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.whatsappTemplate.update({
          where: { id: item.id },
          data: {
            sortOrder: item.sortOrder,
            ...(actor ? { updatedById: actor } : {}),
          },
        }),
      ),
    )
    return { success: true }
  }
}
