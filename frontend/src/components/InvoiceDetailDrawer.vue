<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import type { InvoiceRecord } from '@/types/invoice'
import { INVOICE_TYPE_I18N_KEY, isSystemGeneratedInvoice } from '@/types/invoice'
import { useIsMobile } from '@/composables/useMediaQuery'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import CountListPill from '@/components/CountListPill.vue'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import {
  collectionStatusTone,
  invoiceBillingKindTone,
  invoiceStatusTone,
} from '@/constants/statusBadges'
import { formatMoney } from '@/utils/format'
import { formatInvoiceChangeLog } from '@/utils/invoiceChangeLog'
import { formatInvoiceRemark } from '@/utils/invoiceRemark'
import { previewInvoicePdfApi, prefetchInvoicePdfApi } from '@/api/document-templates'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    record: InvoiceRecord | null
    desktopDirection?: 'ltr' | 'rtl'
    size?: string
  
    /** 叠在其它弹窗／抽屉之上时传入更高 z-index */
    zIndex?: number
  }>(),
  {
    desktopDirection: 'rtl',
    size: undefined,
  
    zIndex: undefined,
  },
)

const emit = defineEmits<{
  openContract: [contractId: string]
  openCustomer: [customerId: string]
  openRoom: [roomId: string]
  /** 点击「应收帐」编号：按应收编号打开详情 */
  openReceivableRef: [payload: { code: string; invoiceId: string }]
  openReceivables: [row: InvoiceRecord]
  openReceipts: [row: InvoiceRecord]
  openCashFlows: [row: InvoiceRecord]
  openServiceDetails: [row: InvoiceRecord]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const printing = ref(false)

watch(
  () => [visible.value, props.record?.id] as const,
  ([open, id]) => {
    if (open && id) prefetchInvoicePdfApi(id)
  },
)

const formattedChangeLog = computed(() =>
  formatInvoiceChangeLog(props.record?.changeLog, t),
)

/** 备注按 ｜ / | 拆成多条，详情里序号 + 换行；倒序（新→旧） */
const remarkLines = computed(() => {
  const text = formatInvoiceRemark(
    props.record?.remark || props.record?.notes,
    t,
  ).trim()
  if (!text) return [] as string[]
  return text
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse()
})

/** 变更记录已按行合并（新→旧）；详情里加序号换行 */
const changeLogLines = computed(() => {
  const text = (formattedChangeLog.value || '').trim()
  if (!text) return [] as string[]
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
})

const direction = computed(() => (isMobile.value ? 'btt' : props.desktopDirection))
const drawerSize = computed(() => props.size || (isMobile.value ? '100%' : '560px'))

function dash(v?: string | null) {
  return v?.trim() ? v : '—'
}

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

function statusLabel(status: string) {
  const key = `invoice.status.${status}`
  return t(key) === key ? status : t(key)
}

function collectionStatusLabel(status: string | null | undefined) {
  const key = String(status || '').trim()
  if (!key) return '—'
  const i18nKey = `invoice.collectionStatus.${key}`
  return t(i18nKey) === i18nKey ? key : t(i18nKey)
}

function typeLabel(type: string) {
  const key = INVOICE_TYPE_I18N_KEY[type]
  return key ? t(`invoice.types.${key}`) : type
}

function sourceLabel(source?: string | null) {
  return source === 'short_term' ? t('invoice.source.short_term') : t('invoice.source.contract')
}

function billingKindLabel(kind?: string | null) {
  return isSystemGeneratedInvoice(kind)
    ? t('invoice.billingKind.auto')
    : t('invoice.billingKind.manual')
}

async function onPrintInvoice() {
  const row = props.record
  if (!row?.id || printing.value) return
  printing.value = true
  try {
    await previewInvoicePdfApi(row.id, { autoPrint: false })
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('invoice.printInvoiceFailed')
    ElMessage.error(msg)
  } finally {
    printing.value = false
  }
}
</script>

<template>
  <el-drawer
    v-model="visible"
    :size="drawerSize"
    :direction="direction"
    class="responsive-drawer"
  
    append-to-body
  
    :z-index="zIndex"
  >
    <template #header="{ titleId, titleClass }">
      <DrawerDetailHeader
        :title-id="titleId"
        :title-class="titleClass"
        :title="t('invoice.detailTitle')"
        :code="record?.invoiceCode"
      >
        <el-button
          v-if="record"
          type="primary"
          class="lb-btn-primary drawer-header-action"
          :loading="printing"
          @mouseenter="record?.id && prefetchInvoicePdfApi(record.id)"
          @focus="record?.id && prefetchInvoicePdfApi(record.id)"
          @click="onPrintInvoice"
        >
          {{ t('invoice.printInvoice') }}
        </el-button>
      </DrawerDetailHeader>
    </template>
    <template v-if="record">
      <section class="detail-section">
        <h3>{{ t('invoice.sections.basic') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('invoice.fields.invoiceCode') }}</dt>
            <dd>{{ record.invoiceCode }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.status') }}</dt>
            <dd>
              <StatusBadge
                :tone="invoiceStatusTone(record.status)"
                :label="statusLabel(record.status)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.collectionStatus') }}</dt>
            <dd>
              <StatusBadge
                :tone="collectionStatusTone(record.collectionStatus)"
                :label="collectionStatusLabel(record.collectionStatus)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.source') }}</dt>
            <dd>
              <StatusBadge
                :tone="record.source === 'short_term' ? 'signing' : 'idle'"
                :label="sourceLabel(record.source)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.billingKind') }}</dt>
            <dd>
              <StatusBadge
                :tone="invoiceBillingKindTone(record.billingKind)"
                :label="billingKindLabel(record.billingKind)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.contractCode') }}</dt>
            <dd>
              <button
                v-if="record.contractId"
                type="button"
                class="fk-link"
                @click="emit('openContract', record.contractId)"
              >
                {{ record.contractCode || '—' }}
              </button>
              <template v-else>{{ dash(record.contractCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.customerName') }}</dt>
            <dd>
              <button
                v-if="record.customerId"
                type="button"
                class="fk-link"
                @click="emit('openCustomer', record.customerId)"
              >
                {{ record.customerName || '—' }}
              </button>
              <template v-else>{{ dash(record.customerName) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.roomName') }}</dt>
            <dd>
              <button
                v-if="record.roomId"
                type="button"
                class="fk-link"
                @click="emit('openRoom', record.roomId)"
              >
                {{ record.roomName || record.roomCode || '—' }}
              </button>
              <template v-else>{{ dash(record.roomName || record.roomCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.roomNameText') }}</dt>
            <dd>{{ dash(record.roomNameText) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.invoiceType') }}</dt>
            <dd>{{ typeLabel(record.invoiceType) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.salesManager') }}</dt>
            <dd>{{ dash(record.salesManager) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.invoiceDate') }}</dt>
            <dd>{{ dash(record.invoiceDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.paymentDueDate') }}</dt>
            <dd>{{ dash(record.paymentDueDate) }}</dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('invoice.sections.finance') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('invoice.fields.amount') }}</dt>
            <dd>{{ money(record.amount) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.relatedReceivableRef') }}</dt>
            <dd>
              <button
                v-if="record.relatedReceivableRef?.trim()"
                type="button"
                class="fk-link"
                @click="
                  emit('openReceivableRef', {
                    code: record.relatedReceivableRef.trim(),
                    invoiceId: record.id,
                  })
                "
              >
                {{ record.relatedReceivableRef.trim() }}
              </button>
              <template v-else>—</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.whatsappNumber') }}</dt>
            <dd>{{ dash(record.whatsappNumber) }}</dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.shortTermRentalCode') }}</dt>
            <dd>{{ dash(record.shortTermRentalCode) }}</dd>
          </div>
          <div v-if="record.source === 'short_term'">
            <dt>{{ t('invoice.fields.rentalStartDate') }}</dt>
            <dd>{{ dash(record.rentalStartDate) }}</dd>
          </div>
          <div v-if="record.source === 'short_term'">
            <dt>{{ t('invoice.fields.rentalEndDate') }}</dt>
            <dd>{{ dash(record.rentalEndDate) }}</dd>
          </div>
          <div class="detail-span-2">
            <dt>{{ t('invoice.fields.attachment') }}</dt>
            <dd class="path-text">{{ dash(record.attachment) }}</dd>
          </div>
          <div class="detail-span-2">
            <dt>{{ t('invoice.fields.remark') }}</dt>
            <dd v-if="remarkLines.length" class="numbered-lines">
              <div
                v-for="(line, i) in remarkLines"
                :key="`remark-${i}`"
                class="numbered-lines__item"
              >
                {{ i + 1 }}. {{ line }}
              </div>
            </dd>
            <dd v-else>—</dd>
          </div>
          <div v-if="changeLogLines.length" class="detail-span-2">
            <dt>{{ t('invoice.fields.changeLog') }}</dt>
            <dd class="numbered-lines">
              <div
                v-for="(line, i) in changeLogLines"
                :key="`clog-${i}`"
                class="numbered-lines__item"
              >
                {{ i + 1 }}. {{ line }}
              </div>
            </dd>
          </div>
        </dl>
      </section>

      <section v-if="record.serviceDetails?.length" class="detail-section">
        <h3>{{ t('invoice.sections.serviceDetails') }}</h3>
        <div class="fee-list">
          <div
            v-for="(fee, i) in record.serviceDetails"
            :key="fee.id || i"
            class="fee-list__item"
          >
            <strong>{{ formatInvoiceRemark(fee.description, t) || '—' }}</strong>
            <span>× {{ fee.quantity }}</span>
            <span>{{ money(fee.unitAmount) }}</span>
            <span>{{ money(fee.subtotal ?? (Number(fee.quantity) || 0) * (Number(fee.unitAmount) || 0)) }}</span>
          </div>
        </div>
      </section>

            <section class="detail-section">
        <h3>{{ t('invoice.sections.relatedRecords') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('invoice.fields.serviceDetailCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.serviceDetailCount ?? record.serviceDetails?.length ?? 0"
                @click="() => {
                  const n = record?.serviceDetailCount ?? record?.serviceDetails?.length ?? 0
                  if (n) emit('openServiceDetails', record)
                }"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.receivableCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.receivableCount ?? 0"
                @click="() => { if (record?.receivableCount) emit('openReceivables', record) }"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.receiptCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.receiptCount ?? 0"
                @click="() => { if (record?.receiptCount) emit('openReceipts', record) }"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.cashFlowCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.cashFlowCount ?? 0"
                @click="() => { if (record?.cashFlowCount) emit('openCashFlows', record) }"
              />
            </dd>
          </div>
        </dl>
      </section>

      <AuditDetailSection
        :created-by="record.createdBy"
        :created-at="record.createdAt"
        :updated-by="record.updatedBy"
        :updated-at="record.updatedAt"
      />
    </template>
  </el-drawer>
</template>

<style scoped>
.numbered-lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
  word-break: break-word;
}

.numbered-lines__item {
  line-height: 1.45;
  white-space: pre-wrap;
}

.fee-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fee-list__item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--lb-surface-muted, rgba(0, 0, 0, 0.03));
  font-size: 0.9rem;
}

.fee-list__item strong {
  min-width: 6rem;
}
</style>
