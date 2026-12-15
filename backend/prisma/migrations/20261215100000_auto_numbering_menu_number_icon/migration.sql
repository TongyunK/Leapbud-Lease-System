-- 自動編號侧栏图标：历史 migration 写入 Tickets；本地 seed 已改为自定义 Number
-- 云端只跑 migrate 不跑 seed，故补齐 icon

UPDATE "menus"
SET
  "icon" = 'Number',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "id" = 'menu_auto_numbering'
   OR "route_name" = 'autoNumbering'
   OR "name_key" = 'menu.autoNumbering';
