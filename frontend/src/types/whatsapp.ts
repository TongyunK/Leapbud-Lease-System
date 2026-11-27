export interface WhatsappBusinessNumber {
  id: string
  label: string
  phoneNumber: string
  remark: string
  sortOrder: number
  active: boolean
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}

export type WhatsappCategoryBadgeTone =
  | 'idle'
  | 'signing'
  | 'contracting'
  | 'leased'
  | 'leasing'
  | 'terminating'
  | 'active'
  | 'disabled'
  | 'neutral'

export interface WhatsappTemplateCategory {
  id: string
  code: string
  label: string
  badgeTone: WhatsappCategoryBadgeTone | string
  languageCode: string
  paramRecipe: WhatsappParamRecipe
  remark: string
  sortOrder: number
  active: boolean
  templateCount: number
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}

export type WhatsappParamHeaderRecipe = {
  type: 'document' | 'image'
  field: string
}

export type WhatsappParamRecipe = {
  body: string[]
  header?: WhatsappParamHeaderRecipe | null
}

export interface WhatsappFieldCatalogItem {
  key: string
  labelZh: string
  labelEn: string
  domains: string[]
  media: boolean
}

export interface WhatsappTemplate {
  id: string
  categoryId: string
  categoryCode: string
  categoryLabel: string
  categoryBadgeTone: WhatsappCategoryBadgeTone | string
  label: string
  templateName: string
  /** 有效配置来自分类（只读展示） */
  languageCode: string
  /** 投递通道（后端固定 direct，仅展示） */
  sendMode?: 'direct' | string
  paramRecipe: WhatsappParamRecipe
  remark: string
  diagramKey: string
  diagramUrl: string
  sortOrder: number
  active: boolean
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}
