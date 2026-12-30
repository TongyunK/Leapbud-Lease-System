import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NumberingBizKey, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BuildingAccessService } from '../building-access/building-access.service';
import { NumberingRulesService } from '../numbering-rules/numbering-rules.service';
import {
  BatchUpdateCustomersDto,
  CreateCustomerDto,
  ImportCustomersDto,
  NestedOccupantDto,
  UpdateCustomerDto,
} from './dto/customer.dto';
import {
  customerInclude,
  customerListInclude,
  toCustomerDto,
  type CustomerLeaseSummaryDto,
} from './customer.mapper';
import { actorLabelsOrEmpty } from '../common/audit';
import {
  dateRangeFilter,
  paginateArgs,
  parsePage,
  parsePageSize,
  parseSortDir,
} from '../common/pagination';
import {
  relatedStringInOrEmpty,
  splitEmptyFilter,
  stringFieldInOrEmpty,
} from '../common/column-filter';
import { runBatchRemove } from '../common/batch-delete';
import {
  blockedDeleteMessage,
  countDeleteBlockParts,
  rethrowDeleteConstraint,
} from '../common/delete-blocked';
import { pushImportIssue, type ImportIssue } from '../common/import-result';
import {
  ensureOpenAffiliation,
  rebindOccupantAffiliation,
} from '../common/occupant-customer-affiliation';
import { OCCUPYING_CONTRACT_STATUSES } from '../common/room-lease';
import { syncCustomerStatusesFromLatestContracts } from '../common/customer-contract-status';
import {
  defaultOccupantNotifyChannelsForOpen,
  filterNotifyChannelsAgainstOpen,
  parseOccupantNotifyChannels,
  serializeOccupantNotifyChannels,
  type OccupantNotifyChannel,
} from '../common/notify-channels';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import { normalizeWhatsappPhone } from '../common/whatsapp-phone';

function s(v?: string | null) {
  return (v ?? '').trim();
}

/** 大厦列筛「(空)」：客户未关联大厦；不能写成 building.name 为空，否则匹配不到无大厦客户 */
function customerBuildingNameWhere(
  raw?: string[] | null,
): Prisma.CustomerWhereInput | null {
  const { values, includeEmpty } = splitEmptyFilter(raw);
  if (!values.length && !includeEmpty) return null;
  const or: Prisma.CustomerWhereInput[] = [];
  if (values.length === 1) or.push({ building: { name: values[0] } });
  else if (values.length > 1) or.push({ building: { name: { in: values } } });
  if (includeEmpty) {
    or.push({ OR: [{ buildingId: null }, { buildingId: '' }] });
  }
  return or.length === 1 ? or[0]! : { OR: or };
}

function customerImportFailReason(e: unknown): string {
  const msg = e instanceof Error ? e.message : '建立或更新客戶失敗';
  if (msg.includes('accountManagerId is required')) return '缺少客戶經理';
  if (msg.includes('buildingId is required')) return '缺少所屬大廈';
  if (msg.startsWith('User ') && msg.endsWith(' not found')) return '找不到對應的客戶經理用戶';
  if (msg.startsWith('Building ') && msg.endsWith(' not found')) return '找不到對應的所屬大廈';
  return msg;
}

type OccupantContact = {
  name: string;
  whatsapp: string;
  mobilePhone: string;
  contactPhone: string;
  email: string;
  fax: string;
  address: string;
  notifyChannels: OccupantNotifyChannel[];
  idCardNo: string;
  idCardImage: string;
  addressProofCopy: string;
  remark: string;
};

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numberingRules: NumberingRulesService,
    private readonly access: BuildingAccessService,
    private readonly systemSettings: SystemSettingsService,
  ) {}

  /** 关联计数与当前顶栏大厦视图对齐，避免列表数字点开后抽屉为空 */
  private async scopedCustomerInclude() {
    const [viewIds, activeIds] = await Promise.all([
      this.access.viewIds(),
      this.access.accessibleActiveIds(),
    ]);
    return customerInclude(viewIds, activeIds);
  }

  private async scopedCustomerListInclude() {
    const [viewIds, activeIds] = await Promise.all([
      this.access.viewIds(),
      this.access.accessibleActiveIds(),
    ]);
    return customerListInclude(viewIds, activeIds);
  }

  private async normalizeOccupantNotifyChannels(
    requested: OccupantNotifyChannel[],
  ): Promise<OccupantNotifyChannel[]> {
    const open = await this.systemSettings.getOpenNotifyChannels();
    const { channels, closed } = filterNotifyChannelsAgainstOpen(requested, open);
    if (closed.length) {
      throw new BadRequestException(
        `通知接收方式未开放：${closed.join('、')}。请在系统设置中开放后再选用`,
      );
    }
    if (!channels.length) {
      throw new BadRequestException(
        open.length
          ? '请至少选择一种已开放的通知接收方式'
          : '系统尚未开放任何通知发送方式，请先在系统设置中开放',
      );
    }
    return channels;
  }

  private async assertBuilding(buildingId: string | null | undefined) {
    const id = s(buildingId);
    if (!id) return null;
    const building = await this.prisma.building.findUnique({ where: { id } });
    if (!building) throw new NotFoundException(`Building ${id} not found`);
    return id;
  }

  /**
   * 更改所属大厦时：客户若已在其他大厦有合约，则禁止改到目标大厦。
   * 旧数据不在这里纠正，只拦截本次修改。
   */
  private async assertNoContractsInOtherBuildings(
    customers: Array<{ id: string; customerCode: string; buildingId: string | null }>,
    nextBuildingId: string,
  ) {
    const changing = customers.filter(
      (row) => (row.buildingId?.trim() || '') !== nextBuildingId,
    );
    if (!changing.length) return;

    const conflicts = await this.prisma.contract.findMany({
      where: {
        customerId: { in: changing.map((row) => row.id) },
        room: { buildingId: { not: nextBuildingId } },
      },
      select: {
        contractCode: true,
        customerId: true,
        customer: { select: { customerCode: true } },
        room: { select: { building: { select: { name: true } } } },
      },
      orderBy: [{ customer: { customerCode: 'asc' } }, { contractCode: 'asc' }],
    });
    if (!conflicts.length) return;

    const byCustomer = new Map<string, { code: string; buildings: Set<string>; contracts: string[] }>();
    for (const row of conflicts) {
      const code = row.customer.customerCode || row.customerId;
      const hit = byCustomer.get(row.customerId) ?? {
        code,
        buildings: new Set<string>(),
        contracts: [],
      };
      const buildingName = row.room?.building?.name?.trim();
      if (buildingName) hit.buildings.add(buildingName);
      if (row.contractCode) hit.contracts.push(row.contractCode);
      byCustomer.set(row.customerId, hit);
    }

    const parts = [...byCustomer.values()].map((item) => {
      const buildings = [...item.buildings].join('、') || '其他大廈';
      const contracts = item.contracts.slice(0, 3).join('、');
      const more = item.contracts.length > 3 ? ' 等' : '';
      return `客戶「${item.code}」已在「${buildings}」有合約（${contracts}${more}）`;
    });
    throw new BadRequestException(`${parts.join('；')}，不可更改所屬大廈`);
  }

  private async assertAgreementTemplate(templateId: string | null | undefined) {
    const id = s(templateId);
    if (!id) return null;
    const tpl = await this.prisma.documentTemplate.findUnique({ where: { id } });
    if (!tpl) throw new NotFoundException(`DocumentTemplate ${id} not found`);
    if (tpl.type !== 'agreement') {
      throw new BadRequestException('agreementTemplateId 必须是协议（agreement）类型模板');
    }
    return id;
  }

  private async assertAccountManager(userId: string | null | undefined) {
    const id = s(userId);
    if (!id) return null;
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException(`User ${id} not found`);
    return id;
  }

  private async occupantFromNested(
    dto?: NestedOccupantDto | null,
  ): Promise<OccupantContact | null> {
    if (!dto) return null;
    const name = s(dto.name);
    if (!name) return null;
    const open = await this.systemSettings.getOpenNotifyChannels();
    const requested =
      dto.notifyChannels != null
        ? parseOccupantNotifyChannels(dto.notifyChannels)
        : defaultOccupantNotifyChannelsForOpen(open);
    const notifyChannels = await this.normalizeOccupantNotifyChannels(requested);
    return {
      name,
      whatsapp: normalizeWhatsappPhone(dto.whatsapp),
      mobilePhone: s(dto.mobilePhone),
      contactPhone: s(dto.contactPhone),
      email: s(dto.email),
      fax: s(dto.fax),
      address: s(dto.address),
      notifyChannels,
      idCardNo: s(dto.idCardNo),
      idCardImage: s(dto.idCardImage),
      addressProofCopy: s(dto.addressProofCopy),
      remark: s(dto.remark),
    };
  }

  private occupantContactFromRow(row: {
    name: string;
    whatsapp: string;
    mobilePhone: string;
    contactPhone: string;
    email: string;
    fax: string;
    address: string;
    notifyChannels?: string | null;
    idCardNo: string;
    idCardImage: string;
    addressProofCopy: string;
    remark: string;
  }): OccupantContact {
    return {
      name: row.name,
      whatsapp: row.whatsapp,
      mobilePhone: row.mobilePhone,
      contactPhone: row.contactPhone,
      email: row.email,
      fax: row.fax,
      address: row.address,
      notifyChannels: parseOccupantNotifyChannels(row.notifyChannels),
      idCardNo: row.idCardNo,
      idCardImage: row.idCardImage,
      addressProofCopy: row.addressProofCopy,
      remark: row.remark,
    };
  }

  async findAll(params: {
    keyword?: string;
    customerCodes?: string[];
    status?: string;
    statuses?: string[];
    accountManagers?: string[];
    buildingNames?: string[];
    names?: string[];
    primaryContacts?: string[];
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    createdAtFrom?: string;
    createdAtTo?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = parsePage(params.page);
    const pageSize = parsePageSize(params.pageSize);
    const where = this.buildListWhere(params);
    await this.access.constrain(where, 'customer');

    const listInclude = await this.scopedCustomerListInclude();
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        include: listInclude,
        orderBy: this.buildListOrderBy(params.sortBy, params.sortDir),
        ...paginateArgs(page, pageSize),
      }),
    ]);

    // 列表懒同步：有合约的客户 status 跟随最新一份合约（纠偏历史数据）
    const statusUpdates = await syncCustomerStatusesFromLatestContracts(
      this.prisma,
      rows.map((r) => r.id),
    );
    const items = await this.attachLeaseSummaries(
      rows.map((row) => {
        const dto = toCustomerDto(row);
        const synced = statusUpdates.get(row.id);
        return synced ? { ...dto, status: synced } : dto;
      }),
      { includePast: false },
    );
    return {
      items,
      total,
      page,
      pageSize: pageSize ?? total,
    };
  }

  private dateOnlyStr(d: Date | null | undefined): string {
    if (!d) return '';
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  private toLeaseSummary(row: {
    id: string;
    contractCode: string;
    status: string;
    occupancyMode: string;
    partLabel: string;
    startDate: Date | null;
    endDate: Date | null;
    roomId: string;
    room: { roomCode: string; name: string } | null;
  }): CustomerLeaseSummaryDto {
    return {
      contractId: row.id,
      contractCode: row.contractCode,
      roomId: row.roomId,
      roomCode: row.room?.roomCode ?? '',
      roomName: row.room?.name ?? '',
      occupancyMode: row.occupancyMode || 'whole',
      partLabel: row.partLabel || '',
      status: row.status,
      startDate: this.dateOnlyStr(row.startDate),
      endDate: this.dateOnlyStr(row.endDate),
    };
  }

  /** 按客户批量补齐在租／过往合约摘要 */
  private async attachLeaseSummaries<
    T extends { id: string; activeLeases?: CustomerLeaseSummaryDto[]; pastLeases?: CustomerLeaseSummaryDto[] },
  >(
    items: T[],
    opts: { includePast: boolean },
  ): Promise<T[]> {
    if (!items.length) return items;
    const customerIds = items.map((i) => i.id);
    const occupying = [...OCCUPYING_CONTRACT_STATUSES];
    const buildingIds = await this.access.viewIds();
    const rows = await this.prisma.contract.findMany({
      where: {
        customerId: { in: customerIds },
        room: { buildingId: { in: buildingIds } },
        ...(opts.includePast
          ? { status: { not: '草稿' } }
          : { status: { in: occupying } }),
      },
      select: {
        id: true,
        customerId: true,
        contractCode: true,
        status: true,
        occupancyMode: true,
        partLabel: true,
        startDate: true,
        endDate: true,
        roomId: true,
        room: { select: { roomCode: true, name: true } },
      },
      orderBy: [{ endDate: 'desc' }, { startDate: 'desc' }, { contractCode: 'desc' }],
    });
    const activeByCustomer = new Map<string, CustomerLeaseSummaryDto[]>();
    const pastByCustomer = new Map<string, CustomerLeaseSummaryDto[]>();
    const occupyingSet = new Set<string>(occupying);
    for (const row of rows) {
      const summary = this.toLeaseSummary(row);
      if (occupyingSet.has(row.status)) {
        const list = activeByCustomer.get(row.customerId) || [];
        list.push(summary);
        activeByCustomer.set(row.customerId, list);
      } else if (opts.includePast) {
        const list = pastByCustomer.get(row.customerId) || [];
        list.push(summary);
        pastByCustomer.set(row.customerId, list);
      }
    }
    return items.map((item) => ({
      ...item,
      activeLeases: activeByCustomer.get(item.id) || [],
      pastLeases: opts.includePast ? pastByCustomer.get(item.id) || [] : item.pastLeases || [],
    }));
  }

  private buildListWhere(params: {
    keyword?: string;
    customerCodes?: string[];
    status?: string;
    statuses?: string[];
    accountManagers?: string[];
    buildingNames?: string[];
    names?: string[];
    primaryContacts?: string[];
    createdAtFrom?: string;
    createdAtTo?: string;
  }): Prisma.CustomerWhereInput {
    const where: Prisma.CustomerWhereInput = {};
    const and: Prisma.CustomerWhereInput[] = [];

    const customerCodeClause = stringFieldInOrEmpty('customerCode', params.customerCodes);
    if (customerCodeClause) and.push(customerCodeClause as Prisma.CustomerWhereInput);

    const statusClause = stringFieldInOrEmpty('status', [
      ...(params.statuses || []),
      ...(params.status?.trim() ? [params.status.trim()] : []),
    ]);
    if (statusClause) and.push(statusClause as Prisma.CustomerWhereInput);

    const managerClause = actorLabelsOrEmpty('accountManager', params.accountManagers);
    if (managerClause) and.push(managerClause as Prisma.CustomerWhereInput);

    const buildingNameWhere = customerBuildingNameWhere(params.buildingNames);
    if (buildingNameWhere) and.push(buildingNameWhere);

    const nameClause = stringFieldInOrEmpty('name', params.names);
    if (nameClause) and.push(nameClause as Prisma.CustomerWhereInput);

    const primaryContactClause = relatedStringInOrEmpty(
      'primaryOccupant',
      'name',
      'primaryOccupantId',
      params.primaryContacts,
    );
    if (primaryContactClause) {
      and.push(primaryContactClause as Prisma.CustomerWhereInput);
    }

    const keyword = params.keyword?.trim();
    if (keyword) {
      and.push({
        OR: [
          { customerCode: { contains: keyword, mode: 'insensitive' } },
          { name: { contains: keyword, mode: 'insensitive' } },
          { companyNameZh: { contains: keyword, mode: 'insensitive' } },
          { companyNameEn: { contains: keyword, mode: 'insensitive' } },
          { status: { contains: keyword, mode: 'insensitive' } },
          { building: { name: { contains: keyword, mode: 'insensitive' } } },
          { accountManagerUser: { account: { contains: keyword, mode: 'insensitive' } } },
          { accountManagerUser: { displayName: { contains: keyword, mode: 'insensitive' } } },
          { primaryOccupant: { name: { contains: keyword, mode: 'insensitive' } } },
          { primaryOccupant: { mobilePhone: { contains: keyword, mode: 'insensitive' } } },
          { primaryOccupant: { whatsapp: { contains: keyword, mode: 'insensitive' } } },
          { primaryOccupant: { email: { contains: keyword, mode: 'insensitive' } } },
        ],
      });
    }

    const createdAt = dateRangeFilter(params.createdAtFrom, params.createdAtTo, true);
    if (createdAt) where.createdAt = createdAt;

    if (and.length) where.AND = and;
    return where;
  }

  private buildListOrderBy(
    sortBy?: string,
    sortDir?: 'asc' | 'desc',
  ): Prisma.CustomerOrderByWithRelationInput[] {
    const dir = parseSortDir(sortDir) ?? 'asc';
    const key = s(sortBy);
    if (key === 'customerCode') return [{ customerCode: dir }];
    if (key === 'name') return [{ name: dir }];
    if (key === 'status') return [{ status: dir }, { customerCode: 'asc' }];
    if (key === 'accountManager') {
      return [
        { accountManagerUser: { displayName: dir } },
        { accountManagerUser: { account: dir } },
        { customerCode: 'asc' },
      ];
    }
    if (key === 'buildingName') {
      return [{ building: { name: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'primaryContact') {
      return [{ primaryOccupant: { name: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'occupantCount') return [{ occupants: { _count: dir } }, { customerCode: 'asc' }];
    if (key === 'requirementCount') {
      return [{ requirements: { _count: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'contractCount') return [{ contracts: { _count: dir } }, { customerCode: 'asc' }];
    if (key === 'invoiceCount') return [{ invoices: { _count: dir } }, { customerCode: 'asc' }];
    if (key === 'receivableCount') {
      return [{ receivables: { _count: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'receiptCount') return [{ receipts: { _count: dir } }, { customerCode: 'asc' }];
    if (key === 'terminationCount') {
      return [{ contractSettlements: { _count: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'depositRefundCount') {
      return [{ depositRefunds: { _count: dir } }, { customerCode: 'asc' }];
    }
    if (key === 'createdAt') return [{ createdAt: dir }];
    if (key === 'updatedAt') return [{ updatedAt: dir }];
    return [{ updatedAt: 'desc' }, { customerCode: 'asc' }];
  }

  async findOne(id: string) {
    const row = await this.prisma.customer.findUnique({
      where: { id },
      include: await this.scopedCustomerInclude(),
    });
    if (!row) throw new NotFoundException(`Customer ${id} not found`);
    await this.access.assertCustomerId(row.id);
    const statusUpdates = await syncCustomerStatusesFromLatestContracts(this.prisma, [
      row.id,
    ]);
    const base = toCustomerDto(row);
    const synced = statusUpdates.get(row.id);
    const [dto] = await this.attachLeaseSummaries(
      [synced ? { ...base, status: synced } : base],
      { includePast: false },
    );
    return dto;
  }

  /** 生成下一个客户编号：CSM + YY + 4 位序号 */
  private async nextCustomerCode(reserved?: { has(key: string): boolean }) {
    return this.numberingRules.nextCode(NumberingBizKey.customer, {
      reserved,
      isTaken: async (code) =>
        !!(await this.prisma.customer.findFirst({
          where: { customerCode: code },
          select: { id: true },
        })),
    });
  }

  /** 预览下一个客户编号（不占用序号；保存时仍重新分配） */
  async previewCustomerCode() {
    const code = await this.numberingRules.previewCode(NumberingBizKey.customer, {
      isTaken: async (c) =>
        !!(await this.prisma.customer.findFirst({
          where: { customerCode: c },
          select: { id: true },
        })),
    });
    return { code };
  }

  async create(dto: CreateCustomerDto, actor = '') {
    const name = s(dto.name);
    if (!name) throw new BadRequestException('name is required');
    if (!s(dto.accountManagerId)) {
      throw new BadRequestException('accountManagerId is required');
    }
    if (!s(dto.buildingId)) {
      throw new BadRequestException('buildingId is required');
    }
    // 表单新建通常留空由系统生成；导入等场景可带明确编号
    const customerCode = s(dto.customerCode) || (await this.nextCustomerCode());

    const linkOccupantId = s(dto.linkOccupantId);
    let nestedOcc = await this.occupantFromNested(dto.occupant);
    const buildingId = await this.assertBuilding(dto.buildingId);
    const agreementTemplateId = await this.assertAgreementTemplate(dto.agreementTemplateId);
    const accountManagerId = await this.assertAccountManager(dto.accountManagerId);
    const actorId = actor || null;

    try {
      const include = await this.scopedCustomerInclude();
      const row = await this.prisma.$transaction(async (tx) => {
        if (linkOccupantId) {
          const existing = await tx.occupant.findUnique({ where: { id: linkOccupantId } });
          if (!existing) throw new NotFoundException(`Occupant ${linkOccupantId} not found`);
          if (!nestedOcc) nestedOcc = this.occupantContactFromRow(existing);
          else nestedOcc = { ...this.occupantContactFromRow(existing), ...nestedOcc, name: nestedOcc.name };
        }

        const created = await tx.customer.create({
          data: {
            customerCode,
            name,
            status: s(dto.status),
            accountManagerId,
            companyNameZh: s(dto.companyNameZh),
            companyNameEn: s(dto.companyNameEn),
            businessRegNo: s(dto.businessRegNo),
            businessNature: s(dto.businessNature),
            businessRegCopy: s(dto.businessRegCopy),
            remark: s(dto.remark),
            source: s(dto.source),
            buildingId,
            agreementTemplateId,
            createdById: actorId,
            updatedById: actorId,
          },
        });

        let primaryId: string | null = null;

        if (linkOccupantId && nestedOcc) {
          const linkRow = await tx.occupant.findUnique({ where: { id: linkOccupantId } });
          await rebindOccupantAffiliation(tx, {
            occupantId: linkOccupantId,
            previousCustomerId: linkRow?.customerId,
            newCustomerId: created.id,
            actorId,
          });
          await tx.occupant.update({
            where: { id: linkOccupantId },
            data: {
              customerId: created.id,
              customerCode: created.customerCode,
              relatedCustomerName: created.name,
              name: nestedOcc.name,
              whatsapp: nestedOcc.whatsapp,
              mobilePhone: nestedOcc.mobilePhone,
              contactPhone: nestedOcc.contactPhone,
              email: nestedOcc.email,
              fax: nestedOcc.fax,
              address: nestedOcc.address,
              notifyChannels: serializeOccupantNotifyChannels(nestedOcc.notifyChannels),
              idCardNo: nestedOcc.idCardNo,
              idCardImage: nestedOcc.idCardImage,
              addressProofCopy: nestedOcc.addressProofCopy,
              remark: nestedOcc.remark,
              updatedById: actorId,
            },
          });
          primaryId = linkOccupantId;
        } else if (nestedOcc) {
          const occ = await tx.occupant.create({
            data: {
              name: nestedOcc.name,
              customerId: created.id,
              customerCode: created.customerCode,
              relatedCustomerName: created.name,
              whatsapp: nestedOcc.whatsapp,
              mobilePhone: nestedOcc.mobilePhone,
              contactPhone: nestedOcc.contactPhone,
              email: nestedOcc.email,
              fax: nestedOcc.fax,
              address: nestedOcc.address,
              notifyChannels: serializeOccupantNotifyChannels(nestedOcc.notifyChannels),
              idCardNo: nestedOcc.idCardNo,
              idCardImage: nestedOcc.idCardImage,
              addressProofCopy: nestedOcc.addressProofCopy,
              remark: nestedOcc.remark,
              createdById: actorId,
              updatedById: actorId,
            },
          });
          await ensureOpenAffiliation(tx, occ.id, created.id, actorId);
          primaryId = occ.id;
        }

        if (primaryId) {
          await tx.customer.update({
            where: { id: created.id },
            data: { primaryOccupantId: primaryId },
          });
        }

        return tx.customer.findUniqueOrThrow({
          where: { id: created.id },
          include,
        });
      });
      return toCustomerDto(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Customer code「${customerCode}」already exists`);
      }
      throw e;
    }
  }

  async update(id: string, dto: UpdateCustomerDto, actor = '') {
    const existing = await this.prisma.customer.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Customer ${id} not found`);

    let buildingId: string | null | undefined = undefined;
    if (dto.buildingId !== undefined) {
      if (!s(dto.buildingId)) throw new BadRequestException('buildingId is required');
      buildingId = await this.assertBuilding(dto.buildingId);
      if (buildingId) {
        await this.assertNoContractsInOtherBuildings(
          [
            {
              id: existing.id,
              customerCode: existing.customerCode,
              buildingId: existing.buildingId,
            },
          ],
          buildingId,
        );
      }
    }

    let agreementTemplateId: string | null | undefined = undefined;
    if (dto.agreementTemplateId !== undefined) {
      agreementTemplateId = (await this.assertAgreementTemplate(dto.agreementTemplateId)) ?? null;
    }

    let accountManagerId: string | null | undefined = undefined;
    if (dto.accountManagerId !== undefined) {
      if (!s(dto.accountManagerId)) {
        throw new BadRequestException('accountManagerId is required');
      }
      accountManagerId = await this.assertAccountManager(dto.accountManagerId);
    }

    const actorId = actor || null;
    const nestedOcc = await this.occupantFromNested(dto.occupant);
    const linkOccupantId = s(dto.linkOccupantId);
    const explicitPrimaryId =
      dto.primaryOccupantId === null ? null : s(dto.primaryOccupantId) || undefined;

    try {
      const include = await this.scopedCustomerInclude();
      const row = await this.prisma.$transaction(async (tx) => {
        let nextPrimaryId = existing.primaryOccupantId;

        if (linkOccupantId) {
          const linkRow = await tx.occupant.findUnique({ where: { id: linkOccupantId } });
          if (!linkRow) throw new NotFoundException(`Occupant ${linkOccupantId} not found`);
          await rebindOccupantAffiliation(tx, {
            occupantId: linkOccupantId,
            previousCustomerId: linkRow.customerId,
            newCustomerId: id,
            actorId,
          });
          await tx.occupant.update({
            where: { id: linkOccupantId },
            data: {
              customerId: id,
              customerCode: s(dto.customerCode) || existing.customerCode,
              relatedCustomerName: s(dto.name) || existing.name,
              ...(actorId ? { updatedById: actorId } : {}),
            },
          });
          if (!nextPrimaryId) nextPrimaryId = linkOccupantId;
        }

        if (explicitPrimaryId !== undefined) {
          if (explicitPrimaryId === null) {
            nextPrimaryId = null;
          } else {
            const target = await tx.occupant.findUnique({ where: { id: explicitPrimaryId } });
            if (!target || target.customerId !== id) {
              throw new BadRequestException('primaryOccupantId 不属于当前客户');
            }
            nextPrimaryId = explicitPrimaryId;
          }
        }

        if (nestedOcc) {
          let targetId = nextPrimaryId || '';
          if (targetId) {
            const target = await tx.occupant.findUnique({ where: { id: targetId } });
            if (!target || target.customerId !== id) {
              targetId = '';
            }
          }
          if (!targetId) {
            const linked = await tx.occupant.findFirst({
              where: { customerId: id },
              orderBy: [{ updatedAt: 'desc' }],
            });
            targetId = linked?.id || '';
          }

          if (targetId) {
            await tx.occupant.update({
              where: { id: targetId },
              data: {
                name: nestedOcc.name,
                whatsapp: nestedOcc.whatsapp,
                mobilePhone: nestedOcc.mobilePhone,
                contactPhone: nestedOcc.contactPhone,
                email: nestedOcc.email,
                fax: nestedOcc.fax,
                address: nestedOcc.address,
                notifyChannels: serializeOccupantNotifyChannels(nestedOcc.notifyChannels),
                idCardNo: nestedOcc.idCardNo,
                idCardImage: nestedOcc.idCardImage,
                addressProofCopy: nestedOcc.addressProofCopy,
                remark: nestedOcc.remark,
                customerCode: s(dto.customerCode) || existing.customerCode,
                relatedCustomerName: s(dto.name) || existing.name,
                ...(actorId ? { updatedById: actorId } : {}),
              },
            });
            nextPrimaryId = targetId;
          } else {
            const occ = await tx.occupant.create({
              data: {
                name: nestedOcc.name,
                customerId: id,
                customerCode: s(dto.customerCode) || existing.customerCode,
                relatedCustomerName: s(dto.name) || existing.name,
                whatsapp: nestedOcc.whatsapp,
                mobilePhone: nestedOcc.mobilePhone,
                contactPhone: nestedOcc.contactPhone,
                email: nestedOcc.email,
                fax: nestedOcc.fax,
                address: nestedOcc.address,
                notifyChannels: serializeOccupantNotifyChannels(nestedOcc.notifyChannels),
                idCardNo: nestedOcc.idCardNo,
                idCardImage: nestedOcc.idCardImage,
                addressProofCopy: nestedOcc.addressProofCopy,
                remark: nestedOcc.remark,
                createdById: actorId,
                updatedById: actorId,
              },
            });
            await ensureOpenAffiliation(tx, occ.id, id, actorId);
            nextPrimaryId = occ.id;
          }
        }

        return tx.customer.update({
          where: { id },
          data: {
            // 客户编号创建后不可修改
            name: dto.name !== undefined ? s(dto.name) : undefined,
            status: dto.status !== undefined ? s(dto.status) : undefined,
            accountManagerId,
            companyNameZh: dto.companyNameZh !== undefined ? s(dto.companyNameZh) : undefined,
            companyNameEn: dto.companyNameEn !== undefined ? s(dto.companyNameEn) : undefined,
            businessRegNo: dto.businessRegNo !== undefined ? s(dto.businessRegNo) : undefined,
            businessNature: dto.businessNature !== undefined ? s(dto.businessNature) : undefined,
            businessRegCopy: dto.businessRegCopy !== undefined ? s(dto.businessRegCopy) : undefined,
            remark: dto.remark !== undefined ? s(dto.remark) : undefined,
            source: dto.source !== undefined ? s(dto.source) : undefined,
            buildingId,
            agreementTemplateId,
            primaryOccupantId: nextPrimaryId,
            ...(actorId ? { updatedById: actorId } : {}),
          },
          include,
        });
      });
      return toCustomerDto(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(
          `Customer code「${dto.customerCode?.trim()}」already exists`,
        );
      }
      throw e;
    }
  }

  /** 该客户已结束归属的过往使用者（不含当前仍挂在本客户下的） */
  async listPastOccupants(customerId: string) {
    const existing = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException(`Customer ${customerId} not found`);
    await this.access.assertCustomerId(customerId);

    const rows = await this.prisma.occupantCustomerAffiliation.findMany({
      where: { customerId, endedAt: { not: null } },
      orderBy: [{ endedAt: 'desc' }, { startedAt: 'desc' }],
      include: {
        occupant: { select: { id: true, name: true, mobilePhone: true, whatsapp: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      occupantId: r.occupantId,
      occupantName: r.occupant.name,
      mobilePhone: r.occupant.mobilePhone,
      whatsapp: r.occupant.whatsapp,
      startedAt: r.startedAt.toISOString(),
      endedAt: r.endedAt!.toISOString(),
    }));
  }

  async remove(id: string) {
    const existing = await this.prisma.customer.findUnique({
      where: { id },
      select: {
        id: true,
        customerCode: true,
        _count: {
          select: {
            contracts: true,
            invoices: true,
            receivables: true,
            receipts: true,
            depositRefunds: true,
            contractSettlements: true,
            refundOrders: true,
            cashFlows: true,
          },
        },
      },
    });
    if (!existing) throw new NotFoundException(`Customer ${id} not found`);
    const blocked = blockedDeleteMessage(
      '客戶',
      existing.customerCode,
      countDeleteBlockParts([
        { count: existing._count.contracts, label: '合約' },
        { count: existing._count.invoices, label: '發票' },
        { count: existing._count.receivables, label: '應收' },
        { count: existing._count.receipts, label: '收據' },
        { count: existing._count.depositRefunds, label: '按金退還' },
        { count: existing._count.contractSettlements, label: '結算單' },
        { count: existing._count.refundOrders, label: '退款單' },
        { count: existing._count.cashFlows, label: '資金流水' },
      ]),
    );
    if (blocked) throw new ConflictException(blocked);
    // 先清空主要使用者，避免删客户时自引用阻碍
    await this.prisma.customer.update({
      where: { id },
      data: { primaryOccupantId: null },
    });
    try {
      await this.prisma.customer.delete({ where: { id } });
    } catch (e) {
      rethrowDeleteConstraint(
        e,
        `客戶「${existing.customerCode}」仍有關聯資料，無法刪除`,
      );
    }
    return { success: true };
  }

  async removeMany(ids: string[]) {
    return runBatchRemove(ids, (id) => this.remove(id));
  }

  /** 批量修改客户字段（仅 SuperAdmin 入口调用；仅提交字段会更新） */
  async batchUpdate(dto: BatchUpdateCustomersDto, actor = '') {
    const ids = [...new Set((dto.ids || []).map((id) => s(id)).filter(Boolean))];
    if (!ids.length) {
      throw new BadRequestException('请至少选择一个客户');
    }

    const data: Prisma.CustomerUncheckedUpdateManyInput = {};
    if (dto.name !== undefined) data.name = s(dto.name);
    if (dto.status !== undefined) data.status = s(dto.status);
    if (dto.companyNameZh !== undefined) data.companyNameZh = s(dto.companyNameZh);
    if (dto.companyNameEn !== undefined) data.companyNameEn = s(dto.companyNameEn);
    if (dto.businessRegNo !== undefined) data.businessRegNo = s(dto.businessRegNo);
    if (dto.businessNature !== undefined) data.businessNature = s(dto.businessNature);
    if (dto.remark !== undefined) data.remark = s(dto.remark);
    if (dto.source !== undefined) data.source = s(dto.source);

    if (dto.accountManagerId !== undefined) {
      const raw = s(dto.accountManagerId);
      if (!raw) {
        data.accountManagerId = null;
      } else {
        data.accountManagerId = await this.assertAccountManager(raw);
      }
    }

    if (dto.buildingId !== undefined) {
      const raw = s(dto.buildingId);
      if (!raw) {
        data.buildingId = null;
      } else {
        const building = await this.prisma.building.findUnique({
          where: { id: raw },
          select: { id: true },
        });
        if (!building) throw new BadRequestException('大厦不存在');
        data.buildingId = raw;
      }
    }

    if (dto.agreementTemplateId !== undefined) {
      data.agreementTemplateId =
        (await this.assertAgreementTemplate(dto.agreementTemplateId)) ?? null;
    }

    const businessKeys = Object.keys(data);
    if (!businessKeys.length) {
      throw new BadRequestException('请至少指定一个要修改的字段');
    }
    if (actor) data.updatedById = actor;

    const where: Prisma.CustomerWhereInput = { id: { in: ids } };
    await this.access.constrain(where, 'customer');

    if (typeof data.buildingId === 'string' && data.buildingId.trim()) {
      const rows = await this.prisma.customer.findMany({
        where,
        select: { id: true, customerCode: true, buildingId: true },
      });
      await this.assertNoContractsInOtherBuildings(rows, data.buildingId.trim());
    }

    const result = await this.prisma.customer.updateMany({ where, data });
    return { updated: result.count, requested: ids.length };
  }

  /** 批量导入：有编号则按编号 upsert；无编号则自动生成后新建 */
  async importBatch(dto: ImportCustomersDto, actor = '') {
    const items = dto.items || [];
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const issues: ImportIssue[] = [];

    const codes = [
      ...new Set(items.map((it) => s(it.customerCode)).filter(Boolean)),
    ];
    const existingRows = codes.length
      ? await this.prisma.customer.findMany({
          where: { customerCode: { in: codes } },
          select: { id: true, customerCode: true },
        })
      : [];
    const byCode = new Map(existingRows.map((c) => [c.customerCode, c]));
    const reserved = new Set(
      [...byCode.keys()].map((c) => c.toLowerCase()),
    );

    for (const item of items) {
      const name = s(item.name);
      let code = s(item.customerCode);
      const keys = { 客戶編號: code, 客戶名稱: name };

      if (!name) {
        skipped += 1;
        pushImportIssue(issues, 'skipped', '缺少客戶名稱', keys);
        continue;
      }
      if (!s(item.accountManagerId)) {
        failed += 1;
        pushImportIssue(issues, 'failed', '缺少客戶經理，或未能匹配到系統用戶', keys);
        continue;
      }
      if (!s(item.buildingId)) {
        failed += 1;
        pushImportIssue(issues, 'failed', '缺少所屬大廈，或未能匹配到系統大廈', keys);
        continue;
      }
      try {
        const payload = item as CreateCustomerDto;
        if (code) {
          const hit = byCode.get(code);
          if (hit) {
            await this.update(hit.id, payload as UpdateCustomerDto, actor);
            updated += 1;
          } else {
            const row = await this.create({ ...payload, customerCode: code, name }, actor);
            byCode.set(code, { id: row.id, customerCode: code });
            reserved.add(code.toLowerCase());
            created += 1;
          }
        } else {
          code = await this.nextCustomerCode(reserved);
          const row = await this.create({ ...payload, customerCode: code, name }, actor);
          byCode.set(code, { id: row.id, customerCode: code });
          reserved.add(code.toLowerCase());
          created += 1;
        }
      } catch (e) {
        failed += 1;
        const msg = customerImportFailReason(e);
        pushImportIssue(issues, 'failed', msg, { ...keys, 客戶編號: code });
      }
    }

    return { created, updated, skipped, failed, issues };
  }
}
