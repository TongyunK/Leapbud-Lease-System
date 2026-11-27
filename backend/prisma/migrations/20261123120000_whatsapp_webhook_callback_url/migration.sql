-- WhatsApp Webhook 回调 URL（明文；可从 Meta／网关复制）

INSERT INTO "system_settings" (
  "id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at"
)
VALUES (
  'sysset_whatsapp_webhook_callback_url',
  'whatsapp_webhook_callback_url',
  '/api/whatsapp/webhook',
  'WhatsApp Webhook 回调 URL',
  'Webhook 回调完整 HTTPS 网址或路径；可从 Meta／网关后台复制；明文存储',
  61,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;

-- 与新增回调 URL 对齐：Verify Token／App Secret 排序后移
UPDATE "system_settings"
SET "sort_order" = 62,
    "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'whatsapp_webhook_verify_token';

UPDATE "system_settings"
SET "sort_order" = 63,
    "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'whatsapp_webhook_app_secret';
