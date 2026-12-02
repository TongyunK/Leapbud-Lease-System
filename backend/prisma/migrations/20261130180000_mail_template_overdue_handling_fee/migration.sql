-- 預置「逾期手續費提醒」郵件模板（場景碼與 WhatsApp 分類 overdue_handling_fee 對齊）

INSERT INTO "mail_templates" ("id", "code", "label", "subject", "body_text", "field_domain", "system", "remark", "sort_order", "active", "created_at", "updated_at")
VALUES
(
  'mail_tpl_overdue_handling_fee',
  'overdue_handling_fee',
  '逾期手續費提醒',
  '逾期手續費提醒 — {invoiceCode}',
  E'尊敬的 {customerName} ，房號為 {roomCode} 的租金賬單已逾期 {daysLate} 天，已加收${lateFeeAmount} 手續費（${lateFeeBaseAmount}/天），為了避免產生更多不必要的手續費，請盡快進行繳費。如已發送付款憑證，請忽略此訊息。',
  'reminder',
  true,
  '自動任務「逾期手續費」Email；字段對齊 WhatsApp／列印常用鍵',
  35,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;
