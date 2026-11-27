-- WhatsApp 发送编号默认自动编号规则
INSERT INTO "numbering_rules" (
  "id",
  "biz_key",
  "name",
  "format",
  "start_value",
  "reset_cycle",
  "current_seq",
  "period_key",
  "active",
  "sort_order",
  "created_at",
  "updated_at"
)
VALUES (
  'nr_whatsapp_send',
  'whatsappSend',
  'WhatsApp 發送編號',
  'WAS%YY%MM%DD%04d',
  1,
  'daily',
  0,
  '',
  true,
  11,
  NOW(),
  NOW()
)
ON CONFLICT ("id") DO UPDATE SET
  "biz_key" = EXCLUDED."biz_key",
  "name" = EXCLUDED."name",
  "format" = EXCLUDED."format",
  "reset_cycle" = EXCLUDED."reset_cycle",
  "active" = true,
  "sort_order" = EXCLUDED."sort_order",
  "updated_at" = NOW();
