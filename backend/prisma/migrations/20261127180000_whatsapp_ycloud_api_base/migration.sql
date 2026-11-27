-- WhatsApp YCloud API Base（明文；对应环境变量 YCLOUD_API_BASE）

INSERT INTO "system_settings" (
  "id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at"
)
VALUES (
  'sysset_whatsapp_ycloud_api_base',
  'whatsapp_ycloud_api_base',
  'https://api.ycloud.com/v2',
  'YCloud API Base',
  'YCloud／WhatsApp 网关 API 根地址（无尾斜杠），默认 https://api.ycloud.com/v2；发送走 {Base}/whatsapp/messages/sendDirectly。未填时可回退环境变量 YCLOUD_API_BASE',
  59,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
