export type ScheduledJobRecurrence =
  | 'daily'
  | 'weekly'
  | 'monthly_days'
  | 'monthly_weekday'
  | 'yearly'

export type ScheduledJobScheduleKind = 'recurring' | 'once' | 'event'

export type ScheduledJobChannel = 'whatsapp' | 'email' | 'sms'

/** 自动任务业务参数（落库 task_params） */
export type ScheduledJobTaskParams = {
  /** 租金开票提前天数 */
  rentInvoiceLeadDays?: number
  /** 收款期限相对缴费期起日偏移天数 */
  paymentDueOffsetDays?: number
  /** 收款期限前催缴天数（不含收款日） */
  reminderDaysBeforeDue?: number
  /** 逾期手续费间隔天数 */
  lateFeeIntervalDays?: number
  /** 逾期手续费基数 */
  lateFeeBaseAmount?: number
  /** @deprecated 请用 sendEnabled */
  lateFeeNotifyEnabled?: boolean
  /** 是否发送（关则只跑开票／扫描，不走渠道） */
  sendEnabled?: boolean
  /** 发送方式 */
  channels?: ScheduledJobChannel[]
  /** WhatsApp 模板分类编码（可改） */
  whatsappCategoryCode?: string
}

export type ScheduledJobRecord = {
  id: string
  code: string
  name: string
  handlerKey: string
  handlerLabel: string
  handlerDescription: string
  /** WhatsApp 绑定模板分类编码 */
  whatsappCategoryCode?: string
  /** WhatsApp 绑定模板分类显示名 */
  whatsappCategoryLabel?: string
  enabled: boolean
  scheduleKind: ScheduledJobScheduleKind | string
  recurrence: ScheduledJobRecurrence | string
  runTime: string
  recurrenceConfig: string
  onceAt: string | null
  lastRunAt: string | null
  lastRunAtDisplay: string | null
  lastRunStatus: string
  lastRunMessage: string
  nextRunAt: string | null
  nextRunAtDisplay: string | null
  sortOrder: number
  remark: string
  taskParams?: ScheduledJobTaskParams | null
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
}

export type ScheduledJobHandlerOption = {
  key: string
  label: string
  description: string
  scheduleKind?: string
  whatsappCategoryCode?: string
  whatsappCategoryLabel?: string
}

export type ScheduledJobLogRecord = {
  id: string
  jobId: string
  trigger: string
  startedAt: string
  startedAtDisplay: string | null
  finishedAt: string | null
  finishedAtDisplay: string | null
  status: string
  message: string
}

export type UpdateScheduledJobPayload = {
  name?: string
  enabled?: boolean
  recurrence?: string
  runTime?: string
  recurrenceConfig?: string
  remark?: string
  taskParams?: ScheduledJobTaskParams
}
