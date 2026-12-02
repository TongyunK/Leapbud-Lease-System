/** 系统预置邮件场景基名（发送时拼模板编码：{scene}_zh／{scene}_en） */

export const MAIL_TEMPLATE_PASSWORD_RESET = 'password_reset'
export const MAIL_TEMPLATE_MONTHLY_INVOICE = 'monthly_invoice'
export const MAIL_TEMPLATE_PAYMENT_REMINDER = 'payment_reminder'
export const MAIL_TEMPLATE_OVERDUE_HANDLING_FEE = 'overdue_handling_fee'
export const MAIL_TEMPLATE_RECEIPT_CONFIRM = 'receipt_confirm'

export type MailTemplateFieldDomain = 'system' | 'invoice' | 'receipt' | 'reminder'

export const MAIL_TEMPLATE_SYSTEM_CODES = [
  MAIL_TEMPLATE_PASSWORD_RESET,
  MAIL_TEMPLATE_MONTHLY_INVOICE,
  MAIL_TEMPLATE_PAYMENT_REMINDER,
  MAIL_TEMPLATE_OVERDUE_HANDLING_FEE,
  MAIL_TEMPLATE_RECEIPT_CONFIRM,
] as const
