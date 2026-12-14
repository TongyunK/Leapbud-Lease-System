<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import type { InvoiceRecord } from '@/types/invoice'
import {
  fetchInvoiceRefundPreview,
  refundInvoiceApi,
  type InvoiceRefundPreview,
} from '@/api/invoices'
import { uploadRefundOrderAttachmentsApi } from '@/api/refund-orders'
import MultiAttachmentField from '@/components/MultiAttachmentField.vue'
import type { MultiAttachmentPending } from '@/components/MultiAttachmentField.vue'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useIsMobile } from '@/composables/useMediaQuery'
import {
  OVERLAY_ABOVE_FEATURE_MENU_Z,
  useOverlayStackZ,
} from '@/composables/useOverlayStackZ'
import { RECEIPT_PAYMENT_METHODS } from '@/types/receipt'
import { formatMoney } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'

const visible = defineModel<boolean>({ default: false })

const props = defineProps<{
  invoice: InvoiceRecord | null
  zIndex?: number
}>()

const emit = defineEmits<{
  done: []
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const refundPerms = useResourcePermissions('refundOrders')
const { allocZ, peekStack, raiseFloor } = useOverlayStackZ()

const dialogZ = computed(
  () => Math.max(Number(props.zIndex) || 0, OVERLAY_ABOVE_FEATURE_MENU_Z) + 40,
)
const fieldPopperZ = computed(() => Math.max(dialogZ.value, peekStack()) + 80)
const fieldPopperStyle = computed(() => ({
  zIndex: fieldPopperZ.value,
}))

function applyFieldPopperZInline() {
  if (typeof document === 'undefined') return
  const z = String(fieldPopperZ.value)
  document.documentElement.style.setProperty('--lb-invoice-refund-popper-z', z)
  document.querySelectorAll<HTMLElement>('.invoice-refund-field-popper').forEach((el) => {
    el.style.setProperty('z-index', z, 'important')
  })
}

async function onFieldPopperVisible(open: boolean) {
  if (!open) return
  allocZ(fieldPopperZ.value)
  applyFieldPopperZInline()
  await nextTick()
  applyFieldPopperZInline()
  window.setTimeout(applyFieldPopperZInline, 0)
  window.setTimeout(applyFieldPopperZInline, 50)
}

const loading = ref(false)
const saving = ref(false)
const preview = ref<InvoiceRefundPreview | null>(null)
const pendingAttachments = ref<MultiAttachmentPending[]>([])

const form = reactive({
  amount: 0,
  refundDate: '',
  paymentMethod: '',
  remark: '',
})

const dialogWidth = computed(() => (isMobile.value ? '94%' : '560px'))

const refundableNet = computed(() => {
  const n = Number(preview.value?.refundableNet)
  if (Number.isFinite(n)) return Math.round(Math.max(0, n) * 100) / 100
  const fallback = Number(props.invoice?.refundableNet)
  return Number.isFinite(fallback) ? Math.round(Math.max(0, fallback) * 100) / 100 : 0
})

const paymentMethodOptions = computed(() => {
  const cur = form.paymentMethod.trim()
  const base = [...RECEIPT_PAYMENT_METHODS] as string[]
  if (cur && !base.includes(cur)) base.unshift(cur)
  return base
})

function todayYmd() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function money(v: number | null | undefined) {
  return formatMoney(v)
}

function resetForm() {
  pendingAttachments.value = []
  form.amount = refundableNet.value
  form.refundDate = todayYmd()
  form.paymentMethod = ''
  form.remark = ''
}

function onAttachmentsAdd(files: File[]) {
  for (const file of files) {
    pendingAttachments.value.push({
      key: `${Date.now()}_${file.name}_${Math.random().toString(36).slice(2, 8)}`,
      file,
    })
  }
}

function onAttachmentRemovePending(key: string) {
  pendingAttachments.value = pendingAttachments.value.filter((p) => p.key !== key)
}

function onDialogClosed() {
  preview.value = null
  pendingAttachments.value = []
}

async function loadPreview() {
  const id = props.invoice?.id?.trim()
  if (!id) {
    preview.value = null
    return
  }
  loading.value = true
  try {
    const { data } = await fetchInvoiceRefundPreview(id)
    preview.value = data
    form.amount = Math.round(Math.max(0, Number(data?.refundableNet) || 0) * 100) / 100
  } catch (e) {
    preview.value = null
    await ElMessageBox.alert(
      extractApiErrorMessage(e, t('invoice.refundLoadFailed')),
      t('common.tip'),
      { type: 'error' },
    )
    visible.value = false
  } finally {
    loading.value = false
  }
}

watch(
  () => visible.value,
  async (open) => {
    if (!open) {
      preview.value = null
      pendingAttachments.value = []
      return
    }
    raiseFloor(dialogZ.value)
    resetForm()
    await loadPreview()
  },
)

async function onSubmit() {
  const id = props.invoice?.id?.trim()
  if (!id || saving.value || !refundPerms.create) return
  const amount = Math.round(Math.max(0, Number(form.amount) || 0) * 100) / 100
  if (amount <= 0.009) {
    await ElMessageBox.alert(t('invoice.refundAmountRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (amount > refundableNet.value + 0.009) {
    await ElMessageBox.alert(
      t('invoice.refundAmountExceed', { amount: money(refundableNet.value) }),
      t('common.tip'),
      { type: 'warning' },
    )
    return
  }
  if (!form.refundDate.trim()) {
    await ElMessageBox.alert(t('invoice.refundDateRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  saving.value = true
  try {
    const { data } = await refundInvoiceApi(id, {
      amount,
      refundDate: form.refundDate.trim(),
      paymentMethod: form.paymentMethod.trim() || undefined,
      remark: form.remark.trim() || undefined,
    })
    const refundOrderId = data?.refundOrder?.id?.trim() || ''
    const files = pendingAttachments.value.map((p) => p.file)
    if (files.length && refundOrderId) {
      try {
        await uploadRefundOrderAttachmentsApi(refundOrderId, files)
      } catch {
        await ElMessageBox.alert(t('refundOrder.attachmentsUploadFailed'), t('common.tip'), {
          type: 'warning',
        })
        visible.value = false
        emit('done')
        return
      }
    }
    await ElMessageBox.alert(t('invoice.refunded'), t('common.tip'), { type: 'success' })
    visible.value = false
    emit('done')
  } catch (e) {
    await ElMessageBox.alert(
      extractApiErrorMessage(e, t('invoice.refundFailed')),
      t('common.tip'),
      { type: 'error' },
    )
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    class="lb-dialog"
    :title="t('invoice.refundTitle')"
    :width="dialogWidth"
    :z-index="dialogZ"
    destroy-on-close
    @closed="onDialogClosed"
  >
    <div v-loading="loading" class="invoice-refund">
      <section class="invoice-refund__summary">
        <div class="invoice-refund__meta">
          <span>{{ invoice?.invoiceCode || '—' }}</span>
          <span v-if="invoice?.customerName">{{ invoice.customerName }}</span>
        </div>
        <div class="invoice-refund__totals">
          <div>
            <label>{{ t('invoice.fields.refundableNet') }}</label>
            <em class="is-remain">{{ money(refundableNet) }}</em>
          </div>
          <div>
            <label>{{ t('invoice.refundReceived') }}</label>
            <em>{{ money(preview?.received) }}</em>
          </div>
          <div>
            <label>{{ t('invoice.refundAlready') }}</label>
            <em>{{ money(preview?.refunded) }}</em>
          </div>
        </div>
      </section>

      <el-form label-position="top" @submit.prevent>
        <div class="form-grid form-grid--2">
          <el-form-item :label="t('invoice.refundAmount')">
            <el-input-number
              v-model="form.amount"
              :min="0"
              :max="Math.max(refundableNet, 0)"
              :precision="2"
              :step="10"
              controls-position="right"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item :label="t('refundOrder.fields.refundDate')">
            <el-date-picker
              v-model="form.refundDate"
              type="date"
              value-format="YYYY-MM-DD"
              teleported
              popper-class="invoice-refund-field-popper"
              :popper-style="fieldPopperStyle"
              style="width: 100%"
              @visible-change="onFieldPopperVisible"
            />
          </el-form-item>
          <el-form-item :label="t('refundOrder.fields.paymentMethod')">
            <el-select
              fit-input-width
              v-model="form.paymentMethod"
              filterable
              clearable
              value-on-clear=""
              teleported
              popper-class="invoice-refund-field-popper"
              :popper-style="fieldPopperStyle"
              :placeholder="t('common.pleaseSelect')"
              style="width: 100%"
              @visible-change="onFieldPopperVisible"
            >
              <el-option v-for="m in paymentMethodOptions" :key="m" :label="m" :value="m" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('refundOrder.fields.attachments')">
            <MultiAttachmentField
              :pending="pendingAttachments"
              @add="onAttachmentsAdd"
              @remove-pending="onAttachmentRemovePending"
            />
          </el-form-item>
          <el-form-item :label="t('common.remark')" class="span-2">
            <el-input v-model="form.remark" type="textarea" :rows="2" resize="none" />
          </el-form-item>
        </div>
      </el-form>
    </div>

    <template #footer>
      <el-button @click="visible = false">{{ t('common.cancel') }}</el-button>
      <el-button
        v-if="refundPerms.create"
        v-admin-glow="refundPerms.codes.create"
        type="primary"
        class="lb-btn-primary"
        :loading="saving"
        :disabled="refundableNet <= 0.009"
        @click="onSubmit"
      >
        {{ t('invoice.refundSubmit') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.invoice-refund {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.invoice-refund__summary {
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f7f7f7);
  padding: 12px 14px;
}
.invoice-refund__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #333);
  font-size: 0.9rem;
  margin-bottom: 10px;
}
.invoice-refund__totals {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.invoice-refund__totals label {
  display: block;
  color: var(--lb-muted, #666);
  font-size: 0.78rem;
  margin-bottom: 2px;
}
.invoice-refund__totals em {
  font-style: normal;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #333);
}
.invoice-refund__totals em.is-remain {
  color: #b45309;
}
</style>
