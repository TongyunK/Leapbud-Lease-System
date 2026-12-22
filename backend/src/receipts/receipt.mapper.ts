import type {
  Contract,
  Customer,
  Invoice,
  Occupant,
  Receipt,
  ReceiptAttachment,
  Receivable,
} from '@prisma/client'
import { Prisma } from '@prisma/client'
import { auditActorLabel, auditUserInclude, type AuditUserRef } from '../common/audit'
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

function decimalToNumber(value: Prisma.Decimal | number | null | undefined): number | null {
  if (value == null) return null
  if (typeof value === 'number') return value
  return Number(value.toString())
}

/** 收据附件行（与 Prisma ReceiptAttachment 对齐） */
export type ReceiptAttachmentRow = Pick<
  ReceiptAttachment,
  'id' | 'receiptId' | 'fileName' | 'storageKey' | 'sortOrder'
>

/** 真正外部地址（无本地文件） */
export function isExternalReceiptAttachmentKey(storageKey: string): boolean {
  const key = (storageKey || '').trim()
  return /^https?:\/\//i.test(key)
}

/** 去掉前导 /，得到相对 uploads 根的路径 */
export function receiptAttachmentStorageRel(storageKey: string): string {
  return (storageKey || '').trim().replace(/^\/+/, '')
}

/**
 * 浏览器可直链的附件 URL（由入口 Nginx /files/ 静态提供）。
 * 相对键 receipts/... 或 attachments/... → /files/...
 */
export function receiptAttachmentPublicUrl(storageKey: string): string | undefined {
  const key = (storageKey || '').trim()
  if (!key) return undefined
  if (/^https?:\/\//i.test(key)) return key
  const rel = receiptAttachmentStorageRel(key)
  if (!rel || rel.includes('..')) return undefined
  return `/files/${rel}`
}

export function toReceiptAttachmentDto(row: ReceiptAttachmentRow) {
  const storageKey = row.storageKey ?? ''
  return {
    id: row.id,
    receiptId: row.receiptId,
    fileName: row.fileName,
    sortOrder: row.sortOrder,
    publicUrl: receiptAttachmentPublicUrl(storageKey),
  }
}

export type ReceiptAllocationRow = {
  id: string
  receiptId: string
  receivableId: string
  invoiceId: string | null
  amount: Prisma.Decimal | number
  sortOrder: number
  remark: string
  receivable?:
    | (Pick<Receivable, 'id' | 'receivableCode' | 'invoiceId'> & {
        invoice?: Pick<Invoice, 'id' | 'invoiceCode'> | null
      })
    | null
}

export type ReceiptRefundItemLite = {
  amount: Prisma.Decimal | number
  refundOrder?: { status: string } | null
}

export type ReceiptWithRelations = Receipt & {
  customer?:
    | (Pick<Customer, 'id' | 'customerCode' | 'name'> & {
        primaryOccupant?: Pick<
          Occupant,
          'whatsapp' | 'mobilePhone' | 'contactPhone' | 'email'
        > | null
      })
    | null
  contract?: Pick<Contract, 'id' | 'contractCode'> | null
  invoice?: Pick<Invoice, 'id' | 'invoiceCode' | 'whatsappNumber'> | null
  receivable?: Pick<Receivable, 'id' | 'receivableCode'> | null
  allocations?: ReceiptAllocationRow[]
  attachments?: ReceiptAttachmentRow[]
  /** 关联退款明细（只读派生已退状态） */
  refundItems?: ReceiptRefundItemLite[]
  createdByUser?: AuditUserRef | null
  updatedByUser?: AuditUserRef | null
  _count?: { cashFlows: number }
}

export const receiptAllocationInclude = {
  receivable: {
    select: {
      id: true,
      receivableCode: true,
      invoiceId: true,
      invoice: { select: { id: true, invoiceCode: true } },
    },
  },
} as const

function refundedAmountFromItems(items: ReceiptRefundItemLite[] | undefined): number {
  let sum = 0
  for (const it of items || []) {
    const st = String(it.refundOrder?.status || '').trim()
    if (st === 'cancelled') continue
    const n = Number(it.amount?.toString?.() ?? it.amount ?? 0)
    if (!Number.isFinite(n) || n <= 0) continue
    sum += Math.round(n * 100) / 100
  }
  return Math.round(sum * 100) / 100
}

function receiptRefundStatus(
  amount: number | null | undefined,
  refunded: number,
): 'none' | 'partial' | 'full' {
  if (refunded <= 0.009) return 'none'
  const due = Math.round(Math.max(0, Number(amount) || 0) * 100) / 100
  if (due <= 0.009) return refunded > 0.009 ? 'full' : 'none'
  if (refunded + 0.009 >= due) return 'full'
  return 'partial'
}

/** 勿整体 as const：allocations.orderBy 需可变数组以兼容 Prisma Include */
export const receiptInclude: Prisma.ReceiptInclude = {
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
  contract: { select: { id: true, contractCode: true } },
  invoice: { select: { id: true, invoiceCode: true, whatsappNumber: true } },
  receivable: { select: { id: true, receivableCode: true } },
  allocations: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: receiptAllocationInclude,
  },
  attachments: { orderBy: { sortOrder: 'asc' } },
  refundItems: {
    select: {
      amount: true,
      refundOrder: { select: { status: true } },
    },
  },
  _count: { select: { cashFlows: true } },
  ...auditUserInclude,
}

/** 与手动发送 WhatsApp 相同：主使用者 WhatsApp → 关联发票号码 → 手机 → 联络电话 */
function resolveReceiptSendWhatsapp(row: ReceiptWithRelations): string {
  const occupant = row.customer?.primaryOccupant
  for (const raw of [
    occupant?.whatsapp,
    row.invoice?.whatsappNumber,
    occupant?.mobilePhone,
    occupant?.contactPhone,
  ]) {
    const p = normalizeWhatsappPhone(raw)
    if (p.startsWith('+') && p.length >= 8) return p
  }
  return ''
}

/** 与手动发送 Email 相同：客户主使用者电邮 */
function resolveReceiptSendEmail(row: ReceiptWithRelations): string {
  const email = String(row.customer?.primaryOccupant?.email || '').trim()
  if (!email || !email.includes('@') || email.length < 5) return ''
  return email
}

function joinUniqueCodes(codes: Array<string | null | undefined>) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of codes) {
    const c = (raw || '').trim()
    if (!c || seen.has(c)) continue
    seen.add(c)
    out.push(c)
  }
  return out.join(', ')
}

export function toReceiptAllocationDto(row: ReceiptAllocationRow) {
  const invoiceId = row.invoiceId || row.receivable?.invoiceId || null
  const invoiceCode = row.receivable?.invoice?.invoiceCode ?? ''
  return {
    id: row.id,
    receiptId: row.receiptId,
    receivableId: row.receivableId,
    receivableCode: row.receivable?.receivableCode ?? '',
    invoiceId,
    invoiceCode,
    amount: decimalToNumber(row.amount),
    sortOrder: row.sortOrder,
    remark: row.remark || '',
  }
}

export function toReceiptDto(row: ReceiptWithRelations) {
  const allocations = (row.allocations ?? []).map(toReceiptAllocationDto)
  const invoiceCodeFromAlloc = joinUniqueCodes(allocations.map((a) => a.invoiceCode))
  const receivableCodeFromAlloc = joinUniqueCodes(allocations.map((a) => a.receivableCode))
  const headerInvoiceCode = row.invoice?.invoiceCode ?? ''
  const headerReceivableCode = row.receivable?.receivableCode ?? ''
  const amount = decimalToNumber(row.amount)
  const refundedAmount = refundedAmountFromItems(row.refundItems)
  return {
    id: row.id,
    receiptCode: row.receiptCode,
    kind: row.kind,
    customerId: row.customerId,
    customerCode: row.customer?.customerCode ?? '',
    customerName: row.customer?.name ?? '',
    contractId: row.contractId,
    contractCode: row.contract?.contractCode ?? '',
    invoiceId: row.invoiceId,
    invoiceCode: invoiceCodeFromAlloc || headerInvoiceCode,
    receivableId: row.receivableId,
    receivableCode: receivableCodeFromAlloc || headerReceivableCode,
    paymentDate: dateOnly(row.paymentDate),
    paymentMethod: row.paymentMethod,
    amount,
    /** 关联未取消退款明细合计（只读派生） */
    refundedAmount,
    /** none=无退；partial=部分退；full=已全额退 */
    refundStatus: receiptRefundStatus(amount, refundedAmount),
    remark: row.remark,
    sendWhatsappTo: resolveReceiptSendWhatsapp(row),
    sendEmailTo: resolveReceiptSendEmail(row),
    allocations,
    attachments: (row.attachments ?? []).map(toReceiptAttachmentDto),
    cashFlowCount: row._count?.cashFlows ?? 0,
    changeLog: row.changeLog,
    createdBy: auditActorLabel(row.createdByUser),
    updatedBy: auditActorLabel(row.updatedByUser),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}
