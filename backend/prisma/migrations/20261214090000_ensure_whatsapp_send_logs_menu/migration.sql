-- 云端若从未跑 seed，仅有「改名」迁移时不会插入菜单行 → 侧栏缺少「發送記錄」
-- 本迁移幂等补齐菜单，并授给 admin / superAdmin

INSERT INTO "menus" (
  "id", "parent_id", "type", "name", "name_en", "name_key", "route_name", "path", "icon",
  "sort_order", "active", "created_at", "updated_at"
) VALUES (
  'menu_whatsapp_send_logs',
  'menu_system',
  'menu',
  '發送記錄',
  'Send logs',
  'menu.whatsappSendLogs',
  'whatsappSendLogs',
  'system/whatsapp-send-logs',
  'Whatsapp',
  46,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO UPDATE SET
  "parent_id" = EXCLUDED."parent_id",
  "type" = EXCLUDED."type",
  "name" = EXCLUDED."name",
  "name_en" = EXCLUDED."name_en",
  "name_key" = EXCLUDED."name_key",
  "route_name" = EXCLUDED."route_name",
  "path" = EXCLUDED."path",
  "icon" = EXCLUDED."icon",
  "sort_order" = EXCLUDED."sort_order",
  "active" = true,
  "updated_at" = CURRENT_TIMESTAMP;

INSERT INTO "role_menus" ("role_id", "menu_id", "created_at")
SELECT r."id", 'menu_whatsapp_send_logs', CURRENT_TIMESTAMP
FROM "roles" r
WHERE r."code" IN ('admin', 'superAdmin')
ON CONFLICT ("role_id", "menu_id") DO NOTHING;
