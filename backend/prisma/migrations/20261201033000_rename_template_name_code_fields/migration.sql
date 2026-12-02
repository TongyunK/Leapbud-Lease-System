-- 邮件／WhatsApp 模板字段与文案对齐：label→name；WhatsApp template_name→code；发送日志 template_name→template_code

-- mail_templates
ALTER TABLE "mail_templates" RENAME COLUMN "label" TO "name";
COMMENT ON COLUMN "mail_templates"."name" IS '模板名称（管理端展示用）';

-- whatsapp_templates
ALTER TABLE "whatsapp_templates" RENAME COLUMN "label" TO "name";
ALTER TABLE "whatsapp_templates" RENAME COLUMN "template_name" TO "code";
ALTER INDEX IF EXISTS "whatsapp_templates_label_key" RENAME TO "whatsapp_templates_name_key";
ALTER INDEX IF EXISTS "whatsapp_templates_template_name_key" RENAME TO "whatsapp_templates_code_key";
COMMENT ON COLUMN "whatsapp_templates"."name" IS '模板名称（业务唯一；管理端展示用）';
COMMENT ON COLUMN "whatsapp_templates"."code" IS '模板编码（业务唯一；发送用 Meta／YCloud template name）';

-- whatsapp_send_logs
ALTER TABLE "whatsapp_send_logs" RENAME COLUMN "template_name" TO "template_code";
COMMENT ON COLUMN "whatsapp_send_logs"."template_code" IS '模板编码快照（YCloud／Meta template name）';
