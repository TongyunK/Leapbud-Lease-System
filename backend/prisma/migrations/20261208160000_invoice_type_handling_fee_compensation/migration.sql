-- 发票类型：Fine 展示改为「赔偿金」；逾期手续费票改为 Handling Fee（手续费）
-- 1) 历史逾期手续费票 Fine → Handling Fee
UPDATE "invoices"
SET "invoice_type" = 'Handling Fee'
WHERE "invoice_type" = 'Fine'
  AND (
    "billing_kind" = 'late_fee'
    OR "late_fee_source_invoice_id" IS NOT NULL
  );

-- 2) 兜底：其余仍为 Fine 且描述含超时手续费的旧票
UPDATE "invoices"
SET "invoice_type" = 'Handling Fee'
WHERE "invoice_type" = 'Fine'
  AND (
    "description" LIKE '%超時手續費%'
    OR "description" LIKE '%超时手续费%'
  );

-- 3) 退租超额赔偿票：Others → Fine（赔偿金）
UPDATE "invoices" AS i
SET "invoice_type" = 'Fine'
WHERE (i."invoice_type" = 'Others' OR i."invoice_type" = '' OR i."invoice_type" IS NULL)
  AND (
    i."description" LIKE '%超出按金金额赔偿%'
    OR i."description" LIKE '%超出按金金額賠償%'
    OR EXISTS (
      SELECT 1
      FROM "contract_settlement_items" AS csi
      WHERE csi."invoice_id" = i."id"
        AND csi."remark" = 'excess_compensation'
    )
  );

COMMENT ON COLUMN "invoices"."late_fee_source_invoice_id" IS '逾期手续费来源发票 ID（本票为某张账单的逾期手续费时填写）';
COMMENT ON COLUMN "invoices"."late_fee_days" IS '逾期手续费对应迟交天数 n（金额一般为 n × 基数）';
