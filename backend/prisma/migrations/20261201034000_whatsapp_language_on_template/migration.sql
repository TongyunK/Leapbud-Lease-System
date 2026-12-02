-- WhatsApp 语言改由发送模板维护；同大厦同分类可绑多条（多语言）

-- 1) 把分类上的语言码同步到下属发送模板（一次性对齐历史数据）
UPDATE "whatsapp_templates" AS t
SET "language_code" = COALESCE(NULLIF(TRIM(c."language_code"), ''), 'zh_HK')
FROM "whatsapp_template_categories" AS c
WHERE t."category_id" = c."id";

COMMENT ON COLUMN "whatsapp_templates"."language_code" IS '模板语言码（YCloud／Meta language.code；发送按此码投递；无英文则回退中文模板）';
COMMENT ON COLUMN "whatsapp_template_categories"."language_code" IS '已废弃：语言改由发送模板维护；列保留兼容旧数据';

-- 2) 大厦绑定主键改为含 template_id，允许同分类多语言多条
ALTER TABLE "building_whatsapp_category_templates"
  DROP CONSTRAINT IF EXISTS "building_whatsapp_category_templates_pkey";

ALTER TABLE "building_whatsapp_category_templates"
  ADD CONSTRAINT "building_whatsapp_category_templates_pkey"
  PRIMARY KEY ("building_id", "category_id", "template_id");

CREATE INDEX IF NOT EXISTS "building_whatsapp_category_templates_building_id_category_id_idx"
  ON "building_whatsapp_category_templates"("building_id", "category_id");

COMMENT ON TABLE "building_whatsapp_category_templates" IS '大厦按分类选择的 WhatsApp 发送模板（同大厦同分类可绑多语言多条；发送按语言选型并回退中文）';
