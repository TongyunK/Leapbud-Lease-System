-- 仅新增枚举值（须单独事务提交后，下一迁移才能写入 biz_key）
ALTER TYPE "NumberingBizKey" ADD VALUE IF NOT EXISTS 'whatsappSend';
