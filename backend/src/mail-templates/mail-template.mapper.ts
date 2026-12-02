import { MailTemplate } from '@prisma/client'
import { auditActorLabel, auditUserInclude, type AuditUserRef } from '../common/audit'

export type MailTemplateWithAudit = MailTemplate & {
  createdByUser?: AuditUserRef | null
  updatedByUser?: AuditUserRef | null
}

export const mailTemplateAuditInclude = {
  ...auditUserInclude,
} as const

function formatDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function toMailTemplateDto(row: MailTemplateWithAudit) {
  return {
    id: row.id,
    code: row.code,
    languageCode: row.languageCode || 'zh_HK',
    name: row.name,
    subject: row.subject ?? '',
    bodyText: row.bodyText ?? '',
    fieldDomain: row.fieldDomain || 'system',
    system: !!row.system,
    remark: row.remark ?? '',
    sortOrder: row.sortOrder,
    active: row.active,
    createdBy: auditActorLabel(row.createdByUser),
    createdAt: formatDateTime(row.createdAt),
    updatedBy: auditActorLabel(row.updatedByUser),
    updatedAt: formatDateTime(row.updatedAt),
  }
}
