import type { ScheduledJobTaskParams } from './scheduled-job-task-params'

/** 自动任务处理器键（代码注册；库表 handler_key 与此对齐） */
export const HANDLER_RENT_INVOICE_DUE = 'rent_invoice_due'
export const HANDLER_WHATSAPP_PAYMENT_REMINDER = 'whatsapp_payment_reminder'
export const HANDLER_WHATSAPP_FINAL_DUE = 'whatsapp_final_due'
export const HANDLER_WHATSAPP_LATE_FEE = 'whatsapp_late_fee'
export const HANDLER_WHATSAPP_RECEIPT_CONFIRM = 'whatsapp_receipt_confirm'

export type ScheduledJobHandlerResult = {
  message?: string
  /** 有业务失败时置 true（任务日志记为 failed，并保留原因于 message） */
  failed?: boolean
}

export type ScheduledJobHandlerContext = {
  jobId: string
  taskParams: ScheduledJobTaskParams
}

export type ScheduledJobHandler = (
  ctx: ScheduledJobHandlerContext,
) => Promise<ScheduledJobHandlerResult>

export type ScheduledJobHandlerMeta = {
  labelZh: string
  labelEn: string
  descriptionZh: string
  /** 调度形态：recurring=周期；event=业务事件触发（无时刻） */
  scheduleKind: 'recurring' | 'event'
  /** WhatsApp 渠道默认模板分类编码（任务参数可改） */
  whatsappCategoryCode?: string
  /** WhatsApp 渠道默认模板分类显示名 */
  whatsappCategoryLabel?: string
}

export const SCHEDULED_JOB_HANDLER_META: Record<string, ScheduledJobHandlerMeta> = {
  [HANDLER_RENT_INVOICE_DUE]: {
    labelZh: '租金自動開票（繳費期前）',
    labelEn: 'Auto rent invoice (lead days)',
    descriptionZh:
      '為「租賃中」合約按本任務「提前天數」開立租金發票，收款期限按「偏移天數」相對繳費期起日計算；若發送方式含 WhatsApp／Email 且大廈已「啟用通知」，開票成功後一併發送（WhatsApp「周期繳費發票模板」／Email 租金賬單 + PDF）。SMS 暫未接通。',
    scheduleKind: 'recurring',
    whatsappCategoryCode: 'monthly_invoice',
    whatsappCategoryLabel: '周期繳費發票模板',
  },
  [HANDLER_WHATSAPP_PAYMENT_REMINDER]: {
    labelZh: '繳費提醒（期限前）',
    labelEn: 'Payment reminder (before due)',
    descriptionZh:
      '收款期限前 N 天（不含收款日）每日催繳：WhatsApp「周期繳費發票模板」及／或 Email（系統郵件模板 monthly_invoice + PDF）；僅對已「啟用通知」的大廈發送。SMS 暫未接通。',
    scheduleKind: 'recurring',
    whatsappCategoryCode: 'monthly_invoice',
    whatsappCategoryLabel: '周期繳費發票模板',
  },
  [HANDLER_WHATSAPP_FINAL_DUE]: {
    labelZh: '最後繳費日',
    labelEn: 'Final payment day',
    descriptionZh:
      '收款期限當天仍未繳時按發送方式通知：WhatsApp「最後繳費日模板」及／或 Email（系統郵件模板 payment_reminder + PDF）；僅對已「啟用通知」的大廈發送。SMS 暫未接通。',
    scheduleKind: 'recurring',
    whatsappCategoryCode: 'payment_reminder',
    whatsappCategoryLabel: '最後繳費日模板',
  },
  [HANDLER_WHATSAPP_LATE_FEE]: {
    labelZh: '逾期手續費',
    labelEn: 'Overdue handling fee',
    descriptionZh:
      '按本任務間隔／基數開手續費票，並可按發送方式通知「逾期手續費提醒模板」；開票對全部大廈生效，發送僅限已「啟用通知」的大廈。Email／SMS 暫未接通。',
    scheduleKind: 'recurring',
    whatsappCategoryCode: 'overdue_handling_fee',
    whatsappCategoryLabel: '逾期手續費提醒模板',
  },
  [HANDLER_WHATSAPP_RECEIPT_CONFIRM]: {
    labelZh: '收據確認（收款後）',
    labelEn: 'Receipt confirmation (after payment)',
    descriptionZh:
      '收款完成並生成收據後按發送方式自動發送：WhatsApp「收據確認模板」及／或 Email（正文確認 + PDF 附件）；無執行時刻，由業務事件觸發。僅對已「啟用通知」的大廈發送。SMS 暫未接通。',
    scheduleKind: 'event',
    whatsappCategoryCode: 'receipt_confirm',
    whatsappCategoryLabel: '收據確認模板',
  },
}
