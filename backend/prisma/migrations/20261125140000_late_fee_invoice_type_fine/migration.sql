-- 超时手续费发票：类型由 Others → Fine（展示為罰金）
UPDATE "invoices"
SET "invoice_type" = 'Fine'
WHERE "billing_kind" = 'late_fee'
  AND ("invoice_type" IS NULL OR "invoice_type" = '' OR "invoice_type" = 'Others');
