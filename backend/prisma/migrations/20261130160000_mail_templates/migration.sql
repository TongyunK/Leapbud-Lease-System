-- 系统邮件正文模板（可配置主题／正文；字段占位与列印模板说明对齐）

CREATE TABLE "mail_templates" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "body_text" TEXT NOT NULL DEFAULT '',
    "field_domain" TEXT NOT NULL DEFAULT 'system',
    "system" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mail_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mail_templates_code_key" ON "mail_templates"("code");
CREATE UNIQUE INDEX "mail_templates_label_key" ON "mail_templates"("label");
CREATE INDEX "mail_templates_active_sort_order_idx" ON "mail_templates"("active", "sort_order");
CREATE INDEX "mail_templates_field_domain_idx" ON "mail_templates"("field_domain");
CREATE INDEX "mail_templates_created_by_idx" ON "mail_templates"("created_by");
CREATE INDEX "mail_templates_updated_by_idx" ON "mail_templates"("updated_by");

ALTER TABLE "mail_templates" ADD CONSTRAINT "mail_templates_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "mail_templates" ADD CONSTRAINT "mail_templates_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMENT ON TABLE "mail_templates" IS '系统邮件正文模板（主题／正文可含 {字段名}，字段与列印模板字段说明对齐）';
COMMENT ON COLUMN "mail_templates"."id" IS '主键';
COMMENT ON COLUMN "mail_templates"."code" IS '场景编码（业务唯一；发送按 code 取启用模板，如 monthly_invoice／receipt_confirm／password_reset）';
COMMENT ON COLUMN "mail_templates"."label" IS '显示名（业务唯一）';
COMMENT ON COLUMN "mail_templates"."subject" IS '邮件主题（可含 {customerName} 等占位）';
COMMENT ON COLUMN "mail_templates"."body_text" IS '邮件正文纯文本（可含占位；发送时转简单 HTML）';
COMMENT ON COLUMN "mail_templates"."field_domain" IS '字段域：system／invoice／receipt（决定管理端可插入字段列表）';
COMMENT ON COLUMN "mail_templates"."system" IS '是否系统预置（预置不可删、不可改 code）';
COMMENT ON COLUMN "mail_templates"."remark" IS '说明／备注';
COMMENT ON COLUMN "mail_templates"."sort_order" IS '排序权重，越小越靠前';
COMMENT ON COLUMN "mail_templates"."active" IS '是否启用（停用则发送回退内置文案）';
COMMENT ON COLUMN "mail_templates"."created_by" IS '创建人用户 ID';
COMMENT ON COLUMN "mail_templates"."updated_by" IS '更新人用户 ID';
COMMENT ON COLUMN "mail_templates"."created_at" IS '创建时间';
COMMENT ON COLUMN "mail_templates"."updated_at" IS '更新时间';

-- 预置三套业务邮件（占位与列印模板字段名对齐）
INSERT INTO "mail_templates" ("id", "code", "label", "subject", "body_text", "field_domain", "system", "remark", "sort_order", "active", "created_at", "updated_at")
VALUES
(
  'mail_tpl_password_reset',
  'password_reset',
  '重置密碼驗證碼',
  'Leapbud 租賃系統 — 重置密碼驗證碼',
  E'您好，\n\n帳號「{accountLabel}」正在重置密碼。\n驗證碼：{code}\n\n驗證碼 15 分鐘內有效，請勿轉發他人。\n如非本人操作，請忽略本郵件。\n\n— Leapbud 租賃系統',
  'system',
  true,
  '忘記密碼驗證碼郵件',
  10,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_monthly_invoice',
  'monthly_invoice',
  '租金發票賬單',
  '租金賬單 — {invoiceCode}',
  E'尊敬的 {customerName} ，\n這是房號 {roomCode} 的本月租金賬單，請在\n{paymentDueDate} 前完成繳費。如已繳費，\n請發送付款憑證給我們。',
  'invoice',
  true,
  '發票／批量發送與自動開票後 Email；字段名與列印模板（發票）一致',
  20,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
),
(
  'mail_tpl_receipt_confirm',
  'receipt_confirm',
  '收據確認',
  '收據確認 — {receiptCode}',
  E'尊敬的 {customerName} ，我們于 {paymentDate} 已收到您支付的款項，特此確認。\n\n參考編號： {receiptCode}',
  'receipt',
  true,
  '收據發送與收款後 Email；字段名與列印模板（收據）一致',
  30,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);
