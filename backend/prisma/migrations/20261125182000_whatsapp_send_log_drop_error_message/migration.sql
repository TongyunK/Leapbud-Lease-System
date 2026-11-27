-- 发送记录：失败原因以 response_json 为准，删除冗余 error_message
ALTER TABLE "whatsapp_send_logs" DROP COLUMN IF EXISTS "error_message";
