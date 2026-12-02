-- 系统发信显示名（英文；邮件模板语言为 en_US 时使用）

INSERT INTO "system_settings" ("id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at")
VALUES (
  'sysset_mail_sending_from_name_en',
  'mail_sending_from_name_en',
  'Leapbud Lease System',
  '系统发信显示名（英文）',
  '邮件模板为英文时收件箱显示的发件人名称；空则回退中文显示名',
  36,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
