/**
 * WhatsApp 模板参数可绑定字段白名单（代码维护；UI 仅可点选）。
 * key 写入 WhatsappTemplateCategory.paramRecipe.body／header.field。
 */

export type WhatsappFieldDomain = 'common' | 'receipt' | 'invoice' | 'reminder'

export type WhatsappFieldDef = {
  /** 配方中的稳定键 */
  key: string
  /** 繁體中文說明（管理端；隨介面語言切換） */
  labelZh: string
  /** 英文說明 */
  labelEn: string
  /** 適用業務域；common 表示通用 */
  domains: WhatsappFieldDomain[]
  /** 是否適合作為 header 媒體 URL 來源 */
  media?: boolean
}

export const WHATSAPP_FIELD_CATALOG: WhatsappFieldDef[] = [
  {
    key: 'customerName',
    labelZh: '客戶名稱',
    labelEn: 'Customer name',
    domains: ['common', 'receipt', 'invoice', 'reminder'],
  },
  {
    key: 'receiptDate',
    labelZh: '收據日期',
    labelEn: 'Receipt date',
    domains: ['receipt'],
  },
  {
    key: 'receiptCode',
    labelZh: '收據編號',
    labelEn: 'Receipt code',
    domains: ['receipt'],
  },
  {
    key: 'documentUrl',
    labelZh: '附件／PDF 鏈接',
    labelEn: 'Document / PDF URL',
    domains: ['common', 'receipt', 'invoice'],
    media: true,
  },
  {
    key: 'invoiceDate',
    labelZh: '發票日期',
    labelEn: 'Invoice date',
    domains: ['invoice', 'reminder'],
  },
  {
    key: 'invoiceCode',
    labelZh: '發票編號',
    labelEn: 'Invoice code',
    domains: ['invoice', 'reminder'],
  },
  {
    key: 'amount',
    labelZh: '金額',
    labelEn: 'Amount',
    domains: ['receipt', 'invoice', 'reminder'],
  },
  {
    key: 'dueDate',
    labelZh: '到期日',
    labelEn: 'Due date',
    domains: ['invoice', 'reminder'],
  },
  {
    /**
     * 舊系統 daynum：拼進「在 {{daynum}} 天內繳費」。
     * 收款期限當天為「今」→「今日內」；期限前為數字（如 1／2）。
     */
    key: 'daynum',
    labelZh: '繳費剩餘天數文案（末日「今」／其它為數字；逾期或缺省兜底「今」）',
    labelEn: 'Pay-within days text (“今” on due day, else number; fallback “今”)',
    domains: ['invoice', 'reminder'],
  },
  {
    /** 距源票收款期限已過去的天數（逾期手續費提醒用） */
    key: 'daysLate',
    labelZh: '已逾期天數',
    labelEn: 'Days overdue',
    domains: ['invoice', 'reminder'],
  },
  {
    /** 逾期手續費金額 = 已逾期天數 × 手續費基數 */
    key: 'lateFeeAmount',
    labelZh: '逾期手續費金額（天數×基數）',
    labelEn: 'Late fee amount (days × base)',
    domains: ['invoice', 'reminder'],
  },
  {
    key: 'buildingName',
    labelZh: '大廈名稱',
    labelEn: 'Building name',
    domains: ['common', 'receipt', 'invoice', 'reminder'],
  },
  {
    key: 'roomCode',
    labelZh: '房間編號',
    labelEn: 'Room code',
    domains: ['common', 'receipt', 'invoice', 'reminder'],
  },
  {
    key: 'roomName',
    labelZh: '房間名稱',
    labelEn: 'Room name',
    domains: ['common', 'receipt', 'invoice', 'reminder'],
  },
  {
    key: 'imageUrl',
    labelZh: '圖片鏈接',
    labelEn: 'Image URL',
    domains: ['common', 'invoice', 'reminder'],
    media: true,
  },
]

const KEY_SET = new Set(WHATSAPP_FIELD_CATALOG.map((f) => f.key))

export function isWhatsappFieldKey(key: string): boolean {
  return KEY_SET.has(String(key || '').trim())
}

export function whatsappFieldByKey(key: string): WhatsappFieldDef | undefined {
  return WHATSAPP_FIELD_CATALOG.find((f) => f.key === key)
}

export function listWhatsappFields(domain?: WhatsappFieldDomain): WhatsappFieldDef[] {
  if (!domain) return [...WHATSAPP_FIELD_CATALOG]
  return WHATSAPP_FIELD_CATALOG.filter(
    (f) => f.domains.includes('common') || f.domains.includes(domain),
  )
}
