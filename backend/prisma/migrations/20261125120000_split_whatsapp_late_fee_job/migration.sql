-- 拆分：繳費提醒 与 逾期手續費 为两条独立定时任务

UPDATE "scheduled_jobs"
SET
  "name" = 'WhatsApp 繳費提醒／最後繳費日',
  "remark" = '按收款期限前催繳與最後繳費日發送；場景開關／催繳天數見系統設置 → WhatsApp → 發送任務',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'whatsapp_payment_reminder';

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
  'sjob_whatsapp_late_fee',
  'whatsapp_late_fee',
  'WhatsApp 逾期手續費',
  'whatsapp_late_fee',
  true,
  'recurring',
  'daily',
  COALESCE(
    (SELECT "run_time" FROM "scheduled_jobs" WHERE "code" = 'whatsapp_payment_reminder' LIMIT 1),
    '09:00'
  ),
  '{}',
  NULL,
  NULL,
  '',
  '',
  NULL,
  25,
  '逾期後按間隔開手續費票並可發送提醒；場景開關／間隔／基數見系統設置 → WhatsApp → 發送任務',
  NULL,
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "scheduled_jobs" WHERE "code" = 'whatsapp_late_fee'
);
