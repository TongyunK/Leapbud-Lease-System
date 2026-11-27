-- 模板分类显示名：月度賬單發送→周期繳費發票；繳費提醒→最後繳費期限

UPDATE "whatsapp_template_categories"
SET
  "label" = '周期繳費發票',
  "remark" = '周期繳費發票（租金／賬單）發送',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'monthly_invoice';

UPDATE "whatsapp_template_categories"
SET
  "label" = '最後繳費期限',
  "remark" = '最後繳費期限前提醒',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'payment_reminder';
