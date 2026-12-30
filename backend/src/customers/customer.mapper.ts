import type { Building, Customer, DocumentTemplate, Occupant, Prisma } from '@prisma/client';
import { ContractSettlementType } from '@prisma/client';
import { auditActorLabel, auditUserInclude, auditUserSelect, type AuditUserRef } from '../common/audit';
import { parseOccupantNotifyChannels } from '../common/notify-channels';

function iso(d: Date) {
  return d.toISOString();
}

export type PrimaryOccupantRef = Pick<
  Occupant,
  | 'id'
  | 'name'
  | 'whatsapp'
  | 'mobilePhone'
  | 'contactPhone'
  | 'email'
  | 'fax'
  | 'address'
  | 'notifyChannels'
  | 'idCardNo'
  | 'idCardImage'
  | 'addressProofCopy'
  | 'remark'
>;

export type CustomerWithRelations = Customer & {
  _count?: {
    occupants: number;
    requirements: number;
    contracts: number;
    invoices: number;
    receivables: number;
    receipts: number;
    contractSettlements: number;
    depositRefunds: number;
  };
  building?: Pick<Building, 'id' | 'name'> | null;
  agreementTemplate?: Pick<DocumentTemplate, 'id' | 'name'> | null;
  accountManagerUser?: AuditUserRef | null;
  primaryOccupant?: Partial<PrimaryOccupantRef> & Pick<Occupant, 'id' | 'name'> | null;
  createdByUser?: AuditUserRef | null;
  updatedByUser?: AuditUserRef | null;
};

export type OccupantWithCustomer = Occupant & {
  customer?: Pick<Customer, 'id' | 'customerCode' | 'name'> | null;
  createdByUser?: AuditUserRef | null;
  updatedByUser?: AuditUserRef | null;
};

const primaryOccupantSelect = {
  id: true,
  name: true,
  whatsapp: true,
  mobilePhone: true,
  contactPhone: true,
  email: true,
  fax: true,
  address: true,
  notifyChannels: true,
  idCardNo: true,
  idCardImage: true,
  addressProofCopy: true,
  remark: true,
} as const;

/** 列表用：主要使用者只带展示字段，减小载荷 */
const primaryOccupantListSelect = {
  id: true,
  name: true,
  whatsapp: true,
  mobilePhone: true,
  email: true,
} as const;

/**
 * 客户关联子表计数：与当前大厦视图下的关联列表一致。
 * 合约／发票／退租／退按金按房间大厦（viewIds）；应收／收据按列表 constrain 的启用大厦。
 */
export function customerCountSelect(
  viewIds: string[],
  activeIds: string[],
): Prisma.CustomerCountOutputTypeSelect {
  const roomInView = { buildingId: { in: viewIds } };
  const roomActive = { buildingId: { in: activeIds } };
  return {
    occupants: true,
    requirements: true,
    contracts: { where: { room: roomInView } },
    invoices: { where: { room: roomInView } },
    receivables: { where: { invoice: { room: roomActive } } },
    receipts: {
      where: {
        OR: [
          { invoice: { room: roomActive } },
          { invoiceId: null, contract: { room: roomActive } },
          { receivable: { invoice: { room: roomActive } } },
          {
            allocations: {
              some: {
                OR: [
                  { invoice: { room: roomActive } },
                  { receivable: { invoice: { room: roomActive } } },
                ],
              },
            },
          },
          {
            invoiceId: null,
            contractId: null,
            receivableId: null,
            allocations: { none: {} },
          },
        ],
      },
    },
    contractSettlements: {
      where: { type: ContractSettlementType.VACATE, room: roomInView },
    },
    depositRefunds: { where: { room: roomInView } },
  };
}

export function customerInclude(viewIds: string[], activeIds: string[]) {
  return {
    _count: { select: customerCountSelect(viewIds, activeIds) },
    building: { select: { id: true, name: true } },
    agreementTemplate: { select: { id: true, name: true } },
    accountManagerUser: { select: auditUserSelect },
    primaryOccupant: { select: primaryOccupantSelect },
    ...auditUserInclude,
  };
}

export function customerListInclude(viewIds: string[], activeIds: string[]) {
  return {
    _count: { select: customerCountSelect(viewIds, activeIds) },
    building: { select: { id: true, name: true } },
    agreementTemplate: { select: { id: true, name: true } },
    accountManagerUser: { select: auditUserSelect },
    primaryOccupant: { select: primaryOccupantListSelect },
    ...auditUserInclude,
  };
}

const occupantInclude = {
  customer: { select: { id: true, customerCode: true, name: true } },
  ...auditUserInclude,
} as const;

/** 下拉/远程搜索用轻量字段 */
const occupantLiteSelect = {
  id: true,
  name: true,
  customerId: true,
  customerCode: true,
  relatedCustomerName: true,
  whatsapp: true,
  mobilePhone: true,
  email: true,
  customer: { select: { id: true, customerCode: true, name: true } },
} as const;

export {
  occupantInclude,
  occupantLiteSelect,
  primaryOccupantSelect,
  primaryOccupantListSelect,
};

function toPrimaryOccupantDto(
  row:
    | PrimaryOccupantRef
    | {
        id: string
        name: string
        whatsapp?: string
        mobilePhone?: string
        contactPhone?: string
        email?: string
        fax?: string
        address?: string
        notifyChannels?: string | null
        idCardNo?: string
        idCardImage?: string
        addressProofCopy?: string
        remark?: string
      }
    | null
    | undefined,
) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    whatsapp: row.whatsapp ?? '',
    mobilePhone: row.mobilePhone ?? '',
    contactPhone: row.contactPhone ?? '',
    email: row.email ?? '',
    fax: row.fax ?? '',
    address: row.address ?? '',
    notifyChannels: parseOccupantNotifyChannels(
      (row as { notifyChannels?: string | null }).notifyChannels,
    ),
    idCardNo: row.idCardNo ?? '',
    idCardImage: row.idCardImage ?? '',
    addressProofCopy: row.addressProofCopy ?? '',
    remark: row.remark ?? '',
  };
}

/** 客户在租／过往合约摘要（由占用状态合约推导） */
export type CustomerLeaseSummaryDto = {
  contractId: string
  contractCode: string
  roomId: string
  roomCode: string
  roomName: string
  occupancyMode: string
  partLabel: string
  status: string
  startDate: string
  endDate: string
}

export function toCustomerDto(
  row: CustomerWithRelations,
  extras?: {
    activeLeases?: CustomerLeaseSummaryDto[]
    pastLeases?: CustomerLeaseSummaryDto[]
  },
) {
  const primaryOccupant = toPrimaryOccupantDto(row.primaryOccupant);
  return {
    id: row.id,
    customerCode: row.customerCode,
    name: row.name,
    status: row.status,
    accountManagerId: row.accountManagerId,
    accountManager: auditActorLabel(row.accountManagerUser),
    companyNameZh: row.companyNameZh,
    companyNameEn: row.companyNameEn,
    businessRegNo: row.businessRegNo,
    businessNature: row.businessNature,
    businessRegCopy: row.businessRegCopy,
    remark: row.remark,
    source: row.source,
    buildingId: row.buildingId,
    buildingName: row.building?.name ?? '',
    agreementTemplateId: row.agreementTemplateId,
    agreementTemplateName: row.agreementTemplate?.name ?? '',
    primaryOccupantId: row.primaryOccupantId,
    primaryOccupant,
    /** 列表展示：主要联络人姓名（来自主要使用者） */
    primaryContact: primaryOccupant?.name ?? '',
    mobilePhone: primaryOccupant?.mobilePhone ?? '',
    occupantCount: row._count?.occupants ?? 0,
    requirementCount: row._count?.requirements ?? 0,
    contractCount: row._count?.contracts ?? 0,
    invoiceCount: row._count?.invoices ?? 0,
    receivableCount: row._count?.receivables ?? 0,
    receiptCount: row._count?.receipts ?? 0,
    terminationCount: row._count?.contractSettlements ?? 0,
    depositRefundCount: row._count?.depositRefunds ?? 0,
    /** 占用中合约对应的在租房间／合约 */
    activeLeases: extras?.activeLeases ?? [],
    /** 非占用中的过往合约（详情用；列表可为空） */
    pastLeases: extras?.pastLeases ?? [],
    createdBy: auditActorLabel(row.createdByUser),
    updatedBy: auditActorLabel(row.updatedByUser),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toOccupantDto(row: OccupantWithCustomer) {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customerId,
    customerCode: row.customerCode || row.customer?.customerCode || '',
    customerName: row.customer?.name || row.relatedCustomerName || '',
    relatedCustomerName: row.relatedCustomerName,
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
    createdBy: auditActorLabel(row.createdByUser),
    updatedBy: auditActorLabel(row.updatedByUser),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** 下拉选项轻量 DTO */
export function toOccupantLiteDto(row: {
  id: string;
  name: string;
  customerId: string | null;
  customerCode: string;
  relatedCustomerName: string;
  whatsapp: string;
  mobilePhone: string;
  email: string;
  customer?: Pick<Customer, 'id' | 'customerCode' | 'name'> | null;
}) {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customerId,
    customerCode: row.customerCode || row.customer?.customerCode || '',
    customerName: row.customer?.name || row.relatedCustomerName || '',
    relatedCustomerName: row.relatedCustomerName,
    whatsapp: row.whatsapp,
    mobilePhone: row.mobilePhone,
    contactPhone: '',
    email: row.email,
    fax: '',
    address: '',
    notifyChannels: [],
    idCardNo: '',
    idCardImage: '',
    addressProofCopy: '',
    remark: '',
    createdBy: '',
    updatedBy: '',
    createdAt: '',
    updatedAt: '',
  };
}
