-- 邮件模板增加语言码；同一场景可有 zh_HK／en_US 两套正文

ALTER TABLE "mail_templates" ADD COLUMN IF NOT EXISTS "language_code" TEXT NOT NULL DEFAULT 'zh_HK';

-- 既有行视为繁中（港）
UPDATE "mail_templates" SET "language_code" = 'zh_HK' WHERE "language_code" IS NULL OR TRIM("language_code") = '';

DROP INDEX IF EXISTS "mail_templates_code_key";
DROP INDEX IF EXISTS "mail_templates_label_key";

CREATE UNIQUE INDEX "mail_templates_code_language_code_key" ON "mail_templates"("code", "language_code");
CREATE INDEX "mail_templates_language_code_idx" ON "mail_templates"("language_code");

COMMENT ON COLUMN "mail_templates"."code" IS '场景编码（与 language_code 组合唯一；发送按 code＋系统语言取启用模板）';
COMMENT ON COLUMN "mail_templates"."language_code" IS '模板语言码（暂定 zh_HK／en_US；与系统 UI 语言映射）';
COMMENT ON COLUMN "mail_templates"."label" IS '显示名';
COMMENT ON COLUMN "mail_templates"."system" IS '是否系统预置（预置不可删、不可改 code／languageCode）';
COMMENT ON COLUMN "mail_templates"."active" IS '是否启用（停用则发送回退同场景其它语言或内置文案）';
COMMENT ON TABLE "mail_templates" IS '系统邮件正文模板（主题／正文可含 {字段名}；同一场景可有多语言版本）';

-- 预置英文模板（与现有 zh_HK 系统场景对齐）
INSERT INTO "mail_templates" ("id", "code", "language_code", "label", "subject", "body_text", "field_domain", "system", "remark", "sort_order", "active", "created_at", "updated_at")
VALUES
(
  'mail_tpl_password_reset_en_us',
  'password_reset',
  'en_US',
  'Password reset code',
  'Leapbud Lease — Password reset code',
  E'Hello,\n\nA password reset was requested for account "{accountLabel}".\nVerification code: {code}\n\nThis code is valid for 15 minutes. Do not share it with others.\nIf you did not request this, please ignore this email.\n\n— Leapbud Lease System',
  'system',
  true,
  'Forgot-password verification email (en_US)',
  10,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_monthly_invoice_en_us',
  'monthly_invoice',
  'en_US',
  'Rent invoice',
  'Rent invoice — {invoiceCode}',
  E'Dear {customerName},\nThis is the rent invoice for room {roomCode}. Please complete payment by\n{paymentDueDate}. If you have already paid,\nplease send us the payment proof.',
  'invoice',
  true,
  'Invoice / batch send & auto-invoice Email (en_US)',
  20,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_payment_reminder_en_us',
  'payment_reminder',
  'en_US',
  'Final payment day reminder',
  'Final payment day — {invoiceCode}',
  E'Dear {customerName}, the rent invoice for room {roomCode} is due. Please pay within {daynum} day(s).\nIf payment is still outstanding today, a handling fee of ${lateFeeBaseAmount}/day will apply from tomorrow.\nIf you have already sent payment proof, please ignore this message.',
  'reminder',
  true,
  'Scheduled job “final due” Email (en_US)',
  25,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_receipt_confirm_en_us',
  'receipt_confirm',
  'en_US',
  'Receipt confirmation',
  'Receipt confirmation — {receiptCode}',
  E'Dear {customerName}, we received your payment on {paymentDate}. This email confirms it.\n\nReference no.: {receiptCode}',
  'receipt',
  true,
  'Receipt send & post-payment Email (en_US)',
  30,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_overdue_handling_fee_en_us',
  'overdue_handling_fee',
  'en_US',
  'Overdue handling fee reminder',
  'Overdue handling fee — {invoiceCode}',
  E'Dear {customerName}, the rent invoice for room {roomCode} is {daysLate} day(s) overdue. A handling fee of ${lateFeeAmount} has been applied (${lateFeeBaseAmount}/day). Please pay soon to avoid further fees. If you have already sent payment proof, please ignore this message.',
  'reminder',
  true,
  'Scheduled job “late fee” Email (en_US)',
  35,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code", "language_code") DO NOTHING;
