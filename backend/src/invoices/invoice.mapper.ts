import type {
  Building,
  Contract,
  Customer,
  Invoice,
  InvoiceServiceDetail,
  Occupant,
  Room,
  User,
} from '@prisma/client'
import { Prisma } from '@prisma/client'
import { auditActorLabel, auditUserInclude, type AuditUserRef } from '../common/audit'
import { collectionStatusFromReceivableRows } from '../common/collection-status'
import { normalizeWhatsappPhone } from '../common/whatsapp-phone'

function iso(d: Date) {
  return d.toISOString()
}

function dateOnly(d: Date | null | undefined): string {
  if (!d) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function dateTimeMinute(d: Date | null | undefined): string {
  if (!d) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${y}-${m}-${day} ${hh}:${mm}`
}

function decimalToNumber(value: Prisma.Decimal | number | null | undefined): number | null {
  if (value == null) return null
  if (typeof value === 'number') return value
  return Number(value.toString())
}

type SalesManagerLite = Pick<User, 'id' | 'account' | 'displayName'>

export type InvoiceServiceDetailRow = InvoiceServiceDetail & {
  createdByUser?: AuditUserRef | null
}

export type InvoiceWithRelations = Invoice & {
  _count?: {
    receivables: number
    receipts: number
    receiptAllocations: number
    serviceDetails: number
  }
  contract?: Pick<Contract, 'id' | 'contractCode'> | null
  customer?:
    | (Pick<Customer, 'id' | 'customerCode' | 'name'> & {
        primaryOccupant?: Pick<
          Occupant,
          'whatsapp' | 'mobilePhone' | 'contactPhone' | 'email'
        > | null
      })
    | null
  room?:
    | (Pick<Room, 'id' | 'roomCode' | 'name' | 'sizeSqft' | 'buildingId'> & {
        building?: Pick<Building, 'id' | 'name'> | null
      })
    | null
  referredByCustomer?: Pick<Customer, 'id' | 'customerCode' | 'name'> | null
  salesManagerUser?: SalesManagerLite | null
  serviceDetails?: InvoiceServiceDetailRow[]
  receivables?: Array<{
    receivableAmount: Prisma.Decimal | number | null
    receivedAmount: Prisma.Decimal | number | null
    refundedAmount?: Prisma.Decimal | number | null
  }>
  createdByUser?: AuditUserRef | null
  updatedByUser?: AuditUserRef | null
}

function refundableNetFromReceivables(
  rows: Array<{
    receivedAmount?: Prisma.Decimal | number | null
    refundedAmount?: Prisma.Decimal | number | null
  }>,
): number {
  let net = 0
  for (const r of rows) {
    const received = Number(r.receivedAmount ?? 0)
    const refunded = Number(r.refundedAmount ?? 0)
    if (!Number.isFinite(received) && !Number.isFinite(refunded)) continue
    const cap = Math.max(0, (Number.isFinite(received) ? received : 0) - (Number.isFinite(refunded) ? refunded : 0))
    net += Math.round(cap * 100) / 100
  }
  return Math.round(net * 100) / 100
}

export const invoiceInclude = {
  _count: {
    select: {
      receivables: true,
      receipts: true,
      receiptAllocations: true,
      serviceDetails: true,
    },
  },
  receivables: {
    select: {
      receivableAmount: true,
      receivedAmount: true,
      refundedAmount: true,
    },
  },
  contract: { select: { id: true, contractCode: true } },
  customer: {
    select: {
      id: true,
      customerCode: true,
      name: true,
      primaryOccupant: {
        select: {
          whatsapp: true,
          mobilePhone: true,
          contactPhone: true,
          email: true,
        },
      },
    },
  },
  room: {
    select: {
      id: true,
      roomCode: true,
      name: true,
      sizeSqft: true,
      buildingId: true,
      building: { select: { id: true, name: true } },
    },
  },
  referredByCustomer: { select: { id: true, customerCode: true, name: true } },
  salesManagerUser: { select: { id: true, account: true, displayName: true } },
  serviceDetails: {
    orderBy: [
      { sortOrder: 'asc' },
      { createdAt: 'asc' },
    ] as Prisma.InvoiceServiceDetailOrderByWithRelationInput[],
    include: {
      createdByUser: auditUserInclude.createdByUser,
    },
  },
  ...auditUserInclude,
} as const

function salesManagerLabel(u?: SalesManagerLite | null) {
  if (!u) return ''
  return (u.displayName || '').trim() || u.account
}

/** 与手动发送 WhatsApp 相同：主使用者 WhatsApp → 发票号码 → 手机 → 联络电话 */
function resolveInvoiceSendWhatsapp(row: InvoiceWithRelations): string {
  const occupant = row.customer?.primaryOccupant
  for (const raw of [
    occupant?.whatsapp,
    row.whatsappNumber,
    occupant?.mobilePhone,
    occupant?.contactPhone,
  ]) {
    const p = normalizeWhatsappPhone(raw)
    if (p.startsWith('+') && p.length >= 8) return p
  }
  return ''
}

/** 与手动发送 Email 相同：客户主使用者电邮 */
function resolveInvoiceSendEmail(row: InvoiceWithRelations): string {
  const email = String(row.customer?.primaryOccupant?.email || '').trim()
  if (!email || !email.includes('@') || email.length < 5) return ''
  return email
}

export function toInvoiceServiceDetailDto(row: InvoiceServiceDetailRow) {
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    description: row.description,
    quantity: decimalToNumber(row.quantity),
    unitAmount: decimalToNumber(row.unitAmount),
    subtotal: decimalToNumber(row.subtotal),
    remark: row.remark,
    sortOrder: row.sortOrder,
    createdBy: auditActorLabel(row.createdByUser),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

export function toInvoiceDto(row: InvoiceWithRelations) {
  return {
    id: row.id,
    invoiceCode: row.invoiceCode ?? '',
    source: row.source || 'contract',
    contractId: row.contractId,
    contractCode: row.contract?.contractCode ?? '',
    customerId: row.customerId,
    customerCode: row.customer?.customerCode ?? '',
    customerName: row.customer?.name ?? '',
    roomId: row.roomId,
    roomCode: row.room?.roomCode ?? '',
    roomName: row.room?.name ?? '',
    roomSizeSqft: decimalToNumber(row.room?.sizeSqft),
    buildingId: row.room?.buildingId ?? row.room?.building?.id ?? '',
    buildingName: row.room?.building?.name ?? '',
    invoiceType: row.invoiceType,
    billingKind: row.billingKind,
    periodStart: dateOnly(row.periodStart),
    periodEnd: dateOnly(row.periodEnd),
    description: row.description,
    amount: decimalToNumber(row.amount),
    status: row.status,
    collectionStatus: collectionStatusFromReceivableRows(
      (row.receivables ?? []).map((r) => ({
        receivableAmount: decimalToNumber(r.receivableAmount),
        receivedAmount: decimalToNumber(r.receivedAmount),
        refundedAmount: decimalToNumber(r.refundedAmount),
      })),
      decimalToNumber(row.amount),
    ),
    /** 可退净挂账：Σ max(0, 已收 − 已退) */
    refundableNet: refundableNetFromReceivables(row.receivables ?? []),
    invoiceDate: dateOnly(row.invoiceDate),
    paymentDueDate: dateOnly(row.paymentDueDate),
    salesManagerId: row.salesManagerId,
    salesManager: salesManagerLabel(row.salesManagerUser),
    relatedReceivableRef: row.relatedReceivableRef,
    attachment: row.attachment,
    roomNameText: row.roomNameText,
    notes: row.notes,
    whatsappNumber: row.whatsappNumber,
    sendWhatsappTo: resolveInvoiceSendWhatsapp(row),
    sendEmailTo: resolveInvoiceSendEmail(row),
    shortTermRentalCode: row.shortTermRentalCode,
    rentalStartDate: dateTimeMinute(row.rentalStartDate),
    rentalEndDate: dateTimeMinute(row.rentalEndDate),
    rentalDurationText: row.rentalDurationText || '',
    referredByCustomerId: row.referredByCustomerId,
    referredByCustomerCode: row.referredByCustomer?.customerCode ?? '',
    referredByCustomerName: row.referredByCustomer?.name ?? '',
    remark: row.remark,
    changeLog: row.changeLog || '',
    serviceDetails: (row.serviceDetails ?? []).map(toInvoiceServiceDetailDto),
    receivableCount: row._count?.receivables ?? 0,
    receiptCount: row._count?.receiptAllocations ?? row._count?.receipts ?? 0,
    serviceDetailCount: row._count?.serviceDetails ?? row.serviceDetails?.length ?? 0,
    createdBy: auditActorLabel(row.createdByUser),
    updatedBy: auditActorLabel(row.updatedByUser),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}
