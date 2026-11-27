import { WhatsappTemplate } from '@prisma/client'
import { auditActorLabel, auditUserInclude, type AuditUserRef } from '../common/audit'
import { roomImagePublicUrl } from '../common/dto-mappers'

export type WhatsappTemplateWithAudit = WhatsappTemplate & {
  category?: {
    id: string
    code: string
    label: string
    badgeTone: string
    languageCode?: string
    paramRecipe?: unknown
  } | null
  createdByUser?: AuditUserRef | null
  updatedByUser?: AuditUserRef | null
}

export const whatsappTemplateAuditInclude = {
  ...auditUserInclude,
  category: {
    select: {
      id: true,
      code: true,
      label: true,
      badgeTone: true,
      languageCode: true,
      paramRecipe: true,
    },
  },
} as const

function formatDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function sanitizeWhatsappDiagramKey(raw?: string | null): string {
  let key = String(raw ?? '').trim()
  if (!key) return ''
  if (key.includes('..')) return ''
  if (/^https?:\/\//i.test(key)) return key
  key = key.replace(/^\/+/, '').replace(/^files\//, '')
  return key
}

export function toWhatsappTemplateDto(row: WhatsappTemplateWithAudit) {
  const diagramKey = row.diagramKey ?? ''
  return {
    id: row.id,
    categoryId: row.categoryId,
    categoryCode: row.category?.code ?? '',
    categoryLabel: row.category?.label ?? '',
    categoryBadgeTone: row.category?.badgeTone || 'neutral',
    label: row.label,
    templateName: row.templateName,
    // 有效配置来自分类（模板列仅兼容保留）；投递固定 direct
    languageCode: row.category?.languageCode || row.languageCode || 'zh_HK',
    sendMode: 'direct' as const,
    paramRecipe:
      (row.category?.paramRecipe as Record<string, unknown>) ??
      (row.paramRecipe as Record<string, unknown>) ?? { body: [], header: null },
    remark: row.remark ?? '',
    diagramKey,
    diagramUrl: roomImagePublicUrl(diagramKey) ?? '',
    sortOrder: row.sortOrder,
    active: row.active,
    createdBy: auditActorLabel(row.createdByUser),
    createdAt: formatDateTime(row.createdAt),
    updatedBy: auditActorLabel(row.updatedByUser),
    updatedAt: formatDateTime(row.updatedAt),
  }
}
