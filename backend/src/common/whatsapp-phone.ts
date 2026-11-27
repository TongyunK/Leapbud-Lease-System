/** 存库／发送用：保留前导 +，去掉空格与其它分隔符 */
export function normalizeWhatsappPhone(raw: string | null | undefined): string {
  const input = String(raw ?? '').trim()
  if (!input) return ''
  const hadPlus = input.startsWith('+') || input.startsWith('00')
  const digits = (input.startsWith('00') ? input.slice(2) : input).replace(/\D/g, '')
  if (!digits) return ''
  return hadPlus ? `+${digits}` : digits
}
