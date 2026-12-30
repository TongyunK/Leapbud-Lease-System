import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DocumentTemplateType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BuildingAccessService } from '../building-access/building-access.service';
import { buildingListInclude, toBuildingDto } from '../common/dto-mappers';
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
  type PaginatedResult,
} from '../common/pagination';
import { stringFieldInOrEmpty } from '../common/column-filter';
import { actorLabelsOrEmpty } from '../common/audit';
import { runBatchRemove } from '../common/batch-delete';
import { rethrowDeleteConstraint } from '../common/delete-blocked';
import { pushImportIssue, type ImportIssue } from '../common/import-result';
import {
  BatchUpdateBuildingsDto,
  BuildingWhatsappCategoryTemplateDto,
  CreateBuildingDto,
  ImportBuildingsDto,
  UpdateBuildingDto,
  UpdateBuildingNotifyConfigDto,
} from './dto/building.dto';

function s(v?: string | null) {
  return (v ?? '').trim();
}

/** 空字符串 → null（清除绑定）；undefined → 不改 */
function optionalTemplateId(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const id = s(v);
  return id || null;
}

function optionalRefId(v: string | null | undefined): string | null | undefined {
  return optionalTemplateId(v);
}

@Injectable()
export class BuildingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BuildingAccessService,
  ) {}

  private async assertTemplateId(
    id: string | null | undefined,
    expectedType: DocumentTemplateType,
  ): Promise<string | null | undefined> {
    const resolved = optionalTemplateId(id as string | null | undefined);
    if (resolved === undefined) return undefined;
    if (resolved === null) return null;
    const row = await this.prisma.documentTemplate.findUnique({ where: { id: resolved } });
    if (!row) throw new BadRequestException(`单据模板不存在：${resolved}`);
    if (row.type !== expectedType) {
      throw new BadRequestException(
        `模板「${row.name}」类型为 ${row.type}，不能用作 ${expectedType}`,
      );
    }
    return resolved;
  }

  /**
   * 校验 WhatsApp 号码 / 模板绑定。
   * - 清空：null
   * - 已绑定停用项：允许保留（currentId 相同）
   * - 新选：仅允许 active
   */
  /** 同步大厦按分类选择的 WhatsApp 发送模板（已绑定停用项可保留） */
  private async syncWhatsappCategoryTemplates(
    buildingId: string,
    items: BuildingWhatsappCategoryTemplateDto[] | undefined,
    tx?: Prisma.TransactionClient,
  ) {
    if (items === undefined) return
    const db = tx || this.prisma
    const normalized = (items || [])
      .map((it) => ({
        categoryId: s(it.categoryId),
        templateId: s(it.templateId || '') || null,
      }))
      .filter((it) => !!it.categoryId)

    const categoryIds = [...new Set(normalized.map((it) => it.categoryId))]
    if (categoryIds.length !== normalized.length) {
      throw new BadRequestException('WhatsApp 模板分类不可重复')
    }

    if (categoryIds.length) {
      const cats = await db.whatsappTemplateCategory.findMany({
        where: { id: { in: categoryIds } },
        select: { id: true },
      })
      if (cats.length !== categoryIds.length) {
        throw new BadRequestException('存在无效的 WhatsApp 模板分类')
      }
    }

    const existingLinks = await db.buildingWhatsappCategoryTemplate.findMany({
      where: { buildingId },
      select: { categoryId: true, templateId: true },
    })
    const currentTemplateIds = new Set(existingLinks.map((l) => l.templateId))

    const withTemplate = normalized.filter((it) => !!it.templateId) as Array<{
      categoryId: string
      templateId: string
    }>
    if (withTemplate.length) {
      const templates = await db.whatsappTemplate.findMany({
        where: { id: { in: withTemplate.map((it) => it.templateId) } },
        select: { id: true, categoryId: true, active: true, name: true },
      })
      const byId = new Map(templates.map((t) => [t.id, t]))
      for (const it of withTemplate) {
        const tpl = byId.get(it.templateId)
        if (!tpl) throw new BadRequestException(`发送模板不存在：${it.templateId}`)
        if (tpl.categoryId !== it.categoryId) {
          throw new BadRequestException(
            `模板「${tpl.name}」不属于所选分类，请重新选择`,
          )
        }
        const keepCurrent = currentTemplateIds.has(it.templateId)
        if (!tpl.active && !keepCurrent) {
          throw new BadRequestException(`模板「${tpl.name}」已停用，请另选`)
        }
      }
    }

    await db.buildingWhatsappCategoryTemplate.deleteMany({ where: { buildingId } })
    if (withTemplate.length) {
      await db.buildingWhatsappCategoryTemplate.createMany({
        data: withTemplate.map((it) => ({
          buildingId,
          categoryId: it.categoryId,
          templateId: it.templateId,
        })),
      })
    }
  }

  private async assertWhatsappBusinessNumberId(
    id: string | null | undefined,
    currentId?: string | null,
  ): Promise<string | null | undefined> {
    const resolved = optionalRefId(id);
    if (resolved === undefined) return undefined;
    if (resolved === null) return null;
    const row = await this.prisma.whatsappBusinessNumber.findUnique({ where: { id: resolved } });
    if (!row) throw new BadRequestException(`WhatsApp 商業號碼不存在：${resolved}`);
    if (!row.active && resolved !== currentId) {
      throw new BadRequestException(`WhatsApp 商業號碼「${row.label}」已停用，不可新選`);
    }
    return resolved;
  }

  async findAll(params: {
    keyword?: string;
    activeOnly?: boolean;
    names?: string[];
    managers?: string[];
    active?: string[];
    whatsappAutoSendEnabled?: string[];
    createdBys?: string[];
    updatedBys?: string[];
    createdAtEmpty?: boolean;
    updatedAtEmpty?: boolean;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    createdAtFrom?: string;
    createdAtTo?: string;
    updatedAtFrom?: string;
    updatedAtTo?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<ReturnType<typeof toBuildingDto>>> {
    const page = parsePage(params.page);
    const pageSize = parsePageSize(params.pageSize);
    const where = this.buildListWhere(params);
    await this.access.constrainAssignedBuildings(where);
    const { skip, take } = paginateArgs(page, pageSize);

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.building.count({ where }),
      this.prisma.building.findMany({
        where,
        include: buildingListInclude,
        orderBy: this.buildListOrderBy(params.sortBy, params.sortDir),
        ...(skip !== undefined ? { skip, take } : {}),
      }),
    ]);

    return {
      items: rows.map(toBuildingDto),
      total,
      page: pageSize == null ? 1 : page,
      pageSize: pageSize == null ? total : pageSize,
    };
  }

  private buildListWhere(params: {
    keyword?: string;
    activeOnly?: boolean;
    names?: string[];
    managers?: string[];
    active?: string[];
    whatsappAutoSendEnabled?: string[];
    createdBys?: string[];
    updatedBys?: string[];
    createdAtEmpty?: boolean;
    updatedAtEmpty?: boolean;
    createdAtFrom?: string;
    createdAtTo?: string;
    updatedAtFrom?: string;
    updatedAtTo?: string;
  }): Prisma.BuildingWhereInput {
    const where: Prisma.BuildingWhereInput = {};
    const and: Prisma.BuildingWhereInput[] = [];

    const activeVals = (params.active || [])
      .map((v) => s(v).toLowerCase())
      .filter((v) => v === 'true' || v === 'false');
    if (activeVals.length === 1) {
      where.active = activeVals[0] === 'true';
    } else if (!activeVals.length && params.activeOnly) {
      where.active = true;
    }

    const waVals = (params.whatsappAutoSendEnabled || [])
      .map((v) => s(v).toLowerCase())
      .filter((v) => v === 'true' || v === 'false');
    if (waVals.length === 1) {
      where.whatsappAutoSendEnabled = waVals[0] === 'true';
    }

    const nameClause = stringFieldInOrEmpty('name', params.names);
    if (nameClause) and.push(nameClause as Prisma.BuildingWhereInput);
    const managerClause = stringFieldInOrEmpty('manager', params.managers);
    if (managerClause) and.push(managerClause as Prisma.BuildingWhereInput);

    const createdByClause = actorLabelsOrEmpty('createdBy', params.createdBys);
    if (createdByClause) and.push(createdByClause as Prisma.BuildingWhereInput);
    const updatedByClause = actorLabelsOrEmpty('updatedBy', params.updatedBys);
    if (updatedByClause) and.push(updatedByClause as Prisma.BuildingWhereInput);

    const keyword = params.keyword?.trim();
    if (keyword) {
      and.push({
        OR: [
          { name: { contains: keyword, mode: 'insensitive' } },
          { address: { contains: keyword, mode: 'insensitive' } },
          { addressEn: { contains: keyword, mode: 'insensitive' } },
          { manager: { contains: keyword, mode: 'insensitive' } },
          { email: { contains: keyword, mode: 'insensitive' } },
          { managerPhone: { contains: keyword, mode: 'insensitive' } },
        ],
      });
    }

    if (params.createdAtEmpty) {
      and.push({ id: '__no_match__' });
    } else {
      const createdAt = dateRangeFilter(params.createdAtFrom, params.createdAtTo, true);
      if (createdAt) where.createdAt = createdAt;
    }
    if (params.updatedAtEmpty) {
      and.push({ id: '__no_match__' });
    } else {
      const updatedAt = dateRangeFilter(params.updatedAtFrom, params.updatedAtTo, true);
      if (updatedAt) where.updatedAt = updatedAt;
    }

    if (and.length) where.AND = and;
    return where;
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.BuildingOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'asc';
    const key = s(sortBy);
    if (key === 'name') return [{ name: dir }];
    if (key === 'manager') return [{ manager: dir }, { name: 'asc' }];
    if (key === 'roomCount') return [{ rooms: { _count: dir } }, { name: 'asc' }];
    if (key === 'createdAt') return [{ createdAt: dir }];
    if (key === 'updatedAt') return [{ updatedAt: dir }];
    if (key === 'createdBy') {
      return [
        { createdByUser: { displayName: dir } },
        { createdByUser: { account: dir } },
        { name: 'asc' },
      ];
    }
    if (key === 'updatedBy') {
      return [
        { updatedByUser: { displayName: dir } },
        { updatedByUser: { account: dir } },
        { name: 'asc' },
      ];
    }
    if (key === 'active') return [{ active: dir }, { name: 'asc' }];
    if (key === 'whatsappAutoSendEnabled') {
      return [{ whatsappAutoSendEnabled: dir }, { name: 'asc' }];
    }
    return [{ name: 'asc' }];
  }

  async findOne(id: string) {
    const row = await this.prisma.building.findUnique({
      where: { id },
      include: buildingListInclude,
    });
    if (!row) throw new NotFoundException(`Building ${id} not found`);
    await this.access.assertBuildingId(row.id);
    return toBuildingDto(row);
  }

  async create(dto: CreateBuildingDto, actor = '') {
    const name = s(dto.name);
    if (!name) throw new BadRequestException('name is required');
    const actorId = actor || null;
    // 列印／WhatsApp 仅经 updateNotifyConfig 写入；此处落安全默认值
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.building.create({
        data: {
          name,
          address: s(dto.address),
          addressEn: s(dto.addressEn),
          manager: s(dto.manager),
          managerPhone: s(dto.managerPhone),
          email: s(dto.email),
          workingHours: s(dto.workingHours),
          fpsId: s(dto.fpsId) || null,
          bankAccountHolder: s(dto.bankAccountHolder) || null,
          bankAccount: s(dto.bankAccount) || null,
          chequePaymentBy: s(dto.chequePaymentBy) || null,
          paymentAdvice: s(dto.paymentAdvice) || null,
          agreementTemplateId: null,
          invoiceTemplateId: null,
          receiptTemplateId: null,
          whatsappBusinessNumberId: null,
          whatsappAutoSendEnabled: false,
          whatsappReceiptConfirmEnabled: true,
          whatsappMonthlyInvoiceEnabled: true,
          whatsappPaymentReminderEnabled: true,
          whatsappLateFeeEnabled: false,
          active: dto.active !== undefined ? !!dto.active : true,
          createdById: actorId,
          updatedById: actorId,
        },
      })
      return tx.building.findUniqueOrThrow({
        where: { id: created.id },
        include: buildingListInclude,
      })
    })
    return toBuildingDto(row);
  }

  async update(id: string, dto: UpdateBuildingDto, actor = '') {
    const existing = await this.prisma.building.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Building ${id} not found`);
    // 通知配置字段一律忽略（防绕过专页）；仅更新基本／财务
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.building.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? s(dto.name) : undefined,
          address: dto.address !== undefined ? s(dto.address) : undefined,
          addressEn: dto.addressEn !== undefined ? s(dto.addressEn) : undefined,
          manager: dto.manager !== undefined ? s(dto.manager) : undefined,
          managerPhone: dto.managerPhone !== undefined ? s(dto.managerPhone) : undefined,
          email: dto.email !== undefined ? s(dto.email) : undefined,
          workingHours: dto.workingHours !== undefined ? s(dto.workingHours) : undefined,
          fpsId: dto.fpsId !== undefined ? s(dto.fpsId) || null : undefined,
          bankAccountHolder:
            dto.bankAccountHolder !== undefined ? s(dto.bankAccountHolder) || null : undefined,
          bankAccount: dto.bankAccount !== undefined ? s(dto.bankAccount) || null : undefined,
          chequePaymentBy:
            dto.chequePaymentBy !== undefined ? s(dto.chequePaymentBy) || null : undefined,
          paymentAdvice: dto.paymentAdvice !== undefined ? s(dto.paymentAdvice) || null : undefined,
          active: dto.active,
          ...(actor ? { updatedById: actor } : {}),
        },
      })
      return tx.building.findUniqueOrThrow({
        where: { id },
        include: buildingListInclude,
      })
    })
    return toBuildingDto(row);
  }

  /** 列印模板 + WhatsApp 发送配置（buildings:otherSettings） */
  async updateNotifyConfig(id: string, dto: UpdateBuildingNotifyConfigDto, actor = '') {
    const existing = await this.prisma.building.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(`Building ${id} not found`)
    await this.access.assertBuildingId(id)

    const agreementTemplateId = await this.assertTemplateId(
      dto.agreementTemplateId,
      DocumentTemplateType.agreement,
    )
    const invoiceTemplateId = await this.assertTemplateId(
      dto.invoiceTemplateId,
      DocumentTemplateType.invoice,
    )
    const receiptTemplateId = await this.assertTemplateId(
      dto.receiptTemplateId,
      DocumentTemplateType.receipt,
    )
    const whatsappBusinessNumberId = await this.assertWhatsappBusinessNumberId(
      dto.whatsappBusinessNumberId,
      existing.whatsappBusinessNumberId,
    )

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.building.update({
        where: { id },
        data: {
          ...(agreementTemplateId !== undefined ? { agreementTemplateId } : {}),
          ...(invoiceTemplateId !== undefined ? { invoiceTemplateId } : {}),
          ...(receiptTemplateId !== undefined ? { receiptTemplateId } : {}),
          ...(whatsappBusinessNumberId !== undefined ? { whatsappBusinessNumberId } : {}),
          whatsappAutoSendEnabled:
            dto.whatsappAutoSendEnabled !== undefined ? !!dto.whatsappAutoSendEnabled : undefined,
          whatsappReceiptConfirmEnabled:
            dto.whatsappReceiptConfirmEnabled !== undefined
              ? !!dto.whatsappReceiptConfirmEnabled
              : undefined,
          whatsappMonthlyInvoiceEnabled:
            dto.whatsappMonthlyInvoiceEnabled !== undefined
              ? !!dto.whatsappMonthlyInvoiceEnabled
              : undefined,
          whatsappPaymentReminderEnabled:
            dto.whatsappPaymentReminderEnabled !== undefined
              ? !!dto.whatsappPaymentReminderEnabled
              : undefined,
          whatsappLateFeeEnabled:
            dto.whatsappLateFeeEnabled !== undefined ? !!dto.whatsappLateFeeEnabled : undefined,
          ...(actor ? { updatedById: actor } : {}),
        },
      })
      await this.syncWhatsappCategoryTemplates(id, dto.whatsappCategoryTemplates, tx)
      return tx.building.findUniqueOrThrow({
        where: { id },
        include: buildingListInclude,
      })
    })
    return toBuildingDto(row)
  }

  /** 按大厦名称 upsert（名称匹配大小写不敏感）；仅按本批名称加载已有行 */
  async importBatch(dto: ImportBuildingsDto, actor = '') {
    const items = dto.items || [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const issues: ImportIssue[] = [];

    const names = [...new Set(items.map((it) => s(it.name)).filter(Boolean))];
    const existing = names.length
      ? await this.prisma.building.findMany({
          where: {
            OR: names.map((name) => ({
              name: { equals: name, mode: 'insensitive' as const },
            })),
          },
          select: { id: true, name: true },
        })
      : [];
    const byName = new Map(existing.map((b) => [b.name.trim().toLowerCase(), b]));

    for (const item of items) {
      const name = s(item.name);
      const keys = { 大廈名稱: name };

      if (!name) {
        skipped += 1;
        pushImportIssue(issues, 'skipped', '缺少大廈名稱', keys);
        continue;
      }
      try {
        const hit = byName.get(name.toLowerCase());
        if (hit) {
          await this.update(hit.id, item, actor);
          updated += 1;
        } else {
          const row = await this.create(item, actor);
          byName.set(name.toLowerCase(), { id: row.id, name });
          created += 1;
        }
      } catch (e) {
        failed += 1;
        const msg = e instanceof Error ? e.message : '建立或更新大廈失敗';
        pushImportIssue(issues, 'failed', msg, keys);
      }
    }

    return { created, updated, skipped, failed, issues };
  }

  async remove(id: string) {
    const existing = await this.prisma.building.findUnique({
      where: { id },
      include: { _count: { select: { rooms: true } } },
    });
    if (!existing) throw new NotFoundException(`Building ${id} not found`);
    if (existing._count.rooms > 0) {
      throw new ConflictException(`大廈「${existing.name}」下仍有房間，無法刪除`);
    }
    try {
      await this.prisma.building.delete({ where: { id } });
    } catch (e) {
      rethrowDeleteConstraint(
        e,
        `大廈「${existing.name}」仍有關聯資料，無法刪除`,
      );
    }
    return { success: true };
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id));
  }

  /** 批量修改大厦字段（仅 SuperAdmin 入口调用；仅提交字段会更新） */
  async batchUpdate(dto: BatchUpdateBuildingsDto, actor = '') {
    const ids = [...new Set((dto.ids || []).map((id) => s(id)).filter(Boolean))];
    if (!ids.length) {
      throw new BadRequestException('请至少选择一个大厦');
    }

    const data: Prisma.BuildingUncheckedUpdateManyInput = {};
    if (dto.name !== undefined) data.name = s(dto.name);
    if (dto.address !== undefined) data.address = s(dto.address);
    if (dto.addressEn !== undefined) data.addressEn = s(dto.addressEn);
    if (dto.manager !== undefined) data.manager = s(dto.manager);
    if (dto.managerPhone !== undefined) data.managerPhone = s(dto.managerPhone);
    if (dto.email !== undefined) data.email = s(dto.email);
    if (dto.workingHours !== undefined) data.workingHours = s(dto.workingHours);
    if (dto.fpsId !== undefined) data.fpsId = s(dto.fpsId) || null;
    if (dto.bankAccountHolder !== undefined) {
      data.bankAccountHolder = s(dto.bankAccountHolder) || null;
    }
    if (dto.bankAccount !== undefined) data.bankAccount = s(dto.bankAccount) || null;
    if (dto.chequePaymentBy !== undefined) {
      data.chequePaymentBy = s(dto.chequePaymentBy) || null;
    }
    if (dto.paymentAdvice !== undefined) data.paymentAdvice = s(dto.paymentAdvice) || null;
    if (dto.active !== undefined) data.active = dto.active === true;

    const businessKeys = Object.keys(data);
    if (!businessKeys.length) {
      throw new BadRequestException('请至少指定一个要修改的字段');
    }
    if (actor) data.updatedById = actor;

    const where: Prisma.BuildingWhereInput = { id: { in: ids } };
    await this.access.constrainAssignedBuildings(where);

    const result = await this.prisma.building.updateMany({ where, data });
    return { updated: result.count, requested: ids.length };
  }
}
