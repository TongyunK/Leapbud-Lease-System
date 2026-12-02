-- 預置「最後繳費日提醒」郵件模板（場景碼與 WhatsApp 分類 payment_reminder 對齊）

INSERT INTO "mail_templates" ("id", "code", "label", "subject", "body_text", "field_domain", "system", "remark", "sort_order", "active", "created_at", "updated_at")
VALUES
(
  'mail_tpl_payment_reminder',
  'payment_reminder',
  '最後繳費日提醒',
  '最後繳費日提醒 — {invoiceCode}',
  E'尊敬的 {customerName}，房號為 {roomCode} 的租金賬單已到期，請您在 {daynum} 天內進行繳費。\n如今天仍未完成繳費，則會從明天開始加收手續費 ${lateFeeBaseAmount}/天。\n如已發送付款憑證，請忽略此訊息。',
  'reminder',
  true,
  '自動任務「最後繳費日」Email；字段名與列印／WhatsApp 提醒字段對齊',
  25,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;
