import type { WhatsappSendLogRecord } from '@/types/whatsapp-send-log'

export const WHATSAPP_SEND_LOG_IO_FIELD_KEYS = [
  'sendCode',
  'providerMessageId',
  'status',
  'sendContent',
  'sendType',
  'templateCode',
  'categoryCode',
  'fromNumber',
  'toNumber',
  'customerName',
  'customerCode',
  'contractCode',
  'roomCode',
  'invoiceCode',
  'receiptCode',
  'sendMode',
  'content',
  'attachment',
  'createdBy',
  'createdAt',
  'updatedAt',
] as const

export type WhatsappSendLogIoFieldKey = (typeof WHATSAPP_SEND_LOG_IO_FIELD_KEYS)[number]

type Translate = (key: string, values?: Record<string, unknown>) => string

function fieldHeader(key: WhatsappSendLogIoFieldKey, t: Translate): string {
  if (key === 'createdBy' || key === 'createdAt') return t(`common.${key}`)
  return t(`whatsappSendLog.fields.${key}`)
}

const HEADER_ALIASES: Record<WhatsappSendLogIoFieldKey, string[]> = {
  sendCode: ['發送編號', '发送编号'],
  providerMessageId: ['發送 ID', '发送 ID', 'Send ID'],
  status: ['狀態', '状态'],
  sendContent: ['發送內容', '发送内容'],
  sendType: ['發送類型', '发送类型'],
  templateCode: ['模板編碼', '模板编码', 'Template code'],
  categoryCode: ['分類編碼', '分类编码'],
  fromNumber: ['發送方號碼', '发送方号码'],
  toNumber: ['接收方號碼', '接收方号码'],
  customerName: ['客戶名稱', '客户名称'],
  customerCode: ['客戶編號', '客户编号'],
  contractCode: ['合約編號', '合约编号'],
  roomCode: ['房間編號', '房间编号'],
  invoiceCode: ['發票編號', '发票编号'],
  receiptCode: ['收據編號', '收据编号'],
  sendMode: ['發送模式', '发送模式'],
  content: ['模板內容', '模板内容'],
  attachment: ['附件'],
  createdBy: ['創建人', '创建人'],
  createdAt: ['發送時間', '发送时间', '創建時間', '创建时间'],
  updatedAt: ['更新時間', '更新时间'],
}

function sendContentText(row: WhatsappSendLogRecord, t: Translate): string {
  const code = (row.categoryCode || '').trim()
  if (code) {
    const key = `whatsappSendLog.sendContent.${code}`
    const translated = t(key)
    if (translated !== key) return translated
  }
  return (row.sendContent || row.sendType || '').trim()
}

export function whatsappSendLogToIoRow(
  row: WhatsappSendLogRecord,
  t: Translate,
): Record<string, string> {
  const h = (key: WhatsappSendLogIoFieldKey) => fieldHeader(key, t)
  return {
    [h('sendCode')]: row.sendCode || '',
    [h('providerMessageId')]: row.providerMessageId || '',
    [h('status')]: row.status || '',
    [h('sendContent')]: sendContentText(row, t),
    [h('sendType')]: row.sendType || '',
    [h('templateCode')]: row.templateCode || '',
    [h('categoryCode')]: row.categoryCode || '',
    [h('fromNumber')]: row.fromNumber || '',
    [h('toNumber')]: row.toNumber || '',
    [h('customerName')]: row.customerName || '',
    [h('customerCode')]: row.customerCode || '',
    [h('contractCode')]: row.contractCode || '',
    [h('roomCode')]: row.roomCode || '',
    [h('invoiceCode')]: row.invoiceCode || '',
    [h('receiptCode')]: row.receiptCode || '',
    [h('sendMode')]: row.sendMode || '',
    [h('content')]: row.content || '',
    [h('attachment')]: row.attachment || '',
    [h('createdBy')]: row.createdBy || '',
    [h('createdAt')]: row.createdAt || '',
    [h('updatedAt')]: row.updatedAt || '',
  }
}

export function whatsappSendLogIoTemplateExampleRow(
  t: Translate,
): Record<string, string> {
  const h = (key: WhatsappSendLogIoFieldKey) => fieldHeader(key, t)
  return {
    [h('sendCode')]: '',
    [h('providerMessageId')]: '',
    [h('status')]: 'accepted',
    [h('sendContent')]: t('whatsappSendLog.sendContent.receipt_confirm'),
    [h('sendType')]: '收據確認',
    [h('templateCode')]: 'receipt_confirmation',
    [h('categoryCode')]: 'receipt_confirm',
    [h('fromNumber')]: '+85260000000',
    [h('toNumber')]: '+85265500398',
    [h('customerName')]: '',
    [h('customerCode')]: '',
    [h('contractCode')]: '',
    [h('roomCode')]: '',
    [h('invoiceCode')]: '',
    [h('receiptCode')]: '',
    [h('sendMode')]: 'direct',
    [h('content')]: '',
    [h('attachment')]: '',
    [h('createdBy')]: '',
    [h('createdAt')]: '',
    [h('updatedAt')]: '',
  }
}

function cellStr(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return String(v).trim()
}

export function pickWhatsappSendLogIoValue(
  row: Record<string, unknown>,
  key: WhatsappSendLogIoFieldKey,
  t: Translate,
): string {
  const headers = [fieldHeader(key, t), ...(HEADER_ALIASES[key] || [])]
  for (const h of headers) {
    if (h in row) return cellStr(row[h])
  }
  const normalized = new Map(Object.keys(row).map((k) => [k.replace(/\s+/g, ''), row[k]]))
  for (const h of headers) {
    const hit = normalized.get(h.replace(/\s+/g, ''))
    if (hit !== undefined) return cellStr(hit)
  }
  return ''
}

export type WhatsappSendLogImportPayload = {
  sendCode?: string
  toNumber: string
  fromNumber?: string
  providerMessageId?: string
  status?: string
  templateCode?: string
  categoryCode?: string
  sendType?: string
  sendMode?: string
  customerName?: string
  customerCode?: string
  contractCode?: string
  roomCode?: string
  invoiceCode?: string
  receiptCode?: string
  content?: string
  attachment?: string
}

export function rowToWhatsappSendLogIoPayload(
  row: Record<string, unknown>,
  t: Translate,
): WhatsappSendLogImportPayload | null {
  const toNumber = pickWhatsappSendLogIoValue(row, 'toNumber', t)
  if (!toNumber) return null
  return {
    sendCode: pickWhatsappSendLogIoValue(row, 'sendCode', t) || undefined,
    toNumber,
    fromNumber: pickWhatsappSendLogIoValue(row, 'fromNumber', t) || undefined,
    providerMessageId: pickWhatsappSendLogIoValue(row, 'providerMessageId', t) || undefined,
    status: pickWhatsappSendLogIoValue(row, 'status', t) || undefined,
    templateCode: pickWhatsappSendLogIoValue(row, 'templateCode', t) || undefined,
    categoryCode: pickWhatsappSendLogIoValue(row, 'categoryCode', t) || undefined,
    sendType: pickWhatsappSendLogIoValue(row, 'sendType', t) || undefined,
    sendMode: pickWhatsappSendLogIoValue(row, 'sendMode', t) || undefined,
    customerName: pickWhatsappSendLogIoValue(row, 'customerName', t) || undefined,
    customerCode: pickWhatsappSendLogIoValue(row, 'customerCode', t) || undefined,
    contractCode: pickWhatsappSendLogIoValue(row, 'contractCode', t) || undefined,
    roomCode: pickWhatsappSendLogIoValue(row, 'roomCode', t) || undefined,
    invoiceCode: pickWhatsappSendLogIoValue(row, 'invoiceCode', t) || undefined,
    receiptCode: pickWhatsappSendLogIoValue(row, 'receiptCode', t) || undefined,
    content: pickWhatsappSendLogIoValue(row, 'content', t) || undefined,
    attachment: pickWhatsappSendLogIoValue(row, 'attachment', t) || undefined,
  }
}
