-- 定时任务业务参数（天数／逾期／发送渠道等）落到任务自身
ALTER TABLE "scheduled_jobs"
  ADD COLUMN IF NOT EXISTS "task_params" JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN "scheduled_jobs"."task_params" IS '任务业务参数 JSON（提前天数／催缴／逾期／发送渠道 channels 等）';

-- 从系统设置回填三个内置任务（缺字段时用默认）
DO $$
DECLARE
  lead_raw text;
  lead_days int := 7;
  wa_raw text;
  wa jsonb := '{}'::jsonb;
  reminder_days int := 3;
  late_interval int := 3;
  late_base numeric := 100;
  late_notify boolean := true;
BEGIN
  SELECT s.value INTO lead_raw FROM "system_settings" s WHERE s.key = 'rent_invoice_lead_days' LIMIT 1;
  IF lead_raw IS NOT NULL AND trim(lead_raw) <> '' AND lead_raw ~ '^[0-9]+$' THEN
    lead_days := GREATEST(1, LEAST(90, lead_raw::int));
  END IF;

  SELECT s.value INTO wa_raw FROM "system_settings" s WHERE s.key = 'whatsapp_auto_notify' LIMIT 1;
  IF wa_raw IS NOT NULL AND trim(wa_raw) <> '' THEN
    BEGIN
      wa := wa_raw::jsonb;
    EXCEPTION WHEN others THEN
      wa := '{}'::jsonb;
    END;
  END IF;

  IF (wa ? 'reminderDaysBeforeDue') AND (wa->>'reminderDaysBeforeDue') ~ '^[0-9]+$' THEN
    reminder_days := GREATEST(1, LEAST(30, (wa->>'reminderDaysBeforeDue')::int));
  END IF;
  IF (wa ? 'lateFeeIntervalDays') AND (wa->>'lateFeeIntervalDays') ~ '^[0-9]+$' THEN
    late_interval := GREATEST(1, LEAST(90, (wa->>'lateFeeIntervalDays')::int));
  END IF;
  IF (wa ? 'lateFeeBaseAmount') AND (wa->>'lateFeeBaseAmount') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    late_base := GREATEST(0, (wa->>'lateFeeBaseAmount')::numeric);
  END IF;
  IF (wa ? 'lateFeeNotifyEnabled') THEN
    late_notify := COALESCE((wa->>'lateFeeNotifyEnabled')::boolean, true);
  END IF;

  UPDATE "scheduled_jobs"
  SET "task_params" = jsonb_build_object(
    'rentInvoiceLeadDays', lead_days,
    'channels', jsonb_build_array('whatsapp')
  )
  WHERE "handler_key" = 'rent_invoice_due'
    AND (
      "task_params" = '{}'::jsonb
      OR NOT ("task_params" ? 'rentInvoiceLeadDays')
    );

  UPDATE "scheduled_jobs"
  SET "task_params" = jsonb_build_object(
    'reminderDaysBeforeDue', reminder_days,
    'channels', jsonb_build_array('whatsapp')
  )
  WHERE "handler_key" = 'whatsapp_payment_reminder'
    AND (
      "task_params" = '{}'::jsonb
      OR NOT ("task_params" ? 'reminderDaysBeforeDue')
    );

  UPDATE "scheduled_jobs"
  SET "task_params" = jsonb_build_object(
    'lateFeeIntervalDays', late_interval,
    'lateFeeBaseAmount', late_base,
    'lateFeeNotifyEnabled', late_notify,
    'channels', jsonb_build_array('whatsapp')
  )
  WHERE "handler_key" = 'whatsapp_late_fee'
    AND (
      "task_params" = '{}'::jsonb
      OR NOT ("task_params" ? 'lateFeeIntervalDays')
    );
END $$;
