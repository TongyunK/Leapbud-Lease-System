export type MailTemplateFieldDomain = 'system' | 'invoice' | 'receipt' | 'reminder'

/** 邮件模板语言（暂定 zh_HK／en_US） */
export type MailTemplateLanguageCode = 'zh_HK' | 'en_US'

export type MailTemplateRecord = {
  id: string
  code: string
  languageCode: MailTemplateLanguageCode | string
  name: string
  subject: string
  bodyText: string
  fieldDomain: MailTemplateFieldDomain | string
  system: boolean
  remark: string
  sortOrder: number
  active: boolean
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}

export type MailFieldCatalogItem = {
  key: string
  labelZh: string
  labelEn: string
  domain: MailTemplateFieldDomain | string
  note?: string
}
