-- 拆分「缴费提醒／最后缴费日」为两个自动任务；新增收据确认事件任务
-- reminderDaysBeforeDue 语义改为「不含收款日」：旧值减 1（至少为 1）

-- 1) 更新现有缴费提醒任务：仅期限前催缴
UPDATE "scheduled_jobs"
SET
  "name" = '繳費提醒（期限前）',
  "remark" = '收款期限前 N 天（不含收款日）每日催繳；模板「周期繳費發票」；發送方式見任務參數',
  "sort_order" = 20,
  "task_params" = jsonb_set(
    COALESCE("task_params", '{}'::jsonb),
    '{reminderDaysBeforeDue}',
    to_jsonb(
      GREATEST(
        1,
        COALESCE(("task_params"->>'reminderDaysBeforeDue')::int, 3) - 1
      )
    ),
    true
  ),
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'whatsapp_payment_reminder'
  AND "handler_key" = 'whatsapp_payment_reminder';

-- 若 task_params 尚无 sendEnabled／channels，补默认
UPDATE "scheduled_jobs"
SET
  "task_params" = COALESCE("task_params", '{}'::jsonb)
    || jsonb_build_object(
      'sendEnabled', COALESCE(("task_params"->>'sendEnabled')::boolean, true),
      'channels', COALESCE("task_params"->'channels', '["whatsapp"]'::jsonb)
    ),
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'whatsapp_payment_reminder';

-- 2) 新增最后缴费日任务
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
  "task_params",
  "sort_order",
  "remark",
  "created_at",
  "updated_at"
)
SELECT
  'sjob_whatsapp_final_due',
  'whatsapp_final_due',
  '最後繳費日',
  'whatsapp_final_due',
  true,
  'recurring',
  'daily',
  COALESCE(
    (SELECT "run_time" FROM "scheduled_jobs" WHERE "code" = 'whatsapp_payment_reminder' LIMIT 1),
    '09:00'
  ),
  '{}',
  '{"sendEnabled":true,"channels":["whatsapp"]}'::jsonb,
  22,
  '收款期限當天仍未繳時發送「最後繳費日」；發送方式見任務參數',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "scheduled_jobs" WHERE "code" = 'whatsapp_final_due'
);

-- 3) 新增收据确认事件任务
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
  "next_run_at",
  "task_params",
  "sort_order",
  "remark",
  "created_at",
  "updated_at"
)
SELECT
  'sjob_whatsapp_receipt_confirm',
  'whatsapp_receipt_confirm',
  '收據確認（收款後）',
  'whatsapp_receipt_confirm',
  true,
  'event',
  'daily',
  '00:00',
  '{}',
  NULL,
  '{"sendEnabled":true,"channels":["whatsapp"]}'::jsonb,
  5,
  '收款生成收據後由事件觸發；無執行時刻；發送方式見任務參數',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "scheduled_jobs" WHERE "code" = 'whatsapp_receipt_confirm'
);

-- 4) 系统设置 whatsapp_auto_notify.reminderDaysBeforeDue：旧「含收款日」减 1
UPDATE "system_settings"
SET
  "value" = jsonb_set(
    "value"::jsonb,
    '{reminderDaysBeforeDue}',
    to_jsonb(
      GREATEST(
        1,
        COALESCE(("value"::jsonb->>'reminderDaysBeforeDue')::int, 3) - 1
      )
    ),
    true
  )::text,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'whatsapp_auto_notify'
  AND "value" IS NOT NULL
  AND TRIM("value") <> ''
  AND ("value"::jsonb ? 'reminderDaysBeforeDue');

COMMENT ON COLUMN "scheduled_jobs"."schedule_kind" IS '调度类型：recurring=周期；once=时间点（一次性）；event=业务事件触发（无时刻）';

-- 菜单：定时任务 → 自动任务
UPDATE "menus"
SET "name" = '自動任務', "updated_at" = CURRENT_TIMESTAMP
WHERE "id" = 'menu_scheduled_jobs';
