<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import { Clock, QuestionFilled, Timer } from '@element-plus/icons-vue'
import { updateScheduledJobApi } from '@/api/scheduled-jobs'
import type { ScheduledJobRecord, ScheduledJobRecurrence } from '@/types/scheduled-job'
import { useIsMobile } from '@/composables/useMediaQuery'
import {
  MONTH_DAY_VALUES,
  RECURRENCE_OPTIONS,
  WEEKDAY_VALUES,
  WEEK_ORDINAL_VALUES,
  defaultRecurrenceConfig,
  mmDdToYearly,
  parseRecurrenceConfig,
  serializeRecurrenceConfig,
  validateRecurrenceConfig,
  type ScheduledJobRecurrenceConfig,
} from '@/utils/scheduledJobRecurrence'

const props = defineProps<{
  modelValue: boolean
  job: ScheduledJobRecord | null
  /** 是否允许保存（无更新权限时只读展示） */
  canUpdate?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: [job: ScheduledJobRecord]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const saving = ref(false)
const dialogWidth = computed(() => (isMobile.value ? '96%' : '640px'))

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const form = reactive({
  name: '',
  handlerLabel: '',
  handlerDescription: '',
  runTime: '01:00',
  recurrence: 'daily' as ScheduledJobRecurrence,
  weekdays: [] as number[],
  monthDays: [] as number[],
  weekOrdinal: 1 as number,
  monthWeekday: 1 as number,
  yearlyMmDd: '01-01',
})

function weekdayLabel(d: number) {
  return t(`scheduledJob.weekdays.${d}`)
}

function weekOrdinalLabel(w: number) {
  return t(`scheduledJob.weekOrdinal.${String(w)}`)
}

function applyConfigToForm(cfg: ScheduledJobRecurrenceConfig) {
  form.weekdays = [...(cfg.weekdays || [])]
  form.monthDays = [...(cfg.days || [])]
  form.weekOrdinal = Number(cfg.week ?? 1)
  form.monthWeekday = Number(cfg.weekday ?? 1)
  form.yearlyMmDd = yearlyToMmDd(cfg)
}

function currentFormConfig(): ScheduledJobRecurrenceConfig {
  switch (form.recurrence) {
    case 'weekly':
      return { weekdays: [...form.weekdays] }
    case 'monthly_days':
      return { days: [...form.monthDays] }
    case 'monthly_weekday':
      return { week: form.weekOrdinal, weekday: form.monthWeekday }
    case 'yearly':
      return mmDdToYearly(form.yearlyMmDd)
    default:
      return {}
  }
}

function onRecurrenceChange(next: ScheduledJobRecurrence | string) {
  const key = (next || 'daily') as ScheduledJobRecurrence
  form.recurrence = key
  applyConfigToForm(defaultRecurrenceConfig(key))
}

function hydrateFromJob(row: ScheduledJobRecord) {
  form.name = row.name
  form.handlerLabel = row.handlerLabel || row.handlerKey
  form.handlerDescription = row.handlerDescription || ''
  form.runTime = row.runTime || '01:00'
  const recurrence = (row.recurrence as ScheduledJobRecurrence) || 'daily'
  form.recurrence = recurrence
  const parsed = parseRecurrenceConfig(row.recurrenceConfig)
  applyConfigToForm({ ...defaultRecurrenceConfig(recurrence), ...parsed })
}

watch(
  () => [props.modelValue, props.job] as const,
  ([open, job]) => {
    if (open && job) hydrateFromJob(job)
  },
)

const yearlyPickerValue = computed({
  get: () => `2000-${form.yearlyMmDd}`,
  set: (v: string | null) => {
    const m = String(v || '').match(/(\d{2})-(\d{2})$/)
    form.yearlyMmDd = m ? `${m[1]}-${m[2]}` : '01-01'
  },
})

function apiErrorMessage(e: unknown, fallback: string) {
  const err = e as { response?: { data?: { message?: string | string[] } }; message?: string }
  const msg = err?.response?.data?.message
  if (Array.isArray(msg) && msg[0]) return String(msg[0])
  if (typeof msg === 'string' && msg.trim()) return msg
  if (err?.message?.trim()) return err.message
  return fallback
}

async function saveForm() {
  if (!props.job || props.canUpdate === false) return
  if (!form.name.trim()) {
    await ElMessageBox.alert(t('scheduledJob.nameRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  if (!/^\d{1,2}:\d{2}$/.test(form.runTime.trim())) {
    await ElMessageBox.alert(t('scheduledJob.runTimeRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  const cfg = currentFormConfig()
  const invalid = validateRecurrenceConfig(form.recurrence, cfg)
  if (invalid === 'weekly') {
    await ElMessageBox.alert(t('scheduledJob.weeklyRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  if (invalid === 'monthly_days') {
    await ElMessageBox.alert(t('scheduledJob.monthDaysRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (invalid === 'yearly') {
    await ElMessageBox.alert(t('scheduledJob.yearlyRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  saving.value = true
  try {
    const { data } = await updateScheduledJobApi(props.job.id, {
      name: form.name.trim(),
      runTime: form.runTime.trim(),
      recurrence: form.recurrence,
      recurrenceConfig: serializeRecurrenceConfig(form.recurrence, cfg),
    })
    emit('saved', data)
    visible.value = false
    await ElMessageBox.alert(t('scheduledJob.updated'), t('common.tip'), { type: 'success' })
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.saveFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="t('scheduledJob.edit')"
    :width="dialogWidth"
    class="lb-dialog scheduled-job-edit-dialog"
    destroy-on-close
  >
    <el-form label-position="top" class="scheduled-job-form" @submit.prevent>
      <div class="job-form-grid">
        <el-form-item :label="t('scheduledJob.fields.name')" required class="job-form-grid__full">
          <el-input
            v-model="form.name"
            maxlength="120"
            show-word-limit
            :disabled="canUpdate === false"
          />
        </el-form-item>

        <el-form-item :label="t('scheduledJob.fields.handler')" class="job-form-grid__full">
          <div class="handler-readonly" aria-readonly="true">
            <div class="handler-readonly__icon" aria-hidden="true">
              <el-icon :size="18"><Timer /></el-icon>
            </div>
            <div class="handler-readonly__body">
              <div class="handler-readonly__title">{{ form.handlerLabel }}</div>
              <div v-if="form.handlerDescription" class="handler-readonly__desc">
                {{ form.handlerDescription }}
              </div>
            </div>
          </div>
        </el-form-item>

        <el-form-item :label="t('scheduledJob.fields.runTime')" required class="job-form-grid__full">
          <el-time-picker
            v-model="form.runTime"
            format="HH:mm"
            value-format="HH:mm"
            :prefix-icon="Clock"
            :clearable="false"
            :disabled="canUpdate === false"
            class="job-time-picker"
            style="width: 100%"
          />
        </el-form-item>
      </div>

      <section v-if="job?.scheduleKind !== 'once'" class="recurrence-card">
        <header class="recurrence-card__head">
          <span class="recurrence-card__title">
            {{ t('scheduledJob.fields.recurrence') }}
            <el-tooltip :content="t('scheduledJob.recurrenceHint')" placement="top">
              <el-icon class="form-label-tip" :size="14"><QuestionFilled /></el-icon>
            </el-tooltip>
          </span>
        </header>

        <el-radio-group
          :model-value="form.recurrence"
          class="recurrence-tabs"
          :disabled="canUpdate === false"
          @change="onRecurrenceChange"
        >
          <el-radio-button v-for="key in RECURRENCE_OPTIONS" :key="key" :value="key">
            {{ t(`scheduledJob.recurrence.${key}`) }}
          </el-radio-button>
        </el-radio-group>

        <div v-if="form.recurrence === 'daily'" class="recurrence-panel recurrence-panel--empty">
          <span class="recurrence-empty">{{ t('scheduledJob.dailyHint') }}</span>
        </div>

        <div v-else-if="form.recurrence === 'weekly'" class="recurrence-panel">
          <el-checkbox-group
            v-model="form.weekdays"
            class="weekday-checks"
            :disabled="canUpdate === false"
          >
            <el-checkbox
              v-for="d in WEEKDAY_VALUES"
              :key="d"
              :value="d"
              class="weekday-chip"
              border
            >
              {{ weekdayLabel(d) }}
            </el-checkbox>
          </el-checkbox-group>
        </div>

        <div v-else-if="form.recurrence === 'monthly_days'" class="recurrence-panel">
          <div class="recurrence-panel__label">{{ t('scheduledJob.selectDate') }}</div>
          <el-select
            v-model="form.monthDays"
            clearable
            fit-input-width
            multiple
            filterable
            collapse-tags
            collapse-tags-tooltip
            :max-collapse-tags="6"
            :disabled="canUpdate === false"
            :placeholder="t('common.pleaseSelect')"
            style="width: 100%"
          >
            <el-option v-for="d in MONTH_DAY_VALUES" :key="d" :label="String(d)" :value="d" />
          </el-select>
        </div>

        <div
          v-else-if="form.recurrence === 'monthly_weekday'"
          class="recurrence-panel recurrence-panel--row"
        >
          <el-select
            v-model="form.weekOrdinal"
            clearable
            value-on-clear=""
            fit-input-width
            class="recurrence-select"
            :disabled="canUpdate === false"
          >
            <el-option
              v-for="w in WEEK_ORDINAL_VALUES"
              :key="w"
              :label="weekOrdinalLabel(w)"
              :value="w"
            />
          </el-select>
          <el-select
            v-model="form.monthWeekday"
            clearable
            value-on-clear=""
            fit-input-width
            class="recurrence-select"
            :disabled="canUpdate === false"
          >
            <el-option
              v-for="d in WEEKDAY_VALUES"
              :key="d"
              :label="weekdayLabel(d)"
              :value="d"
            />
          </el-select>
        </div>

        <div v-else-if="form.recurrence === 'yearly'" class="recurrence-panel">
          <el-date-picker
            v-model="yearlyPickerValue"
            type="date"
            format="MM-DD"
            value-format="YYYY-MM-DD"
            :disabled="canUpdate === false"
            :placeholder="t('common.pleaseSelect')"
            style="width: 100%"
          />
        </div>
      </section>
    </el-form>

    <template #footer>
      <div class="dialog-footer">
        <el-button @click="visible = false">{{ t('common.cancel') }}</el-button>
        <el-button
          v-if="canUpdate !== false"
          type="primary"
          class="lb-btn-primary"
          :loading="saving"
          @click="saveForm"
        >
          {{ t('common.confirm') }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.scheduled-job-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.job-form-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 4px 16px;
}

.job-form-grid__full {
  grid-column: 1 / -1;
}

.job-form-grid :deep(.el-form-item) {
  margin-bottom: 14px;
}

.handler-readonly {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 14px 16px;
  border: 1px solid #e3ebe7;
  border-radius: 12px;
  background: linear-gradient(180deg, #f8fbf9 0%, #f3f7f5 100%);
}

.handler-readonly__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--el-color-primary) 12%, #fff);
  color: var(--el-color-primary);
}

.handler-readonly__body {
  min-width: 0;
  flex: 1;
}

.handler-readonly__title {
  font-weight: 650;
  font-size: 14px;
  color: var(--el-text-color-primary);
  line-height: 1.35;
}

.handler-readonly__desc {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.job-time-picker {
  width: 100%;
}

.recurrence-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border: 1px solid #e3ebe7;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 3%);
}

.recurrence-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.recurrence-card__title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 650;
  color: var(--el-text-color-primary);
  letter-spacing: 0.01em;
}

.form-label-tip {
  color: var(--lb-muted, #666);
  cursor: help;
  vertical-align: middle;
  flex-shrink: 0;
}

.recurrence-tabs {
  display: flex;
  flex-wrap: wrap;
  width: 100%;
  gap: 0;
}

.recurrence-tabs :deep(.el-radio-button) {
  --el-radio-button-checked-bg-color: var(--el-color-primary);
  --el-radio-button-checked-text-color: #fff;
  --el-radio-button-checked-border-color: var(--el-color-primary);
}

.recurrence-tabs :deep(.el-radio-button__inner) {
  padding: 9px 12px;
  font-weight: 550;
  border-color: #d7e2dc !important;
  box-shadow: none !important;
}

.recurrence-tabs :deep(.el-radio-button:first-child .el-radio-button__inner) {
  border-radius: 8px 0 0 8px;
}

.recurrence-tabs :deep(.el-radio-button:last-child .el-radio-button__inner) {
  border-radius: 0 8px 8px 0;
}

.recurrence-tabs :deep(.el-radio-button__original-radio:checked + .el-radio-button__inner) {
  background: var(--el-color-primary);
  border-color: var(--el-color-primary) !important;
  color: #fff;
  font-weight: 650;
}

.recurrence-panel {
  width: 100%;
  padding: 12px 12px 10px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid #e8f0ec;
}

.recurrence-panel--empty {
  padding: 14px 12px;
}

.recurrence-panel--row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.recurrence-panel__label {
  margin-bottom: 8px;
  font-size: 12.5px;
  font-weight: 550;
  color: var(--el-text-color-regular);
}

.recurrence-empty {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  line-height: 1.45;
}

.recurrence-select {
  width: min(160px, 100%);
}

.weekday-checks {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  width: 100%;
}

.weekday-chip {
  margin: 0 !important;
  height: auto !important;
  flex: 1 1 0;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
