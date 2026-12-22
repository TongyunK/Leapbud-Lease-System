/** 自动备注分段：库内用换行；兼容旧数据的全角／半角竖线 */

function s(v?: string | null) {
  return (v ?? '').trim()
}

/** 把竖线分隔的备注整理成多行 */
export function normalizeAutoRemark(v?: string | null): string {
  return s(v)
    .replace(/\r\n/g, '\n')
    .replace(/\s*[｜|]\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** 追加一段自动备注，始终另起一行 */
export function appendAutoRemark(
  existing?: string | null,
  addition?: string | null,
): string {
  const prev = normalizeAutoRemark(existing)
  const next = normalizeAutoRemark(addition)
  if (!prev) return next
  if (!next) return prev
  if (prev === next || prev.endsWith(`\n${next}`)) return prev
  return `${prev}\n${next}`
}
