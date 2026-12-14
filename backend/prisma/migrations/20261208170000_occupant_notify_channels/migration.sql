-- 联络人：通知接收方式（email / sms / whatsapp，逗号分隔；空=旧数据不限制）
ALTER TABLE "occupants"
  ADD COLUMN IF NOT EXISTS "notify_channels" TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN "occupants"."notify_channels" IS '通知接收方式（逗号分隔：email / sms / whatsapp；空=旧数据不限制，沿用任务渠道）';
