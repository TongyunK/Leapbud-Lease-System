<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElDialog, ElMessageBox } from 'element-plus'
import type { ContractRecord } from '@/types/contract'
import {
  CONTRACT_PAYMENT_CYCLES,
  coerceContractPaymentCycle,
} from '@/types/contract'
import {
  changePaymentCycleApi,
  fetchChangePaymentCyclePreviewApi,
  type ChangePaymentCyclePreview,
} from '@/api/contracts'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import {
  OVERLAY_ABOVE_FEATURE_MENU_Z,
  useOverlayStackZ,
} from '@/composables/useOverlayStackZ'
import { formatMoney } from '@/utils/format'

const visible = defineModel<boolean>({ default: false })

const props = defineProps<{
  contract: ContractRecord | null
  zIndex?: number
}>()

const emit = defineEmits<{
  done: []
}>()

const { t } = useI18n()
const perms = useResourcePermissions('contracts')
const { raiseFloor } = useOverlayStackZ()

const dialogZ = computed(
  () => Math.max(Number(props.zIndex) || 0, OVERLAY_ABOVE_FEATURE_MENU_Z) + 40,
)

const fieldPopperStyle = computed(() => ({ zIndex: dialogZ.value + 20 }))

const loading = ref(false)
const previewLoading = ref(false)
const submitting = ref(false)
const basePreview = ref<ChangePaymentCyclePreview | null>(null)
const cyclePreview = ref<ChangePaymentCyclePreview | null>(null)

const form = reactive({
  paymentCycle: CONTRACT_PAYMENT_CYCLES[0] as string,
  reason: '',
})

function money(n: number | null | undefined) {
  return formatMoney(n)
}

function apiErrorMessage(e: unknown, fallback: string) {
  const err = e as { response?: { data?: { message?: string | string[] } }; message?: string }
  const msg = err?.response?.data?.message
  if (Array.isArray(msg) && msg[0]) return String(msg[0])
  if (typeof msg === 'string' && msg.trim()) return msg
  if (err?.message?.trim()) return err.message
  return fallback
}

const currentCycle = computed(() =>
  coerceContractPaymentCycle(
    basePreview.value?.contract?.paymentCycle || props.contract?.paymentCycle || '',
  ),
)

const cycleOptions = computed(() =>
  CONTRACT_PAYMENT_CYCLES.filter((c) => c !== currentCycle.value),
)

const preview = computed(() => cyclePreview.value || basePreview.value)

const canSubmit = computed(() => {
  if (!perms.changePaymentCycle) return false
  if (!form.paymentCycle || form.paymentCycle === currentCycle.value) return false
  if (!form.reason.trim()) return false
  if (!cyclePreview.value) return false
  if (cyclePreview.value.direction === 'same') return false
  return true
})

async function loadBase() {
  const id = props.contract?.id
  if (!id) return
  loading.value = true
  basePreview.value = null
  cyclePreview.value = null
  try {
    const { data } = await fetchChangePaymentCyclePreviewApi(id, undefined, {
      silentError: true,
    })
    basePreview.value = data
    form.paymentCycle =
      cycleOptions.value[0] ||
      coerceContractPaymentCycle(data?.contract?.paymentCycle)
    form.reason = ''
    if (form.paymentCycle && form.paymentCycle !== currentCycle.value) {
      await loadCyclePreview(form.paymentCycle)
    }
  } catch (e) {
    await ElMessageBox.alert(
      apiErrorMessage(e, t('contract.changePaymentCycleLoadFailed')),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      },
    )
    visible.value = false
  } finally {
    loading.value = false
  }
}

async function loadCyclePreview(cycle: string) {
  const id = props.contract?.id
  if (!id) return
  const next = coerceContractPaymentCycle(cycle)
  if (!next || next === currentCycle.value) {
    cyclePreview.value = null
    return
  }
  previewLoading.value = true
  try {
    const { data } = await fetchChangePaymentCyclePreviewApi(id, next, {
      silentError: true,
    })
    cyclePreview.value = data
  } catch (e) {
    cyclePreview.value = null
    await ElMessageBox.alert(
      apiErrorMessage(e, t('contract.changePaymentCycleLoadFailed')),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      },
    )
  } finally {
    previewLoading.value = false
  }
}

async function onSubmit() {
  const id = props.contract?.id
  const reason = form.reason.trim()
  if (!id || !canSubmit.value) return
  if (!reason) {
    await ElMessageBox.alert(
      t('contract.changePaymentCycleReasonRequired'),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      },
    )
    return
  }
  const confirmKey =
    cyclePreview.value?.direction === 'lengthen'
      ? 'contract.changePaymentCycleConfirmLengthen'
      : cyclePreview.value?.direction === 'shorten'
        ? 'contract.changePaymentCycleConfirmShorten'
        : 'contract.changePaymentCycleConfirm'
  try {
    await ElMessageBox.confirm(
      t(confirmKey, {
        code: props.contract?.contractCode || '',
        from: currentCycle.value,
        to: form.paymentCycle,
      }),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'warning',
        confirmButtonText: t('contract.changePaymentCycleSubmit'),
        cancelButtonText: t('common.cancel'),
      },
    )
  } catch {
    return
  }

  submitting.value = true
  try {
    await changePaymentCycleApi(
      id,
      {
        paymentCycle: form.paymentCycle,
        reason,
      },
      { silentError: true },
    )
    await ElMessageBox.alert(
      t('contract.changePaymentCycleSuccess'),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      },
    )
    visible.value = false
    emit('done')
  } catch (e) {
    await ElMessageBox.alert(
      apiErrorMessage(e, t('contract.changePaymentCycleFailed')),
      t('contract.changePaymentCycleTitle'),
      {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      },
    )
  } finally {
    submitting.value = false
  }
}

watch(visible, (open) => {
  if (open) {
    raiseFloor(dialogZ.value)
    void loadBase()
  } else {
    basePreview.value = null
    cyclePreview.value = null
    form.reason = ''
  }
})

watch(
  () => form.paymentCycle,
  (v) => {
    if (!visible.value) return
    void loadCyclePreview(v)
  },
)
</script>

<template>
  <el-dialog
    v-model="visible"
    class="lb-dialog"
    :title="t('contract.changePaymentCycleTitle')"
    :z-index="dialogZ"
    width="720px"
    destroy-on-close
    @closed="cyclePreview = null"
  >
    <div v-loading="loading || previewLoading" class="cpc-body">
      <p class="cpc-hint">{{ t('contract.changePaymentCycleHint') }}</p>

      <div class="cpc-grid">
        <div class="cpc-field">
          <label>{{ t('contract.fields.contractCode') }}</label>
          <el-input :model-value="contract?.contractCode || '—'" disabled />
        </div>
        <div class="cpc-field">
          <label>{{ t('contract.changePaymentCycleCurrent') }}</label>
          <el-input :model-value="currentCycle || '—'" disabled />
        </div>
        <div class="cpc-field">
          <label>{{ t('contract.changePaymentCycleNext') }}</label>
          <el-select
            v-model="form.paymentCycle"
            filterable
            :teleported="true"
            :popper-style="fieldPopperStyle"
            style="width: 100%"
          >
            <el-option
              v-for="pc in cycleOptions"
              :key="pc"
              :label="pc"
              :value="pc"
            />
          </el-select>
        </div>
        <div class="cpc-field cpc-field--full">
          <label>
            <span class="cpc-required">*</span>
            {{ t('contract.changePaymentCycleReason') }}
          </label>
          <el-input
            v-model="form.reason"
            type="textarea"
            :rows="2"
            maxlength="500"
            show-word-limit
            :placeholder="t('contract.changePaymentCycleReasonPh')"
          />
        </div>
      </div>

      <section v-if="preview?.latestInvoice" class="cpc-section">
        <h4>{{ t('contract.changePaymentCycleLatestInvoice') }}</h4>
        <div class="cpc-table-wrap">
          <table class="cpc-table">
            <thead>
              <tr>
                <th class="cpc-col-idx">#</th>
                <th>{{ t('invoice.fields.invoiceCode') }}</th>
                <th>{{ t('contract.changePaymentCyclePeriod') }}</th>
                <th>{{ t('common.amount') }}</th>
                <th>{{ t('contract.changePaymentCycleReceived') }}</th>
                <th>{{ t('contract.changePaymentCycleOpen') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="cpc-col-idx">1</td>
                <td>{{ preview.latestInvoice.invoiceCode || '—' }}</td>
                <td>
                  {{ preview.latestInvoice.periodStart }} ~
                  {{ preview.latestInvoice.periodEnd }}
                </td>
                <td>{{ money(preview.latestInvoice.amount) }}</td>
                <td>{{ money(preview.latestInvoice.receivedAmount) }}</td>
                <td>{{ money(preview.latestInvoice.openAmount) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="cpc-note">{{ t('contract.changePaymentCycleCancelNote') }}</p>
      </section>
      <section v-else-if="!loading" class="cpc-section">
        <p class="cpc-note">{{ t('contract.changePaymentCycleNoInvoice') }}</p>
      </section>

      <section
        v-if="cyclePreview && cyclePreview.plannedInvoices.length"
        class="cpc-section"
      >
        <h4>
          {{
            cyclePreview.direction === 'shorten'
              ? t('contract.changePaymentCycleNewPeriodsShorten')
              : t('contract.changePaymentCycleNewPeriodsLengthen')
          }}
        </h4>
        <div class="cpc-table-wrap">
          <table class="cpc-table">
            <thead>
              <tr>
                <th class="cpc-col-idx">#</th>
                <th>{{ t('contract.changePaymentCyclePeriod') }}</th>
                <th>{{ t('common.amount') }}</th>
                <th>{{ t('contract.changePaymentCycleApplied') }}</th>
                <th>{{ t('contract.changePaymentCycleRemain') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, idx) in cyclePreview.waterfall" :key="idx">
                <td class="cpc-col-idx">{{ idx + 1 }}</td>
                <td>{{ row.periodStart }} ~ {{ row.periodEnd }}</td>
                <td>{{ money(row.amount) }}</td>
                <td>{{ money(row.applied) }}</td>
                <td>{{ money(row.remain) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section
        v-if="
          cyclePreview?.direction === 'shorten' &&
          (cyclePreview.deferredInvoices?.length || 0) > 0
        "
        class="cpc-section"
      >
        <h4>{{ t('contract.changePaymentCycleDeferredTitle') }}</h4>
        <p class="cpc-note">
          {{
            t('contract.changePaymentCycleDeferredNote', {
              n: cyclePreview.deferredInvoices?.length || 0,
            })
          }}
        </p>
        <div class="cpc-table-wrap">
          <table class="cpc-table">
            <thead>
              <tr>
                <th class="cpc-col-idx">#</th>
                <th>{{ t('contract.changePaymentCyclePeriod') }}</th>
                <th>{{ t('common.amount') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, idx) in cyclePreview.deferredInvoices || []"
                :key="`d-${idx}`"
              >
                <td class="cpc-col-idx">{{ idx + 1 }}</td>
                <td>{{ row.periodStart }} ~ {{ row.periodEnd }}</td>
                <td>{{ money(row.amount) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <template #footer>
      <el-button @click="visible = false">{{ t('common.cancel') }}</el-button>
      <el-button
        v-admin-glow="perms.codes.changePaymentCycle"
        type="primary"
        :loading="submitting"
        :disabled="!canSubmit || submitting"
        @click="onSubmit"
      >
        {{ t('contract.changePaymentCycleSubmit') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.cpc-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 120px;
  font-size: 0.92rem;
  color: var(--lb-ink, #1a1a1a);
}
.cpc-hint {
  margin: 0;
  padding: 10px 12px;
  color: #b42318;
  background: #fef3f2;
  border: 1px solid #fecdca;
  border-radius: 8px;
  font-size: 0.88rem;
  font-weight: 600;
  line-height: 1.55;
}
.cpc-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 16px;
}
.cpc-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cpc-field--full {
  grid-column: 1 / -1;
}
.cpc-field label {
  font-size: 0.84rem;
  font-weight: 550;
  color: var(--lb-muted, #666);
}
.cpc-required {
  color: var(--el-color-danger);
  margin-right: 2px;
}
.cpc-section h4 {
  margin: 0 0 10px;
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--lb-ink, #1a1a1a);
}
.cpc-table-wrap {
  overflow-x: auto;
}
.cpc-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}
.cpc-table th,
.cpc-table td {
  border: 1px solid var(--el-border-color-lighter);
  padding: 9px 12px;
  text-align: left;
  white-space: nowrap;
}
.cpc-table th {
  background: var(--el-fill-color-light);
  font-weight: 650;
}
.cpc-col-idx {
  width: 44px;
  text-align: center;
  white-space: nowrap;
}
.cpc-note {
  margin: 8px 0 0;
  font-size: 0.84rem;
  color: var(--lb-muted, #666);
  line-height: 1.5;
}
@media (max-width: 640px) {
  .cpc-grid {
    grid-template-columns: 1fr;
  }
}
</style>
