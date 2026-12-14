<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import type { ReceiptRecord } from '@/types/receipt'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import CountListPill from '@/components/CountListPill.vue'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import ReceiptAttachmentList from '@/components/ReceiptAttachmentList.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import { receiptKindTone, receiptRefundStatusTone } from '@/constants/statusBadges'
import { formatMoney } from '@/utils/format'
import {
  extractInvoiceCodesFromReceiptChangeLog,
  flattenReceiptChangeLogRebindTableRows,
  formatReceiptChangeLog,
  receiptChangeLogNonRebindRaw,
} from '@/utils/receiptChangeLog'
import {
  splitTextByLinkCodes,
  type TextLinkPart,
  type TextLinkTarget,
} from '@/utils/textLinkSplit'
import { previewReceiptPdfApi, prefetchReceiptPdfApi } from '@/api/document-templates'
import { fetchInvoices } from '@/api/invoices'
import {
  fetchBookingDepositByReceiptApi,
  refundBookingDepositApi,
  type BookingDepositAccount,
  type BookingDepositMovement,
} from '@/api/receipts'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    record: ReceiptRecord | null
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
  openCustomer: [customerId: string]
  openContract: [contractId: string]
  openInvoice: [invoiceId: string]
  openReceivable: [receivableId: string]
  openCashFlows: [row: ReceiptRecord]
  bookingDepositChanged: []
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const receiptPerms = useResourcePermissions('receipts')
const printing = ref(false)
const account = ref<BookingDepositAccount | null>(null)
const accountLoading = ref(false)
/** 修改记录中出现的发票编号 → 详情（含已取消旧票） */
const changeLogInvoiceLinkMap = ref(new Map<string, TextLinkTarget>())
const refundVisible = ref(false)
const refundSubmitting = ref(false)
const refundForm = reactive({
  amount: 0 as number,
  refundDate: '' as string,
  remark: '',
})
const isBookingDeposit = computed(() => props.record?.kind === 'booking_deposit')

watch(
  () => [visible.value, props.record?.id] as const,
  ([open, id]) => {
    if (open && id) prefetchReceiptPdfApi(id)
  },
)

watch(
  () => [visible.value, props.record?.id, props.record?.kind] as const,
  async ([open, id, kind]) => {
    if (!open || !id || kind !== 'booking_deposit') {
      account.value = null
      return
    }
    accountLoading.value = true
    try {
      const { data } = await fetchBookingDepositByReceiptApi(id)
      account.value = data ?? null
    } catch {
      account.value = null
    } finally {
      accountLoading.value = false
    }
  },
)

watch(
  () => [visible.value, props.record?.id, props.record?.changeLog] as const,
  async ([open, id, changeLog]) => {
    if (!open || !id) {
      changeLogInvoiceLinkMap.value = new Map()
      return
    }
    const codes = extractInvoiceCodesFromReceiptChangeLog(changeLog)
    for (const a of props.record?.allocations || []) {
      const c = (a.invoiceCode || '').trim()
      if (c && !codes.includes(c)) codes.push(c)
    }
    const headerCode = (props.record?.invoiceCode || '').trim()
    if (headerCode && !codes.includes(headerCode)) codes.push(headerCode)
    if (!codes.length) {
      changeLogInvoiceLinkMap.value = new Map()
      return
    }
    try {
      const { data } = await fetchInvoices({
        invoiceCodes: codes,
        page: 1,
        pageSize: Math.max(20, codes.length),
      })
      const map = new Map<string, TextLinkTarget>()
      for (const inv of data?.items || []) {
        const code = (inv.invoiceCode || '').trim()
        if (code && inv.id) map.set(code, { kind: 'invoice', id: inv.id })
      }
      changeLogInvoiceLinkMap.value = map
    } catch {
      changeLogInvoiceLinkMap.value = new Map()
    }
  },
)

const direction = computed(() => (isMobile.value ? 'btt' : props.desktopDirection))
const drawerSize = computed(() => props.size || (isMobile.value ? '100%' : '600px'))

function dash(v?: string | null) {
  return v?.trim() ? v : '—'
}

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

/** 动账／修改记录中可点击的业务编号 → 详情目标 */
const detailLinkMap = computed(() => {
  const map = new Map<string, TextLinkTarget>()
  const put = (code?: string | null, link?: TextLinkTarget | null) => {
    const c = (code || '').trim()
    if (!c || !link?.id) return
    if (!map.has(c)) map.set(c, link)
  }
  const row = props.record
  if (row?.contractCode && row.contractId) {
    put(row.contractCode, { kind: 'contract', id: row.contractId })
  }
  if (row?.invoiceCode && row.invoiceId) {
    put(row.invoiceCode, { kind: 'invoice', id: row.invoiceId })
  }
  if (row?.receivableCode && row.receivableId) {
    put(row.receivableCode, { kind: 'receivable', id: row.receivableId })
  }
  for (const a of row?.allocations || []) {
    if (a.invoiceCode?.trim() && a.invoiceId) {
      put(a.invoiceCode, { kind: 'invoice', id: a.invoiceId })
    }
    if (a.receivableCode?.trim() && a.receivableId) {
      put(a.receivableCode, { kind: 'receivable', id: a.receivableId })
    }
  }
  for (const m of account.value?.movements || []) {
    if (m.invoiceCode?.trim() && m.invoiceId) {
      put(m.invoiceCode, { kind: 'invoice', id: m.invoiceId })
    }
    if (m.relatedContractCode?.trim() && m.relatedContractId) {
      put(m.relatedContractCode, { kind: 'contract', id: m.relatedContractId })
    }
  }
  for (const [code, link] of changeLogInvoiceLinkMap.value) {
    put(code, link)
  }
  return map
})

/** 备注按 ｜ / | 拆成多条，序号 + 换行；倒序（新→旧） */
const remarkLines = computed(() => {
  const text = (props.record?.remark || '').trim()
  if (!text) return [] as string[]
  return text
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse()
})

const changeLogRebindTableRows = computed(() =>
  flattenReceiptChangeLogRebindTableRows(props.record?.changeLog),
)

const changeLogLinkedLines = computed((): TextLinkPart[][] => {
  const raw = receiptChangeLogNonRebindRaw(props.record?.changeLog)
  if (!raw?.trim()) return []
  const invoiceCodeById = new Map<string, string>()
  for (const m of account.value?.movements || []) {
    const id = (m.invoiceId || '').trim()
    const code = (m.invoiceCode || '').trim()
    if (id && code) invoiceCodeById.set(id, code)
  }
  for (const a of props.record?.allocations || []) {
    const id = (a.invoiceId || '').trim()
    const code = (a.invoiceCode || '').trim()
    if (id && code) invoiceCodeById.set(id, code)
  }
  const formatted =
    formatReceiptChangeLog(raw, (key, values) => t(key, values), {
      invoiceCodeById,
    }) || ''
  return formatted
    .split(/\r?\n/)
    .map((line) => splitTextByLinkCodes(line, detailLinkMap.value))
    .filter((parts) => parts.some((p) => p.text.trim()))
})

function changeLogInvoiceLink(code?: string | null) {
  const c = (code || '').trim()
  if (!c || c === '—') return null
  return detailLinkMap.value.get(c) || null
}

function rebindActionLabel(kind: string) {
  if (kind === 'payment_cycle_deposit_rebind') {
    return t('receipt.changeLog.actionDepositRebind')
  }
  return t('receipt.changeLog.actionRebind')
}

function refundStatusLabel(status?: string | null) {
  const key = String(status || '').trim()
  if (!key || key === 'none') return ''
  const i18nKey = `receipt.refundStatus.${key}`
  return t(i18nKey) === i18nKey ? key : t(i18nKey)
}

function kindLabel(kind?: string | null) {
  const k = (kind || 'invoice').trim()
  const key = `receipt.kind.${k}`
  return t(key) === key ? k : t(key)
}

function movementTypeLabel(type: string) {
  if (type === 'apply') return t('receipt.bookingDeposit.typeApply')
  if (type === 'top_up') return t('receipt.bookingDeposit.typeTopUp')
  if (type === 'forfeit') return t('receipt.bookingDeposit.typeForfeit')
  if (type === 'transfer_out') return t('receipt.bookingDeposit.typeTransferOut')
  if (type === 'transfer_in') return t('receipt.bookingDeposit.typeTransferIn')
  return t('receipt.bookingDeposit.typeRefund')
}

/** 本收据动账：新→旧，详情序号从 1 起 */
const receiptMovements = computed(() => {
  const list = [...(account.value?.movements || [])]
  list.sort((a, b) => {
    const d = String(b.movementDate || '').localeCompare(String(a.movementDate || ''))
    if (d) return d
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  })
  return list
})

/** 默认备注与类型／对端合约重复时不再展示 */
function movementRemarkVisible(
  m: {
    remark?: string | null
    invoiceCode?: string | null
    relatedContractCode?: string | null
    type?: string
  },
) {
  const text = (m.remark || '').trim()
  if (!text) return false
  if (m.invoiceCode?.trim() && (text === '定金抵扣' || text === 'Booking deposit apply')) {
    return false
  }
  if (
    (m.type === 'transfer_out' || m.type === 'transfer_in') &&
    (m.relatedContractCode?.trim() ||
      text.startsWith('續約定金轉出') ||
      text.startsWith('續約定金遷入') ||
      /^Renewal deposit (transfer out|transfer in)/i.test(text))
  ) {
    return false
  }
  return true
}

/** 动账备注按 ｜ 拆条、序号、新→旧；行内仍可点发票号 */
function movementRemarkLines(m: BookingDepositMovement): TextLinkPart[][] {
  const text = (m.remark || '').trim()
  if (!text) return []
  return text
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse()
    .map((line) => splitTextByLinkCodes(line, detailLinkMap.value))
}

function onDetailLink(link: TextLinkTarget) {
  if (link.kind === 'invoice') emit('openInvoice', link.id)
  else if (link.kind === 'contract') emit('openContract', link.id)
  else if (link.kind === 'receivable') emit('openReceivable', link.id)
}

function onMovementTargetClick(m: BookingDepositMovement) {
  if (m.invoiceId) {
    emit('openInvoice', m.invoiceId)
    return
  }
  if (m.receivableId) emit('openReceivable', m.receivableId)
}

function todayYmd() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

async function onPrintReceipt() {
  const row = props.record
  if (!row?.id || printing.value) return
  printing.value = true
  try {
    await previewReceiptPdfApi(row.id, { autoPrint: false })
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('receipt.printReceiptFailed')
    try {
      await ElMessageBox.alert(msg, t('receipt.detailTitle'), {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      })
    } catch {
      /* dismiss */
    }
  } finally {
    printing.value = false
  }
}

/** 退还上限取合约池余额；单张收据视角下本金／动账仅本收据 */
const refundableBalance = computed(() => {
  const a = account.value
  if (!a) return 0
  const pool = Number(a.contractBalance ?? a.balance ?? 0)
  return Number.isFinite(pool) ? pool : 0
})

function openRefund() {
  const bal = refundableBalance.value
  if (bal <= 0) return
  refundForm.amount = bal
  refundForm.refundDate = todayYmd()
  refundForm.remark = ''
  refundVisible.value = true
}

async function submitRefund() {
  const contractId = props.record?.contractId?.trim()
  const receiptId = props.record?.id?.trim()
  const bal = refundableBalance.value
  const amount = Number(refundForm.amount ?? 0)
  if (!contractId) return
  if (!Number.isFinite(amount) || amount <= 0) {
    await ElMessageBox.alert(t('receipt.bookingDeposit.refundNeedAmount'), t('receipt.bookingDeposit.refundTitle'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  if (amount > bal + 0.009) {
    await ElMessageBox.alert(
      t('receipt.bookingDeposit.refundExceed', { balance: formatMoney(bal) }),
      t('receipt.bookingDeposit.refundTitle'),
      { type: 'warning', confirmButtonText: t('common.confirm') },
    )
    return
  }
  if (!refundForm.refundDate) return
  refundSubmitting.value = true
  try {
    await refundBookingDepositApi(
      {
        contractId,
        amount,
        refundDate: refundForm.refundDate,
        remark: refundForm.remark || undefined,
      },
      { silentError: true },
    )
    if (receiptId) {
      try {
        const { data } = await fetchBookingDepositByReceiptApi(receiptId)
        account.value = data ?? account.value
      } catch {
        /* keep previous */
      }
    }
    refundVisible.value = false
    emit('bookingDepositChanged')
    await ElMessageBox.alert(t('receipt.bookingDeposit.refundDone'), t('receipt.bookingDeposit.refundTitle'), {
      type: 'success',
      confirmButtonText: t('common.confirm'),
    })
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('common.failed')
    try {
      await ElMessageBox.alert(msg, t('receipt.bookingDeposit.refundTitle'), {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      })
    } catch {
      /* dismiss */
    }
  } finally {
    refundSubmitting.value = false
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
        :title="t('receipt.detailTitle')"
        :code="record?.receiptCode"
      >
        <el-button
          v-if="record"
          type="primary"
          class="lb-btn-primary drawer-header-action"
          :loading="printing"
          @mouseenter="record?.id && prefetchReceiptPdfApi(record.id)"
          @focus="record?.id && prefetchReceiptPdfApi(record.id)"
          @click="onPrintReceipt"
        >
          {{ t('receipt.printReceipt') }}
        </el-button>
      </DrawerDetailHeader>
    </template>
    <template v-if="record">
      <section class="detail-section">
        <h3>{{ t('receipt.sections.basic') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('receipt.fields.receiptCode') }}</dt>
            <dd>{{ record.receiptCode }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.fields.kind') }}</dt>
            <dd>
              <StatusBadge
                :tone="receiptKindTone(record.kind)"
                :label="kindLabel(record.kind)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('receipt.fields.paymentMethod') }}</dt>
            <dd>{{ dash(record.paymentMethod) }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.fields.customerName') }}</dt>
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
            <dt>{{ t('receipt.fields.paymentDate') }}</dt>
            <dd>{{ dash(record.paymentDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.fields.contractCode') }}</dt>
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
            <dt>{{ t('receipt.fields.invoiceCode') }}</dt>
            <dd>
              <button
                v-if="record.invoiceId && !(record.allocations && record.allocations.length > 1)"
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
            <dt>{{ t('receipt.fields.receivableCode') }}</dt>
            <dd>
              <button
                v-if="record.receivableId && !(record.allocations && record.allocations.length > 1)"
                type="button"
                class="fk-link"
                @click="emit('openReceivable', record.receivableId)"
              >
                {{ record.receivableCode || '—' }}
              </button>
              <template v-else>{{ dash(record.receivableCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('receipt.fields.amount') }}</dt>
            <dd>
              <span>{{ money(record.amount) }}</span>
              <StatusBadge
                v-if="record.refundStatus === 'full' || record.refundStatus === 'partial'"
                class="receipt-refund-badge"
                :tone="receiptRefundStatusTone(record.refundStatus)"
                :label="refundStatusLabel(record.refundStatus)"
              />
            </dd>
          </div>
        </dl>
      </section>

      <section
        v-if="record.allocations && record.allocations.length"
        class="detail-section"
      >
        <h3>{{ t('receipt.sections.allocations') }}</h3>
        <ul class="receipt-alloc-list">
          <li
            v-for="a in record.allocations"
            :key="a.id"
            class="receipt-alloc"
          >
            <div class="receipt-alloc__main">
              <button
                v-if="a.receivableId"
                type="button"
                class="fk-link"
                @click="emit('openReceivable', a.receivableId)"
              >
                {{ a.invoiceCode || a.receivableCode || '—' }}
              </button>
              <span v-else>{{ a.invoiceCode || a.receivableCode || '—' }}</span>
              <strong>{{ money(a.amount) }}</strong>
            </div>
            <div v-if="a.receivableCode && a.invoiceCode" class="receipt-alloc__meta">
              {{ a.receivableCode }}
            </div>
          </li>
        </ul>
      </section>

      <section v-if="isBookingDeposit" class="detail-section" v-loading="accountLoading">
        <div class="booking-dep-head">
          <h3>{{ t('receipt.sections.bookingDeposit') }}</h3>
          <div class="booking-dep-head__actions">
            <el-button
              v-if="receiptPerms.create && refundableBalance > 0"
              v-admin-glow="receiptPerms.codes.create"
              type="primary"
              class="lb-btn-primary"
              size="small"
              @click="openRefund"
            >
              {{ t('receipt.bookingDeposit.refundAction') }}
            </el-button>
          </div>
        </div>
        <dl v-if="account" class="detail-grid two">
          <div>
            <dt>{{ t('receipt.bookingDeposit.receiptPrincipal') }}</dt>
            <dd>{{ money(account.principal) }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.bookingDeposit.contractBalance') }}</dt>
            <dd class="booking-dep-balance">{{ money(refundableBalance) }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.bookingDeposit.applied') }}</dt>
            <dd>{{ money(account.applied) }}</dd>
          </div>
          <div>
            <dt>{{ t('receipt.bookingDeposit.refunded') }}</dt>
            <dd>{{ money(account.refunded) }}</dd>
          </div>
        </dl>
        <h4 class="booking-dep-mov-title">
          {{ t('receipt.bookingDeposit.receiptMovements') }}
        </h4>
        <div v-if="receiptMovements.length" class="booking-dep-mov-list">
          <div
            v-for="(m, mi) in receiptMovements"
            :key="m.id"
            class="booking-dep-mov"
          >
            <div class="booking-dep-mov__main">
              <span class="booking-dep-mov__type">
                {{ mi + 1 }}. {{ movementTypeLabel(m.type) }}
              </span>
              <span class="booking-dep-mov__amt">{{ formatMoney(m.amount) }}</span>
            </div>
            <div class="booking-dep-mov__meta">
              <span>{{ m.movementDate || '—' }}</span>
              <template v-if="m.type === 'transfer_out' || m.type === 'transfer_in'">
                <span>· </span>
                <button
                  v-if="m.relatedContractId"
                  type="button"
                  class="fk-link booking-dep-mov__target"
                  @click="emit('openContract', m.relatedContractId)"
                >
                  {{
                    m.type === 'transfer_out'
                      ? t('receipt.bookingDeposit.movementTransferTo', {
                          contract: m.relatedContractCode || '—',
                        })
                      : t('receipt.bookingDeposit.movementTransferFrom', {
                          contract: m.relatedContractCode || '—',
                        })
                  }}
                </button>
                <span v-else>
                  {{
                    m.type === 'transfer_out'
                      ? t('receipt.bookingDeposit.movementTransferTo', {
                          contract: m.relatedContractCode || '—',
                        })
                      : t('receipt.bookingDeposit.movementTransferFrom', {
                          contract: m.relatedContractCode || '—',
                        })
                  }}
                </span>
              </template>
              <template v-else-if="m.invoiceCode?.trim()">
                <span>· </span>
                <button
                  v-if="m.invoiceId || m.receivableId"
                  type="button"
                  class="fk-link booking-dep-mov__target"
                  @click="onMovementTargetClick(m)"
                >
                  {{ t('receipt.bookingDeposit.movementTarget', { invoice: m.invoiceCode }) }}
                </button>
                <span v-else>
                  {{ t('receipt.bookingDeposit.movementTarget', { invoice: m.invoiceCode }) }}
                </span>
              </template>
              <span v-else-if="m.offsetReceiptCode">· {{ m.offsetReceiptCode }}</span>
            </div>
            <div
              v-if="movementRemarkVisible(m)"
              class="booking-dep-mov__remarks numbered-lines"
            >
              <div
                v-for="(parts, ri) in movementRemarkLines(m)"
                :key="ri"
                class="numbered-lines__item"
              >
                <span>{{ ri + 1 }}. </span>
                <template v-for="(part, pi) in parts" :key="pi">
                  <button
                    v-if="part.link"
                    type="button"
                    class="fk-link booking-dep-mov__target"
                    @click="onDetailLink(part.link)"
                  >
                    {{ part.text }}
                  </button>
                  <span v-else>{{ part.text }}</span>
                </template>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="booking-dep-empty">
          {{ t('receipt.bookingDeposit.emptyMovements') }}
        </div>
      </section>

      <section class="detail-section">
        <h3>{{ t('receipt.sections.finance') }}</h3>
        <dl class="detail-grid two">
          <div>
            <dt>{{ t('receipt.fields.cashFlowCount') }}</dt>
            <dd>
              <CountListPill
                :count="record.cashFlowCount ?? 0"
                @click="() => {
                  if ((record?.cashFlowCount ?? 0) > 0) emit('openCashFlows', record)
                }"
              />
            </dd>
          </div>
          <div class="detail-span-2">
            <dt>{{ t('receipt.fields.attachments') }}</dt>
            <dd>
              <ReceiptAttachmentList
                :receipt-id="record.id"
                :attachments="record.attachments || []"
              />
            </dd>
          </div>
          <div class="detail-span-2">
            <dt>{{ t('receipt.fields.remark') }}</dt>
            <dd v-if="remarkLines.length" class="numbered-lines">
              <div
                v-for="(line, i) in remarkLines"
                :key="`remark-${i}`"
                class="numbered-lines__item"
              >
                {{ i + 1 }}. {{ line }}
              </div>
            </dd>
            <dd v-else>-</dd>
          </div>
          <div
            v-if="
              record.changeLog?.trim() &&
              (changeLogRebindTableRows.length || changeLogLinkedLines.length)
            "
            class="detail-span-2"
          >
            <dt>{{ t('receipt.fields.changeLog') }}</dt>
            <dd class="change-log-block">
              <div
                v-if="changeLogRebindTableRows.length"
                class="change-log-table-wrap"
              >
                <table class="change-log-table">
                  <thead>
                    <tr>
                      <th class="col-idx">#</th>
                      <th>{{ t('receipt.changeLog.colTime') }}</th>
                      <th>{{ t('receipt.changeLog.colAction') }}</th>
                      <th>{{ t('receipt.changeLog.colFromInvoice') }}</th>
                      <th>{{ t('receipt.changeLog.colToInvoice') }}</th>
                      <th>{{ t('receipt.changeLog.colAmount') }}</th>
                      <th>{{ t('receipt.changeLog.colReason') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="(row, idx) in changeLogRebindTableRows"
                      :key="row.key"
                    >
                      <td class="col-idx">{{ idx + 1 }}</td>
                      <td class="col-time">{{ row.stamp || '—' }}</td>
                      <td>{{ rebindActionLabel(row.kind) }}</td>
                      <td class="col-invoice">
                        <button
                          v-if="changeLogInvoiceLink(row.fromCode)"
                          type="button"
                          class="fk-link"
                          :title="row.fromCode"
                          @click="onDetailLink(changeLogInvoiceLink(row.fromCode)!)"
                        >
                          {{ row.fromCode }}
                        </button>
                        <span v-else :title="row.fromCode || undefined">{{
                          row.fromCode || '—'
                        }}</span>
                      </td>
                      <td class="col-invoice">
                        <button
                          v-if="changeLogInvoiceLink(row.toCode)"
                          type="button"
                          class="fk-link"
                          :title="row.toCode"
                          @click="onDetailLink(changeLogInvoiceLink(row.toCode)!)"
                        >
                          {{ row.toCode }}
                        </button>
                        <span v-else :title="row.toCode || undefined">{{
                          row.toCode || '—'
                        }}</span>
                      </td>
                      <td class="col-amt">{{ row.amount }}</td>
                      <td class="col-reason">{{ row.reason }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div
                v-if="changeLogLinkedLines.length"
                class="change-log-text"
              >
                <div
                  v-for="(line, li) in changeLogLinkedLines"
                  :key="li"
                  class="change-log-line"
                >
                  <template v-for="(part, pi) in line" :key="pi">
                    <button
                      v-if="part.link"
                      type="button"
                      class="fk-link"
                      @click="onDetailLink(part.link)"
                    >
                      {{ part.text }}
                    </button>
                    <span v-else>{{ part.text }}</span>
                  </template>
                </div>
              </div>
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

  <el-dialog
    v-model="refundVisible"
    :title="t('receipt.bookingDeposit.refundTitle')"
    width="420px"
    append-to-body
    destroy-on-close
    class="lb-dialog"
  >
    <el-form label-position="top">
      <el-form-item :label="t('receipt.bookingDeposit.refundAmount')" required>
        <el-input-number
          v-model="refundForm.amount"
          :min="0.01"
          :max="refundableBalance"
          :precision="2"
          controls-position="right"
          style="width: 100%"
        />
      </el-form-item>
      <el-form-item :label="t('receipt.bookingDeposit.refundDate')" required>
        <el-date-picker
          v-model="refundForm.refundDate"
          type="date"
          value-format="YYYY-MM-DD"
          style="width: 100%"
        />
      </el-form-item>
      <el-form-item :label="t('receipt.fields.remark')">
        <el-input v-model="refundForm.remark" type="textarea" :rows="2" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="refundSubmitting" @click="refundVisible = false">
        {{ t('common.cancel') }}
      </el-button>
      <el-button
        type="primary"
        class="lb-btn-primary"
        :loading="refundSubmitting"
        @click="submitRefund"
      >
        {{ t('common.submit') }}
      </el-button>
    </template>
  </el-dialog>

</template>

<style scoped>
.receipt-refund-badge {
  margin-left: 8px;
  vertical-align: middle;
}

.receipt-alloc-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.receipt-alloc {
  padding: 8px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.receipt-alloc__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.receipt-alloc__main strong {
  font-variant-numeric: tabular-nums;
  color: var(--lb-brand, #0f4a32);
}

.receipt-alloc__meta {
  margin-top: 4px;
  font-size: 12px;
  color: var(--lb-muted, #666);
}

.booking-dep-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.booking-dep-head h3 {
  margin: 0;
}

.booking-dep-head__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.booking-dep-balance {
  font-weight: 700;
  color: var(--lb-brand, #0f4a32);
}

.booking-dep-mov-title {
  margin: 14px 0 8px;
  font-size: 0.92rem;
  font-weight: 650;
  color: #2a3a32;
}

.booking-dep-mov-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.booking-dep-mov {
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.booking-dep-mov__main {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-weight: 650;
  font-size: 0.95rem;
}

.booking-dep-mov__type {
  color: #1a2a22;
}

.booking-dep-mov__amt {
  font-variant-numeric: tabular-nums;
  color: var(--lb-brand, #0f4a32);
}

.booking-dep-mov__meta {
  margin-top: 6px;
  font-size: 0.9rem;
  line-height: 1.45;
  color: #3a4a42;
}

.booking-dep-mov__remarks {
  margin-top: 6px;
  font-size: 0.88rem;
  color: #3a4a42;
}

.booking-dep-mov__target {
  font-size: inherit;
  vertical-align: baseline;
}

.booking-dep-empty {
  padding: 12px;
  text-align: center;
  color: var(--lb-muted, #666);
  font-size: 0.84rem;
}

.change-log-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.change-log-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}

.change-log-table {
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
  table-layout: auto;
}

.change-log-table th,
.change-log-table td {
  border-bottom: 1px solid var(--el-border-color-lighter);
  padding: 8px 10px;
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}

.change-log-table th {
  background: var(--el-fill-color-light);
  font-weight: 650;
  color: var(--lb-muted, #666);
}

.change-log-table tbody tr:last-child td {
  border-bottom: none;
}

.change-log-table .col-idx {
  width: 40px;
  text-align: center;
}

.change-log-table .col-time {
  font-variant-numeric: tabular-nums;
}

.change-log-table .col-invoice {
  /* 贴合编号宽度，多余空间交给原因列 */
  width: 1%;
  white-space: nowrap;
}

/* 覆盖全局 .fk-link 的 ellipsis，保证编号完整显示 */
.change-log-table .fk-link {
  max-width: none;
  overflow: visible;
  text-overflow: clip;
  white-space: nowrap;
}

.change-log-table .col-amt {
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.change-log-table .col-reason {
  white-space: normal;
  min-width: 200px;
  max-width: 320px;
  word-break: break-word;
}

.change-log-text {
  word-break: break-word;
}

.change-log-line + .change-log-line {
  margin-top: 4px;
}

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
</style>
