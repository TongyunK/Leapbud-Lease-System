<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElDialog } from 'element-plus'
import type {
  ContractSettlementItemRecord,
  ContractSettlementRecord,
} from '@/types/contract-settlement'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useTableColWidth } from '@/composables/useTableColWidth'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import { formatMoney } from '@/utils/format'
import { formatSettlementItemDescParts } from '@/utils/settlementItemDesc'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    record: ContractSettlementRecord | null
    zIndex?: number
    /**
     * 嵌在结算详情抽屉内：不弹窗、无标题栏；
     * 由外层抽屉承载关闭。
     */
    embedded?: boolean
  }>(),
  {
    zIndex: undefined,
    embedded: false,
  },
)

const emit = defineEmits<{
  openReceivable: [receivableId: string]
  openInvoice: [invoiceId: string]
  openReceipt: [receiptId: string]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const { colW, textColW, codeColW, tableLayoutKey } = useTableColWidth()
const dialogWidth = computed(() => (isMobile.value ? '94%' : '920px'))

const shellBind = computed(() => {
  if (props.embedded) {
    return { class: 'settlement-items-embed' }
  }
  return {
    modelValue: visible.value,
    'onUpdate:modelValue': (v: boolean) => {
      visible.value = v
    },
    width: dialogWidth.value,
    fullscreen: isMobile.value,
    class: 'lb-dialog settlement-items-dialog',
    appendToBody: true,
    destroyOnClose: true,
    zIndex: props.zIndex,
  }
})

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function sumAmount(rows: ContractSettlementItemRecord[]) {
  return round2(rows.reduce((s, it) => s + (Number(it.amount) || 0), 0))
}

function isBookingOffsetItem(it: ContractSettlementItemRecord) {
  if ((it.itemType || '').trim() === 'BOOKING_DEPOSIT_OFFSET') return true
  return (it.remark || '').trim() === 'booking_offset_excess'
}

function isDeductionItem(it: ContractSettlementItemRecord) {
  if (isBookingOffsetItem(it)) return false
  const ty = (it.itemType || '').trim()
  return ty === 'DAMAGE_DEDUCTION' || ty === 'PENALTY_DEDUCTION'
}

function isExcessCompensationItem(it: ContractSettlementItemRecord) {
  if ((it.remark || '').trim() === 'excess_compensation') return true
  return /超出按金|excess.?compensat/i.test(it.description || '')
}

const allItems = computed(() => props.record?.items || [])

/** 定金抵扣仅用于推算应加收公式，界面不单独成栏 */
const bookingOffsetTotal = computed(() =>
  sumAmount(allItems.value.filter((it) => isBookingOffsetItem(it))),
)

/** 豁免、定金抵扣不在明细分组中展示 */
const visibleItems = computed(() =>
  allItems.value.filter((it) => {
    if ((it.itemType || '').trim() === 'WAIVER') return false
    if (isBookingOffsetItem(it)) return false
    return true
  }),
)

function itemRemark(it: ContractSettlementItemRecord) {
  return (it.remark || '').trim()
}

/** 非按金票的发票扣留（另收／定金抵扣）——归作废应收展示，不进按金区 */
function isInvoiceSideForfeitItem(it: ContractSettlementItemRecord) {
  const r = itemRemark(it)
  if (r === 'room_deposit_cash_forfeit') return false
  return (
    r === 'invoice_cash_forfeit' ||
    r === 'invoice_deposit_offset_forfeit' ||
    /^取消合[约約](?:扣留|扣除)[发發]票/.test(it.description || '')
  )
}

function isBookingDepositForfeitItem(it: ContractSettlementItemRecord) {
  const r = itemRemark(it)
  if (r === 'booking_deposit_forfeit') return true
  return /(?:扣留|扣除)定金[余餘][额額]/.test(it.description || '')
}

/** 取消结算混总应退额度（定金＋发票），定金已单独展示，整行不重复列 */
function isCancelMixedRefundAllocation(it: ContractSettlementItemRecord) {
  return itemRemark(it) === 'refund_allocation_cancel'
}

/** 退租混总「应退按金／定金」一行：改拆成按金已交＋定金区，避免与定金重复／口径不清 */
function isVacateLumpedRefundAllocation(it: ContractSettlementItemRecord) {
  if ((it.itemType || '').trim() !== 'REFUND_ALLOCATION') return false
  if (itemRemark(it) === 'refund_allocation_vacate') return true
  return /退租应退按金|退租應退按金/.test(it.description || '')
}

const isVacateSettlement = computed(
  () => (props.record?.type || '').trim() === 'VACATE',
)
const isCancelSettlement = computed(
  () => (props.record?.type || '').trim() === 'CANCEL',
)

const deductionItems = computed(() => visibleItems.value.filter((it) => isDeductionItem(it)))
const additionalItems = computed(() =>
  visibleItems.value.filter((it) => (it.itemType || '').trim() === 'ADDITIONAL_CHARGE'),
)
const voidReceivableItems = computed(() =>
  visibleItems.value.filter((it) => (it.itemType || '').trim() === 'VOID_RECEIVABLE'),
)
/** 房间按金相关扣除（不含定金扣留；发票另收／定金抵扣扣留另计） */
const roomDepositDeductionItems = computed(() =>
  deductionItems.value.filter(
    (it) => !isBookingDepositForfeitItem(it) && !isInvoiceSideForfeitItem(it),
  ),
)

function isRoomDepositCashForfeitItem(it: ContractSettlementItemRecord) {
  const r = itemRemark(it)
  if (r === 'room_deposit_cash_forfeit') return true
  return /取消合[约約](?:扣留|扣除)按金/.test(it.description || '')
}

/** 取消：可挂到作废应收的扣留（按金／发票另收／定金抵扣）；定金扣留仍在定金区 */
function isCancelAttachableForfeitItem(it: ContractSettlementItemRecord) {
  return isRoomDepositCashForfeitItem(it) || isInvoiceSideForfeitItem(it)
}

function sameInvoiceId(
  a: ContractSettlementItemRecord,
  b: ContractSettlementItemRecord,
) {
  const aid = (a.invoiceId || '').trim()
  const bid = (b.invoiceId || '').trim()
  return !!aid && !!bid && aid === bid
}

/** 退租且存在「作废未交按金」行时：损坏／罰金整批挂该行 */
const vacateVoidUnpaidDepositItem = computed(
  () => voidReceivableItems.value.find((it) => isVacateVoidUnpaidDeposit(it)) || null,
)
const attachRoomDeductionsToVacateVoid = computed(
  () =>
    !!vacateVoidUnpaidDepositItem.value && roomDepositDeductionItems.value.length > 0,
)

const cancelAttachableForfeitItems = computed(() =>
  isCancelSettlement.value
    ? deductionItems.value.filter((it) => isCancelAttachableForfeitItem(it))
    : [],
)

/**
 * 挂在作废应收下的扣除明细：
 * - 退租：损坏／罰金
 * - 取消：按金／发票扣留（按 invoiceId 对得上作废应收的）
 */
const voidAttachedDeductionItems = computed(() => {
  if (attachRoomDeductionsToVacateVoid.value) return roomDepositDeductionItems.value
  if (!isCancelSettlement.value || !voidReceivableItems.value.length) return []
  return cancelAttachableForfeitItems.value.filter((f) =>
    voidReceivableItems.value.some((v) => sameInvoiceId(f, v)),
  )
})
const voidAttachedDeductionTotal = computed(() =>
  round2(
    voidAttachedDeductionItems.value.reduce(
      (s, it) => s + Math.abs(Number(it.amount) || 0),
      0,
    ),
  ),
)
const voidAttachedDeductionIdSet = computed(
  () => new Set(voidAttachedDeductionItems.value.map((it) => it.id)),
)

/** 某作废应收行挂靠的扣除合计（取消按发票对；退租作废未交按金吃整批） */
function voidAttachedDeductionTotalFor(row: ContractSettlementItemRecord) {
  if (
    isVacateVoidUnpaidDeposit(row) &&
    attachRoomDeductionsToVacateVoid.value &&
    vacateVoidUnpaidDepositItem.value?.id === row.id
  ) {
    return voidAttachedDeductionTotal.value
  }
  if (isCancelSettlement.value) {
    return round2(
      voidAttachedDeductionItems.value
        .filter((f) => sameInvoiceId(f, row))
        .reduce((s, it) => s + Math.abs(Number(it.amount) || 0), 0),
    )
  }
  return 0
}

const refundAllocationItems = computed(() =>
  visibleItems.value.filter((it) => {
    if ((it.itemType || '').trim() !== 'REFUND_ALLOCATION') return false
    if (isCancelMixedRefundAllocation(it)) return false
    // 退租混总「应退按金／定金」不展示：已交按金在作废应收「需退还」，定金在定金区
    if (isVacateLumpedRefundAllocation(it)) return false
    return true
  }),
)
/**
 * 按金区：未挂到作废应收的损坏／扣留 ＋ 其它退还额度；
 * 已挂靠的见作废应收「扣除」与下方明细；定金见 bookingDeposit。
 */
const depositFlowItems = computed(() => [
  ...roomDepositDeductionItems.value.filter(
    (it) => !voidAttachedDeductionIdSet.value.has(it.id),
  ),
  ...refundAllocationItems.value,
])
const otherItems = computed(() =>
  visibleItems.value.filter((it) => {
    const ty = (it.itemType || '').trim()
    if (isDeductionItem(it)) return false
    if (isInvoiceSideForfeitItem(it) || isBookingDepositForfeitItem(it)) return false
    if (isCancelMixedRefundAllocation(it)) return false
    return (
      ty !== 'ADDITIONAL_CHARGE' &&
      ty !== 'VOID_RECEIVABLE' &&
      ty !== 'REFUND_ALLOCATION'
    )
  }),
)

const bookingDepositBalance = computed(() =>
  round2(Number(props.record?.bookingDepositBalance ?? 0)),
)
const bookingDepositForfeited = computed(() =>
  round2(Number(props.record?.bookingDepositForfeited ?? 0)),
)
const bookingDepositRefundDue = computed(() =>
  round2(Number(props.record?.bookingDepositRefundDue ?? 0)),
)
const showBookingDeposit = computed(
  () =>
    bookingDepositBalance.value > 0.009 ||
    bookingDepositForfeited.value > 0.009 ||
    bookingDepositRefundDue.value > 0.009,
)

const hasAnyGroup = computed(
  () =>
    showBookingDeposit.value ||
    depositFlowItems.value.length > 0 ||
    additionalItems.value.length > 0 ||
    voidReceivableItems.value.length > 0 ||
    otherItems.value.length > 0,
)

/** 仍留在按金区的扣除小计（已挂作废应收的不计） */
const deductionSubtotal = computed(() =>
  sumAmount(
    roomDepositDeductionItems.value.filter(
      (it) => !voidAttachedDeductionIdSet.value.has(it.id),
    ),
  ),
)
const refundSubtotal = computed(() => sumAmount(refundAllocationItems.value))

const deductionTotalForFormula = computed(() => {
  if (roomDepositDeductionItems.value.length) return sumAmount(roomDepositDeductionItems.value)
  return round2(Number(props.record?.deductionTotal) || 0)
})

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

/** 带正负号金额：扣除 −、退还 ＋；零显示 0.00 */
function signedMoney(v: number | null | undefined, sign: 'minus' | 'plus') {
  if (v == null) return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  const abs = formatMoney(Math.abs(n))
  if (Math.abs(n) <= 0.009) return formatMoney(0)
  return sign === 'minus' ? `−${abs}` : `＋${abs}`
}

function isRefundAllocationItem(it: ContractSettlementItemRecord) {
  return (it.itemType || '').trim() === 'REFUND_ALLOCATION'
}

function voidReceivedAmount(row: ContractSettlementItemRecord) {
  return row.receivedAmount == null ? null : Number(row.receivedAmount) || 0
}

/** 退租作废未交按金：已交走退款；损坏／罰金挂本行「扣除」后，需退还＝已收−扣除 */
function isVacateVoidUnpaidDeposit(row: ContractSettlementItemRecord) {
  if (!isVacateSettlement.value) return false
  return /退租作废未交按金|退租作廢未交按金/.test(row.description || '')
}

function voidDeductionAmount(row: ContractSettlementItemRecord) {
  const attached = voidAttachedDeductionTotalFor(row)
  if (attached > 0.009) return attached
  const received = voidReceivedAmount(row)
  const refundDue =
    row.refundDueAmount != null ? Number(row.refundDueAmount) || 0 : null
  if (received == null) return null
  if (isVacateVoidUnpaidDeposit(row)) return 0
  if (refundDue == null) return null
  return round2(Math.max(0, received - refundDue))
}

function voidRefundDueAmount(row: ContractSettlementItemRecord) {
  const received = voidReceivedAmount(row)
  const attached = voidAttachedDeductionTotalFor(row)
  if (received != null && attached > 0.009) {
    return round2(Math.max(0, received - attached))
  }
  if (isVacateVoidUnpaidDeposit(row)) {
    if (received == null) return null
    return round2(Math.max(0, received - (voidDeductionAmount(row) || 0)))
  }
  if (row.refundDueAmount != null) return Number(row.refundDueAmount) || 0
  return null
}

/** 应加收（超出按金赔偿）金额由来：扣除 − 定金 − 按金 = 应加收 */
function excessFormulaOf(row: ContractSettlementItemRecord) {
  if (!isExcessCompensationItem(row)) return ''
  const deduction = deductionTotalForFormula.value
  const booking = bookingOffsetTotal.value
  const amount = round2(Number(row.amount) || 0)
  if (deduction <= 0.009 && amount <= 0.009) return ''
  const deposit = round2(Math.max(0, deduction - booking - amount))
  if (booking > 0.009) {
    return t('contractSettlement.itemGroups.excessFormula', {
      deduction: money(deduction),
      booking: money(booking),
      deposit: money(deposit),
      amount: money(amount),
    })
  }
  return t('contractSettlement.itemGroups.excessFormulaNoBooking', {
    deduction: money(deduction),
    deposit: money(deposit),
    amount: money(amount),
  })
}

function itemTypeLabel(type?: string | null) {
  const ty = (type || '').trim()
  if (!ty) return '—'
  return t(`contractSettlement.itemType.${ty}`, ty)
}

function onOpenReceivable(row: ContractSettlementItemRecord) {
  const id = (row.receivableId || '').trim()
  if (!id) return
  emit('openReceivable', id)
}

/** 描述 i18n + 末尾业务编号（发票号／应收号），可点开详情 */
function descParts(row: ContractSettlementItemRecord) {
  return formatSettlementItemDescParts(row, t)
}

function descText(row: ContractSettlementItemRecord) {
  const p = descParts(row)
  return p.code ? `${p.text} ${p.code}` : p.text
}

function canOpenDescCode(row: ContractSettlementItemRecord) {
  // 作废应收：只点开应收详情
  if ((row.itemType || '').trim() === 'VOID_RECEIVABLE') {
    return !!(row.receivableId || '').trim()
  }
  return !!(row.invoiceId || row.receivableId)
}

function onOpenDescCode(row: ContractSettlementItemRecord) {
  // 作废应收编号 → 应收详情（不要开发票）
  if ((row.itemType || '').trim() === 'VOID_RECEIVABLE') {
    onOpenReceivable(row)
    return
  }
  const invoiceId = (row.invoiceId || '').trim()
  if (invoiceId) {
    emit('openInvoice', invoiceId)
    return
  }
  onOpenReceivable(row)
}
</script>

<template>
  <component :is="embedded ? 'div' : ElDialog" v-bind="shellBind">
    <template v-if="!embedded" #header="{ titleId, titleClass }">
      <DrawerDetailHeader
        :title-id="titleId"
        :title-class="titleClass"
        :title="t('contractSettlement.itemsDialogTitle')"
        :code="record?.settlementCode"
      />
    </template>
    <div class="settlement-items-shell" :class="{ 'settlement-items-shell--embedded': embedded }">
      <div v-if="hasAnyGroup" class="settlement-item-groups">
        <div v-if="showBookingDeposit" class="settlement-item-group">
          <div class="settlement-item-group__head">
            <h4>{{ t('contractSettlement.itemGroups.bookingDeposit') }}</h4>
          </div>
          <el-table
            :key="`${tableLayoutKey}-booking-deposit`"
            :data="[{ id: 'booking-deposit' }]"
            border
            class="settlement-items-table"
          >
            <el-table-column type="index" label="#" width="52" />
            <el-table-column
              :label="t('contractSettlement.itemGroups.bookingDepositReceiptCode')"
              :min-width="
                codeColW(t('contractSettlement.itemGroups.bookingDepositReceiptCode'), {
                  samples: [record?.bookingDepositReceiptCode || ''],
                })
              "
              class-name="col-code"
              label-class-name="col-code"
            >
              <template #default>
                <button
                  v-if="record?.bookingDepositReceiptId"
                  type="button"
                  class="fk-link"
                  @click="emit('openReceipt', record.bookingDepositReceiptId!)"
                >
                  {{ record.bookingDepositReceiptCode || '—' }}
                </button>
                <template v-else>{{ record?.bookingDepositReceiptCode || '—' }}</template>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.bookingDepositBalance')"
              :min-width="
                colW(t('contractSettlement.itemGroups.bookingDepositBalance'), {
                  contentMin: 110,
                })
              "
              align="right"
            >
              <template #default>
                <span class="settlement-amount settlement-amount--strong">
                  {{ money(bookingDepositBalance) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.deductionAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.deductionAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default>
                <span
                  v-if="bookingDepositForfeited > 0.009"
                  class="settlement-amount settlement-amount--minus"
                >
                  {{ signedMoney(bookingDepositForfeited, 'minus') }}
                </span>
                <span v-else class="settlement-amount">{{ money(0) }}</span>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.refundDueAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.refundDueAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default>
                <span class="settlement-amount settlement-amount--strong">
                  {{ money(bookingDepositRefundDue) }}
                </span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="depositFlowItems.length" class="settlement-item-group">
          <div class="settlement-item-group__head">
            <h4>{{ t('contractSettlement.itemGroups.depositFlow') }}</h4>
            <div class="settlement-item-group__sums">
              <span
                v-if="
                  roomDepositDeductionItems.some(
                    (it) => !voidAttachedDeductionIdSet.has(it.id),
                  )
                "
                class="settlement-item-group__sum is-minus"
              >
                {{ t('contractSettlement.itemGroups.deductionSubtotal') }}
                {{ signedMoney(deductionSubtotal, 'minus') }}
              </span>
              <span v-if="refundAllocationItems.length" class="settlement-item-group__sum is-plus">
                {{ t('contractSettlement.itemGroups.refundSubtotal') }}
                {{ signedMoney(refundSubtotal, 'plus') }}
              </span>
            </div>
          </div>
          <el-table
            :key="`${tableLayoutKey}-deposit-flow`"
            :data="depositFlowItems"
            border
            class="settlement-items-table"
          >
            <el-table-column type="index" label="#" width="52" />
            <el-table-column
              :label="t('contractSettlement.fields.itemType')"
              :min-width="colW(t('contractSettlement.fields.itemType'), { contentMin: 96 })"
            >
              <template #default="{ row }">{{ itemTypeLabel(row.itemType) }}</template>
            </el-table-column>
            <el-table-column
              :label="t('common.description')"
              :min-width="textColW(t('common.description'), { kind: 'name' })"
            >
              <template #default="{ row }">{{ descText(row) }}</template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.deductionAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.deductionAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default="{ row }">
                <span
                  v-if="!isRefundAllocationItem(row)"
                  class="settlement-amount settlement-amount--minus"
                >
                  {{ signedMoney(row.amount, 'minus') }}
                </span>
                <span v-else class="settlement-amount settlement-amount--empty">—</span>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.refundAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.refundAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default="{ row }">
                <span
                  v-if="isRefundAllocationItem(row)"
                  class="settlement-amount settlement-amount--plus"
                >
                  {{ signedMoney(row.amount, 'plus') }}
                </span>
                <span v-else class="settlement-amount settlement-amount--empty">—</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="additionalItems.length" class="settlement-item-group">
          <div class="settlement-item-group__head">
            <h4>{{ t('contractSettlement.itemGroups.additional') }}</h4>
            <span class="settlement-item-group__sum">
              {{ t('contractSettlement.itemGroups.subtotal') }}
              {{ money(sumAmount(additionalItems)) }}
            </span>
          </div>
          <el-table
            :key="`${tableLayoutKey}-additional`"
            :data="additionalItems"
            border
            class="settlement-items-table"
          >
            <el-table-column type="index" label="#" width="52" />
            <el-table-column
              :label="t('common.description')"
              :min-width="textColW(t('common.description'), { kind: 'long' })"
            >
              <template #default="{ row }">
                <div
                  v-for="p in [descParts(row)]"
                  :key="row.id"
                  class="settlement-item-desc"
                >
                  <span>
                    <template v-if="p.code && canOpenDescCode(row)">
                      {{ p.text }}
                      <button type="button" class="fk-link" @click="onOpenDescCode(row)">
                        {{ p.code }}
                      </button>
                    </template>
                    <template v-else>{{ descText(row) }}</template>
                  </span>
                  <span v-if="excessFormulaOf(row)" class="settlement-item-desc__formula">
                    {{ excessFormulaOf(row) }}
                  </span>
                </div>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('common.amount')"
              :width="colW(t('common.amount'), { contentMin: 108 })"
              align="right"
            >
              <template #default="{ row }">
                <button
                  v-if="row.receivableId"
                  type="button"
                  class="settlement-amount settlement-amount--strong settlement-amount--link"
                  @click="onOpenReceivable(row)"
                >
                  {{ money(row.amount) }}
                </button>
                <span v-else class="settlement-amount settlement-amount--strong">
                  {{ money(row.amount) }}
                </span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="voidReceivableItems.length" class="settlement-item-group">
          <div class="settlement-item-group__head">
            <h4>{{ t('contractSettlement.itemGroups.voidReceivable') }}</h4>
          </div>
          <el-table
            :key="`${tableLayoutKey}-void`"
            :data="voidReceivableItems"
            border
            class="settlement-items-table"
          >
            <el-table-column type="index" label="#" width="52" />
            <el-table-column
              :label="t('contractSettlement.itemGroups.voidReceivableRef')"
              :min-width="
                codeColW(t('contractSettlement.itemGroups.voidReceivableRef'), {
                  interactive: true,
                  samples: voidReceivableItems.map((r) => descParts(r).code || ''),
                })
              "
              class-name="col-code"
              label-class-name="col-code"
            >
              <template #default="{ row }">
                <template v-for="p in [descParts(row)]" :key="row.id">
                  <button
                    v-if="p.code && canOpenDescCode(row)"
                    type="button"
                    class="fk-link"
                    @click="onOpenDescCode(row)"
                  >
                    {{ p.code }}
                  </button>
                  <span v-else-if="p.code">{{ p.code }}</span>
                  <span v-else>—</span>
                </template>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.receivedAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.receivedAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default="{ row }">
                <span class="settlement-amount">{{ money(voidReceivedAmount(row)) }}</span>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.deductionAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.deductionAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default="{ row }">
                <span
                  v-if="(voidDeductionAmount(row) || 0) > 0.009"
                  class="settlement-amount settlement-amount--minus"
                >
                  {{ signedMoney(voidDeductionAmount(row), 'minus') }}
                </span>
                <span v-else class="settlement-amount">
                  {{ money(voidDeductionAmount(row) == null ? null : 0) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column
              :label="t('contractSettlement.itemGroups.refundDueAmount')"
              :min-width="
                colW(t('contractSettlement.itemGroups.refundDueAmount'), { contentMin: 110 })
              "
              align="right"
            >
              <template #default="{ row }">
                <span
                  class="settlement-amount"
                  :class="{
                    'settlement-amount--plus': (voidRefundDueAmount(row) || 0) > 0.009,
                  }"
                >
                  {{ money(voidRefundDueAmount(row)) }}
                </span>
              </template>
            </el-table-column>
          </el-table>

          <!-- 退租：损坏／罰金明细挂在作废应收下，合计已计入上行「扣除金额」 -->
          <div
            v-if="voidAttachedDeductionItems.length"
            class="settlement-item-subgroup"
          >
            <div class="settlement-item-group__head">
              <h5>{{ t('contractSettlement.itemGroups.deductionDetails') }}</h5>
              <span class="settlement-item-group__sum is-minus">
                {{ t('contractSettlement.itemGroups.deductionSubtotal') }}
                {{ signedMoney(voidAttachedDeductionTotal, 'minus') }}
              </span>
            </div>
            <el-table
              :key="`${tableLayoutKey}-void-deductions`"
              :data="voidAttachedDeductionItems"
              border
              class="settlement-items-table"
            >
              <el-table-column type="index" label="#" width="52" />
              <el-table-column
                :label="t('contractSettlement.fields.itemType')"
                :min-width="colW(t('contractSettlement.fields.itemType'), { contentMin: 96 })"
              >
                <template #default="{ row }">{{ itemTypeLabel(row.itemType) }}</template>
              </el-table-column>
              <el-table-column
                :label="t('common.description')"
                :min-width="textColW(t('common.description'), { kind: 'name' })"
              >
                <template #default="{ row }">{{ descText(row) }}</template>
              </el-table-column>
              <el-table-column
                :label="t('contractSettlement.itemGroups.deductionAmount')"
                :width="
                  colW(t('contractSettlement.itemGroups.deductionAmount'), { contentMin: 112 })
                "
                align="right"
              >
                <template #default="{ row }">
                  <span class="settlement-amount settlement-amount--minus settlement-amount--nowrap">
                    {{ signedMoney(row.amount, 'minus') }}
                  </span>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </div>

        <div v-if="otherItems.length" class="settlement-item-group">
          <div class="settlement-item-group__head">
            <h4>{{ t('contractSettlement.itemGroups.other') }}</h4>
            <span class="settlement-item-group__sum">
              {{ t('contractSettlement.itemGroups.subtotal') }}
              {{ money(sumAmount(otherItems)) }}
            </span>
          </div>
          <el-table
            :key="`${tableLayoutKey}-other`"
            :data="otherItems"
            border
            class="settlement-items-table"
          >
            <el-table-column type="index" label="#" width="52" />
            <el-table-column
              :label="t('contractSettlement.fields.itemType')"
              :min-width="colW(t('contractSettlement.fields.itemType'), { contentMin: 96 })"
            >
              <template #default="{ row }">{{ itemTypeLabel(row.itemType) }}</template>
            </el-table-column>
            <el-table-column
              :label="t('common.description')"
              :min-width="textColW(t('common.description'), { kind: 'name' })"
            >
              <template #default="{ row }">{{ descText(row) }}</template>
            </el-table-column>
            <el-table-column
              :label="t('common.amount')"
              :min-width="colW(t('common.amount'), { contentMin: 120 })"
              align="right"
            >
              <template #default="{ row }">
                <span class="settlement-amount">{{ money(row.amount) }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>
      <p v-else class="settlement-items-empty">
        {{ t('contractSettlement.itemGroups.empty') }}
      </p>
    </div>
  </component>
</template>

<style scoped>
.settlement-items-embed {
  min-width: 0;
}

.settlement-items-shell--embedded {
  gap: 10px;
}

/* append-to-body 对齐列表表格字号断点 */
.settlement-items-shell {
  --lb-table-body: 0.87rem;
  --lb-table-head: 0.82rem;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  font-size: var(--lb-table-body);
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #333);
}

@media (max-width: 1279.98px) {
  .settlement-items-shell {
    --lb-table-body: 0.84rem;
    --lb-table-head: 0.78rem;
  }
}

@media (min-width: 1440px) {
  .settlement-items-shell {
    --lb-table-body: 0.93rem;
    --lb-table-head: 0.85rem;
  }
}

@media (min-width: 1800px) {
  .settlement-items-shell {
    --lb-table-body: 0.97rem;
    --lb-table-head: 0.89rem;
  }
}

.settlement-item-groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.settlement-item-group__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.settlement-item-group__sums {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: flex-end;
  gap: 8px 14px;
}

.settlement-item-group__head h4,
.settlement-item-group__head h5 {
  margin: 0;
  font-size: var(--lb-table-body);
  font-weight: 700;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #333);
}

.settlement-item-group__head h5 {
  font-size: var(--lb-table-head);
  font-weight: 650;
}

.settlement-item-subgroup {
  margin-top: 10px;
  padding-left: 8px;
  border-left: 2px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 18%, #e8ece9);
}

.settlement-item-group__sum {
  flex-shrink: 0;
  font-size: var(--lb-table-head);
  font-weight: 650;
  color: #5a6a60;
  font-variant-numeric: tabular-nums;
}

.settlement-item-group__sum.is-minus {
  color: #b45309;
}

.settlement-item-group__sum.is-plus {
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 55%, #1a1a1a);
}

.settlement-items-table.el-table {
  --el-table-font-size: var(--lb-table-body);
  font-size: var(--lb-table-body);
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #333);
}

.settlement-items-table :deep(.el-table__cell) {
  font-size: inherit;
}

.settlement-items-table :deep(.el-table__cell > .cell) {
  font-size: inherit;
  line-height: 1.4;
}

.settlement-items-table :deep(th.el-table__cell) {
  background-color: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #5a6068);
  font-size: var(--lb-table-head);
  font-weight: 650;
}

.settlement-items-table :deep(th.el-table__cell > .cell) {
  font-size: inherit;
}

.settlement-items-table :deep(.fk-link) {
  font-size: inherit;
}

.settlement-amount {
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #333);
  font-weight: 650;
  font-size: inherit;
  font-variant-numeric: tabular-nums;
}

.settlement-amount--link {
  appearance: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  cursor: pointer;
  text-align: right;
  color: var(--lb-brand, #0f4a32);
}

.settlement-amount--strong {
  color: #111;
  font-weight: 700;
}

.settlement-amount--minus {
  color: #b45309;
  font-weight: 700;
}

.settlement-amount--nowrap {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.settlement-amount--plus {
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 35%, #111);
  font-weight: 700;
}

.settlement-amount--empty {
  color: var(--lb-muted, #999);
  font-weight: 500;
}

.settlement-amount--link:hover {
  text-decoration: underline;
}

.settlement-item-desc {
  display: flex;
  flex-direction: column;
  gap: 4px;
  line-height: 1.4;
}

.settlement-item-desc__formula {
  font-size: inherit;
  color: var(--lb-muted, #666);
  font-variant-numeric: tabular-nums;
}

.settlement-items-empty {
  margin: 18px 0 8px;
  text-align: center;
  color: var(--lb-muted, #666);
  font-size: var(--lb-table-body);
}
</style>
