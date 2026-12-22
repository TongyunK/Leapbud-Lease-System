-- API Key 可逆密文 + 查看明文邮箱验证码

ALTER TABLE "user_api_keys" ADD COLUMN "key_cipher" TEXT;

COMMENT ON TABLE "user_api_keys" IS '用户个人 API Key（MCP／Integration；明文可经邮箱验证后再次查看）';
COMMENT ON COLUMN "user_api_keys"."key_hash" IS '完整密钥的 SHA-256 十六进制哈希（不可逆，鉴权用）';
COMMENT ON COLUMN "user_api_keys"."key_cipher" IS '完整密钥可逆密文（enc:v1…；供邮箱验证后查看；旧 Key 可能为空）';

CREATE TABLE "user_api_key_view_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "api_key_id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_api_key_view_tokens_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_api_key_view_tokens_user_id_api_key_id_idx" ON "user_api_key_view_tokens"("user_id", "api_key_id");
CREATE INDEX "user_api_key_view_tokens_expires_at_idx" ON "user_api_key_view_tokens"("expires_at");

ALTER TABLE "user_api_key_view_tokens" ADD CONSTRAINT "user_api_key_view_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_api_key_view_tokens" ADD CONSTRAINT "user_api_key_view_tokens_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "user_api_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMENT ON TABLE "user_api_key_view_tokens" IS 'API Key 查看明文邮箱验证码（绑定具体 Key）';
COMMENT ON COLUMN "user_api_key_view_tokens"."id" IS '主键';
COMMENT ON COLUMN "user_api_key_view_tokens"."user_id" IS '所属用户 ID';
COMMENT ON COLUMN "user_api_key_view_tokens"."api_key_id" IS '所属 API Key ID';
COMMENT ON COLUMN "user_api_key_view_tokens"."code_hash" IS '验证码哈希（不可明文）';
COMMENT ON COLUMN "user_api_key_view_tokens"."expires_at" IS '过期时间';
COMMENT ON COLUMN "user_api_key_view_tokens"."consumed_at" IS '使用时间（空=未使用）';
COMMENT ON COLUMN "user_api_key_view_tokens"."created_at" IS '创建时间';
