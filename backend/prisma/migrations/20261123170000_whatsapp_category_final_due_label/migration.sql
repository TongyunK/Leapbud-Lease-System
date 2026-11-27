-- 模板分类：最後繳費期限 → 最後繳費日

UPDATE "whatsapp_template_categories"
SET
  "label" = '最後繳費日',
  "remark" = '收款期限當天（最後繳費日）提醒',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'payment_reminder';
