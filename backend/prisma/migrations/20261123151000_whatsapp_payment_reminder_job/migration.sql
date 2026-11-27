-- 定时任务：WhatsApp 缴费提醒／超时手续费

INSERT INTO "scheduled_jobs" (
  "id",
  "code",
  "name",
  "handler_key",
  "enabled",
  "schedule_kind",
  "recurrence",
  "run_time",
  "recurrence_config",
  "once_at",
  "last_run_at",
  "last_run_status",
  "last_run_message",
  "next_run_at",
  "sort_order",
  "remark",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at"
)
SELECT
  'sjob_whatsapp_payment_reminder',
  'whatsapp_payment_reminder',
  'WhatsApp 繳費提醒／超時手續費',
  'whatsapp_payment_reminder',
  true,
  'recurring',
  'daily',
  '09:00',
  '{}',
  NULL,
  NULL,
  '',
  '',
  NULL,
  20,
  '按發票日期／收款期限發送繳費提醒；逾期待繳時按日序開罰金票並可發 WhatsApp',
  NULL,
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "scheduled_jobs" WHERE "code" = 'whatsapp_payment_reminder'
);

COMMENT ON TABLE "scheduled_jobs" IS '系统定时任务（开关／排程／手工运行）';
