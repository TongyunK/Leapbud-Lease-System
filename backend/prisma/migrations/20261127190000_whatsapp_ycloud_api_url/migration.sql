-- WhatsApp YCloud：由 API Base 改为完整发送 URL（sendDirectly）

UPDATE "system_settings"
SET
  "key" = 'whatsapp_ycloud_api_url',
  "value" = CASE
    WHEN TRIM(BOTH FROM COALESCE("value", '')) = '' THEN
      'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly'
    WHEN "value" ~* '/whatsapp/messages/sendDirectly/?$' THEN
      regexp_replace(TRIM(BOTH FROM "value"), '/+$', '')
    WHEN "value" ~* '/whatsapp/messages/?$' THEN
      regexp_replace(TRIM(BOTH FROM "value"), '/+$', '') || '/sendDirectly'
    ELSE
      regexp_replace(TRIM(BOTH FROM "value"), '/+$', '') || '/whatsapp/messages/sendDirectly'
  END,
  "label" = 'YCloud API URL',
  "remark" = 'YCloud／WhatsApp 发送接口完整 URL，默认 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly。留空恢复默认；未配置时可回退环境变量 YCLOUD_API_URL（或旧 YCLOUD_API_BASE）',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'whatsapp_ycloud_api_base';

INSERT INTO "system_settings" (
  "id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at"
)
VALUES (
  'sysset_whatsapp_ycloud_api_url',
  'whatsapp_ycloud_api_url',
  'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly',
  'YCloud API URL',
  'YCloud／WhatsApp 发送接口完整 URL，默认 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly。留空恢复默认；未配置时可回退环境变量 YCLOUD_API_URL（或旧 YCLOUD_API_BASE）',
  59,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
