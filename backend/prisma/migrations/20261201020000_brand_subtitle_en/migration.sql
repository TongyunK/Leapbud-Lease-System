-- 系统名称英文（界面语言为英文时使用）

INSERT INTO "system_settings" ("id", "key", "value", "label", "remark", "sort_order", "created_at", "updated_at")
VALUES (
  'sysset_brand_subtitle_en',
  'brand_subtitle_en',
  'Lease Management System',
  '系统名称（英文）',
  '侧栏副标与登录大标题在界面语言为英文时使用；空则回退中文系统名称',
  44,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
