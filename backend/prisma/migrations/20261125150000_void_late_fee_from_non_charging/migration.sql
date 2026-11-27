-- 罚金仅针对「缴费期」源票：作废由按金等非缴费期源票开出的超时手续费票
WITH bad_late_fees AS (
  SELECT lf."id"
  FROM "invoices" lf
  INNER JOIN "invoices" src ON src."id" = lf."late_fee_source_invoice_id"
  WHERE lf."billing_kind" = 'late_fee'
    AND lf."status" <> '已取消'
    AND COALESCE(src."invoice_type", '') <> '1, Charging Period'
),
upd_inv AS (
  UPDATE "invoices" i
  SET
    "status" = '已取消',
    "remark" = CASE
      WHEN COALESCE(TRIM(i."remark"), '') = '' THEN '非繳費期源票，罰金票作廢'
      ELSE i."remark" || '；非繳費期源票，罰金票作廢'
    END
  FROM bad_late_fees b
  WHERE i."id" = b."id"
  RETURNING i."id"
)
UPDATE "receivables" r
SET
  "receivable_amount" = 0,
  "remark" = CASE
    WHEN COALESCE(TRIM(r."remark"), '') = '' THEN '非繳費期源票，罰金票作廢'
    ELSE r."remark" || '；非繳費期源票，罰金票作廢'
  END
FROM upd_inv u
WHERE r."invoice_id" = u."id";
