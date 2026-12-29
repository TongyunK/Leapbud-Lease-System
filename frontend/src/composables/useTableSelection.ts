import { chunkArray } from '@/utils/chunk'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'
import { computed, nextTick, ref, type Ref } from 'vue'

type TableExpose = {
  clearSelection: () => void
  toggleRowSelection: (row: unknown, selected?: boolean) => void
}

/**
 * 表格跨页多选（配合 el-table row-key + selection 列 reserve-selection）
 */
export function useTableSelection<T extends { id: string }>() {
  const tableRef = ref<TableExpose | null>(null)
  const selectedRows = ref([]) as Ref<T[]>
  const selectedCount = computed(() => selectedRows.value.length)
  const selectedIds = computed(() => selectedRows.value.map((r) => r.id))
  const hasSelection = computed(() => selectedCount.value > 0)

  function onSelectionChange(rows: T[]) {
    selectedRows.value = rows
  }

  function clearSelection() {
    tableRef.value?.clearSelection()
    selectedRows.value = []
  }

  /** 跨页全选：传入完整行列表（含非当前页），依赖 reserve-selection 保留 */
  async function selectRows(rows: T[]) {
    selectedRows.value = [...rows]
    const table = tableRef.value
    if (!table) return
    table.clearSelection()
    await nextTick()
    for (const row of rows) {
      table.toggleRowSelection(row, true)
    }
  }

  return {
    tableRef,
    selectedRows,
    selectedCount,
    selectedIds,
    hasSelection,
    onSelectionChange,
    clearSelection,
    selectRows,
  }
}

export type BatchDeleteResult = {
  deleted: number
  failed: number
  failures?: Array<{ id: string; message: string }>
}

/** 与后端 BatchDeleteDto ArrayMaxSize(200) 对齐 */
export const BATCH_DELETE_CHUNK_SIZE = 100

/**
 * 调用服务端批量删除；按块请求以更新进度并避免超时。
 * deleteChunk 应返回 axios 响应（含 data: BatchDeleteResult）。
 */
export async function runServerBatchDelete(
  ids: string[],
  deleteChunk: (chunk: string[]) => Promise<{ data: BatchDeleteResult }>,
  onProgress?: (p: { current: number; total: number; ok: number; fail: number }) => void,
): Promise<{
  ok: number
  fail: number
  failures: Array<{ id: string; message: string }>
}> {
  const unique = [...new Set(ids.filter(Boolean))]
  const total = unique.length
  let ok = 0
  let fail = 0
  let processed = 0
  const failures: Array<{ id: string; message: string }> = []

  for (const chunk of chunkArray(unique, BATCH_DELETE_CHUNK_SIZE)) {
    try {
      const { data } = await deleteChunk(chunk)
      ok += data.deleted || 0
      fail += data.failed || 0
      if (data.failures?.length) failures.push(...data.failures)
    } catch (e) {
      fail += chunk.length
      const message = extractApiErrorMessage(e, '刪除失敗')
      for (const id of chunk) failures.push({ id, message })
    }
    processed += chunk.length
    onProgress?.({ current: processed, total, ok, fail })
  }

  return { ok, fail, failures }
}

const BATCH_LABEL_KEYS = [
  'contractCode',
  'invoiceCode',
  'receiptCode',
  'receivableCode',
  'refundCode',
  'settlementCode',
  'requirementCode',
  'roomCode',
  'customerCode',
  'cashFlowCode',
  'flowCode',
  'refundOrderCode',
  'orderCode',
  'account',
  'code',
  'name',
  'label',
  'title',
  'itemName',
  'description',
] as const

/** 批量删除失败明细的业务编号／名称 */
export function rowBatchLabel(row: object & { id: string }): string {
  const rec = row as Record<string, unknown>
  for (const key of BATCH_LABEL_KEYS) {
    const value = rec[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const contract = rec.contract as { contractCode?: string } | undefined
  if (contract?.contractCode?.trim()) return contract.contractCode.trim()
  const invoice = rec.invoice as { invoiceCode?: string } | undefined
  if (invoice?.invoiceCode?.trim()) return invoice.invoiceCode.trim()
  return row.id
}

export function mapBatchDeleteFailures(
  failures: Array<{ id: string; message: string }>,
  rows: Array<{ id: string }>,
  fallback: string,
): Array<{ id: string; label: string; message: string }> {
  const labelById = new Map(rows.map((row) => [row.id, rowBatchLabel(row)]))
  return failures.map((item) => ({
    id: item.id,
    label: labelById.get(item.id) || item.id,
    message: String(item.message || '').trim() || fallback,
  }))
}

/** 兼容逐条删除（无批量接口时使用） */
export async function runBatchDelete(
  ids: string[],
  deleteOne: (id: string) => Promise<unknown>,
  onProgress?: (p: { current: number; total: number; ok: number; fail: number }) => void,
): Promise<{
  ok: number
  fail: number
  failures: Array<{ id: string; message: string }>
}> {
  let ok = 0
  let fail = 0
  const total = ids.length
  const failures: Array<{ id: string; message: string }> = []
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i]!
    try {
      await deleteOne(id)
      ok += 1
    } catch (e) {
      fail += 1
      failures.push({ id, message: extractApiErrorMessage(e, '刪除失敗') })
    }
    onProgress?.({ current: i + 1, total, ok, fail })
  }
  return { ok, fail, failures }
}
