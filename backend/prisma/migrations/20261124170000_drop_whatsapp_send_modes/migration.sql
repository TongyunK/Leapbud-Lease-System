-- 收回发送模式字典：投递固定 direct；分类仅保留语言与参数配方

ALTER TABLE "whatsapp_template_categories"
  DROP CONSTRAINT IF EXISTS "whatsapp_template_categories_send_mode_id_fkey";

DROP INDEX IF EXISTS "whatsapp_template_categories_send_mode_id_idx";

ALTER TABLE "whatsapp_template_categories"
  DROP COLUMN IF EXISTS "send_mode_id";

DROP TABLE IF EXISTS "whatsapp_send_modes";
