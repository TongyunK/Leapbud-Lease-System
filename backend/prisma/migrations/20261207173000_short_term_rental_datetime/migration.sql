-- 短租租赁起止由「日期」升级为「日期时间（到分）」
ALTER TABLE "invoices"
  ALTER COLUMN "rental_start_date" TYPE TIMESTAMP(3)
  USING CASE
    WHEN "rental_start_date" IS NULL THEN NULL
    ELSE ("rental_start_date"::timestamp)
  END;

ALTER TABLE "invoices"
  ALTER COLUMN "rental_end_date" TYPE TIMESTAMP(3)
  USING CASE
    WHEN "rental_end_date" IS NULL THEN NULL
    ELSE ("rental_end_date"::timestamp)
  END;

COMMENT ON COLUMN "invoices"."rental_start_date" IS '短租：租赁开始时间（精确到分）';
COMMENT ON COLUMN "invoices"."rental_end_date" IS '短租：租赁结束时间（精确到分）';
