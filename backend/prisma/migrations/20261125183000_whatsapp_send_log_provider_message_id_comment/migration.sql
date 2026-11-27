-- 澄清：provider_message_id 即 YCloud 发送 ID（检索送达／阅读状态用）
COMMENT ON COLUMN "whatsapp_send_logs"."provider_message_id" IS 'YCloud 发送 ID（消息 id；Webhook 回写与 GET /whatsapp/messages/{id} 检索用）';
