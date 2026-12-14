/**
 * 邮件模板可插入字段白名单。
 * 业务字段优先与列印模板 field-dictionary 键名／中文说明一致，降低学习成本。
 */

import {
  INVOICE_FIELD_DICTIONARY,
  RECEIPT_FIELD_DICTIONARY,
  type DocumentFieldDef,
} from '../document-templates/field-dictionary'
import type { MailTemplateFieldDomain } from './mail-template.codes'

export type MailFieldDef = {
  key: string
  labelZh: string
  labelEn: string
  domain: MailTemplateFieldDomain
  note?: string
}

/** 邮件日期字段统一说明（列印模板多为 DD/MM/YYYY，邮件用 YYYY-MM-DD） */
const MAIL_DATE_KEYS = new Set(['invoiceDate', 'paymentDueDate', 'paymentDate'])

function fromDoc(
  domain: 'invoice' | 'receipt',
  rows: DocumentFieldDef[],
  labelEnFallback: Record<string, string> = {},
): MailFieldDef[] {
  return rows
    .filter((r) => !r.deprecated && !r.loop)
    .map((r) => ({
      key: r.key,
      labelZh: r.label,
      labelEn: labelEnFallback[r.key] || r.key,
      domain,
      note: MAIL_DATE_KEYS.has(r.key) ? '格式 YYYY-MM-DD，如 2026-11-30' : r.note,
    }))
}

/** 系统类（重置密码等；列印模板无对应字段） */
const SYSTEM_FIELDS: MailFieldDef[] = [
  {
    key: 'code',
    labelZh: '驗證碼',
    labelEn: 'Verification code',
    domain: 'system',
  },
  {
    key: 'accountLabel',
    labelZh: '帳號標識（登入名／郵箱）',
    labelEn: 'Account label',
    domain: 'system',
  },
]

const INVOICE_LABEL_EN: Record<string, string> = {
  invoiceCode: 'Invoice code',
  invoiceDate: 'Invoice date',
  paymentDueDate: 'Payment due date',
  customerName: 'Customer name',
  customerCode: 'Customer code',
  roomName: 'Room name',
  roomCode: 'Room code',
  address: 'Building address',
  buildingName: 'Building name',
  buildingAddress: 'Building address (ZH)',
  buildingAddressEn: 'Building address (EN)',
  contractCode: 'Contract code',
  invoiceType: 'Invoice type',
  description: 'Description',
  amount: 'Amount',
  subtotal: 'Subtotal',
}

const RECEIPT_LABEL_EN: Record<string, string> = {
  paymentDate: 'Payment date',
  paymentDateLong: 'Payment date (long EN)',
  customerName: 'Customer name',
  customerCode: 'Customer code',
  amount: 'Amount',
  amountRaw: 'Amount (raw)',
  receiptCode: 'Receipt code',
  invoiceCode: 'Invoice code',
  contractCode: 'Contract code',
  receivableCode: 'Receivable code',
  paymentMethod: 'Payment method',
  remark: 'Remark',
  roomCode: 'Room code',
  roomName: 'Room name',
  buildingName: 'Building name',
  buildingAddress: 'Building address (ZH)',
  buildingAddressEn: 'Building address (EN)',
  companyNameZh: 'Company name (ZH)',
  companyNameEn: 'Company name (EN)',
}

/** 最後繳費日／催繳提醒（對齊 WhatsApp reminder 字段 + 列印常用鍵） */
const REMINDER_FIELDS: MailFieldDef[] = [
  {
    key: 'customerName',
    labelZh: '客戶名稱',
    labelEn: 'Customer name',
    domain: 'reminder',
  },
  {
    key: 'roomCode',
    labelZh: '房間編號',
    labelEn: 'Room code',
    domain: 'reminder',
  },
  {
    key: 'invoiceCode',
    labelZh: '發票編號',
    labelEn: 'Invoice code',
    domain: 'reminder',
  },
  {
    key: 'daynum',
    labelZh: '繳費剩餘天數文案（末日「今」／其它為數字）',
    labelEn: 'Pay-within days text (“今” on due day, else number)',
    domain: 'reminder',
  },
  {
    key: 'daysLate',
    labelZh: '已逾期天數',
    labelEn: 'Days overdue',
    domain: 'reminder',
  },
  {
    key: 'lateFeeAmount',
    labelZh: '逾期手續費合計（天數×基數）',
    labelEn: 'Late fee amount (days × base)',
    domain: 'reminder',
    note: '模板可寫 ${lateFeeAmount}；舊占位 handing_fee 亦可',
  },
  {
    key: 'lateFeeBaseAmount',
    labelZh: '手續費基數（元／天）',
    labelEn: 'Late fee base amount (per day)',
    domain: 'reminder',
    note: '取自自動任務「逾期手續費」基數；模板寫 ${lateFeeBaseAmount}/天',
  },
  {
    key: 'paymentDueDate',
    labelZh: '收款期限',
    labelEn: 'Payment due date',
    domain: 'reminder',
    note: '格式 YYYY-MM-DD，如 2026-11-30',
  },
  {
    key: 'buildingName',
    labelZh: '大廈名稱',
    labelEn: 'Building name',
    domain: 'reminder',
  },
]

export const MAIL_FIELD_CATALOG: MailFieldDef[] = [
  ...SYSTEM_FIELDS,
  ...fromDoc('invoice', INVOICE_FIELD_DICTIONARY, INVOICE_LABEL_EN),
  ...fromDoc('receipt', RECEIPT_FIELD_DICTIONARY, RECEIPT_LABEL_EN),
  ...REMINDER_FIELDS,
]

export function listMailFields(domain?: MailTemplateFieldDomain | null): MailFieldDef[] {
  const d = String(domain || '').trim() as MailTemplateFieldDomain
  if (d === 'system' || d === 'invoice' || d === 'receipt' || d === 'reminder') {
    return MAIL_FIELD_CATALOG.filter((f) => f.domain === d)
  }
  return [...MAIL_FIELD_CATALOG]
}
