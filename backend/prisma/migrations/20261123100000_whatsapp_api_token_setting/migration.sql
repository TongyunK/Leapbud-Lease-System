-- WhatsApp API 密钥（系统设置；入库加密）

INSERT INTO "system_settings" (
  "id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at"
)
VALUES (
  'sysset_whatsapp_api_token',
  'whatsapp_api_token',
  '',
  'WhatsApp API 密钥',
  'WhatsApp Cloud API Access Token／网关 API Key；入库加密（enc:v1）；仅在系统设置中维护',
  60,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
