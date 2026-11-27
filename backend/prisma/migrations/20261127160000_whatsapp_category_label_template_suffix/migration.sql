-- 四大發送模板分類顯示名統一加「模板」後綴（已含則不重複）

UPDATE "whatsapp_template_categories"
SET
  "label" = "label" || '模板',
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" IN (
  'receipt_confirm',
  'monthly_invoice',
  'payment_reminder',
  'overdue_handling_fee'
)
AND "label" IS NOT NULL
AND "label" NOT LIKE '%模板';
