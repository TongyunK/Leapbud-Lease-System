/**
 * WhatsApp 商业号码展示格式化（仅 UI；存库仍建议 E.164 无空格）。
 * 例：+85265500398 → +852 6550 0398
 */

/** 常见区号（长的优先匹配） */
const COUNTRY_CODES = [
  '852', // 香港
  '853', // 澳門
  '886', // 台灣
  '86', // 中國大陸
  '65', // 新加坡
  '60', // 馬來西亞
  '66', // 泰國
  '81', // 日本
  '82', // 韓國
  '84', // 越南
  '63', // 菲律賓
  '62', // 印尼
  '91', // 印度
  '44', // 英國
  '61', // 澳洲
  '64', // 紐西蘭
  '1', // 美／加
] as const

function digitsOnly(raw: string): string {
  return String(raw || '').replace(/\D/g, '')
}

/** 本地号码分组：港／澳 4-4；大陆手机 3-4-4；其余从右每 4 位 */
function groupNational(cc: string, national: string): string {
  if (!national) return ''
  if ((cc === '852' || cc === '853') && national.length === 8) {
    return `${national.slice(0, 4)} ${national.slice(4)}`
  }
  if (cc === '86' && national.length === 11) {
    return `${national.slice(0, 3)} ${national.slice(3, 7)} ${national.slice(7)}`
  }
  if (cc === '886' && (national.length === 9 || national.length === 10)) {
    // 台灣常見：09xx xxx xxx / 手機去 0 後 9 位
    if (national.length === 9) {
      return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`
    }
    return `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`
  }
  if (cc === '44' && national.length === 10) {
    // 英國手機：7xxx xxx xxx
    return `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`
  }
  const parts: string[] = []
  let rest = national
  while (rest.length > 4) {
    parts.unshift(rest.slice(-4))
    rest = rest.slice(0, -4)
  }
  if (rest) parts.unshift(rest)
  return parts.join(' ')
}

function matchCountryCode(digits: string): { cc: string; national: string } | null {
  for (const cc of COUNTRY_CODES) {
    if (digits.startsWith(cc) && digits.length > cc.length) {
      return { cc, national: digits.slice(cc.length) }
    }
  }
  return null
}

/** 列表／下拉友好展示；无法识别时原样返回（仅压缩空白） */
export function formatWhatsappPhoneDisplay(raw: string | null | undefined): string {
  const input = String(raw ?? '').trim()
  if (!input) return ''
  const hadPlus = input.startsWith('+')
  const digits = digitsOnly(input)
  if (!digits) return input

  const matched = matchCountryCode(digits)
  if (!matched) {
    // 无区号：本地号仍分组
    return groupNational('', digits) || input
  }
  const local = groupNational(matched.cc, matched.national)
  const prefix = hadPlus || input.startsWith('00') || true ? '+' : ''
  return `${prefix}${matched.cc} ${local}`.trim()
}

/** 存库／比对用：保留前导 +，去掉空格与其它分隔符 */
export function normalizeWhatsappPhone(raw: string | null | undefined): string {
  const input = String(raw ?? '').trim()
  if (!input) return ''
  const hadPlus = input.startsWith('+') || input.startsWith('00')
  const digits = digitsOnly(input.startsWith('00') ? input.slice(2) : input)
  if (!digits) return ''
  return hadPlus ? `+${digits}` : digits
}
