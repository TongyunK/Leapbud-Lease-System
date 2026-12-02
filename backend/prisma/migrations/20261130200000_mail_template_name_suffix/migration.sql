-- 模板名称（原场景编码）改为带语言后缀：*_zh／*_en；code 单独唯一

-- 先去掉组合唯一，避免改名时冲突
DROP INDEX IF EXISTS "mail_templates_code_language_code_key";

UPDATE "mail_templates"
SET "code" = "code" || '_zh'
WHERE "language_code" = 'zh_HK'
  AND "code" !~* '_(zh|en)$';

UPDATE "mail_templates"
SET "code" = "code" || '_en'
WHERE "language_code" = 'en_US'
  AND "code" !~* '_(zh|en)$';

-- 兜底：语言码非标准时按 zh 后缀
UPDATE "mail_templates"
SET "code" = "code" || '_zh'
WHERE "code" !~* '_(zh|en)$';

CREATE UNIQUE INDEX "mail_templates_code_key" ON "mail_templates"("code");

COMMENT ON COLUMN "mail_templates"."code" IS '模板名称（业务唯一；形如 password_reset_zh／monthly_invoice_en；发送按场景基名＋语言拼名称查找）';
COMMENT ON COLUMN "mail_templates"."language_code" IS '模板语言码（暂定 zh_HK／en_US；与系统 UI 语言映射；须与名称后缀 _zh／_en 一致）';
COMMENT ON TABLE "mail_templates" IS '系统邮件正文模板（主题／正文可含 {字段名}；模板名称带 _zh／_en 语言后缀）';
