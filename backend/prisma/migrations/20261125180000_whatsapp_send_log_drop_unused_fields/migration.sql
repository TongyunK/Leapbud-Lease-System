-- 发送记录：删除详情不再展示且无业务依赖的冗余字段
-- （外部单号 / 渠道讯息 ID 仍保留，供幂等与 webhook 回写）

DROP INDEX IF EXISTS "whatsapp_send_logs_index_id_idx";

ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "customer_status_at_send";
ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "index_id";
ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "response";
ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "status_updated_at";
ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "resent_at";
