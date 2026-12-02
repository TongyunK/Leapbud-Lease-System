-- WhatsApp 发送模板字段注释：template_name=模板编码，label=模板名称

COMMENT ON COLUMN "whatsapp_templates"."label" IS '模板名称（业务唯一；管理端展示用）';
COMMENT ON COLUMN "whatsapp_templates"."template_name" IS '模板编码（业务唯一；发送用 Meta／YCloud template name）';
