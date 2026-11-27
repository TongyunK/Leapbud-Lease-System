-- 大厦：WhatsApp 场景开关；发票：超时手续费关联

ALTER TABLE "buildings"
  ADD COLUMN IF NOT EXISTS "whatsapp_receipt_confirm_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "whatsapp_monthly_invoice_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "whatsapp_payment_reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "whatsapp_late_fee_enabled" BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN "buildings"."whatsapp_auto_send_enabled" IS '是否开启自动发送 WhatsApp（总开关）';
COMMENT ON COLUMN "buildings"."whatsapp_receipt_confirm_enabled" IS '大厦：收据确认 WhatsApp';
COMMENT ON COLUMN "buildings"."whatsapp_monthly_invoice_enabled" IS '大厦：月度账单 WhatsApp';
COMMENT ON COLUMN "buildings"."whatsapp_payment_reminder_enabled" IS '大厦：缴费提醒 WhatsApp（规则 a–c）';
COMMENT ON COLUMN "buildings"."whatsapp_late_fee_enabled" IS '大厦：超时手续费（规则 d：开罰金票 ± 通知）';

ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "late_fee_source_invoice_id" TEXT,
  ADD COLUMN IF NOT EXISTS "late_fee_days" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_late_fee_source_invoice_id_fkey'
  ) THEN
    ALTER TABLE "invoices"
      ADD CONSTRAINT "invoices_late_fee_source_invoice_id_fkey"
      FOREIGN KEY ("late_fee_source_invoice_id") REFERENCES "invoices"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "invoices_late_fee_source_invoice_id_late_fee_days_idx"
  ON "invoices"("late_fee_source_invoice_id", "late_fee_days");

COMMENT ON COLUMN "invoices"."late_fee_source_invoice_id" IS '超时手续费来源发票 ID（本票为某张账单的逾期罰金时填写）';
COMMENT ON COLUMN "invoices"."late_fee_days" IS '超时手续费对应迟交天数 n（金额一般为 n × 基数）';
