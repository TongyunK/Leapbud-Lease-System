-- WhatsApp 发送记录：补齐业务字段（图1／图2）
ALTER TABLE "whatsapp_send_logs"
  ADD COLUMN IF NOT EXISTS "send_code" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "template_name" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "send_type" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "content" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "attachment" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "customer_name" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "customer_status_at_send" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "customer_id" TEXT,
  ADD COLUMN IF NOT EXISTS "contract_id" TEXT,
  ADD COLUMN IF NOT EXISTS "room_id" TEXT,
  ADD COLUMN IF NOT EXISTS "invoice_id" TEXT,
  ADD COLUMN IF NOT EXISTS "receipt_id" TEXT,
  ADD COLUMN IF NOT EXISTS "index_id" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "response" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "response_status" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "response_data" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "status_updated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "resent_at" TIMESTAMP(3);

-- 回填：索引 ID／响应数据／状态更新时间
UPDATE "whatsapp_send_logs"
SET
  "index_id" = CASE WHEN COALESCE("index_id", '') = '' THEN COALESCE("provider_message_id", '') ELSE "index_id" END,
  "send_code" = CASE
    WHEN COALESCE("send_code", '') <> '' THEN "send_code"
    WHEN COALESCE("provider_message_id", '') <> '' THEN "provider_message_id"
    ELSE "id"
  END,
  "response_data" = CASE
    WHEN COALESCE("response_data", '') <> '' THEN "response_data"
    ELSE COALESCE("response_json", '')
  END,
  "status_updated_at" = COALESCE("status_updated_at", "updated_at", "created_at");

CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_send_code_idx" ON "whatsapp_send_logs"("send_code");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_index_id_idx" ON "whatsapp_send_logs"("index_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_customer_id_idx" ON "whatsapp_send_logs"("customer_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_contract_id_idx" ON "whatsapp_send_logs"("contract_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_room_id_idx" ON "whatsapp_send_logs"("room_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_invoice_id_idx" ON "whatsapp_send_logs"("invoice_id");
CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_receipt_id_idx" ON "whatsapp_send_logs"("receipt_id");

DO $$ BEGIN
  ALTER TABLE "whatsapp_send_logs"
    ADD CONSTRAINT "whatsapp_send_logs_customer_id_fkey"
    FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "whatsapp_send_logs"
    ADD CONSTRAINT "whatsapp_send_logs_contract_id_fkey"
    FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "whatsapp_send_logs"
    ADD CONSTRAINT "whatsapp_send_logs_room_id_fkey"
    FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "whatsapp_send_logs"
    ADD CONSTRAINT "whatsapp_send_logs_invoice_id_fkey"
    FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "whatsapp_send_logs"
    ADD CONSTRAINT "whatsapp_send_logs_receipt_id_fkey"
    FOREIGN KEY ("receipt_id") REFERENCES "receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON TABLE "whatsapp_send_logs" IS 'WhatsApp 发送记录（成功／失败均落库；失败记录 API 原因）';
COMMENT ON COLUMN "whatsapp_send_logs"."send_code" IS '发送编号（业务展示号；优先用渠道消息 ID）';
COMMENT ON COLUMN "whatsapp_send_logs"."template_name" IS '发送模板名称（YCloud template name）';
COMMENT ON COLUMN "whatsapp_send_logs"."send_type" IS '发送类型（分类标签或业务场景文案）';
COMMENT ON COLUMN "whatsapp_send_logs"."content" IS '发送内容（模板参数／正文摘要）';
COMMENT ON COLUMN "whatsapp_send_logs"."attachment" IS '附件（如 PDF 公网 URL）';
COMMENT ON COLUMN "whatsapp_send_logs"."customer_name" IS '客户名称快照';
COMMENT ON COLUMN "whatsapp_send_logs"."customer_status_at_send" IS '发送时客户状态快照';
COMMENT ON COLUMN "whatsapp_send_logs"."customer_id" IS '所属客户 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."contract_id" IS '所属合约 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."room_id" IS '所属房间 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."invoice_id" IS '所属发票 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."receipt_id" IS '所属收据 ID';
COMMENT ON COLUMN "whatsapp_send_logs"."index_id" IS '索引 ID（渠道消息 ID，与 providerMessageId 同步）';
COMMENT ON COLUMN "whatsapp_send_logs"."response" IS 'API response 短文案';
COMMENT ON COLUMN "whatsapp_send_logs"."response_status" IS 'API HTTP／业务 response_status';
COMMENT ON COLUMN "whatsapp_send_logs"."response_data" IS 'API response_data（完整 JSON／原文）';
COMMENT ON COLUMN "whatsapp_send_logs"."status_updated_at" IS '状态更新时间';
COMMENT ON COLUMN "whatsapp_send_logs"."resent_at" IS '补发时间';
COMMENT ON COLUMN "whatsapp_send_logs"."error_message" IS '报错描述（失败时；API 返回原因）';
