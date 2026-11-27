-- 超时手续费备注／描述／明细：简体 → 繁体（展示层另按语言 i18n）
UPDATE "invoices"
SET
  "remark" = REPLACE(REPLACE(REPLACE("remark", '超时手续费', '超時手續費'), '迟交', '遲交'), '源发票超时手续费已递进作废', '源發票超時手續費已遞進作廢'),
  "description" = REPLACE(REPLACE("description", '超时手续费', '超時手續費'), '迟交', '遲交')
WHERE "billing_kind" = 'late_fee'
   OR "late_fee_source_invoice_id" IS NOT NULL;

UPDATE "invoice_service_details" d
SET "description" = REPLACE(REPLACE(d."description", '超时手续费', '超時手續費'), '迟交', '遲交')
FROM "invoices" i
WHERE d."invoice_id" = i."id"
  AND (i."billing_kind" = 'late_fee' OR i."late_fee_source_invoice_id" IS NOT NULL);

UPDATE "receivables" r
SET "remark" = REPLACE(
  REPLACE(REPLACE(COALESCE(r."remark", ''), '超时手续费', '超時手續費'), '迟交', '遲交'),
  '源发票超时手续费已递进作废',
  '源發票超時手續費已遞進作廢'
)
FROM "invoices" i
WHERE r."invoice_id" = i."id"
  AND (i."billing_kind" = 'late_fee' OR i."late_fee_source_invoice_id" IS NOT NULL);
