/** 系统账号：字母开头，允许字母数字下划线，4–32 位 */
const ACCOUNT = /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/

/** 登录账号输入框允许的字符（数字、字母、下划线） */
export const ACCOUNT_INPUT_PATTERN = /^[a-zA-Z0-9_]*$/

export function isAccount(value: string): boolean {
  return ACCOUNT.test(value.trim())
}

/** 登录仅接受系统账号 */
export function isValidLoginAccount(value: string): boolean {
  return isAccount(value)
}

export function sanitizeAccountInput(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, '')
}
