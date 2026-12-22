-- 用户个人 API Key（MCP／Integration）
CREATE TABLE "user_api_keys" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_api_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_api_keys_key_hash_key" ON "user_api_keys"("key_hash");
CREATE INDEX "user_api_keys_user_id_idx" ON "user_api_keys"("user_id");
CREATE INDEX "user_api_keys_user_id_revoked_at_idx" ON "user_api_keys"("user_id", "revoked_at");

ALTER TABLE "user_api_keys" ADD CONSTRAINT "user_api_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMENT ON TABLE "user_api_keys" IS '用户个人 API Key（MCP／Integration；明文仅签发时返回一次）';
COMMENT ON COLUMN "user_api_keys"."id" IS '主键';
COMMENT ON COLUMN "user_api_keys"."user_id" IS '所属用户 ID';
COMMENT ON COLUMN "user_api_keys"."name" IS '备注名称（如 Manus、本机 Cursor）';
COMMENT ON COLUMN "user_api_keys"."key_prefix" IS '密钥前缀（展示用，如 lbk_a1b2c3d4）';
COMMENT ON COLUMN "user_api_keys"."key_hash" IS '完整密钥的 SHA-256 十六进制哈希（不可逆）';
COMMENT ON COLUMN "user_api_keys"."last_used_at" IS '最后使用时间（鉴权成功时更新）';
COMMENT ON COLUMN "user_api_keys"."revoked_at" IS '吊销时间（空=有效）';
COMMENT ON COLUMN "user_api_keys"."created_at" IS '创建时间';
