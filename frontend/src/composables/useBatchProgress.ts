import { computed, reactive } from 'vue'

export type BatchPhase = 'idle' | 'progress' | 'result'
export type BatchResultTone = 'success' | 'warning' | 'error'

export type BatchFailureItem = {
  /** 业务实体 ID（重发时用） */
  id?: string
  /** 业务编号／名称等，如发票编号 */
  label: string
  /** 失败原因 */
  message: string
}

export function useBatchProgress() {
  const state = reactive({
    visible: false,
    phase: 'idle' as BatchPhase,
    total: 0,
    current: 0,
    ok: 0,
    fail: 0,
    resultTone: 'success' as BatchResultTone,
    failures: [] as BatchFailureItem[],
  })

  const percentage = computed(() => {
    if (state.total <= 0) return state.phase === 'progress' ? 8 : 100
    return Math.min(100, Math.round((state.current / state.total) * 100))
  })

  const running = computed(() => state.phase === 'progress')

  function begin(total: number) {
    state.total = Math.max(0, total)
    state.current = 0
    state.ok = 0
    state.fail = 0
    state.resultTone = 'success'
    state.failures = []
    state.phase = 'progress'
    state.visible = true
  }

  function setProgress(p: { current: number; ok: number; fail: number }) {
    state.current = p.current
    state.ok = p.ok
    state.fail = p.fail
  }

  function finish(ok: number, fail: number, failures: BatchFailureItem[] = []) {
    state.ok = ok
    state.fail = fail
    state.failures = failures
    state.current = state.total
    state.resultTone = fail === 0 ? 'success' : ok === 0 ? 'error' : 'warning'
    state.phase = 'result'
    state.visible = true
  }

  function close() {
    if (state.phase === 'progress') return
    state.visible = false
    state.phase = 'idle'
    state.failures = []
  }

  return {
    state,
    percentage,
    running,
    begin,
    setProgress,
    finish,
    close,
  }
}

export type BatchProgressController = ReturnType<typeof useBatchProgress>
