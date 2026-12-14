-- 退款单合约可空：支持短租发票等无合约出账
ALTER TABLE "refund_orders" ALTER COLUMN "contract_id" DROP NOT NULL;

-- 原 Restrict → 合约删除时退款单合约外键置空
ALTER TABLE "refund_orders" DROP CONSTRAINT IF EXISTS "refund_orders_contract_id_fkey";
ALTER TABLE "refund_orders"
  ADD CONSTRAINT "refund_orders_contract_id_fkey"
  FOREIGN KEY ("contract_id") REFERENCES "contracts"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

COMMENT ON COLUMN "refund_orders"."contract_id" IS '所属合约 ID（可空；短租发票退款等无合约场景）';
