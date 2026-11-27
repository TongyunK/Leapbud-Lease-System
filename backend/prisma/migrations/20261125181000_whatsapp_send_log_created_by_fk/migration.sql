-- WhatsApp 发送记录：创建人关联用户（手动发送写入操作用户）

-- 清掉无效外键，避免加约束失败
UPDATE "whatsapp_send_logs" SET "created_by" = NULL
WHERE "created_by" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = "whatsapp_send_logs"."created_by");

CREATE INDEX IF NOT EXISTS "whatsapp_send_logs_created_by_idx" ON "whatsapp_send_logs"("created_by");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_send_logs_created_by_fkey'
  ) THEN
    ALTER TABLE "whatsapp_send_logs"
      ADD CONSTRAINT "whatsapp_send_logs_created_by_fkey"
      FOREIGN KEY ("created_by") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

COMMENT ON COLUMN "whatsapp_send_logs"."created_by" IS '创建人用户 ID（手动发送为操作用户；系统自动发送为空）';
COMMENT ON COLUMN "whatsapp_send_logs"."created_at" IS '发送时间（写入时间）';
