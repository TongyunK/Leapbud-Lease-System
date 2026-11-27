<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import { QuestionFilled } from '@element-plus/icons-vue'
import { fetchSystemSettings, updateWhatsappAutoNotifyApi } from '@/api/system-settings'
import { fetchWhatsappTemplateCategories } from '@/api/whatsapp-template-categories'
import type { WhatsappAutoNotifyConfig } from '@/types/system-setting'
import type { WhatsappTemplateCategory } from '@/types/whatsapp'
import { useResourcePermissions } from '@/composables/useResourcePermissions'

const emit = defineEmits<{
  'dirty-change': [dirty: boolean]
}>()

const { t } = useI18n()
const perms = useResourcePermissions('systemSettings')

const loading = ref(false)
const saving = ref(false)
const dirty = ref(false)
const categories = ref<WhatsappTemplateCategory[]>([])

const form = reactive<WhatsappAutoNotifyConfig>({
  receiptConfirmEnabled: true,
  monthlyInvoiceEnabled: true,
  paymentReminderEnabled: true,
  lateFeeNotifyEnabled: true,
  monthlyLeadDays: 7,
  reminderDaysBeforeDue: 3,
  lateFeeIntervalDays: 3,
  lateFeeBaseAmount: 100,
})
const snapshot = ref<WhatsappAutoNotifyConfig>({ ...form })

type SwitchField =
  | 'receiptConfirmEnabled'
  | 'monthlyInvoiceEnabled'
  | 'paymentReminderEnabled'
  | 'lateFeeNotifyEnabled'

const SCENARIO_META: Record<
  string,
  { field: SwitchField; hintKey: string; fallbackLabelKey: string }
> = {
  receipt_confirm: {
    field: 'receiptConfirmEnabled',
    hintKey: 'receiptConfirmHint',
    fallbackLabelKey: 'receiptConfirmEnabled',
  },
  monthly_invoice: {
    field: 'monthlyInvoiceEnabled',
    hintKey: 'monthlyInvoiceHint',
    fallbackLabelKey: 'monthlyInvoiceEnabled',
  },
  payment_reminder: {
    field: 'paymentReminderEnabled',
    hintKey: 'paymentReminderHint',
    fallbackLabelKey: 'paymentReminderEnabled',
  },
  overdue_handling_fee: {
    field: 'lateFeeNotifyEnabled',
    hintKey: 'lateFeeNotifyHint',
    fallbackLabelKey: 'lateFeeNotifyEnabled',
  },
}

const FALLBACK_ORDER = [
  'receipt_confirm',
  'monthly_invoice',
  'payment_reminder',
  'overdue_handling_fee',
] as const

function normalize(cfg: WhatsappAutoNotifyConfig): WhatsappAutoNotifyConfig {
  return {
    receiptConfirmEnabled: !!cfg.receiptConfirmEnabled,
    monthlyInvoiceEnabled: !!cfg.monthlyInvoiceEnabled,
    paymentReminderEnabled: !!cfg.paymentReminderEnabled,
    lateFeeNotifyEnabled: !!cfg.lateFeeNotifyEnabled,
    monthlyLeadDays: Math.max(1, Math.trunc(Number(cfg.monthlyLeadDays)) || 7),
    reminderDaysBeforeDue: Math.max(1, Math.trunc(Number(cfg.reminderDaysBeforeDue)) || 3),
    lateFeeIntervalDays: Math.max(1, Math.trunc(Number(cfg.lateFeeIntervalDays)) || 3),
    lateFeeBaseAmount: Math.max(1, Math.trunc(Number(cfg.lateFeeBaseAmount)) || 100),
  }
}

function equal(a: WhatsappAutoNotifyConfig, b: WhatsappAutoNotifyConfig) {
  const x = normalize(a)
  const y = normalize(b)
  return (
    x.receiptConfirmEnabled === y.receiptConfirmEnabled &&
    x.monthlyInvoiceEnabled === y.monthlyInvoiceEnabled &&
    x.paymentReminderEnabled === y.paymentReminderEnabled &&
    x.lateFeeNotifyEnabled === y.lateFeeNotifyEnabled &&
    x.monthlyLeadDays === y.monthlyLeadDays &&
    x.reminderDaysBeforeDue === y.reminderDaysBeforeDue &&
    x.lateFeeIntervalDays === y.lateFeeIntervalDays &&
    x.lateFeeBaseAmount === y.lateFeeBaseAmount
  )
}

function applySnapshot(cfg: WhatsappAutoNotifyConfig) {
  const next = normalize(cfg)
  Object.assign(form, next)
  snapshot.value = { ...next }
  dirty.value = false
  emit('dirty-change', false)
}

function markDirty() {
  const next = !equal(form, snapshot.value)
  if (dirty.value === next) return
  dirty.value = next
  emit('dirty-change', next)
}

watch(form, markDirty, { deep: true })

function scenarioLabel(code: string) {
  const fromCat = categories.value.find((c) => c.code === code)
  if (fromCat?.label) return fromCat.label
  const meta = SCENARIO_META[code]
  return meta ? t(`systemSettings.whatsapp.${meta.fallbackLabelKey}`) : code
}

const scenarioSwitches = computed(() => {
  const fromCats = categories.value
    .filter((c) => c.active && SCENARIO_META[c.code])
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
    .map((c) => {
      const meta = SCENARIO_META[c.code]!
      return {
        code: c.code,
        label: c.label,
        field: meta.field,
        hint: t(`systemSettings.whatsapp.${meta.hintKey}`),
      }
    })
  if (fromCats.length) return fromCats
  return FALLBACK_ORDER.map((code) => {
    const meta = SCENARIO_META[code]!
    return {
      code,
      label: t(`systemSettings.whatsapp.${meta.fallbackLabelKey}`),
      field: meta.field,
      hint: t(`systemSettings.whatsapp.${meta.hintKey}`),
    }
  })
})

const flowSteps = computed(() => [
  t('systemSettings.whatsapp.autoNotifyFlow1', { name: scenarioLabel('monthly_invoice') }),
  t('systemSettings.whatsapp.autoNotifyFlow2', { name: scenarioLabel('payment_reminder') }),
  t('systemSettings.whatsapp.autoNotifyFlow3', { name: scenarioLabel('overdue_handling_fee') }),
  t('systemSettings.whatsapp.autoNotifyFlow4', { name: scenarioLabel('receipt_confirm') }),
])

function errMsg(e: unknown) {
  const err = e as { response?: { data?: { message?: string | string[] } }; message?: string }
  const msg = err?.response?.data?.message
  if (Array.isArray(msg) && msg[0]) return String(msg[0])
  if (typeof msg === 'string' && msg.trim()) return msg
  if (err?.message?.trim()) return err.message
  return t('systemSettings.loadFailed')
}

async function load() {
  loading.value = true
  try {
    const [catRes, settingsRes] = await Promise.all([
      fetchWhatsappTemplateCategories().catch(() => ({ data: [] as WhatsappTemplateCategory[] })),
      fetchSystemSettings(),
    ])
    categories.value = Array.isArray(catRes.data) ? catRes.data : []
    const cfg = settingsRes.data.whatsappAutoNotify
    // 后端 getView 已把 monthlyLeadDays 对齐为 rentInvoiceLeadDays
    applySnapshot(cfg || form)
  } catch (e) {
    await ElMessageBox.alert(errMsg(e), t('common.tip'), {
      type: 'error',
      confirmButtonText: t('common.confirm'),
    })
  } finally {
    loading.value = false
  }
}

function reset() {
  Object.assign(form, { ...snapshot.value })
  dirty.value = false
  emit('dirty-change', false)
}

async function save(): Promise<{
  updatedAt: string | null
  updatedBy: string | null
  rentInvoiceLeadDays: number
} | null> {
  if (!perms.update || saving.value) return null
  const payload = normalize(form)
  if (
    payload.monthlyLeadDays < 1 ||
    payload.monthlyLeadDays > 90 ||
    payload.reminderDaysBeforeDue < 1 ||
    payload.reminderDaysBeforeDue > 30 ||
    payload.lateFeeIntervalDays < 1 ||
    payload.lateFeeIntervalDays > 90 ||
    payload.lateFeeBaseAmount < 1
  ) {
    await ElMessageBox.alert(t('systemSettings.leadDaysInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return null
  }
  saving.value = true
  try {
    const { data } = await updateWhatsappAutoNotifyApi(payload)
    applySnapshot(data.whatsappAutoNotify || payload)
    await ElMessageBox.alert(t('systemSettings.saved'), t('common.tip'), {
      type: 'success',
      confirmButtonText: t('common.confirm'),
    })
    return {
      updatedAt: data.updatedAt ?? null,
      updatedBy: data.updatedBy ?? null,
      rentInvoiceLeadDays:
        data.rentInvoiceLeadDays ??
        data.whatsappAutoNotify?.monthlyLeadDays ??
        payload.monthlyLeadDays,
    }
  } catch (e) {
    await ElMessageBox.alert(errMsg(e), t('common.tip'), {
      type: 'error',
      confirmButtonText: t('common.confirm'),
    })
    return null
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})

defineExpose({
  save,
  reset,
  reload: load,
})
</script>

<template>
  <div v-loading="loading" class="wa-auto-notify-pane">
    <section class="wa-an-flow" aria-label="flow">
      <div class="wa-an-flow__head">
        <span class="wa-an-flow__title">{{ t('systemSettings.whatsapp.autoNotifyFlowTitle') }}</span>
        <el-tooltip
          :content="t('systemSettings.whatsapp.autoNotifyHint')"
          placement="top"
          :fallback-placements="['top', 'left', 'right']"
        >
          <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
        </el-tooltip>
      </div>
      <ol class="wa-an-flow__steps">
        <li v-for="(text, idx) in flowSteps" :key="idx">
          <span class="wa-an-flow__num">{{ idx + 1 }}</span>
          <span>{{ text }}</span>
        </li>
      </ol>
    </section>

    <section class="wa-an-card">
      <header class="wa-an-card__head">
        <h4>{{ t('systemSettings.whatsapp.autoNotifySwitches') }}</h4>
      </header>
      <ul class="wa-an-switch-list">
        <li v-for="row in scenarioSwitches" :key="row.code">
          <div class="wa-an-switch-label">
            <span>{{ row.label }}</span>
            <el-tooltip
              :content="row.hint"
              placement="top"
              :fallback-placements="['top', 'left', 'right']"
            >
              <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <el-switch v-model="form[row.field]" :disabled="!perms.update" />
        </li>
      </ul>
    </section>

    <section class="wa-an-card">
      <header class="wa-an-card__head">
        <h4>{{ t('systemSettings.whatsapp.autoNotifyParams') }}</h4>
      </header>
      <div class="wa-an-params">
        <div class="wa-an-param">
          <div class="wa-an-param__label">
            <span>{{ t('systemSettings.whatsapp.monthlyLeadDays') }}</span>
            <el-tooltip
              :content="t('systemSettings.whatsapp.monthlyLeadDaysHint')"
              placement="top"
              :fallback-placements="['top', 'left', 'right']"
            >
              <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <div class="wa-an-param__control">
            <el-input-number
              v-model="form.monthlyLeadDays"
              class="settings-num"
              size="large"
              :min="1"
              :max="90"
              :step="1"
              :disabled="!perms.update"
              controls-position="right"
            />
            <span class="wa-an-param__unit">{{
              t('systemSettings.whatsapp.autoNotifyUnitDays')
            }}</span>
          </div>
        </div>
        <div class="wa-an-param">
          <div class="wa-an-param__label">
            <span>{{ t('systemSettings.whatsapp.reminderDaysBeforeDue') }}</span>
            <el-tooltip
              :content="t('systemSettings.whatsapp.reminderDaysBeforeDueHint')"
              placement="top"
              :fallback-placements="['top', 'left', 'right']"
            >
              <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <div class="wa-an-param__control">
            <el-input-number
              v-model="form.reminderDaysBeforeDue"
              class="settings-num"
              size="large"
              :min="1"
              :max="30"
              :step="1"
              :disabled="!perms.update"
              controls-position="right"
            />
            <span class="wa-an-param__unit">{{
              t('systemSettings.whatsapp.autoNotifyUnitDays')
            }}</span>
          </div>
        </div>
        <div class="wa-an-param">
          <div class="wa-an-param__label">
            <span>{{ t('systemSettings.whatsapp.lateFeeIntervalDays') }}</span>
            <el-tooltip
              :content="t('systemSettings.whatsapp.lateFeeIntervalDaysHint')"
              placement="top"
              :fallback-placements="['top', 'left', 'right']"
            >
              <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <div class="wa-an-param__control">
            <el-input-number
              v-model="form.lateFeeIntervalDays"
              class="settings-num"
              size="large"
              :min="1"
              :max="90"
              :step="1"
              :disabled="!perms.update"
              controls-position="right"
            />
            <span class="wa-an-param__unit">{{
              t('systemSettings.whatsapp.autoNotifyUnitDays')
            }}</span>
          </div>
        </div>
        <div class="wa-an-param">
          <div class="wa-an-param__label">
            <span>{{ t('systemSettings.whatsapp.lateFeeBaseAmount') }}</span>
            <el-tooltip
              :content="t('systemSettings.whatsapp.lateFeeBaseAmountHint')"
              placement="top"
              :fallback-placements="['top', 'left', 'right']"
            >
              <el-icon class="wa-an-tip" :size="16"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <div class="wa-an-param__control">
            <el-input-number
              v-model="form.lateFeeBaseAmount"
              class="settings-num"
              size="large"
              :min="1"
              :max="100000"
              :step="10"
              :disabled="!perms.update"
              controls-position="right"
            />
            <span
              v-if="t('systemSettings.whatsapp.autoNotifyUnitAmount')"
              class="wa-an-param__unit"
            >
              {{ t('systemSettings.whatsapp.autoNotifyUnitAmount') }}
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.wa-auto-notify-pane {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  min-width: 0;
  padding: 4px 2px 12px;
  box-sizing: border-box;
  font-size: 14.5px;
  container-type: inline-size;
  container-name: wa-an;
}

.wa-an-tip {
  color: #8a8a8a;
  cursor: help;
  flex-shrink: 0;
}

.wa-an-tip:hover {
  color: var(--lb-brand, #0f4a32);
}

.wa-an-flow {
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6ebe8);
  border-radius: 12px;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--lb-brand, #0f4a32) 7%, #fff) 0%,
    #fff 55%
  );
  padding: 12px 14px;
}

.wa-an-flow__head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}

.wa-an-flow__title {
  font-size: 14.5px;
  font-weight: 700;
  color: #1f2f28;
}

.wa-an-flow__steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.wa-an-flow__steps li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding: 10px;
  border-radius: 10px;
  background: color-mix(in srgb, #fff 82%, var(--lb-brand, #0f4a32));
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e8ece9);
  font-size: 13.5px;
  line-height: 1.4;
  color: #33443c;
}

.wa-an-flow__num {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background: var(--lb-brand, #0f4a32);
  margin-top: 1px;
}

.wa-an-card {
  border: 1px solid color-mix(in srgb, #25d366 22%, #e5e8e6);
  border-radius: 12px;
  background: #fff;
  overflow: hidden;
}

.wa-an-card__head {
  padding: 11px 14px;
  border-bottom: 1px solid color-mix(in srgb, #25d366 12%, #ececec);
  background: color-mix(in srgb, #25d366 8%, #fafafa);
}

.wa-an-card__head h4 {
  margin: 0;
  font-size: 14.5px;
  font-weight: 700;
  color: #24352d;
}

.wa-an-switch-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.wa-an-switch-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 48px;
  padding: 10px 14px;
  border-bottom: 1px solid #f0f2f1;
}

.wa-an-switch-list li:last-child {
  border-bottom: none;
}

.wa-an-switch-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 650;
  color: #24352d;
}

.wa-an-params {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 20px;
  padding: 6px 0;
}

.wa-an-param {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-height: 48px;
  padding: 8px 14px;
}

.wa-an-param__label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14.5px;
  font-weight: 650;
  color: #24352d;
}

.wa-an-param__control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.wa-an-param__unit {
  font-size: 14.5px;
  font-weight: 650;
  color: var(--lb-muted, #666);
  white-space: nowrap;
}

.wa-an-param :deep(.settings-num.el-input-number) {
  --el-input-height: 40px;
  --el-component-size: 40px;
  width: 140px;
}

.wa-an-param :deep(.settings-num .el-input__inner) {
  font-size: 14.5px;
  font-weight: 650;
}

@container wa-an (max-width: 720px) {
  .wa-an-flow__steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .wa-an-params {
    grid-template-columns: 1fr;
  }
}

@container wa-an (max-width: 420px) {
  .wa-an-flow__steps {
    grid-template-columns: 1fr;
  }
}
</style>
