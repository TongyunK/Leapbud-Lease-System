<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BatchPhase, BatchResultTone } from '@/composables/useBatchProgress'

export type BatchFailureItem = {
  /** 业务实体 ID（重发时用） */
  id?: string
  /** 业务编号／名称等，如发票编号 */
  label: string
  /** 失败原因 */
  message: string
}

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    phase: BatchPhase
    total: number
    current: number
    percentage: number
    ok: number
    fail: number
    resultTone: BatchResultTone
    /** i18n 前缀，默认批量删除文案；可换成如 customerRequirement.batchCancelUi */
    uiKey?: string
    /** 失败明细（有则在结果页展示编号与原因） */
    failures?: BatchFailureItem[]
    /** 是否展示重发／全部重发（需 failures 含 id） */
    allowResend?: boolean
    /** 正在重发的单条 id */
    resendingId?: string
    /** 正在全部重发 */
    resendingAll?: boolean
  }>(),
  {
    phase: 'idle',
    total: 0,
    current: 0,
    percentage: 0,
    ok: 0,
    fail: 0,
    resultTone: 'success',
    uiKey: 'common.batchDeleteUi',
    failures: () => [],
    allowResend: false,
    resendingId: '',
    resendingAll: false,
  },
)

const emit = defineEmits<{
  close: []
  resend: [item: BatchFailureItem]
  resendAll: []
}>()

const { t } = useI18n()

function ui(path: string, params?: Record<string, unknown>) {
  const key = `${props.uiKey}.${path}`
  const translated = params ? t(key, params) : t(key)
  if (translated !== key) return translated
  const fallbackKey = `common.batchDeleteUi.${path}`
  const fallback = params ? t(fallbackKey, params) : t(fallbackKey)
  return fallback !== fallbackKey ? fallback : translated
}

const title = computed(() => {
  if (props.phase === 'result') return ui('resultTitle')
  return ui('progressTitle')
})

const statusText = computed(() => {
  if (props.total > 0) {
    return ui('processing', {
      current: props.current,
      total: props.total,
    })
  }
  return ui('processingUnknown')
})

const progressStatus = computed(() => {
  if (props.percentage >= 100 && props.phase === 'result') {
    if (props.resultTone === 'error') return 'exception'
    if (props.resultTone === 'warning') return 'warning'
    return 'success'
  }
  return undefined
})

const resultIconClass = computed(() => {
  if (props.resultTone === 'error') return 'is-error'
  if (props.resultTone === 'warning') return 'is-warning'
  return 'is-success'
})

const resultLead = computed(() => {
  if (props.resultTone === 'error') return ui('resultFailedLead')
  if (props.resultTone === 'warning') return ui('resultPartialLead')
  return ui('resultLead')
})

const failureList = computed(() => props.failures || [])
const showFailures = computed(
  () => props.phase === 'result' && failureList.value.length > 0,
)
const showResendActions = computed(
  () => props.allowResend && showFailures.value,
)
const dialogWidth = computed(() => (showFailures.value ? '640px' : '420px'))
const busy = computed(() => props.resendingAll || !!props.resendingId)

function handleBeforeClose(done: () => void) {
  if (props.phase === 'progress' || busy.value) return
  done()
}

function onClose() {
  if (busy.value) return
  visible.value = false
  emit('close')
}

function onResend(item: BatchFailureItem) {
  if (busy.value || !item.id) return
  emit('resend', item)
}

function onResendAll() {
  if (busy.value || !failureList.value.length) return
  emit('resendAll')
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="title"
    :width="dialogWidth"
    :show-close="phase === 'result' && !busy"
    :close-on-click-modal="phase === 'result' && !busy"
    :close-on-press-escape="phase === 'result' && !busy"
    :before-close="handleBeforeClose"
    class="batch-progress-dialog"
    @closed="emit('close')"
  >
    <div v-if="phase === 'progress'" class="batch-progress">
      <el-progress
        :percentage="percentage"
        :stroke-width="12"
        :status="progressStatus"
        striped
        striped-flow
      />
      <p class="batch-status">{{ statusText }}</p>
      <dl class="batch-stats">
        <div class="batch-stat batch-stat--ok">
          <dt>{{ ui('stats.ok') }}</dt>
          <dd>{{ ok }}</dd>
        </div>
        <div class="batch-stat batch-stat--fail">
          <dt>{{ ui('stats.fail') }}</dt>
          <dd>{{ fail }}</dd>
        </div>
      </dl>
    </div>

    <div v-else-if="phase === 'result'" class="batch-result">
      <div class="batch-result-banner" :class="resultIconClass">
        <span class="batch-result-dot" />
        <p class="batch-result-lead">{{ resultLead }}</p>
      </div>
      <dl class="batch-stats result-stats">
        <div class="batch-stat batch-stat--ok">
          <dt>{{ ui('stats.ok') }}</dt>
          <dd>{{ ok }}</dd>
        </div>
        <div class="batch-stat batch-stat--fail">
          <dt>{{ ui('stats.fail') }}</dt>
          <dd>{{ fail }}</dd>
        </div>
      </dl>
      <div v-if="showFailures" class="batch-failures">
        <div class="batch-failures__head">
          {{ ui('failuresTitle', { n: failureList.length }) }}
        </div>
        <ul class="batch-failures__list">
          <li
            v-for="(item, idx) in failureList"
            :key="`${item.id || item.label}-${idx}`"
            class="batch-failure"
          >
            <div class="batch-failure__index" aria-hidden="true">{{ idx + 1 }}</div>
            <div class="batch-failure__body">
              <div class="batch-failure__label" :title="item.label">{{ item.label }}</div>
              <div class="batch-failure__msg" :title="item.message">{{ item.message }}</div>
            </div>
            <button
              v-if="showResendActions && item.id"
              type="button"
              class="batch-failure__resend"
              :disabled="busy"
              :aria-busy="resendingId === item.id || resendingAll"
              @click="onResend(item)"
            >
              {{
                resendingId === item.id || resendingAll
                  ? ui('resending')
                  : ui('resend')
              }}
            </button>
          </li>
        </ul>
      </div>
    </div>

    <template v-if="phase === 'result'" #footer>
      <div class="dialog-footer">
        <el-button
          v-if="showResendActions"
          type="primary"
          class="lb-btn-primary"
          :loading="resendingAll"
          :disabled="busy && !resendingAll"
          @click="onResendAll"
        >
          {{ ui('resendAll') }}
        </el-button>
        <el-button :disabled="busy" @click="onClose">
          {{ ui('close') }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.batch-progress,
.batch-result {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.batch-status {
  margin: 0;
  font-size: 0.92rem;
  color: color-mix(in srgb, var(--lb-ink, #1a1a1a) 58%, #888);
}

.batch-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
}

.batch-stat {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #d8ddd9);
  background: #f3f6f4;
}

.batch-stat--ok {
  border-color: color-mix(in srgb, #1f6b48 42%, #cfe3d8);
  background: color-mix(in srgb, #1f6b48 14%, #fff);
}

.batch-stat--fail {
  border-color: color-mix(in srgb, #b42318 38%, #ebd0cd);
  background: color-mix(in srgb, #b42318 11%, #fff);
}

.batch-stat dt {
  margin: 0;
  font-size: 0.84rem;
  font-weight: 650;
  color: color-mix(in srgb, var(--lb-ink, #1a1a1a) 68%, #555);
}

.batch-stat dd {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 780;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  color: var(--lb-ink, #1a1a1a);
}

.batch-stat--ok dt,
.batch-stat--ok dd {
  color: #145a3a;
}

.batch-stat--fail dt,
.batch-stat--fail dd {
  color: #9b1c1c;
}

.batch-result-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, #1f6b48 32%, transparent);
  background: color-mix(in srgb, #1f6b48 16%, #fff);
}

.batch-result-banner.is-warning {
  border-color: color-mix(in srgb, #b54708 36%, transparent);
  background: color-mix(in srgb, #dc6803 16%, #fff);
}

.batch-result-banner.is-error {
  border-color: color-mix(in srgb, #b42318 36%, transparent);
  background: color-mix(in srgb, #b42318 14%, #fff);
}

.batch-result-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #1f6b48;
  box-shadow: 0 0 0 3px color-mix(in srgb, #1f6b48 28%, transparent);
  flex-shrink: 0;
}

.is-warning .batch-result-dot {
  background: #b54708;
  box-shadow: 0 0 0 3px color-mix(in srgb, #b54708 28%, transparent);
}

.is-error .batch-result-dot {
  background: #b42318;
  box-shadow: 0 0 0 3px color-mix(in srgb, #b42318 28%, transparent);
}

.batch-result-lead {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 700;
  color: #145a3a;
}

.is-warning .batch-result-lead {
  color: #93370d;
}

.is-error .batch-result-lead {
  color: #912018;
}

.batch-failures {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.batch-failures__head {
  font-size: 0.9rem;
  font-weight: 700;
  color: color-mix(in srgb, var(--lb-ink, #1a1a1a) 86%, #444);
}

.batch-failures__list {
  list-style: none;
  margin: 0;
  padding: 8px;
  max-height: min(420px, 52vh);
  overflow: auto;
  border: 1px solid color-mix(in srgb, #b42318 28%, #e2d4d2);
  border-radius: 12px;
  background: color-mix(in srgb, #b42318 7%, #fff);
}

.batch-failure {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 10px;
  background: #fff;
  border: 1px solid color-mix(in srgb, #b42318 22%, #e8dcda);
  box-shadow: 0 1px 0 color-mix(in srgb, #000 4%, transparent);
}

.batch-failure + .batch-failure {
  margin-top: 6px;
}

.batch-failure__index {
  flex-shrink: 0;
  min-width: 1.55em;
  height: 1.55em;
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  color: #fff;
  background: #b42318;
}

.batch-failure__body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.batch-failure__label {
  font-size: 0.92rem;
  font-weight: 750;
  color: var(--lb-ink, #1a1a1a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-failure__msg {
  font-size: 0.86rem;
  line-height: 1.5;
  font-weight: 550;
  color: #912018;
  word-break: break-word;
  white-space: pre-wrap;
}

.batch-failure__resend {
  flex-shrink: 0;
  align-self: center;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1.5px solid var(--lb-brand, #0f4a32);
  background: #fff;
  color: var(--lb-brand, #0f4a32);
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}

.batch-failure__resend:hover:not(:disabled) {
  background: var(--lb-brand, #0f4a32);
  border-color: var(--lb-brand, #0f4a32);
  color: #fff;
}

.batch-failure__resend:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
