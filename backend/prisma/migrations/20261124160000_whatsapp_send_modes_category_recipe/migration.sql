-- WhatsApp 发送模式字典 + 模板分类上收 paramRecipe／language／sendMode

CREATE TABLE IF NOT EXISTS "whatsapp_send_modes" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'direct',
  "remark" TEXT NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_by" TEXT,
  "updated_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_send_modes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_send_modes_code_key" ON "whatsapp_send_modes"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_send_modes_label_key" ON "whatsapp_send_modes"("label");
CREATE INDEX IF NOT EXISTS "whatsapp_send_modes_active_sort_order_idx" ON "whatsapp_send_modes"("active", "sort_order");
CREATE INDEX IF NOT EXISTS "whatsapp_send_modes_created_by_idx" ON "whatsapp_send_modes"("created_by");
CREATE INDEX IF NOT EXISTS "whatsapp_send_modes_updated_by_idx" ON "whatsapp_send_modes"("updated_by");

ALTER TABLE "whatsapp_send_modes"
  ADD CONSTRAINT "whatsapp_send_modes_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "whatsapp_send_modes"
  ADD CONSTRAINT "whatsapp_send_modes_updated_by_fkey"
  FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMENT ON TABLE "whatsapp_send_modes" IS 'WhatsApp 发送模式（投递通道字典；可被多个模板分类引用）';
COMMENT ON COLUMN "whatsapp_send_modes"."id" IS '主键';
COMMENT ON COLUMN "whatsapp_send_modes"."code" IS '稳定编码（业务唯一，如 direct／enqueue／batch）';
COMMENT ON COLUMN "whatsapp_send_modes"."label" IS '显示名（业务唯一）';
COMMENT ON COLUMN "whatsapp_send_modes"."channel" IS '投递通道：direct=sendDirectly；enqueue=/messages 入队；batch=批量（预留）';
COMMENT ON COLUMN "whatsapp_send_modes"."remark" IS '说明／备注';
COMMENT ON COLUMN "whatsapp_send_modes"."sort_order" IS '排序权重，越小越靠前';
COMMENT ON COLUMN "whatsapp_send_modes"."active" IS '是否启用';
COMMENT ON COLUMN "whatsapp_send_modes"."created_by" IS '创建人用户 ID';
COMMENT ON COLUMN "whatsapp_send_modes"."updated_by" IS '更新人用户 ID';
COMMENT ON COLUMN "whatsapp_send_modes"."created_at" IS '创建时间';
COMMENT ON COLUMN "whatsapp_send_modes"."updated_at" IS '更新时间';

INSERT INTO "whatsapp_send_modes" ("id", "code", "label", "channel", "remark", "sort_order", "active", "created_at", "updated_at")
VALUES
  ('wa_sm_direct', 'direct', '同步直发', 'direct', 'YCloud POST /whatsapp/messages/sendDirectly', 0, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('wa_sm_enqueue', 'enqueue', '异步入队', 'enqueue', 'YCloud POST /whatsapp/messages', 1, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('wa_sm_batch', 'batch', '批量发送', 'batch', '预留：批量发送通道（本期未实现）', 2, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "whatsapp_template_categories"
  ADD COLUMN IF NOT EXISTS "send_mode_id" TEXT,
  ADD COLUMN IF NOT EXISTS "language_code" TEXT NOT NULL DEFAULT 'zh_HK',
  ADD COLUMN IF NOT EXISTS "param_recipe" JSONB NOT NULL DEFAULT '{}';

COMMENT ON COLUMN "whatsapp_template_categories"."send_mode_id" IS '发送模式 ID（投递通道）';
COMMENT ON COLUMN "whatsapp_template_categories"."language_code" IS '模板语言码（YCloud language.code，如 zh_HK）';
COMMENT ON COLUMN "whatsapp_template_categories"."param_recipe" IS '参数配方 JSON：{ body: string[], header?: { type, field } | null }（同类模板共用）';

-- 从模板回填：同分类取 sort_order 最小的一条非空配方／语言／模式
UPDATE "whatsapp_template_categories" c
SET
  "param_recipe" = COALESCE(
    (
      SELECT t."param_recipe"
      FROM "whatsapp_templates" t
      WHERE t."category_id" = c."id"
      ORDER BY
        CASE WHEN t."param_recipe"::text IN ('{}', 'null') THEN 1 ELSE 0 END,
        t."sort_order" ASC,
        t."label" ASC
      LIMIT 1
    ),
    '{}'::jsonb
  ),
  "language_code" = COALESCE(
    NULLIF(
      (
        SELECT t."language_code"
        FROM "whatsapp_templates" t
        WHERE t."category_id" = c."id"
        ORDER BY t."sort_order" ASC, t."label" ASC
        LIMIT 1
      ),
      ''
    ),
    'zh_HK'
  ),
  "send_mode_id" = CASE
    WHEN (
      SELECT t."send_mode"
      FROM "whatsapp_templates" t
      WHERE t."category_id" = c."id"
      ORDER BY t."sort_order" ASC, t."label" ASC
      LIMIT 1
    ) = 'enqueue' THEN 'wa_sm_enqueue'
    ELSE 'wa_sm_direct'
  END
WHERE c."send_mode_id" IS NULL;

UPDATE "whatsapp_template_categories"
SET "send_mode_id" = 'wa_sm_direct'
WHERE "send_mode_id" IS NULL;

ALTER TABLE "whatsapp_template_categories"
  ALTER COLUMN "send_mode_id" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "whatsapp_template_categories_send_mode_id_idx"
  ON "whatsapp_template_categories"("send_mode_id");

ALTER TABLE "whatsapp_template_categories"
  ADD CONSTRAINT "whatsapp_template_categories_send_mode_id_fkey"
  FOREIGN KEY ("send_mode_id") REFERENCES "whatsapp_send_modes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMENT ON COLUMN "whatsapp_templates"."language_code" IS '模板语言码（已上收到分类；列保留兼容，发送以分类为准）';
COMMENT ON COLUMN "whatsapp_templates"."send_mode" IS '发送模式（已上收到分类；列保留兼容，发送以分类 sendMode 为准）';
COMMENT ON COLUMN "whatsapp_templates"."param_recipe" IS '参数配方（已上收到分类；列保留兼容，发送以分类为准）';
