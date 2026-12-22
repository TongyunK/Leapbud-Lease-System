import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import { UserApiKeysService } from '../auth/user-api-keys.service'
import { buildingContext } from '../building-access/building-context'
import { BuildingAccessService } from '../building-access/building-access.service'
import { BuildingsService } from '../buildings/buildings.service'
import { ContractsService } from '../contracts/contracts.service'
import { CustomerRequirementsService } from '../customer-requirements/customer-requirements.service'
import { CustomersService } from '../customers/customers.service'
import { AgreementPrintService } from '../document-templates/agreement-print.service'
import { InvoicePrintService } from '../document-templates/invoice-print.service'
import { createPdfPreviewTicket } from '../document-templates/pdf-preview-ticket.util'
import { ReceiptPrintService } from '../document-templates/receipt-print.service'
import { InvoicesService } from '../invoices/invoices.service'
import { PermissionsService } from '../permissions/permissions.service'
import { ReceiptsService } from '../receipts/receipts.service'
import { RoomConfigsService } from '../room-configs/room-configs.service'
import { RoomsService } from '../rooms/rooms.service'
import { UsersService } from '../users/users.service'

const DEFAULT_PAGE = 1
const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 50
const HK_TZ = 'Asia/Hong_Kong'

const NO_WINDOW_LABELS = new Set(['无窗', '無窗', '无', 'none', 'n/a', 'na', '-'])

function roomHasWindow(windowConfig: unknown): boolean {
  const s = String(windowConfig ?? '').trim()
  if (!s) return false
  if (NO_WINDOW_LABELS.has(s) || NO_WINDOW_LABELS.has(s.toLowerCase())) return false
  return true
}

function clampPage(page?: number): number {
  const n = Math.floor(Number(page) || DEFAULT_PAGE)
  return Math.max(1, n)
}

function clampPageSize(pageSize?: number): number {
  const n = Math.floor(Number(pageSize) || DEFAULT_PAGE_SIZE)
  return Math.min(MAX_PAGE_SIZE, Math.max(1, n))
}

/**
 * 业务日期／时间展示：
 * - YYYY-MM-DD 原样
 * - 带时区的 ISO／Date → Asia/Hong_Kong `YYYY-MM-DD HH:mm:ss`
 * - 后端 mapper 已格式化的无时区墙钟串原样保留（避免二次偏移）
 */
function formatHkDateTime(value: unknown): string | null {
  if (value == null || value === '') return null
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateInHk(value)
  }
  if (typeof value === 'string') {
    const s = value.trim()
    if (!s) return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) {
      return s.length === 16 ? `${s}:00` : s.replace('T', ' ')
    }
    if (s.includes('T') || /Z$/i.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) {
      const d = new Date(s)
      if (!Number.isNaN(d.getTime())) return formatDateInHk(d)
    }
    const asUtcHint = /UTC/i.test(s) ? s.replace(/\s*UTC\s*$/i, 'Z').replace(' ', 'T') : ''
    if (asUtcHint) {
      const d = new Date(asUtcHint.includes('T') ? asUtcHint : s)
      if (!Number.isNaN(d.getTime())) return formatDateInHk(d)
    }
    return s
  }
  return String(value)
}

function formatDateInHk(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: HK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function withHkTimes<T extends Record<string, unknown>>(
  row: T,
  keys: (keyof T)[],
): T {
  const out = { ...row }
  for (const k of keys) {
    if (out[k] !== undefined && out[k] !== null) {
      ;(out as Record<string, unknown>)[String(k)] = formatHkDateTime(out[k])
    }
  }
  return out
}

/** 香港日历今日 YYYY-MM-DD */
function hkTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function normalizeYmd(raw?: string): string | undefined {
  const s = String(raw ?? '').trim()
  if (!s) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new BadRequestException(`日期格式须为 YYYY-MM-DD，收到：${s}`)
  }
  return s
}

function collectionLabel(status: unknown): string {
  const s = String(status ?? '')
  if (s === 'pending') return '未收'
  if (s === 'partial') return '部分已收'
  if (s === 'settled') return '已收清'
  return s
}

@Injectable()
export class McpToolsService {
  constructor(
    private readonly buildings: BuildingsService,
    private readonly rooms: RoomsService,
    private readonly customers: CustomersService,
    private readonly requirements: CustomerRequirementsService,
    private readonly contracts: ContractsService,
    private readonly invoices: InvoicesService,
    private readonly receipts: ReceiptsService,
    private readonly invoicePrint: InvoicePrintService,
    private readonly receiptPrint: ReceiptPrintService,
    private readonly agreementPrint: AgreementPrintService,
    private readonly userApiKeys: UserApiKeysService,
    private readonly users: UsersService,
    private readonly roomConfigs: RoomConfigsService,
    private readonly permissions: PermissionsService,
    private readonly access: BuildingAccessService,
  ) {}

  async listBuildings(args: { keyword?: string; page?: number; pageSize?: number }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const result = await this.buildings.findAll({
      keyword: args.keyword?.trim() || undefined,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((b) => {
        const row = b as unknown as Record<string, unknown>
        const roomIds = Array.isArray(row.roomIds) ? row.roomIds : []
        return {
          name: row.name,
          manager: row.manager || '',
          active: row.active,
          roomCount: roomIds.length,
        }
      }),
    }
  }

  async listRooms(args: {
    keyword?: string
    buildingId?: string
    buildingName?: string
    occupancySummaries?: string[]
    /** 窗户配置标签多选（与系统房间配置一致） */
    windowConfigs?: string[]
    /** true=有窗；false=无窗／未配置 */
    hasWindow?: boolean
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const buildingId = await this.resolveBuildingId(args.buildingId, args.buildingName)
    const result = await this.rooms.findAll({
      keyword: args.keyword?.trim() || undefined,
      buildingId,
      occupancySummaries: args.occupancySummaries,
      windowConfigs: args.windowConfigs,
      hasWindow: args.hasWindow,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((r) => this.slimRoom(r as unknown as Record<string, unknown>)),
    }
  }

  async getRoom(args: { id?: string; roomCode?: string }) {
    const id = args.id?.trim()
    const roomCode = args.roomCode?.trim()
    if (!id && !roomCode) {
      throw new NotFoundException('roomCode is required（也可用内部 id）')
    }
    if (id) {
      return this.slimRoom(
        (await this.rooms.findOne(id)) as unknown as Record<string, unknown>,
      )
    }
    const result = await this.rooms.findAll({
      keyword: roomCode,
      page: 1,
      pageSize: 30,
    })
    const exact = result.items.find(
      (r) => String(r.roomCode || '').toLowerCase() === roomCode!.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Room not found: ${roomCode}`)
    return this.slimRoom(
      (await this.rooms.findOne(hit.id)) as unknown as Record<string, unknown>,
    )
  }

  async listStaff(args: { keyword?: string }) {
    const rows = await this.users.findAll(args.keyword?.trim() || undefined)
    const items = rows
      .filter((u) => String(u.status) === 'active')
      .slice(0, MAX_PAGE_SIZE)
      .map((u) => ({
        account: u.account,
        displayName: u.displayName || u.account,
      }))
    return { total: items.length, items }
  }

  async listRoomConfigs(args: { type?: string }) {
    const type = args.type?.trim()
    if (type && !['size', 'ac', 'window'].includes(type)) {
      throw new BadRequestException('type 须为 size / ac / window')
    }
    const rows = await this.roomConfigs.findAll({
      type: type || undefined,
      activeOnly: true,
    })
    return {
      items: rows.map((r) => ({
        type: r.type,
        label: r.label,
      })),
    }
  }

  async listCustomers(args: {
    keyword?: string
    buildingName?: string
    status?: string
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const result = await this.customers.findAll({
      keyword: args.keyword?.trim() || undefined,
      buildingNames: args.buildingName?.trim() ? [args.buildingName.trim()] : undefined,
      status: args.status?.trim() || undefined,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((c) => this.slimCustomer(c as unknown as Record<string, unknown>)),
    }
  }

  async getCustomer(args: { customerCode?: string; id?: string }) {
    const id = args.id?.trim()
    const code = args.customerCode?.trim()
    if (!id && !code) {
      throw new NotFoundException('customerCode is required（也可用内部 id）')
    }
    if (id) {
      return this.slimCustomer(
        (await this.customers.findOne(id)) as unknown as Record<string, unknown>,
        true,
      )
    }
    const result = await this.customers.findAll({
      customerCodes: [code!],
      page: 1,
      pageSize: 10,
    })
    const exact = result.items.find(
      (c) => String(c.customerCode || '').toLowerCase() === code!.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Customer not found: ${code}`)
    return this.slimCustomer(
      (await this.customers.findOne(hit.id)) as unknown as Record<string, unknown>,
      true,
    )
  }

  async createCustomer(args: {
    name?: string
    buildingName?: string
    accountManager?: string
    occupantName?: string
    whatsapp?: string
    mobilePhone?: string
    contactPhone?: string
    email?: string
    companyNameZh?: string
    companyNameEn?: string
    businessRegNo?: string
    businessNature?: string
    source?: string
    remark?: string
    status?: string
    allowDuplicateName?: boolean
  }) {
    await this.requirePermission('customers:create', '沒有新增客戶的權限')
    const actor = this.currentActor()
    const name = String(args.name ?? '').trim()
    if (!name) throw new BadRequestException('name is required')
    const buildingName = String(args.buildingName ?? '').trim()
    if (!buildingName) throw new BadRequestException('buildingName is required')
    const whatsapp = String(args.whatsapp ?? '').trim()
    const mobilePhone = String(args.mobilePhone ?? '').trim()
    if (!whatsapp) throw new BadRequestException('whatsapp is required')
    if (!mobilePhone) throw new BadRequestException('mobilePhone is required')

    const buildingId = await this.requireExactBuildingId(buildingName)
    await this.access.assertBuildingId(buildingId)

    if (!args.allowDuplicateName) {
      const dup = await this.customers.findAll({
        names: [name],
        buildingNames: [buildingName],
        page: 1,
        pageSize: 10,
      })
      if (dup.total > 0) {
        const codes = dup.items.map((c) => c.customerCode).filter(Boolean).join('、')
        throw new BadRequestException(
          `該大廈已有同名客戶：${codes}。若確認仍要新建，請傳 allowDuplicateName=true`,
        )
      }
    }

    const accountManagerId = await this.resolveStaffUserId(args.accountManager, actor.sub)
    const occupantName = String(args.occupantName ?? '').trim() || name
    const created = await this.customers.create(
      {
        name,
        status: String(args.status ?? '').trim() || '新客戶',
        accountManagerId,
        buildingId,
        companyNameZh: args.companyNameZh,
        companyNameEn: args.companyNameEn,
        businessRegNo: args.businessRegNo,
        businessNature: args.businessNature,
        source: args.source,
        remark: args.remark,
        occupant: {
          name: occupantName,
          whatsapp,
          mobilePhone,
          contactPhone: args.contactPhone,
          email: args.email,
        },
      },
      actor.sub,
    )
    return {
      ok: true,
      action: 'create_customer',
      customer: this.slimCustomer(created as unknown as Record<string, unknown>, true),
    }
  }

  async listCustomerRequirements(args: {
    keyword?: string
    status?: string
    statuses?: string[]
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const result = await this.requirements.findAll({
      keyword: args.keyword?.trim() || undefined,
      status: args.status?.trim() || undefined,
      statuses: args.statuses,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((r) => this.slimRequirement(r as unknown as Record<string, unknown>)),
    }
  }

  async getCustomerRequirement(args: {
    id?: string
    requirementCode?: string
  }): Promise<Record<string, unknown>> {
    const id = args.id?.trim()
    const code = args.requirementCode?.trim()
    if (!id && !code) {
      throw new NotFoundException('requirementCode is required（也可用内部 id）')
    }
    let resolvedId = id
    if (!resolvedId) {
      const result = await this.requirements.findAll({
        keyword: code,
        page: 1,
        pageSize: 30,
      })
      const exact = result.items.find(
        (r) => String(r.requirementCode || '').toLowerCase() === code!.toLowerCase(),
      )
      const hit = exact || result.items[0]
      if (!hit) throw new NotFoundException(`Requirement not found: ${code}`)
      resolvedId = hit.id
    }
    const row = await this.requirements.findOne(resolvedId)
    return this.slimRequirement(row as unknown as Record<string, unknown>, true)
  }

  async createCustomerRequirement(args: {
    customerCode?: string
    customerName?: string
    salesManager?: string
    requirementDate?: string
    rentalType?: string
    leaseDuration?: string
    budget?: number
    content?: string
    remark?: string
    sizeConfig?: string
    acConfig?: string
    windowConfig?: string
    status?: string
  }) {
    await this.requirePermission('customerRequirements:create', '沒有新增客戶需求的權限')
    const actor = this.currentActor()
    const customer = await this.resolveCustomerForWrite(args.customerCode, args.customerName)
    const salesManagerId = await this.resolveStaffUserId(args.salesManager, actor.sub)
    const sizeConfigId = await this.resolveRoomConfigId('size', args.sizeConfig)
    const acConfigId = await this.resolveRoomConfigId('ac', args.acConfig)
    const windowConfigId = await this.resolveRoomConfigId('window', args.windowConfig)
    const requirementDate = normalizeYmd(args.requirementDate) || hkTodayYmd()
    const created = await this.requirements.create(
      {
        customerId: customer.id,
        salesManagerId,
        requirementDate,
        status: args.status,
        rentalType: args.rentalType,
        leaseDuration: args.leaseDuration,
        budget: args.budget,
        content: args.content,
        remark: args.remark,
        sizeConfigId,
        acConfigId,
        windowConfigId,
      },
      actor.sub,
    )
    return {
      ok: true,
      action: 'create_customer_requirement',
      requirement: this.slimRequirement(created as unknown as Record<string, unknown>, true),
    }
  }

  async listContracts(args: {
    keyword?: string
    status?: string
    statuses?: string[]
    buildingId?: string
    buildingName?: string
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const buildingId = await this.resolveBuildingId(args.buildingId, args.buildingName)
    const result = await this.contracts.findAll({
      keyword: args.keyword?.trim() || undefined,
      status: args.status?.trim() || undefined,
      statuses: args.statuses,
      buildingIds: buildingId ? [buildingId] : undefined,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((c) => this.slimContract(c as unknown as Record<string, unknown>)),
    }
  }

  async getContract(args: { id?: string; contractCode?: string }) {
    const id = args.id?.trim()
    const code = args.contractCode?.trim()
    if (!id && !code) {
      throw new NotFoundException('contractCode is required（也可用内部 id）')
    }
    if (id) {
      return this.slimContract(
        (await this.contracts.findOne(id)) as unknown as Record<string, unknown>,
        true,
      )
    }
    const result = await this.contracts.findAll({
      keyword: code,
      page: 1,
      pageSize: 30,
    })
    const exact = result.items.find(
      (c) => String(c.contractCode || '').toLowerCase() === code!.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Contract not found: ${code}`)
    return this.slimContract(
      (await this.contracts.findOne(hit.id)) as unknown as Record<string, unknown>,
      true,
    )
  }

  async listInvoices(args: {
    keyword?: string
    status?: string
    statuses?: string[]
    source?: string
    invoiceType?: string
    invoiceTypes?: string[]
    buildingName?: string
    customerName?: string
    roomCode?: string
    contractCode?: string
    invoiceDateFrom?: string
    invoiceDateTo?: string
    createdAtFrom?: string
    createdAtTo?: string
    collectionStatuses?: string[]
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const statuses = [
      ...(args.statuses || []).map((s) => s.trim()).filter(Boolean),
      ...(args.status?.trim() ? [args.status.trim()] : []),
    ]
    const invoiceTypes = [
      ...(args.invoiceTypes || []).map((s) => s.trim()).filter(Boolean),
      ...(args.invoiceType?.trim() ? [args.invoiceType.trim()] : []),
    ]
    const result = await this.invoices.findAll({
      keyword: args.keyword?.trim() || undefined,
      status: statuses.length ? statuses.join(',') : undefined,
      source: args.source?.trim() || undefined,
      invoiceTypes: invoiceTypes.length ? invoiceTypes : undefined,
      buildingNames: args.buildingName?.trim() ? [args.buildingName.trim()] : undefined,
      customerNames: args.customerName?.trim() ? [args.customerName.trim()] : undefined,
      roomNames: args.roomCode?.trim() ? [args.roomCode.trim()] : undefined,
      contractCodes: args.contractCode?.trim() ? [args.contractCode.trim()] : undefined,
      invoiceDateFrom: normalizeYmd(args.invoiceDateFrom),
      invoiceDateTo: normalizeYmd(args.invoiceDateTo),
      createdAtFrom: normalizeYmd(args.createdAtFrom),
      createdAtTo: normalizeYmd(args.createdAtTo),
      collectionStatuses: args.collectionStatuses,
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((inv) =>
        this.slimInvoice(inv as unknown as Record<string, unknown>),
      ),
    }
  }

  async getInvoice(args: { id?: string; invoiceCode?: string }) {
    const id = args.id?.trim()
    const code = args.invoiceCode?.trim()
    if (!id && !code) {
      throw new NotFoundException('invoiceCode is required（也可用内部 id）')
    }
    if (id) {
      return this.slimInvoice(
        (await this.invoices.findOne(id)) as unknown as Record<string, unknown>,
        true,
      )
    }
    const result = await this.invoices.findAll({
      invoiceCodes: [code!],
      page: 1,
      pageSize: 10,
    })
    const exact = result.items.find(
      (inv) => String(inv.invoiceCode || '').toLowerCase() === code!.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Invoice not found: ${code}`)
    return this.slimInvoice(
      (await this.invoices.findOne(hit.id)) as unknown as Record<string, unknown>,
      true,
    )
  }

  /**
   * 判断某日（默认香港今天）是否有新开的发票。
   * 「新开」= 创建时间 createdAt 落在该香港日历日、状态为已開票、未取消。
   */
  async checkInvoicesIssuedOn(args: {
    date?: string
    buildingName?: string
    pageSize?: number
  }) {
    const date = normalizeYmd(args.date) || hkTodayYmd()
    const pageSize = clampPageSize(args.pageSize)
    const result = await this.invoices.findAll({
      status: '已開票',
      createdAtFrom: date,
      createdAtTo: date,
      sortBy: 'createdAt',
      sortDir: 'desc',
      buildingNames: args.buildingName?.trim() ? [args.buildingName.trim()] : undefined,
      page: 1,
      pageSize,
    })
    const items = result.items.map((inv) =>
      this.slimInvoice(inv as unknown as Record<string, unknown>),
    )
    const totalAmount = items.reduce((sum, row) => {
      const n = Number(row.amount)
      return sum + (Number.isFinite(n) ? n : 0)
    }, 0)
    return {
      date,
      dateBasis: 'createdAt',
      timezone: HK_TZ,
      hasNew: result.total > 0,
      count: result.total,
      /** 本页金额合计；count>pageSize 时仅含返回的条目 */
      amountSumOfReturned: totalAmount,
      items,
    }
  }

  async listReceipts(args: {
    keyword?: string
    customerName?: string
    contractCode?: string
    invoiceCode?: string
    paymentDateFrom?: string
    paymentDateTo?: string
    page?: number
    pageSize?: number
  }) {
    const page = clampPage(args.page)
    const pageSize = clampPageSize(args.pageSize)
    const result = await this.receipts.findAll({
      keyword: args.keyword?.trim() || undefined,
      customerNames: args.customerName?.trim() ? [args.customerName.trim()] : undefined,
      contractCodes: args.contractCode?.trim() ? [args.contractCode.trim()] : undefined,
      invoiceCodes: args.invoiceCode?.trim() ? [args.invoiceCode.trim()] : undefined,
      paymentDateFrom: normalizeYmd(args.paymentDateFrom),
      paymentDateTo: normalizeYmd(args.paymentDateTo),
      page,
      pageSize,
    })
    return {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      timezone: HK_TZ,
      items: result.items.map((r) => this.slimReceipt(r as unknown as Record<string, unknown>)),
    }
  }

  async getReceipt(args: { id?: string; receiptCode?: string }) {
    const id = await this.resolveReceiptId(args)
    return this.slimReceipt(
      (await this.receipts.findOne(id)) as unknown as Record<string, unknown>,
      true,
    )
  }

  async printInvoice(args: { invoiceCode?: string; id?: string }) {
    const invoiceId = await this.resolveInvoiceId(args)
    const snap = (await this.invoices.findOne(invoiceId)) as unknown as Record<string, unknown>
    const printed = await this.invoicePrint.print({ invoiceId, format: 'pdf' })
    return this.toPrintResult({
      kind: 'invoice',
      bizCode: String(snap.invoiceCode || args.invoiceCode || ''),
      printed,
      previewPath: 'invoice',
    })
  }

  async printReceipt(args: { receiptCode?: string; id?: string }) {
    const receiptId = await this.resolveReceiptId(args)
    const snap = (await this.receipts.findOne(receiptId)) as unknown as Record<string, unknown>
    const printed = await this.receiptPrint.print({ receiptId, format: 'pdf' })
    return this.toPrintResult({
      kind: 'receipt',
      bizCode: String(snap.receiptCode || args.receiptCode || ''),
      printed,
      previewPath: 'receipt',
    })
  }

  async printContract(args: { contractCode?: string; id?: string }) {
    const contractId = await this.resolveContractId(args)
    const snap = (await this.contracts.findOne(contractId)) as unknown as Record<string, unknown>
    const printed = await this.agreementPrint.print({ contractId, format: 'pdf' })
    return this.toPrintResult({
      kind: 'contract',
      bizCode: String(snap.contractCode || args.contractCode || ''),
      printed,
      previewPath: 'agreement',
    })
  }

  private currentActor() {
    const actor = buildingContext.getStore()?.actor
    if (!actor?.sub) throw new UnauthorizedException('Missing actor')
    return actor
  }

  private async requirePermission(code: string, message: string) {
    const actor = this.currentActor()
    const codes = await this.permissions.getCodesForRole(actor.role)
    if (!codes.includes(code)) throw new ForbiddenException(message)
  }

  /** 新建必须精确匹配大厦名称，避免模糊命中写错大厦 */
  private async requireExactBuildingId(buildingName: string): Promise<string> {
    const name = buildingName.trim()
    const result = await this.buildings.findAll({
      keyword: name,
      page: 1,
      pageSize: 30,
    })
    const exact = result.items.filter(
      (b) => String(b.name || '').toLowerCase() === name.toLowerCase(),
    )
    if (exact.length === 1) return exact[0].id
    if (exact.length > 1) {
      throw new BadRequestException(`大廈名稱不唯一：${name}`)
    }
    const hints = result.items
      .map((b) => String(b.name || '').trim())
      .filter(Boolean)
      .slice(0, 8)
    throw new NotFoundException(
      hints.length
        ? `找不到大廈「${name}」。相近：${hints.join('、')}`
        : `找不到大廈「${name}」`,
    )
  }

  private async resolveStaffUserId(raw: string | undefined, fallbackId: string): Promise<string> {
    const q = String(raw ?? '').trim()
    if (!q) return fallbackId
    const rows = await this.users.findAll(q)
    const active = rows.filter((u) => String(u.status) === 'active')
    const lower = q.toLowerCase()
    const exact = active.filter(
      (u) =>
        String(u.account || '').toLowerCase() === lower ||
        String(u.displayName || '').toLowerCase() === lower,
    )
    if (exact.length === 1) return exact[0].id
    if (exact.length > 1) {
      const accounts = exact.map((u) => u.account).join('、')
      throw new BadRequestException(`員工名稱不唯一，請改用帳號：${accounts}`)
    }
    throw new NotFoundException(`找不到員工「${q}」，可先用 list_staff 查帳號`)
  }

  private async resolveCustomerForWrite(customerCode?: string, customerName?: string) {
    const code = String(customerCode ?? '').trim()
    const name = String(customerName ?? '').trim()
    if (!code && !name) {
      throw new BadRequestException('customerCode 或 customerName 必填其一')
    }
    if (code) {
      const result = await this.customers.findAll({
        customerCodes: [code],
        page: 1,
        pageSize: 10,
      })
      const exact = result.items.find(
        (c) => String(c.customerCode || '').toLowerCase() === code.toLowerCase(),
      )
      const hit = exact || result.items[0]
      if (!hit) throw new NotFoundException(`Customer not found: ${code}`)
      await this.customers.findOne(hit.id)
      return hit
    }
    const result = await this.customers.findAll({
      names: [name],
      page: 1,
      pageSize: 20,
    })
    if (result.total === 1) {
      const hit = result.items[0]
      await this.customers.findOne(hit.id)
      return hit
    }
    if (result.total > 1) {
      const codes = result.items.map((c) => `${c.customerCode}（${c.buildingName || '—'}）`).join('、')
      throw new BadRequestException(`客戶名稱不唯一，請改用 customerCode：${codes}`)
    }
    throw new NotFoundException(`Customer not found: ${name}`)
  }

  private async resolveRoomConfigId(
    type: 'size' | 'ac' | 'window',
    label?: string,
  ): Promise<string | undefined> {
    const q = String(label ?? '').trim()
    if (!q) return undefined
    const rows = await this.roomConfigs.findAll({ type, activeOnly: true })
    const exact = rows.filter((r) => String(r.label || '').toLowerCase() === q.toLowerCase())
    if (exact.length === 1) return exact[0].id
    const hints = rows
      .map((r) => r.label)
      .filter(Boolean)
      .slice(0, 12)
    throw new BadRequestException(
      hints.length
        ? `找不到${type}配置「${q}」。可選：${hints.join('、')}`
        : `找不到${type}配置「${q}」`,
    )
  }

  private slimCustomer(c: Record<string, unknown>, detail = false) {
    const occupant =
      c.primaryOccupant && typeof c.primaryOccupant === 'object'
        ? (c.primaryOccupant as Record<string, unknown>)
        : null
    const base = withHkTimes(
      {
        customerCode: c.customerCode || '',
        name: c.name || '',
        status: c.status || '',
        buildingName: c.buildingName || '',
        accountManager: c.accountManager || '',
        primaryContact: c.primaryContact || occupant?.name || '',
        mobilePhone: c.mobilePhone || occupant?.mobilePhone || '',
      },
      [],
    )
    if (!detail) return base
    return withHkTimes(
      {
        ...base,
        whatsapp: occupant?.whatsapp || '',
        contactPhone: occupant?.contactPhone || '',
        email: occupant?.email || '',
        companyNameZh: c.companyNameZh || '',
        companyNameEn: c.companyNameEn || '',
        businessRegNo: c.businessRegNo || '',
        source: c.source || '',
        remark: c.remark || '',
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      },
      ['createdAt', 'updatedAt'],
    )
  }

  /** 优先 buildingId；否则按大厦名称解析（给人用名称筛选） */
  private async resolveBuildingId(
    buildingId?: string,
    buildingName?: string,
  ): Promise<string | undefined> {
    const id = buildingId?.trim()
    if (id) return id
    const name = buildingName?.trim()
    if (!name) return undefined
    const result = await this.buildings.findAll({
      keyword: name,
      page: 1,
      pageSize: 30,
    })
    const exact = result.items.find(
      (b) => String(b.name || '').toLowerCase() === name.toLowerCase(),
    )
    const hit = exact || result.items[0]
    return hit?.id
  }

  private slimRoom(r: Record<string, unknown>) {
    const windowConfig = String(r.windowConfig ?? '').trim()
    const acConfig = String(r.acConfig ?? '').trim()
    return {
      roomCode: r.roomCode,
      name: r.name,
      buildingName: r.buildingName || '',
      roomType: r.roomType || '',
      status: r.status,
      leaseCapability: r.leaseCapability,
      splitLabels: r.splitLabels,
      allowShortTerm: r.allowShortTerm,
      sizeSqft: r.sizeSqft,
      windowConfig: windowConfig || null,
      /** 是否有窗（由 windowConfig 推导；空／无窗／無窗 等为 false） */
      hasWindow: roomHasWindow(windowConfig),
      acConfig: acConfig || null,
      monthlyRent: r.monthlyRent,
      dailyRent: r.dailyRent,
      occupancy: r.occupancy,
    }
  }

  private slimRequirement(r: Record<string, unknown>, detail = false) {
    const base = withHkTimes(
      {
        requirementCode: r.requirementCode,
        status: r.status,
        customerCode: r.customerCode || '',
        customerName: r.customerName || '',
        rentalType: r.rentalType,
        leaseDuration: r.leaseDuration,
        budget: r.budget,
        requirementDate: r.requirementDate,
        salesManager: r.salesManager || '',
        createdAt: r.createdAt,
      },
      ['requirementDate', 'createdAt'],
    )
    if (!detail) return base
    return withHkTimes(
      {
        ...base,
        sizeConfigLabel: r.sizeConfigLabel || '',
        windowConfigLabel: r.windowConfigLabel || '',
        acConfigLabel: r.acConfigLabel || '',
        content: r.content || '',
        remark: r.remark || '',
        updatedAt: r.updatedAt,
      },
      ['updatedAt'],
    )
  }

  private slimContract(c: Record<string, unknown>, detail = false) {
    const occupancyLabel =
      c.occupancyMode === 'part'
        ? `分租${c.partLabel ? `-${c.partLabel}` : ''}`
        : '整租'
    const base = withHkTimes(
      {
        contractCode: c.contractCode,
        status: c.status,
        roomCode: c.roomCode || '',
        buildingName: c.buildingName || '',
        customerName: c.customerName || '',
        startDate: c.startDate,
        endDate: c.endDate,
        monthlyRent: c.monthlyRent,
        occupancy: occupancyLabel,
        salesManager: c.salesManager || '',
        paymentCycle: c.paymentCycle,
      },
      ['startDate', 'endDate'],
    )
    if (!detail) return base
    return withHkTimes(
      {
        ...base,
        deposit: c.roomDeposit ?? c.deposit,
        paymentMethod: c.paymentMethod || '',
        leaseType: c.leaseType || '',
        remark: c.remark || '',
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      },
      ['createdAt', 'updatedAt'],
    )
  }

  private async resolveInvoiceId(args: { id?: string; invoiceCode?: string }): Promise<string> {
    const id = args.id?.trim()
    const code = args.invoiceCode?.trim()
    if (id) {
      await this.invoices.findOne(id)
      return id
    }
    if (!code) throw new NotFoundException('invoiceCode is required')
    const result = await this.invoices.findAll({
      invoiceCodes: [code],
      page: 1,
      pageSize: 10,
    })
    const exact = result.items.find(
      (inv) => String(inv.invoiceCode || '').toLowerCase() === code.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Invoice not found: ${code}`)
    return hit.id
  }

  private async resolveContractId(args: { id?: string; contractCode?: string }): Promise<string> {
    const id = args.id?.trim()
    const code = args.contractCode?.trim()
    if (id) {
      await this.contracts.findOne(id)
      return id
    }
    if (!code) throw new NotFoundException('contractCode is required')
    const result = await this.contracts.findAll({
      keyword: code,
      page: 1,
      pageSize: 30,
    })
    const exact = result.items.find(
      (c) => String(c.contractCode || '').toLowerCase() === code.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Contract not found: ${code}`)
    await this.contracts.findOne(hit.id)
    return hit.id
  }

  private async resolveReceiptId(args: { id?: string; receiptCode?: string }): Promise<string> {
    const id = args.id?.trim()
    const code = args.receiptCode?.trim()
    if (id) {
      await this.receipts.findOne(id)
      return id
    }
    if (!code) throw new NotFoundException('receiptCode is required')
    const result = await this.receipts.findAll({
      receiptCodes: [code],
      page: 1,
      pageSize: 10,
    })
    const exact = result.items.find(
      (r) => String(r.receiptCode || '').toLowerCase() === code.toLowerCase(),
    )
    const hit = exact || result.items[0]
    if (!hit) throw new NotFoundException(`Receipt not found: ${code}`)
    return hit.id
  }

  private async toPrintResult(params: {
    kind: 'invoice' | 'receipt' | 'contract'
    bizCode: string
    previewPath: 'invoice' | 'receipt' | 'agreement'
    printed: { buffer: Buffer; fileName: string; format: 'docx' | 'pdf' }
  }) {
    if (params.printed.format !== 'pdf' || !params.printed.buffer?.length) {
      throw new BadRequestException(
        'PDF 生成失敗（請確認伺服器已安裝 LibreOffice／列印轉 PDF）',
      )
    }
    const fileName = params.printed.fileName || `${params.bizCode || params.kind}.pdf`
    const ticket = createPdfPreviewTicket({
      buffer: params.printed.buffer,
      fileName,
      contentType: 'application/pdf',
    })
    const siteRoot = await this.resolvePublicSiteRoot()
    const encodedName = encodeURIComponent(fileName)
    const downloadUrl = `${siteRoot}/api/document-templates/prints/${params.previewPath}/view/${ticket}/${encodedName}`
    return {
      kind: params.kind,
      bizCode: params.bizCode,
      fileName,
      mimeType: 'application/pdf',
      downloadUrl,
      expiresInMinutes: 15,
      hint: '請把 downloadUrl 發給用戶打開或下載；連結約 15 分鐘內有效。',
    }
  }

  /** 与 MCP 公网地址同源的站点根（隧道／生产域名），供预览链接给 Agent */
  private async resolvePublicSiteRoot(): Promise<string> {
    const mcpUrl = await this.userApiKeys.resolveMcpPublicUrl()
    const root = mcpUrl.replace(/\/+$/, '').replace(/\/mcp$/i, '')
    if (root) return root
    const port = Number.parseInt(String(process.env.PORT || '3410'), 10)
    return `http://127.0.0.1:${Number.isFinite(port) && port > 0 ? port : 3410}`
  }

  private slimReceipt(r: Record<string, unknown>, detail = false) {
    const base = withHkTimes(
      {
        receiptCode: r.receiptCode || '',
        kind: r.kind || '',
        customerName: r.customerName || '',
        contractCode: r.contractCode || '',
        invoiceCode: r.invoiceCode || '',
        receivableCode: r.receivableCode || '',
        paymentDate: r.paymentDate,
        paymentMethod: r.paymentMethod || '',
        amount: r.amount,
        refundedAmount: r.refundedAmount,
        refundStatus: r.refundStatus,
      },
      ['paymentDate'],
    )
    if (!detail) return base
    return withHkTimes(
      {
        ...base,
        remark: r.remark || '',
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      },
      ['createdAt', 'updatedAt'],
    )
  }

  private slimInvoice(inv: Record<string, unknown>, detail = false) {
    const base = withHkTimes(
      {
        invoiceCode: inv.invoiceCode || '',
        status: inv.status,
        collectionStatus: inv.collectionStatus,
        collectionLabel: collectionLabel(inv.collectionStatus),
        source: inv.source,
        invoiceType: inv.invoiceType || '',
        billingKind: inv.billingKind,
        amount: inv.amount,
        invoiceDate: inv.invoiceDate,
        paymentDueDate: inv.paymentDueDate,
        contractCode: inv.contractCode || '',
        shortTermRentalCode: inv.shortTermRentalCode || '',
        customerName: inv.customerName || '',
        roomCode: inv.roomCode || '',
        roomName: inv.roomName || inv.roomNameText || '',
        buildingName: inv.buildingName || '',
        periodStart: inv.periodStart,
        periodEnd: inv.periodEnd,
        salesManager: inv.salesManager || '',
        createdAt: inv.createdAt,
      },
      ['invoiceDate', 'paymentDueDate', 'periodStart', 'periodEnd', 'createdAt'],
    )
    if (!detail) return base
    return withHkTimes(
      {
        ...base,
        description: inv.description || '',
        notes: inv.notes || '',
        remark: inv.remark || '',
        rentalStartDate: inv.rentalStartDate || '',
        rentalEndDate: inv.rentalEndDate || '',
        updatedAt: inv.updatedAt,
      },
      ['rentalStartDate', 'rentalEndDate', 'updatedAt'],
    )
  }
}
