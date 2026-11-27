-- WhatsApp 模板：语言／发送模式／参数配方；发送流水表

ALTER TABLE "whatsapp_templates"
  ADD COLUMN IF NOT EXISTS "language_code" TEXT NOT NULL DEFAULT 'zh_HK',
  ADD COLUMN IF NOT EXISTS "send_mode" TEXT NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS "param_recipe" JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN "whatsapp_templates"."language_code" IS '模板语言码（YCloud language.code，如 zh_HK）';
COMMENT ON COLUMN "whatsapp_templates"."send_mode" IS '发送模式：enqueue=异步入队；direct=sendDirectly 同步';
COMMENT ON COLUMN "whatsapp_templates"."param_recipe" IS '参数配方 JSON：{ body: string[], header?: { type, field } | null }';

CREATE TABLE IF NOT EXISTS "whatsapp_send_logs" (
  "id" TEXT NOT NULL,
  "building_id" TEXT,
  "template_id" TEXT,
  "category_code" TEXT NOT NULL DEFAULT '',
  "from_number" TEXT NOT NULL DEFAULT '',
  "to_number" TEXT NOT NULL DEFAULT '',
  "external_id" TEXT NOT NULL DEFAULT '',
  "provider_message_id" TEXT NOT NULL DEFAULT '',
  "send_mode" TEXT NOT NULL DEFAULT 'direct',
  "status" TEXT NOT NULL DEFAULT 'accepted',
  "error_message" TEXT NOT NULL DEFAULT '',
  "request_json" TEXT NOT NULL DEFAULT '',
  "response_json" TEXT NOT NULL DEFAULT '',
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "whatsapp_send_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_external_id_idx" ON "whatsapp_send_logs"("external_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_provider_message_id_idx" ON "whatsapp_send_logs"("provider_message_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_building_id_created_at_idx" ON "whatsapp_send_logs"("building_id", "created_at");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_status_created_at_idx" ON "whatsapp_send_logs"("status", "created_at");

COMMENT ON TABLE "whatsapp_send_logs" IS 'WhatsApp 发送流水（YCloud message id／业务 externalId／状态）';
COMMENT ON COLUMN "whatsapp_send_logs"."id" IS '主键';
COMMENT ON COLUMN "whatsapp_send_logs"."building_id" IS '大厦 ID（可空）';
COMMENT ON COLUMN "whatsapp_send_logs"."template_id" IS '模板 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."category_code" IS '模板分类编码';
COMMENT ON COLUMN "whatsapp_send_logs"."from_number" IS '发送方号码（E.164）';
COMMENT ON COLUMN "whatsapp_send_logs"."to_number" IS '接收方号码（E.164）';
COMMENT ON COLUMN "whatsapp_send_logs"."external_id" IS '业务外部单号（发票／收据等，对账用）';
COMMENT ON COLUMN "whatsapp_send_logs"."provider_message_id" IS 'YCloud 返回的消息 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."send_mode" IS '发送模式 enqueue／direct';
COMMENT ON COLUMN "whatsapp_send_logs"."status" IS '状态：queued／accepted／failed／delivered／read／undelivered 等';
COMMENT ON COLUMN "whatsapp_send_logs"."error_message" IS '错误信息（失败时）';
COMMENT ON COLUMN "whatsapp_send_logs"."request_json" IS '请求摘要 JSON（不含密钥）';
COMMENT ON COLUMN "whatsapp_send_logs"."response_json" IS '响应摘要 JSON';
COMMENT ON COLUMN "whatsapp_send_logs"."created_by" IS '创建人用户 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."created_at" IS '创建时间';
COMMENT ON COLUMN "whatsapp_send_logs"."updated_at" IS '更新时间';
