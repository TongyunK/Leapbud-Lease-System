-- 邮件模板字段注释：code=模板编码，label=模板名称

COMMENT ON COLUMN "mail_templates"."code" IS '模板编码（业务唯一；形如 password_reset_zh／monthly_invoice_en；发送按场景基名＋语言拼编码查找）';
COMMENT ON COLUMN "mail_templates"."label" IS '模板名称（管理端展示用）';
COMMENT ON COLUMN "mail_templates"."language_code" IS '模板语言码（暂定 zh_HK／en_US；与系统 UI 语言映射；须与编码后缀 _zh／_en 一致）';
