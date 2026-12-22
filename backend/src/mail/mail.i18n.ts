import { MAIL_LANGUAGE_EN_US, normalizeMailLanguageCode } from './mail-language'

/** 系统邮件文案（与前端 AppLocale／邮件模板语言对齐） */

export type MailLocale = 'zh-TW' | 'en'

export function normalizeMailLocale(raw?: string | null): MailLocale {
  return normalizeMailLanguageCode(raw) === MAIL_LANGUAGE_EN_US ? 'en' : 'zh-TW'
}

/** 收据确认邮件（正文与业务提供模板一致；附件另挂 PDF） */
export function receiptConfirmMailContent(
  locale: MailLocale,
  params: { name: string; date: string; receiptnum: string },
): { subject: string; text: string } {
  const name = String(params.name || '').trim() || (locale === 'en' ? 'Customer' : '客戶')
  const date = String(params.date || '').trim() || '—'
  const receiptnum = String(params.receiptnum || '').trim() || '—'
  if (locale === 'en') {
    return {
      subject: `Receipt confirmation — ${receiptnum}`,
      text: [
        `Dear ${name}, we received your payment on ${date}. This email confirms it.`,
        '',
        `Reference no.: ${receiptnum}`,
      ].join('\n'),
    }
  }
  return {
    subject: `收據確認 — ${receiptnum}`,
    text: [
      `尊敬的 ${name} ，我們于 ${date} 已收到您支付的款項，特此確認。`,
      '',
      `參考編號： ${receiptnum}`,
    ].join('\n'),
  }
}

/** 逾期手续费提醒邮件（正文与业务提供模板一致） */
export function overdueHandlingFeeMailContent(
  locale: MailLocale,
  params: {
    name: string
    room: string
    daysLate: string
    lateFeeAmount: string
    lateFeeBaseAmount: string
    invoiceCode?: string
  },
): { subject: string; text: string } {
  const name = String(params.name || '').trim() || (locale === 'en' ? 'Customer' : '客戶')
  const room = String(params.room || '').trim() || '—'
  const daysLate = String(params.daysLate || '').trim() || '0'
  const fee = String(params.lateFeeAmount || '').trim() || '0'
  const base = String(params.lateFeeBaseAmount || '').trim() || '100'
  const code = String(params.invoiceCode || '').trim()
  if (locale === 'en') {
    return {
      subject: code ? `Overdue handling fee — ${code}` : `Overdue handling fee — ${room}`,
      text: [
        `Dear ${name}, the rent invoice for room ${room} is ${daysLate} day(s) overdue.`,
        `A handling fee of $${fee} has been applied ($${base}/day). Please pay soon to avoid further fees.`,
        `If you have already sent payment proof, please ignore this message.`,
      ].join('\n'),
    }
  }
  return {
    subject: code ? `逾期手續費提醒 — ${code}` : `逾期手續費提醒 — ${room}`,
    text: [
      `尊敬的 ${name} ，房號為 ${room} 的租金賬單已逾期 ${daysLate} 天，已加收$${fee} 手續費（$${base}/天），為了避免產生更多不必要的手續費，請盡快進行繳費。如已發送付款憑證，請忽略此訊息。`,
    ].join('\n'),
  }
}

/** 最后缴费日提醒邮件（正文与业务提供模板一致） */
export function paymentReminderMailContent(
  locale: MailLocale,
  params: {
    name: string
    room: string
    daynum: string
    lateFeeBaseAmount: string
    invoiceCode?: string
  },
): { subject: string; text: string } {
  const name = String(params.name || '').trim() || (locale === 'en' ? 'Customer' : '客戶')
  const room = String(params.room || '').trim() || '—'
  const daynum = String(params.daynum || '').trim() || (locale === 'en' ? 'today' : '今')
  const fee = String(params.lateFeeBaseAmount || '').trim() || '100'
  const code = String(params.invoiceCode || '').trim()
  if (locale === 'en') {
    return {
      subject: code ? `Final payment day — ${code}` : `Final payment day — ${room}`,
      text: [
        `Dear ${name}, the rent invoice for room ${room} is due. Please pay within ${daynum} day(s).`,
        `If payment is still outstanding today, a handling fee of $${fee}/day will apply from tomorrow.`,
        `If you have already sent payment proof, please ignore this message.`,
      ].join('\n'),
    }
  }
  return {
    subject: code ? `最後繳費日提醒 — ${code}` : `最後繳費日提醒 — ${room}`,
    text: [
      `尊敬的 ${name}，房號為 ${room} 的租金賬單已到期，請您在 ${daynum} 天內進行繳費。`,
      `如今天仍未完成繳費，則會從明天開始加收手續費 $${fee}/天。`,
      `如已發送付款憑證，請忽略此訊息。`,
    ].join('\n'),
  }
}

/** 租金发票邮件（正文与业务提供模板一致；附件另挂 PDF） */
export function invoiceRentMailContent(
  locale: MailLocale,
  params: { name: string; room: string; limitdate: string; invoiceCode?: string },
): { subject: string; text: string } {
  const name = String(params.name || '').trim() || (locale === 'en' ? 'Customer' : '客戶')
  const room = String(params.room || '').trim() || '—'
  const limitdate = String(params.limitdate || '').trim() || '—'
  const code = String(params.invoiceCode || '').trim()
  if (locale === 'en') {
    return {
      subject: code ? `Rent invoice — ${code}` : `Rent invoice — ${room}`,
      text: [
        `Dear ${name},`,
        `This is the rent invoice for room ${room}. Please complete payment by ${limitdate}.`,
        `If you have already paid, please send us the payment proof.`,
      ].join('\n'),
    }
  }
  return {
    subject: code ? `租金賬單 — ${code}` : `租金賬單 — ${room}`,
    text: [
      `尊敬的 ${name} ，`,
      `這是房號 ${room} 的本月租金賬單，請在`,
      `${limitdate} 前完成繳費。如已繳費，`,
      `請發送付款憑證給我們。`,
    ].join('\n'),
  }
}

export function passwordResetMailContent(
  locale: MailLocale,
  params: { code: string; accountLabel: string },
): { subject: string; text: string } {
  const { code, accountLabel } = params
  if (locale === 'en') {
    return {
      subject: 'Leapbud Lease — Password reset code',
      text: [
        'Hello,',
        '',
        `A password reset was requested for account "${accountLabel}".`,
        `Verification code: ${code}`,
        '',
        'This code is valid for 15 minutes. Do not share it with others.',
        'If you did not request this, please ignore this email.',
        '',
        '— Leapbud Lease System',
      ].join('\n'),
    }
  }
  return {
    subject: 'Leapbud 租賃系統 — 重置密碼驗證碼',
    text: [
      '您好，',
      '',
      `帳號「${accountLabel}」正在重置密碼。`,
      `驗證碼：${code}`,
      '',
      '驗證碼 15 分鐘內有效，請勿轉發他人。',
      '如非本人操作，請忽略本郵件。',
      '',
      '— Leapbud 租賃系統',
    ].join('\n'),
  }
}

export function forgotPasswordUiMessage(
  locale: MailLocale,
  key:
    | 'accountMissing'
    | 'emailNotBound'
    | 'sendTooFrequent'
    | 'codeSent'
    | 'resetSuccess'
    | 'codeInvalid'
    | 'codeWrong'
    | 'passwordTooShort',
  vars?: { emailMasked?: string },
): string {
  const en = locale === 'en'
  switch (key) {
    case 'accountMissing':
      return en ? 'Account not found or disabled' : '帳號不存在或已停用'
    case 'emailNotBound':
      return en
        ? 'This account has no bound email, so password reset by code is unavailable. Contact an administrator.'
        : '該帳號未綁定郵箱，無法通過驗證碼重置密碼，請聯繫管理員'
    case 'sendTooFrequent':
      return en ? 'Too many requests. Please try again later.' : '發送過於頻繁，請稍後再試'
    case 'codeSent':
      return en
        ? `Verification code sent to ${vars?.emailMasked || 'your email'}. Please check your inbox.`
        : `驗證碼已發送至 ${vars?.emailMasked || '您的郵箱'}，請查收郵件。`
    case 'resetSuccess':
      return en
        ? 'Password reset. Please sign in with the new password.'
        : '密碼已重置，請使用新密碼登入'
    case 'codeInvalid':
      return en ? 'Invalid or expired verification code' : '驗證碼無效或已過期'
    case 'codeWrong':
      return en ? 'Incorrect verification code' : '驗證碼不正確'
    case 'passwordTooShort':
      return en ? 'New password must be at least 6 characters' : '新密碼至少 6 位'
    default:
      return en ? 'Request failed' : '操作失敗'
  }
}

export function apiKeyViewMailContent(
  locale: MailLocale,
  params: { code: string; accountLabel: string; keyPrefix: string },
): { subject: string; text: string } {
  const { code, accountLabel, keyPrefix } = params
  if (locale === 'en') {
    return {
      subject: 'Leapbud Lease — API Key view code',
      text: [
        'Hello,',
        '',
        `A request was made to view the full MCP API Key (${keyPrefix}…) for account "${accountLabel}".`,
        `Verification code: ${code}`,
        '',
        'This code is valid for 15 minutes. Do not share it with others.',
        'If you did not request this, please ignore this email and revoke the key if needed.',
        '',
        '— Leapbud Lease System',
      ].join('\n'),
    }
  }
  return {
    subject: 'Leapbud 租賃系統 — 查看 API Key 驗證碼',
    text: [
      '您好，',
      '',
      `帳號「${accountLabel}」正在查看 MCP API Key（${keyPrefix}…）的完整明文。`,
      `驗證碼：${code}`,
      '',
      '驗證碼 15 分鐘內有效，請勿轉發他人。',
      '如非本人操作，請忽略本郵件，必要時請作廢該 Key。',
      '',
      '— Leapbud 租賃系統',
    ].join('\n'),
  }
}

export function apiKeyViewUiMessage(
  locale: MailLocale,
  key:
    | 'accountMissing'
    | 'emailNotBound'
    | 'sendTooFrequent'
    | 'codeSent'
    | 'codeInvalid'
    | 'codeWrong'
    | 'keyMissing'
    | 'notViewable'
    | 'decryptFailed',
  vars?: { emailMasked?: string },
): string {
  const en = locale === 'en'
  switch (key) {
    case 'accountMissing':
      return en ? 'Account not found or disabled' : '帳號不存在或已停用'
    case 'emailNotBound':
      return en
        ? 'This account has no bound email. Bind an email in account settings before viewing the key.'
        : '該帳號未綁定郵箱，請先在個人設置綁定郵箱後再查看 Key'
    case 'sendTooFrequent':
      return en ? 'Too many requests. Please try again later.' : '發送過於頻繁，請稍後再試'
    case 'codeSent':
      return en
        ? `Verification code sent to ${vars?.emailMasked || 'your email'}. Please check your inbox.`
        : `驗證碼已發送至 ${vars?.emailMasked || '您的郵箱'}，請查收郵件。`
    case 'codeInvalid':
      return en ? 'Invalid or expired verification code' : '驗證碼無效或已過期'
    case 'codeWrong':
      return en ? 'Incorrect verification code' : '驗證碼不正確'
    case 'keyMissing':
      return en ? 'API key not found' : 'API Key 不存在'
    case 'notViewable':
      return en
        ? 'This key was created before encrypted storage. Generate a new key to enable viewing.'
        : '此 Key 建立於加密存儲上線前，無法查看明文，請重新產生'
    case 'decryptFailed':
      return en ? 'Failed to decrypt the key. Please contact an administrator.' : '無法解密 Key，請聯繫管理員'
    default:
      return en ? 'Request failed' : '操作失敗'
  }
}
