-- 发送模板改由大厦按分类选择（对齐列印模板）；废弃模板↔多大厦多对多

CREATE TABLE IF NOT EXISTS "building_whatsapp_category_templates" (
  "building_id" TEXT NOT NULL,
  "category_id" TEXT NOT NULL,
  "template_id" TEXT NOT NULL,
  CONSTRAINT "building_whatsapp_category_templates_pkey" PRIMARY KEY ("building_id", "category_id")
);

-- 从旧多对多回填：每大厦每分类保留一条（按模板 sort_order / label）
INSERT INTO "building_whatsapp_category_templates" ("building_id", "category_id", "template_id")
SELECT DISTINCT ON (wtb."building_id", wt."category_id")
  wtb."building_id",
  wt."category_id",
  wtb."template_id"
FROM "whatsapp_template_buildings" wtb
INNER JOIN "whatsapp_templates" wt ON wt."id" = wtb."template_id"
ORDER BY wtb."building_id", wt."category_id", wt."sort_order" ASC, wt."label" ASC
ON CONFLICT ("building_id", "category_id") DO NOTHING;

ALTER TABLE "building_whatsapp_category_templates"
  ADD CONSTRAINT "building_whatsapp_category_templates_building_id_fkey"
  FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "building_whatsapp_category_templates"
  ADD CONSTRAINT "building_whatsapp_category_templates_category_id_fkey"
  FOREIGN KEY ("category_id") REFERENCES "whatsapp_template_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "building_whatsapp_category_templates"
  ADD CONSTRAINT "building_whatsapp_category_templates_template_id_fkey"
  FOREIGN KEY ("template_id") REFERENCES "whatsapp_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "building_whatsapp_category_templates_template_id_idx"
  ON "building_whatsapp_category_templates"("template_id");

CREATE INDEX IF NOT EXISTS "building_whatsapp_category_templates_category_id_idx"
  ON "building_whatsapp_category_templates"("category_id");

DROP TABLE IF EXISTS "whatsapp_template_buildings";

COMMENT ON TABLE "building_whatsapp_category_templates" IS '大厦按分类选择的 WhatsApp 发送模板（每大厦每分类至多一条）';
COMMENT ON COLUMN "building_whatsapp_category_templates"."building_id" IS '大厦 ID';
COMMENT ON COLUMN "building_whatsapp_category_templates"."category_id" IS '模板分类 ID';
COMMENT ON COLUMN "building_whatsapp_category_templates"."template_id" IS '所选发送模板 ID';
