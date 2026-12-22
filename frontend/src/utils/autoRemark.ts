/** 自动备注分段：展示／编辑时按换行拆开；兼容旧数据的全角／半角竖线 */

export function splitAutoRemarkLines(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/\r?\n|\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 备注整理成多行文本，供输入框／详情展示 */
export function formatAutoRemarkMultiline(raw: string | null | undefined): string {
  return splitAutoRemarkLines(raw).join('\n')
}

/** 表格单元格：备注保持单行 */
export function formatAutoRemarkInline(raw: string | null | undefined): string {
  return splitAutoRemarkLines(raw).join('｜')
}
