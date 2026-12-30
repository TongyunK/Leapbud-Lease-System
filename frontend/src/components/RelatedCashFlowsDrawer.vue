<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Search } from '@element-plus/icons-vue'
import type { CashFlowRecord } from '@/types/cash-flow'
import { CASH_FLOW_DIRECTIONS, CASH_FLOW_SOURCE_TYPES } from '@/types/cash-flow'
import { fetchCashFlows } from '@/api/cash-flows'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useClientPagination } from '@/composables/useClientPagination'
import RelatedAmountStatsBar from '@/components/RelatedAmountStatsBar.vue'
import TablePagination from '@/components/TablePagination.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import { cashFlowDirectionTone, cashFlowSourceTypeTone } from '@/constants/statusBadges'
import { formatMoney } from '@/utils/format'
import { useTableColWidth } from '@/composables/useTableColWidth'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    refundOrderId?: string
    receiptId?: string
    invoiceId?: string
    receivableId?: string
    contractId?: string
    titleContext?: string
    desktopDirection?: 'ltr' | 'rtl'
    size?: string
  
    /** 叠在其它弹窗／抽屉之上时传入更高 z-index */
    zIndex?: number
  }>(),
  {
    refundOrderId: undefined,
    receiptId: undefined,
    invoiceId: undefined,
    receivableId: undefined,
    contractId: undefined,
    titleContext: undefined,
    desktopDirection: 'ltr',
    size: undefined,
  
    zIndex: undefined,
  },
)

const emit = defineEmits<{
  openCashFlow: [record: CashFlowRecord]
  openReceipt: [receiptId: string]
  openRefundOrder: [refundOrderId: string]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const { colW, codeColW, statusColW, dateColW, tableLayoutKey } = useTableColWidth()
const rows = ref<CashFlowRecord[]>([])
const loading = ref(false)
const keyword = ref('')

const directionLabels = computed(() =>
  CASH_FLOW_DIRECTIONS.map((s) => t(`cashFlow.direction.${s}`, s)),
)
const sourceTypeLabels = computed(() =>
  CASH_FLOW_SOURCE_TYPES.map((s) => t(`cashFlow.sourceType.${s}`, s)),
)

function sourceRefOf(row: CashFlowRecord) {
  return (row.receiptCode || row.refundOrderCode || '').trim()
}
const direction = computed(() => (isMobile.value ? 'btt' : props.desktopDirection))
const drawerSize = computed(() => props.size || (isMobile.value ? '100%' : '860px'))

const title = computed(() => {
  const ctx = props.titleContext?.trim()
  return ctx
    ? t('common.relatedCashFlowsWithContext', { context: ctx })
    : t('common.relatedCashFlows')
})

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [
      row.flowCode,
      row.direction,
      row.sourceType,
      row.receiptCode,
      row.refundOrderCode,
      row.customerName,
    ]
      .join(' ')
      .toLowerCase()
      .includes(q),
  )
})

const { page, pageSize, pageSizes, paged, total, rowIndex, resetPage } =
  useClientPagination(filtered)

function round2(n: number) {
  return Math.round(n * 100) / 100
}

/** 发票／应收：主金额用真实流水，另标本单份额／定金拆分；合计按份额 */
const useAttributedAmount = computed(
  () => !!(props.invoiceId?.trim() || props.receivableId?.trim()),
)

/** 收据：金额列显示真实流水，另标本据份额；合计按份额 */
const showReceiptShare = computed(() => !!props.receiptId?.trim())

function flowAmountOf(row: CashFlowRecord) {
  const amt = Number(row.amount)
  return Number.isFinite(amt) ? amt : 0
}

function shareAmountOf(row: CashFlowRecord) {
  const related = Number(row.relatedAmount)
  if (Number.isFinite(related)) return related
  return flowAmountOf(row)
}

/** 金额列主行：一律真实流水额 */
function displayAmountOf(row: CashFlowRecord) {
  return flowAmountOf(row)
}

function hasDistinctShare(row: CashFlowRecord) {
  return round2(shareAmountOf(row)) !== round2(flowAmountOf(row))
}

function cashShareOf(row: CashFlowRecord) {
  const n = Number(row.relatedCashAmount)
  return Number.isFinite(n) ? round2(n) : 0
}

function depositShareOf(row: CashFlowRecord) {
  const n = Number(row.relatedDepositAmount)
  return Number.isFinite(n) ? round2(n) : 0
}

/** 发票／应收：本单份额 + 定金／另收拆分说明 */
function invoiceShareHints(
  row: CashFlowRecord,
): Array<{ key: string; text: string; kind: 'deposit' | 'cash' | 'share' }> {
  if (!useAttributedAmount.value) return []
  const cash = cashShareOf(row)
  const deposit = depositShareOf(row)
  const share = shareAmountOf(row)
  const isOut = row.direction === 'out'
  const distinct = hasDistinctShare(row)
  const hints: Array<{ key: string; text: string; kind: 'deposit' | 'cash' | 'share' }> = []

  // 真实流水大于本单归属：标本单份额（如定金收据 6999、本票仅抵 3000）
  if (distinct && share > 0.009) {
    hints.push({
      key: 'share',
      kind: 'share',
      text: t('cashFlow.shareOfDocument', { amount: formatMoney(share) }),
    })
  }

  // 整笔归属时标定金；部分归属且纯定金已由「本單」覆盖，不再重复
  if (deposit > 0.009 && !(distinct && cash <= 0.009)) {
    hints.push({
      key: 'deposit',
      kind: 'deposit',
      text: t(isOut ? 'cashFlow.shareDepositOut' : 'cashFlow.shareDepositIn', {
        amount: formatMoney(deposit),
      }),
    })
  }
  // 与定金并存：现金份标「本單」（橙色），不再用「另收／另收退款」
  if (cash > 0.009 && deposit > 0.009) {
    hints.push({
      key: 'share-cash',
      kind: 'share',
      text: t('cashFlow.shareOfDocument', { amount: formatMoney(cash) }),
    })
  }
  return hints
}

/** 底部：入账合计 / 出账合计 / 盈亏额（入−出） */
const amountStats = computed(() => {
  let inflow = 0
  let outflow = 0
  for (const row of filtered.value) {
    const amt =
      useAttributedAmount.value || showReceiptShare.value
        ? shareAmountOf(row)
        : flowAmountOf(row)
    if (row.direction === 'out') outflow += amt
    else if (row.direction === 'in') inflow += amt
  }
  inflow = round2(inflow)
  outflow = round2(outflow)
  const net = round2(inflow - outflow)
  return [
    {
      key: 'in',
      label: t('cashFlow.statsIn'),
      value: inflow,
      display: formatMoney(inflow),
    },
    {
      key: 'out',
      label: t('cashFlow.statsOut'),
      value: outflow,
      display: formatMoney(outflow),
    },
    {
      key: 'net',
      label: t('cashFlow.statsNet'),
      value: net,
      display: formatMoney(net),
    },
  ]
})
const amountStatsVisible = computed(() => filtered.value.length > 0)
const amountStatsCaption = computed(() => {
  if (showReceiptShare.value) return t('common.relatedAmountStatsShare')
  if (useAttributedAmount.value) return t('common.relatedAmountStatsAttributed')
  return t('common.relatedAmountStatsAll')
})
watch(keyword, () => resetPage())

async function load() {
  const refundOrderId = props.refundOrderId?.trim()
  const receiptId = props.receiptId?.trim()
  const invoiceId = props.invoiceId?.trim()
  const receivableId = props.receivableId?.trim()
  const contractId = props.contractId?.trim()
  if (!refundOrderId && !receiptId && !invoiceId && !receivableId && !contractId) {
    rows.value = []
    return
  }
  loading.value = true
  try {
    const { data } = await fetchCashFlows({
      ...(refundOrderId ? { refundOrderId } : {}),
      ...(receiptId ? { receiptId } : {}),
      ...(invoiceId ? { invoiceId } : {}),
      ...(receivableId ? { receivableId } : {}),
      ...(!refundOrderId && !receiptId && !invoiceId && !receivableId && contractId
        ? { contractId }
        : {}),
      pageSize: 500,
    })
    rows.value = data.items || []
  } catch {
    rows.value = []
  } finally {
    loading.value = false
  }
}

watch(
  () =>
    [
      visible.value,
      props.refundOrderId,
      props.receiptId,
      props.invoiceId,
      props.receivableId,
      props.contractId,
    ] as const,
  ([open, refundOrderId, receiptId, invoiceId, receivableId, contractId]) => {
    if (open && (refundOrderId || receiptId || invoiceId || receivableId || contractId)) {
      keyword.value = ''
      resetPage()
      void load()
    }
    if (!open) {
      rows.value = []
      keyword.value = ''
    }
  },
)

function onOpenSourceRef(row: CashFlowRecord) {
  if (row.receiptId) {
    emit('openReceipt', row.receiptId)
    return
  }
  if (row.refundOrderId) emit('openRefundOrder', row.refundOrderId)
}

function onRowClick(row: CashFlowRecord, column?: { type?: string }, event?: Event) {
  if (column?.type === 'selection') return
  const el = event?.target as HTMLElement | null
  if (el?.closest('.el-checkbox, .el-table-column--selection, button, a, .fk-link')) return
  emit('openCashFlow', row)
}
</script>

<template>
  <el-drawer
    v-model="visible"
    :size="drawerSize"
    :title="title"
    :direction="direction"
    class="responsive-drawer related-list-drawer"
  
    append-to-body
  
    :z-index="zIndex"
  >
    <div v-loading="loading" class="related-list">
      <div class="related-list__toolbar">
        <el-input
          v-model="keyword"
          clearable
          class="related-list__search"
          :prefix-icon="Search"
          :placeholder="t('common.searchKeyword')"
        />
      </div>
      <div class="related-list__body">
        <p v-if="!loading && !filtered.length" class="related-list__empty">—</p>
        <el-table
          v-else
          :key="tableLayoutKey"
          class="related-list__table related-list__table--clickable"
          :data="paged"
          height="100%"
          stripe
          border
          scrollbar-always-on
          style="width: 100%"
          @row-click="onRowClick"
        >
          <el-table-column
            type="index"
            :index="rowIndex"
            label="#"
            width="48"
            align="center"
            header-align="center"
            fixed="left"
          />
          <el-table-column
            prop="flowCode"
            :label="t('cashFlow.fields.flowCode')"
            :min-width="
              codeColW(t('cashFlow.fields.flowCode'), {
                samples: paged.map((r) => r.flowCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            show-overflow-tooltip
            fixed="left"
          />
          <el-table-column
            :label="t('cashFlow.fields.direction')"
            :min-width="statusColW(t('cashFlow.fields.direction'), directionLabels, { interactive: false })"
          >
            <template #default="{ row }">
              <StatusBadge
                :tone="cashFlowDirectionTone(row.direction)"
                :label="t(`cashFlow.direction.${row.direction}`, row.direction)"
              />
            </template>
          </el-table-column>
          <el-table-column
            prop="amount"
            :label="t('cashFlow.fields.amount')"
            :min-width="
              colW(t('cashFlow.fields.amount'), {
                contentMin: showReceiptShare || useAttributedAmount ? 140 : 100,
              })
            "
            align="right"
          >
            <template #default="{ row }">
              <span
                class="cf-amount-cell"
                :class="{
                  'has-share':
                    (showReceiptShare && hasDistinctShare(row)) ||
                    invoiceShareHints(row).length > 0,
                }"
              >
                <span
                  class="cf-amount-cell__main"
                  :class="{
                    'is-in': row.direction === 'in',
                    'is-out': row.direction === 'out',
                  }"
                >
                  {{ formatMoney(displayAmountOf(row)) }}
                </span>
                <span
                  v-if="showReceiptShare && hasDistinctShare(row)"
                  class="cf-amount-cell__share"
                >
                  {{
                    t('cashFlow.shareOfReceipt', {
                      amount: formatMoney(shareAmountOf(row)),
                    })
                  }}
                </span>
                <span
                  v-for="hint in invoiceShareHints(row)"
                  :key="`${row.id}-${hint.key}`"
                  class="cf-amount-cell__share"
                  :class="{ 'is-share': hint.kind === 'share' }"
                >
                  {{ hint.text }}
                </span>
              </span>
            </template>
          </el-table-column>
          <el-table-column
            :label="t('cashFlow.fields.flowDate')"
            :min-width="dateColW(t('cashFlow.fields.flowDate'))"
            class-name="col-date"
            label-class-name="col-date"
          >
            <template #default="{ row }">{{ row.flowDate || '—' }}</template>
          </el-table-column>
          <el-table-column
            :label="t('cashFlow.fields.sourceType')"
            :min-width="
              statusColW(t('cashFlow.fields.sourceType'), sourceTypeLabels, {
                interactive: false,
              })
            "
          >
            <template #default="{ row }">
              <StatusBadge
                :tone="cashFlowSourceTypeTone(row.sourceType)"
                :label="t(`cashFlow.sourceType.${row.sourceType}`, row.sourceType)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :label="t('cashFlow.fields.sourceRef')"
            :min-width="
              codeColW(t('cashFlow.fields.sourceRef'), {
                samples: paged.map((r) => sourceRefOf(r)),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
          >
            <template #default="{ row }">
              <button
                v-if="row.receiptId"
                type="button"
                class="fk-link"
                @click.stop="onOpenSourceRef(row)"
              >
                {{ row.receiptCode || '—' }}
              </button>
              <button
                v-else-if="row.refundOrderId"
                type="button"
                class="fk-link"
                @click.stop="onOpenSourceRef(row)"
              >
                {{ row.refundOrderCode || '—' }}
              </button>
              <template v-else>{{ sourceRefOf(row) || '—' }}</template>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <RelatedAmountStatsBar
        v-if="amountStatsVisible"
        :items="amountStats"
        :caption="amountStatsCaption"
      />

      <div v-if="total" class="related-list__pager">
        <TablePagination
          v-model:page="page"
          v-model:page-size="pageSize"
          :total="total"
          :page-sizes="pageSizes"
        />
      </div>
    </div>
  </el-drawer>
</template>

<style scoped>
.cf-amount-cell {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.cf-amount-cell__main {
  font-weight: 650;
}

.cf-amount-cell__main.is-in {
  color: #15803d;
}

.cf-amount-cell__main.is-out {
  color: var(--lb-danger, #c0392b);
}

.cf-amount-cell__share {
  font-size: 12px;
  font-weight: 650;
  color: var(--lb-muted, #666);
}

/* 仅「本單」橙色；原抵扣等非本單说明保持灰色 */
.cf-amount-cell__share.is-share {
  color: #b45309 !important;
}

.related-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}
.related-list__toolbar {
  flex: 0 0 auto;
}
.related-list__search {
  max-width: 360px;
}
.related-list__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.related-list__empty {
  margin: 12px 0 0;
  color: var(--lb-muted, #666);
}
.related-list__table {
  flex: 1 1 auto;
  min-height: 0;
  height: 100% !important;
}
.related-list__table :deep(.el-table__inner-wrapper) {
  height: 100%;
}
.related-list__table--clickable :deep(.el-table__body tr) {
  cursor: pointer;
}
.related-list__pager {
  flex: 0 0 auto;
  margin: 0 -4px -4px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  border-radius: 10px;
  overflow: hidden;
}
.related-list__pager :deep(.lb-pager) {
  border-top: none;
}
</style>
