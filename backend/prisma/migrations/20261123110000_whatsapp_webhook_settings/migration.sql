-- WhatsApp Webhook：Verify Token / App Secret（系统设置；入库加密）

INSERT INTO "system_settings" (
  "id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at"
)
VALUES
(
  'sysset_whatsapp_webhook_verify_token',
  'whatsapp_webhook_verify_token',
  '',
  'WhatsApp Webhook Verify Token',
  'Meta 开发者后台 Webhook 校验令牌（hub.verify_token）；入库加密（enc:v1）',
  61,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'sysset_whatsapp_webhook_app_secret',
  'whatsapp_webhook_app_secret',
  '',
  'WhatsApp Webhook App Secret',
  'Meta App Secret，用于校验 Webhook 请求签名（X-Hub-Signature-256）；入库加密（enc:v1）',
  62,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
