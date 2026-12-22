-- 最后登录时间曾用原生 SQL 写入 Date，PostgreSQL 会话时区（如 Asia/Shanghai）
-- 把 timestamptz 转成 timestamp without time zone 时落成了本地墙钟；
-- Prisma 再按 UTC 读出，列表会多显示 8 小时。此处把已有本地墙钟还原为 UTC。

UPDATE "users"
SET "last_login_at" = ("last_login_at" AT TIME ZONE current_setting('TimeZone')) AT TIME ZONE 'UTC'
WHERE "last_login_at" IS NOT NULL;
