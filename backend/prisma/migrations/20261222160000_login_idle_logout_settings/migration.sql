-- 登入安全：无操作自动登出开关与时长

INSERT INTO "system_settings" ("id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at")
VALUES (
  'sysset_login_idle_logout_enabled',
  'login_idle_logout_enabled',
  'false',
  '無操作自動登出',
  '開啟後，使用者連續無操作達到設定時長將自動登出。預設關閉。',
  53,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "system_settings" ("id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at")
VALUES (
  'sysset_login_idle_logout_minutes',
  'login_idle_logout_minutes',
  '30',
  '無操作自動登出分鐘數',
  '連續無鍵盤／滑鼠等操作達到此分鐘數後自動登出。範圍 1–1440，預設 30。',
  54,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
