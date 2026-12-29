import { h } from 'vue'
import { ElMessageBox } from 'element-plus'

type Translate = (key: string, params?: Record<string, unknown>) => string

/** 无进度弹窗的批量删除结果（关联抽屉等），失败时列出编号与原因 */
export async function alertBatchDeleteOutcome(
  t: Translate,
  ok: number,
  fail: number,
  failures: Array<{ label: string; message: string }>,
) {
  if (fail === 0) {
    await ElMessageBox.alert(t('common.batchDeleteDone', { ok }), t('common.deleteTitle'))
    return
  }
  const lead = t('common.batchDeletePartial', { ok, fail })
  const lines = failures.map((item) => `${item.label}：${item.message}`)
  await ElMessageBox.alert(
    h('div', { style: 'white-space:pre-wrap;line-height:1.55' }, [
      h('p', { style: 'margin:0 0 8px' }, lead),
      ...lines.map((line) => h('p', { style: 'margin:0 0 6px' }, line)),
    ]),
    t('common.deleteTitle'),
    { type: 'warning' },
  )
}
