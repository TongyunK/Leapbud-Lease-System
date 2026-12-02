-- 侧栏／菜单权限「WhatsApp 發送記錄」更名为「發送記錄」

UPDATE "menus"
SET
  "name" = '發送記錄',
  "name_en" = 'Send logs',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "id" = 'menu_whatsapp_send_logs'
   OR "name_key" = 'menu.whatsappSendLogs'
   OR "route_name" = 'whatsappSendLogs';
