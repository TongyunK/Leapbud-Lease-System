<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ReceivableRecord } from '@/types/receivable'
import type { ReceivableWriteoffRecord } from '@/types/contract-settlement'
import { fetchWriteoffsByReceivable } from '@/api/contract-settlements'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useTableColWidth } from '@/composables/useTableColWidth'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import CountListPill from '@/components/CountListPill.vue'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import {
  collectionStatusTone,
  receivableValidityKey,
  receivableValidityTone,
} from '@/constants/statusBadges'
import { INVOICE_TYPE_I18N_KEY } from '@/types/invoice'
import { formatMoney } from '@/utils/format'
import { formatInvoiceRemark } from '@/utils/invoiceRemark'
import { pairDepositAppliesWithCash } from '@/utils/pairReceivableCollections'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    record: ReceivableRecord | null
    desktopDirection?: 'ltr' | 'rtl'
    size?: string
    /** 叠在其它弹窗（如退租详情）之上时传入更高 z-index */
    zIndex?: number
  }>(),
  {
    desktopDirection: 'rtl',
    size: undefined,
    zIndex: undefined,
  },
)

const emit = defineEmits<{
  openInvoice: [invoiceId: string]
  openContract: [contractId: string]
  openCustomer: [customerId: string]
  openReceipts: [row: ReceivableRecord]
  openReceipt: [receiptId: string]
  openCashFlows: [row: ReceivableRecord]
}>()

const { t, te } = useI18n()
const isMobile = useIsMobile()
const { dateColW, tableLayoutKey } = useTableColWidth()
const writeoffs = ref<ReceivableWriteoffRecord[]>([])
const writeoffsLoading = ref(false)

const direction = computed(() => (isMobile.value ? 'btt' : props.desktopDirection))
const drawerSize = computed(() => props.size || (isMobile.value ? '100%' : '560px'))

function writeoffReasonLabel(code?: string | null) {
  const c = (code || '').trim()
  if (!c) return '—'
  const key = `contractSettlement.writeoffReason.${c}`
  return te(key) ? t(key) : c
}

function writeoffDirectionLabel(code?: string | null) {
  const c = (code || '').trim()
  if (!c) return '—'
  const key = `contractSettlement.writeoffDirection.${c}`
  return te(key) ? t(key) : c
}

const pairedCollections = computed(() =>
  pairDepositAppliesWithCash(
    props.record?.bookingDepositApplies ?? [],
    (props.record?.receipts ?? []).map((r) => ({
      id: r.id,
      receiptCode: r.receiptCode,
      paymentDate: r.paymentDate,
      paymentMethod: r.paymentMethod,
      amount: r.amount,
      status: r.status,
    })),
  ),
)

/** 仅展示含定金抵扣的配对 */
const depositApplyPairs = computed(() => pairedCollections.value.filter((row) => !!row.apply))

function dash(v?: string | null) {
  return v?.trim() ? v : '—'
}

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

/** 剩餘未收 = 庫內应收额（開票 − 已收 + 已退）；作廢時顯示「金額（作廢）」 */
const outstandingUncollectedDisplay = computed(() => {
  const row = props.record
  if (!row) return '—'
  const fromDb = Number(row.receivableAmount)
  const outstanding = Number.isFinite(fromDb)
    ? fromDb
    : Math.max(
        0,
        (Number(row.invoiceAmount) || 0) -
          (Number(row.receivedAmount) || 0) +
          (Number(row.refundedAmount) || 0),
      )
  const amt = money(Math.round(outstanding * 100) / 100)
  if (receivableValidityKey(row.invoiceStatus) === 'invalid') {
    return t('receivable.fields.outstandingVoidedAmount', { amount: amt })
  }
  return amt
})

function validityLabel(invoiceStatus: string | null | undefined) {
  return receivableValidityKey(invoiceStatus) === 'invalid'
    ? t('receivable.quickFilterInvalid')
    : t('receivable.quickFilterActive')
}

function invoiceTypeLabel(type: string | null | undefined) {
  const raw = String(type || '').trim()
  if (!raw) return '—'
  const key = INVOICE_TYPE_I18N_KEY[raw]
  return key ? t(`invoice.types.${key}`) : raw
}

/** 退租赔偿金／已收按金已全额抵扣：已收无需退还 */
const receivedNonRefundable = computed(() => {
  const row = props.record
  if (!row) return false
  const received = Number(row.receivedAmount) || 0
  if (received <= 0.009) return false
  const type = (row.invoiceType || '').trim()
  const blob = `${row.invoiceDescription || ''}${row.remark || ''}`
  if (type === 'Fine' || /超出按金|excess.?compensat/i.test(blob)) return true
  if (type === 'Deposit' && receivableValidityKey(row.invoiceStatus) === 'invalid') {
    return /無需退還|已全額抵扣|作廢未交按金/.test(row.remark || '')
  }
  return false
})

function round2(n: number) {
  return Math.round(n * 100) / 100
}

/** 已收中的定金抵扣：接口字段优先；否则用仍在账 apply 合计 */
const bookingDepositReceivedAmount = computed(() => {
  const row = props.record
  if (!row) return 0
  const fromApi = Number(row.bookingDepositReceivedAmount)
  if (Number.isFinite(fromApi) && fromApi > 0.009) return round2(fromApi)
  const fromApplies = (row.bookingDepositApplies ?? []).reduce(
    (s, a) => s + (Number(a.amount) || 0),
    0,
  )
  return round2(fromApplies)
})

const bookingDepositRefundedAmount = computed(() => {
  const n = Number(props.record?.bookingDepositRefundedAmount)
  return Number.isFinite(n) && n > 0.009 ? round2(n) : 0
})

function collectionStatusLabel(status: string | null | undefined) {
  const key = String(status || '').trim()
  if (!key) return '—'
  const i18nKey = `receivable.collectionStatus.${key}`
  return t(i18nKey) === i18nKey ? key : t(i18nKey)
}

async function loadWriteoffs(id: string) {
  writeoffsLoading.value = true
  try {
    const { data } = await fetchWriteoffsByReceivable(id)
    writeoffs.value = data ?? []
  } catch {
    writeoffs.value = []
  } finally {
    writeoffsLoading.value = false
  }
}

watch(
  () => [visible.value, props.record?.id] as const,
  ([open, id]) => {
    if (open && id) void loadWriteoffs(id)
    if (!open) writeoffs.value = []
  },
)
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
        :title="t('receivable.detailTitle')"
        :code="record?.invoiceCode || record?.receivableCode"
      />
    </template>
    <template v-if="record">
      <section class="detail-section">
        <h3>{{ t('receivable.sections.basic') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('receivable.fields.invoiceCode') }}</dt>
            <dd>
              <button
                v-if="record.invoiceId"
                type="button"
                class="fk-link"
                @click="emit('openInvoice', record.invoiceId)"
              >
                {{ record.invoiceCode || '—' }}
              </button>
              <template v-else>{{ dash(record.invoiceCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.contractCode') }}</dt>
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
            <dt>{{ t('receivable.fields.customerName') }}</dt>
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
            <dt>{{ t('receivable.fields.validity') }}</dt>
            <dd>
              <StatusBadge
                :tone="receivableValidityTone(record.invoiceStatus)"
                :label="validityLabel(record.invoiceStatus)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('invoice.fields.invoiceType') }}</dt>
            <dd>{{ invoiceTypeLabel(record.invoiceType) }}</dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.invoiceDate') }}</dt>
            <dd>{{ dash(record.invoiceDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.paymentDueDate') }}</dt>
            <dd>{{ dash(record.paymentDueDate) }}</dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('receivable.sections.finance') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('receivable.fields.invoiceAmount') }}</dt>
            <dd>{{ money(record.invoiceAmount) }}</dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.collectionStatus') }}</dt>
            <dd>
              <StatusBadge
                :tone="collectionStatusTone(record.collectionStatus)"
                :label="collectionStatusLabel(record.collectionStatus)"
              />
            </dd>
          </div>
        </dl>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('receivable.fields.receivableAmount') }}</dt>
            <dd>{{ money(record.receivableAmount) }}</dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.receivedAmount') }}</dt>
            <dd class="recv-amount-cell">
              <div class="recv-amount-cell__main">
                <span>{{ money(record.receivedAmount) }}</span>
                <StatusBadge
                  v-if="receivedNonRefundable"
                  tone="neutral"
                  :label="t('receivable.receivedNonRefundable')"
                  :title="t('receivable.receivedNonRefundableHint')"
                />
              </div>
              <div
                v-if="bookingDepositReceivedAmount > 0.009"
                class="recv-amount-cell__hint"
              >
                {{
                  t('receivable.bookingDepositOfAmount', {
                    amount: formatMoney(bookingDepositReceivedAmount),
                  })
                }}
              </div>
            </dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.outstandingAmount') }}</dt>
            <dd>{{ outstandingUncollectedDisplay }}</dd>
          </div>
          <div>
            <dt>{{ t('receivable.fields.refundedAmount') }}</dt>
            <dd class="recv-amount-cell">
              <div class="recv-amount-cell__main">
                <span>{{ money(record.refundedAmount) }}</span>
              </div>
              <div
                v-if="bookingDepositRefundedAmount > 0.009"
                class="recv-amount-cell__hint"
              >
                {{
                  t('receivable.bookingDepositOfAmount', {
                    amount: formatMoney(bookingDepositRefundedAmount),
                  })
                }}
              </div>
            </dd>
          </div>
        </dl>
        <dl class="detail-grid two">
          <div class="full">
            <dt>{{ t('receivable.fields.remark') }}</dt>
            <dd>{{ dash(formatInvoiceRemark(record.remark, t)) }}</dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('receivable.sections.relatedReceipts') }}</h3>
        <dl
          class="detail-grid receipt-collect-grid"
          :class="{ 'receipt-collect-grid--pairs': depositApplyPairs.length }"
        >
          <div class="receipt-collect-grid__count">
            <dt>{{ t('receivable.fields.receiptCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.receipts?.length ?? record.receiptCount ?? 0"
                @click="() => {
                  const n = record?.receipts?.length ?? record?.receiptCount ?? 0
                  if (n > 0) emit('openReceipts', record)
                }"
              />
            </dd>
          </div>
          <div class="receipt-collect-grid__count">
            <dt>{{ t('receivable.fields.cashFlowCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.cashFlowCount ?? 0"
                @click="() => {
                  if ((record?.cashFlowCount ?? 0) > 0) emit('openCashFlows', record)
                }"
              />
            </dd>
          </div>
          <div
            v-if="depositApplyPairs.length"
            class="receipt-collect-grid__pairs"
          >
            <dt>{{ t('receivable.fields.collectionPairs') }}</dt>
            <dd>
              <ul class="receipt-pair-list">
                <li v-for="row in depositApplyPairs" :key="row.key" class="receipt-pair">
                  <span class="receipt-pair__part">
                    <span class="receipt-pair__tag">{{ t('receivable.fields.bookingDepositApplies') }}</span>
                    <button
                      type="button"
                      class="fk-link"
                      @click="
                        row.apply?.bookingDepositReceiptId &&
                          emit('openReceipt', row.apply.bookingDepositReceiptId)
                      "
                    >
                      {{ money(row.apply?.amount) }}
                    </button>
                  </span>
                  <span class="receipt-pair__sep" aria-hidden="true">·</span>
                  <span class="receipt-pair__part">
                    <span class="receipt-pair__tag">{{ t('receivable.fields.cashCollections') }}</span>
                    <template v-if="row.cash">
                      <button
                        type="button"
                        class="fk-link receipt-pair__cash-amt"
                        @click="emit('openReceipt', row.cash.id)"
                      >
                        {{ row.cash.amount == null ? '—' : money(row.cash.amount) }}
                      </button>
                      <span
                        v-if="(row.cash.paymentMethod || '').trim()"
                        class="receipt-pair__method"
                      >
                        ，{{ row.cash.paymentMethod.trim() }}
                      </span>
                    </template>
                    <span v-else class="receipt-pair__empty">—</span>
                  </span>
                </li>
              </ul>
            </dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('receivable.sections.writeoffs') }}</h3>
        <el-table
          :key="tableLayoutKey"
          v-loading="writeoffsLoading"
          :data="writeoffs"
          border
          empty-text="—"
        >
          <el-table-column
            prop="writeoffCode"
            :label="t('receivable.fields.writeoffCode')"
            min-width="140"
          />
          <el-table-column :label="t('common.amount')" width="110" align="right">
            <template #default="{ row }">{{ money(row.amount) }}</template>
          </el-table-column>
          <el-table-column
            :label="t('receivable.fields.writeoffDirection')"
            min-width="90"
          >
            <template #default="{ row }">{{ writeoffDirectionLabel(row.direction) }}</template>
          </el-table-column>
          <el-table-column
            :label="t('receivable.fields.writeoffReason')"
            min-width="120"
          >
            <template #default="{ row }">{{ writeoffReasonLabel(row.reasonType) }}</template>
          </el-table-column>
          <el-table-column
            prop="writeoffDate"
            :label="t('receivable.fields.writeoffDate')"
            :min-width="dateColW(t('receivable.fields.writeoffDate'))"
            class-name="col-date"
            label-class-name="col-date"
          />
        </el-table>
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
.detail-section .detail-grid + .detail-grid {
  margin-top: 12px;
}

.recv-amount-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  line-height: 1.35;
}

.recv-amount-cell__main {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.recv-amount-cell__hint {
  font-size: 12px;
  font-weight: 650;
  color: var(--lb-accent, #d9822b);
}

/* 收据／流水两列；定金抵扣记录整行铺满（避免落入窄列竖排） */
.receipt-collect-grid.receipt-collect-grid--pairs {
  grid-template-columns: 1fr 1fr;
}

.receipt-collect-grid__count,
.receipt-collect-grid__pairs {
  min-width: 0;
}

.receipt-collect-grid__pairs {
  grid-column: 1 / -1;
}

@media (max-width: 520px) {
  .receipt-collect-grid.receipt-collect-grid--pairs {
    grid-template-columns: 1fr;
  }
}

.receipt-pair-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.receipt-pair {
  display: flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: 4px 6px;
  font-size: 0.86rem;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.receipt-pair__part {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: 4px;
  flex: 0 1 auto;
  min-width: 0;
}

.receipt-pair__part :deep(.fk-link),
.receipt-pair__cash-amt {
  max-width: none;
  overflow: visible;
  text-overflow: clip;
  white-space: nowrap;
}

.receipt-pair__method {
  white-space: nowrap;
}

.receipt-pair__tag {
  color: var(--lb-muted, #666);
  font-weight: 650;
  flex-shrink: 0;
}

.receipt-pair__sep {
  color: #b0bbb5;
  user-select: none;
  flex-shrink: 0;
}

.receipt-pair__empty {
  color: #9aa69f;
}
</style>
