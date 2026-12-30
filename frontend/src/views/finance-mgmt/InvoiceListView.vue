<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Plus,
  Search,
  Download,
  Upload,
  Delete,
  Rank,
  ChatDotRound,
  ArrowDown,
  Bell,
  WarningFilled,
  Tickets,
  Loading,
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import * as XLSX from 'xlsx'
import {
  cancelInvoiceApi,
  createInvoiceApi,
  deleteInvoiceApi,
  batchDeleteInvoicesApi,
  batchUpdateInvoicesApi,
  fetchInvoice,
  fetchInvoices,
  fetchInvoiceSourceCounts,
  importInvoicesApi,
  previewInvoiceCodeApi,
  sendInvoiceWhatsappApi,
  sendInvoiceEmailApi,
  updateInvoiceApi,
} from '@/api/invoices'
import { mapPool } from '@/utils/asyncPool'
import type {
  InvoiceBatchUpdatePayload,
  InvoiceWritePayload,
  InvoiceListQuery,
  InvoiceSourceCounts,
} from '@/api/invoices'
import { fetchContracts } from '@/api/contracts'
import { fetchCustomer, fetchCustomers } from '@/api/customers'
import { fetchRooms } from '@/api/rooms'
import { fetchRoomConfigs } from '@/api/room-configs'
import { fetchUsers } from '@/api/users'
import { fetchBillingDefaultsApi } from '@/api/system-settings'
import type { InvoiceRecord, InvoiceServiceDetailRecord } from '@/types/invoice'
import type { RoomConfigOption } from '@/types/room-config'
import { useBuildingScopeStore } from '@/stores/buildingScope'
import {
  CONTRACT_INVOICE_TYPES,
  DEFAULT_CONTRACT_INVOICE_TYPE,
  INVOICE_STATUSES,
  INVOICE_TYPE_I18N_KEY,
  SHORT_TERM_INVOICE_TYPE,
  isSystemGeneratedInvoice,
  normalizeContractInvoiceType,
} from '@/types/invoice'
import type { ContractRecord } from '@/types/contract'
import type { CustomerRecord, OccupantContactFields } from '@/types/customer'
import {
  formatWhatsappPhoneDisplay,
  normalizeWhatsappPhone,
} from '@/utils/whatsappPhone'
import type { RoomRecord } from '@/types/room'
import type { UserRecord } from '@/types/user'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useServerPagedList } from '@/composables/useServerPagedList'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import InvoiceDetailDrawer from '@/components/InvoiceDetailDrawer.vue'
import InvoiceRefundDialog from '@/components/InvoiceRefundDialog.vue'
import CountListPill from '@/components/CountListPill.vue'
import RelatedReceivablesDrawer from '@/components/RelatedReceivablesDrawer.vue'
import RelatedReceiptsDrawer from '@/components/RelatedReceiptsDrawer.vue'
import RelatedServiceDetailsDrawer from '@/components/RelatedServiceDetailsDrawer.vue'
import type { ReceivableRecord } from '@/types/receivable'
import type { ReceiptRecord } from '@/types/receipt'
import type { InvoiceServiceDetailListRecord } from '@/types/invoice-service-detail'
import CashFlowDetailDrawer from '@/components/CashFlowDetailDrawer.vue'
import RelatedCashFlowsDrawer from '@/components/RelatedCashFlowsDrawer.vue'
import RelatedEntityDrawers from '@/components/RelatedEntityDrawers.vue'
import type { CashFlowRecord } from '@/types/cash-flow'
import { fetchCashFlow } from '@/api/cash-flows'
import SelectWithViewAction from '@/components/SelectWithViewAction.vue'
import CustomerCreateDialog from '@/components/CustomerCreateDialog.vue'
import RoomCreateDialog from '@/components/RoomCreateDialog.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import ExportIcon from '@/components/icons/ExportIcon.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import ImportProgressDialog from '@/components/ImportProgressDialog.vue'
import BatchProgressDialog from '@/components/BatchProgressDialog.vue'
import type { BatchFailureItem } from '@/components/BatchProgressDialog.vue'
import {
  collectionStatusTone,
  invoiceBillingKindTone,
  invoiceStatusTone,
} from '@/constants/statusBadges'
import { useUserStore } from '@/stores/user'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useImportProgress } from '@/composables/useImportProgress'
import { addDaysYmd } from '@/utils/contractPeriodDuration'
import { formatDateTime, formatMoney } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'
import { formatInvoiceRemarkInline } from '@/utils/invoiceRemark'
import { formatAutoRemarkMultiline } from '@/utils/autoRemark'
import { EMPTY_FILTER_VALUE, packFilterValues } from '@/utils/columnFilter'
import ActionDetailButton from '@/components/ActionDetailButton.vue'
import { ACTION_COL_ICON, measureActionColWidth } from '@/composables/useActionColWidth'
import { useTableColWidth } from '@/composables/useTableColWidth'
import {
  invoiceIoTemplateExampleRow,
  invoiceToIoRow,
  rowToInvoiceIoPayload,
} from '@/utils/invoiceExport'
import type { InvoiceImportPayload } from '@/utils/invoiceExport'
import { chunkArray, IMPORT_BATCH_SIZE } from '@/utils/chunk'
import { importCatchReason } from '@/utils/importError'
import { exportFileSuffix, exportScopeFromCommand } from '@/utils/exportScope'
import { useTableSelection, runServerBatchDelete, mapBatchDeleteFailures } from '@/composables/useTableSelection'
import { useBatchProgress } from '@/composables/useBatchProgress'
import { OVERLAY_ABOVE_FEATURE_MENU_Z } from '@/composables/useOverlayStackZ'
import {
  previewInvoicePdfApi,
  prefetchInvoicePdfApi,
  previewInvoiceDraftPdfApi,
  invalidateInvoicePdfCache,
} from '@/api/document-templates'
import type { InvoicePreviewDraft } from '@/api/document-templates'

type FeeFormRow = {
  uid: string
  id?: string
  description: string
  quantity: number
  unitAmount: number
  remark: string
  sortOrder: number
}

const { t, locale } = useI18n()
const userStore = useUserStore()
const buildingScope = useBuildingScopeStore()
const isMobile = useIsMobile()
const perms = useResourcePermissions('invoices')
const refundPerms = useResourcePermissions('refundOrders')
const customerPerms = useResourcePermissions('customers')
const roomPerms = useResourcePermissions('rooms')
const SELECT_PAGE_SIZE = 20
const SHORT_ROOM_PAGE_SIZE = 20
const {
  colW,
  textColW,
  codeColW,
  statusColW,
  plainLabelsColW,
  datetimeColWidth,
  auditUserColWidth,
  dateColW,
  tableLayoutKey,
} = useTableColWidth()

const invoiceActionColWidth = computed(() => {
  void locale.value
  // 按实际主列按钮测宽（与合约表同一套 CELL_PAD_RIGHT），勿再 Math.max 无关文案
  const labels = [ACTION_COL_ICON, t('invoice.printInvoice')]
  if (perms.update) labels.push(t('common.edit'))
  if (perms.send) labels.push(t('invoice.resendInvoice'))
  if (refundPerms.create) labels.push(t('invoice.refund'))
  if (perms.update) labels.push(t('invoice.cancel'))
  if (perms.delete) labels.push(t('common.delete'))
  return measureActionColWidth(labels)
})

const refundDialogVisible = ref(false)
const refundTarget = ref<InvoiceRecord | null>(null)
const cancellingInvoiceId = ref<string | null>(null)

function invoiceRefundableNet(row: InvoiceRecord | null | undefined) {
  const n = Number(row?.refundableNet)
  return Number.isFinite(n) ? Math.round(Math.max(0, n) * 100) / 100 : 0
}

function canRefundInvoice(row: InvoiceRecord) {
  return row.status !== '已取消' && invoiceRefundableNet(row) > 0.009
}

function canCancelInvoice(row: InvoiceRecord) {
  return row.status !== '已取消'
}

function openRefund(row: InvoiceRecord, opts?: { force?: boolean }) {
  if (!refundPerms.create) return
  if (!opts?.force && !canRefundInvoice(row)) return
  refundTarget.value = row
  refundDialogVisible.value = true
}

async function onCancelInvoice(row: InvoiceRecord) {
  if (!perms.update || !canCancelInvoice(row) || cancellingInvoiceId.value) return
  let reason = ''
  try {
    const res = await ElMessageBox.prompt(
      t('invoice.cancelConfirm', { code: row.invoiceCode || row.id }),
      t('common.tip'),
      {
        type: 'warning',
        inputType: 'textarea',
        inputPlaceholder: t('invoice.cancelReasonPlaceholder'),
        inputValidator: (v) => {
          if (!String(v || '').trim()) return t('invoice.cancelReasonRequired')
          return true
        },
        // 全局 warning 默认确认钮文案是「删除」；取消发票须覆盖
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        confirmButtonClass: 'lb-message-box__confirm',
        distinguishCancelAndClose: true,
      },
    )
    reason = String(res?.value || '').trim()
  } catch {
    return
  }
  if (!reason) {
    await ElMessageBox.alert(t('invoice.cancelReasonRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  cancellingInvoiceId.value = row.id
  try {
    await cancelInvoiceApi(row.id, { reason })
    await ElMessageBox.alert(t('invoice.cancelled'), t('common.tip'), { type: 'success' })
    await reloadListAndCounts()
  } catch (e) {
    const msg = extractApiErrorMessage(e, t('invoice.cancelFailed'))
    const needRefund = /挂账|退款|refundable|refund/i.test(msg)
    if (needRefund && refundPerms.create) {
      try {
        await ElMessageBox.confirm(msg, t('common.tip'), {
          type: 'warning',
          confirmButtonText: t('invoice.goRefund'),
          cancelButtonText: t('common.close'),
          distinguishCancelAndClose: true,
        })
        openRefund(row, { force: true })
      } catch {
        /* closed */
      }
    } else {
      await ElMessageBox.alert(msg, t('common.tip'), { type: 'error' })
    }
  } finally {
    cancellingInvoiceId.value = null
  }
}

const printingInvoiceId = ref<string | null>(null)
const sendingWhatsappId = ref<string | null>(null)
const previewingDraft = ref(false)

function invoiceApiErrorMessage(e: unknown, fallback: string) {
  return extractApiErrorMessage(e, fallback)
}

const WA_TEST_CAT_MONTHLY = 'monthly_invoice'
const WA_TEST_CAT_REMINDER = 'payment_reminder'
const WA_TEST_CAT_LATE_FEE = 'overdue_handling_fee'

type WhatsappTestCategory =
  | typeof WA_TEST_CAT_MONTHLY
  | typeof WA_TEST_CAT_REMINDER
  | typeof WA_TEST_CAT_LATE_FEE

function whatsappTestSceneLabel(categoryCode: WhatsappTestCategory) {
  if (categoryCode === WA_TEST_CAT_REMINDER) return t('invoice.whatsappTestReminder')
  if (categoryCode === WA_TEST_CAT_LATE_FEE) return t('invoice.whatsappTestLateFee')
  return t('invoice.whatsappTestMonthly')
}

type InvoiceSendChannel = 'whatsapp' | 'email'
type InvoiceSendChannelResult = {
  channel: InvoiceSendChannel
  ok: boolean
  detail: string
}

const INVOICE_BATCH_SEND_CONCURRENCY = 3
const sendChannelDialogVisible = ref(false)
const sendChannelMode = ref<'single' | 'batch'>('single')
const sendChannelPhase = ref<'pick' | 'sending' | 'result'>('pick')
const sendChannelTarget = ref<InvoiceRecord | null>(null)
const sendChannelSelected = ref<InvoiceSendChannel[]>([])
const sendChannelResults = ref<InvoiceSendChannelResult[]>([])
const sendChannelBusy = ref(false)
const lastBatchSendChannels = ref<InvoiceSendChannel[]>([])
const batchSendSkippedHint = ref('')
const sendChannelDestLoading = ref(false)
const sendChannelWaTo = ref('')
const sendChannelEmailTo = ref('')
const sendChannelBatchWaTos = ref<string[]>([])
const sendChannelBatchEmailTos = ref<string[]>([])
const sendChannelCustomerCache = new Map<
  string,
  OccupantContactFields | null
>()

const sendChannelDialogTitle = computed(() => {
  if (sendChannelPhase.value === 'result') return t('receipt.sendResultTitle')
  if (sendChannelPhase.value === 'sending') return t('receipt.sendSendingTitle')
  return sendChannelMode.value === 'batch' ? t('invoice.batchSend') : t('invoice.resendInvoice')
})

const sendChannelResultTone = computed(() => {
  const list = sendChannelResults.value
  if (!list.length) return 'info' as const
  const ok = list.filter((r) => r.ok).length
  const fail = list.length - ok
  if (fail === 0) return 'success' as const
  if (ok === 0) return 'error' as const
  return 'warning' as const
})

function plausibleInvoiceSendEmail(raw?: string | null) {
  const email = String(raw || '').trim()
  if (!email || !email.includes('@') || email.length < 5) return ''
  return email
}

function resolveInvoiceSendWhatsapp(
  invoiceWhatsapp: string | null | undefined,
  occupant?: OccupantContactFields | null,
) {
  for (const raw of [
    occupant?.whatsapp,
    invoiceWhatsapp,
    occupant?.mobilePhone,
    occupant?.contactPhone,
  ]) {
    const p = normalizeWhatsappPhone(raw)
    if (p.startsWith('+') && p.length >= 8) return p
  }
  return ''
}

async function loadInvoiceSendOccupant(customerId: string) {
  const id = customerId.trim()
  if (!id) return null
  if (sendChannelCustomerCache.has(id)) return sendChannelCustomerCache.get(id) || null
  try {
    const { data } = await fetchCustomer(id, { silentError: true })
    const occupant = data?.primaryOccupant || null
    sendChannelCustomerCache.set(id, occupant)
    return occupant
  } catch {
    sendChannelCustomerCache.set(id, null)
    return null
  }
}

async function resolveInvoiceSendDestinations(row: InvoiceRecord) {
  if (row.sendWhatsappTo != null || row.sendEmailTo != null) {
    return {
      whatsapp: String(row.sendWhatsappTo || '').trim(),
      email: String(row.sendEmailTo || '').trim(),
    }
  }
  const occupant = await loadInvoiceSendOccupant(row.customerId || '')
  return {
    whatsapp: resolveInvoiceSendWhatsapp(row.whatsappNumber, occupant),
    email: plausibleInvoiceSendEmail(occupant?.email),
  }
}

function uniqueSendDestinations(values: string[]) {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))]
}

const sendChannelWhatsappDestText = computed(() => {
  if (sendChannelDestLoading.value) return t('invoice.sendChannelDestLoading')
  if (sendChannelMode.value === 'batch') {
    const list = sendChannelBatchWaTos.value.map((v) => formatWhatsappPhoneDisplay(v) || v)
    if (!list.length) return t('invoice.sendChannelDestMissingWa')
    return list.join('、')
  }
  const raw = sendChannelWaTo.value
  if (!raw) return t('invoice.sendChannelDestMissingWa')
  return formatWhatsappPhoneDisplay(raw) || raw
})

const sendChannelEmailDestText = computed(() => {
  if (sendChannelDestLoading.value) return t('invoice.sendChannelDestLoading')
  if (sendChannelMode.value === 'batch') {
    const list = sendChannelBatchEmailTos.value
    if (!list.length) return t('invoice.sendChannelDestMissingEmail')
    return list.join('、')
  }
  return sendChannelEmailTo.value || t('invoice.sendChannelDestMissingEmail')
})

async function loadInvoiceSendChannelDestinations() {
  sendChannelDestLoading.value = true
  sendChannelWaTo.value = ''
  sendChannelEmailTo.value = ''
  sendChannelBatchWaTos.value = []
  sendChannelBatchEmailTos.value = []
  try {
    if (sendChannelMode.value === 'single') {
      const row = sendChannelTarget.value
      if (!row) return
      const dest = await resolveInvoiceSendDestinations(row)
      sendChannelWaTo.value = dest.whatsapp
      sendChannelEmailTo.value = dest.email
      return
    }
    const rows = selectedRows.value.filter((r) => r.status !== '已取消' && !!r.id)
    const dests = await mapPool(rows, INVOICE_BATCH_SEND_CONCURRENCY, (row) =>
      resolveInvoiceSendDestinations(row),
    )
    sendChannelBatchWaTos.value = uniqueSendDestinations(dests.map((d) => d.whatsapp))
    sendChannelBatchEmailTos.value = uniqueSendDestinations(dests.map((d) => d.email))
  } finally {
    sendChannelDestLoading.value = false
  }
}

function openInvoiceSendChannelDialog(
  mode: 'single' | 'batch',
  row?: InvoiceRecord | null,
  skippedHint = '',
) {
  sendChannelMode.value = mode
  sendChannelTarget.value = row || null
  sendChannelSelected.value = []
  sendChannelPhase.value = 'pick'
  sendChannelResults.value = []
  sendChannelBusy.value = false
  batchSendSkippedHint.value = skippedHint
  sendChannelDialogVisible.value = true
  void loadInvoiceSendChannelDestinations()
}

function closeInvoiceSendChannelDialog() {
  if (sendChannelBusy.value) return
  sendChannelDialogVisible.value = false
}

function onInvoiceSendChannelDialogClosed() {
  sendChannelTarget.value = null
  sendChannelPhase.value = 'pick'
  sendChannelResults.value = []
  sendChannelBusy.value = false
  batchSendSkippedHint.value = ''
  sendChannelDestLoading.value = false
  sendChannelWaTo.value = ''
  sendChannelEmailTo.value = ''
  sendChannelBatchWaTos.value = []
  sendChannelBatchEmailTos.value = []
  sendChannelCustomerCache.clear()
}

async function sendInvoiceViaChannels(
  id: string,
  channels: InvoiceSendChannel[],
): Promise<{ results: InvoiceSendChannelResult[]; anyOk: boolean }> {
  const tasks: Array<Promise<InvoiceSendChannelResult>> = []
  if (channels.includes('whatsapp')) {
    tasks.push(
      (async () => {
        try {
          const { data } = await sendInvoiceWhatsappApi(id)
          return {
            channel: 'whatsapp' as const,
            ok: true,
            detail: t('invoice.sendChannelWa', { to: data.to || '—' }),
          }
        } catch (e) {
          return {
            channel: 'whatsapp' as const,
            ok: false,
            detail: t('invoice.sendChannelWaFail', {
              msg: invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed')),
            }),
          }
        }
      })(),
    )
  }
  if (channels.includes('email')) {
    tasks.push(
      (async () => {
        try {
          const { data } = await sendInvoiceEmailApi(id)
          return {
            channel: 'email' as const,
            ok: true,
            detail: t('invoice.sendChannelEmailOk', { to: data.to || '—' }),
          }
        } catch (e) {
          return {
            channel: 'email' as const,
            ok: false,
            detail: t('invoice.sendChannelEmailFail', {
              msg: invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed')),
            }),
          }
        }
      })(),
    )
  }
  const results = await Promise.all(tasks)
  return { results, anyOk: results.some((r) => r.ok) }
}

async function onResendInvoice(row: InvoiceRecord) {
  if (!perms.send || !row?.id || sendingWhatsappId.value || batchSending.value || sendChannelBusy.value)
    return
  if (row.status === '已取消') {
    await ElMessageBox.alert(t('invoice.resendInvoiceCancelledBlocked'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  openInvoiceSendChannelDialog('single', row)
}

async function confirmInvoiceSendChannelDialog() {
  if (sendChannelPhase.value === 'result') {
    closeInvoiceSendChannelDialog()
    return
  }
  const channels = [...sendChannelSelected.value]
  if (!channels.length) {
    await ElMessageBox.alert(t('receipt.sendChannelRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  if (sendChannelMode.value === 'batch') {
    sendChannelDialogVisible.value = false
    await runInvoiceBatchSendWithChannels(channels)
    return
  }
  const row = sendChannelTarget.value
  if (!row?.id) return
  sendChannelBusy.value = true
  sendChannelPhase.value = 'sending'
  sendingWhatsappId.value = row.id
  try {
    const { results } = await sendInvoiceViaChannels(row.id, channels)
    sendChannelResults.value = results
    sendChannelPhase.value = 'result'
  } finally {
    sendingWhatsappId.value = null
    sendChannelBusy.value = false
  }
}

/** 页头测发：勾选恰好一张发票，再选「最后缴费日／逾期／周期」模板 */
async function onWhatsappTestCommand(command: string) {
  if (!perms.whatsappTest || sendingWhatsappId.value) return
  const categoryCode = command as WhatsappTestCategory
  if (
    categoryCode !== WA_TEST_CAT_MONTHLY &&
    categoryCode !== WA_TEST_CAT_REMINDER &&
    categoryCode !== WA_TEST_CAT_LATE_FEE
  ) {
    return
  }
  if (selectedRows.value.length !== 1) {
    await ElMessageBox.alert(t('invoice.whatsappTestNeedOne'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const row = selectedRows.value[0]
  if (!row?.id) {
    await ElMessageBox.alert(t('invoice.whatsappTestNeedOne'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (row.status === '已取消') {
    await ElMessageBox.alert(t('invoice.resendInvoiceCancelledBlocked'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const scene = whatsappTestSceneLabel(categoryCode)
  try {
    await ElMessageBox.confirm(
      t('invoice.whatsappTestConfirm', {
        scene,
        code: row.invoiceCode || row.id,
        customer: row.customerName || '—',
      }),
      t('common.tip'),
      {
        type: 'info',
        confirmButtonText: t('invoice.whatsappTestSend'),
        cancelButtonText: t('common.cancel'),
      },
    )
  } catch {
    return
  }
  sendingWhatsappId.value = row.id
  try {
    const { data } = await sendInvoiceWhatsappApi(row.id, { categoryCode })
    await ElMessageBox.alert(
      t('invoice.whatsappTestSuccess', {
        to: data.to || '—',
        scene: whatsappTestSceneLabel((data.categoryCode as WhatsappTestCategory) || categoryCode),
      }),
      t('common.tip'),
      { type: 'success', confirmButtonText: t('common.confirm') },
    )
  } catch (e) {
    await ElMessageBox.alert(
      invoiceApiErrorMessage(e, t('invoice.whatsappTestFailed')),
      t('common.tip'),
      { type: 'error', confirmButtonText: t('common.confirm') },
    )
  } finally {
    sendingWhatsappId.value = null
  }
}

async function onPrintInvoice(row: InvoiceRecord) {
  if (!row?.id || printingInvoiceId.value) return
  printingInvoiceId.value = row.id
  try {
    await previewInvoicePdfApi(row.id, { autoPrint: false })
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('invoice.printInvoiceFailed')
    ElMessage.error(msg)
  } finally {
    printingInvoiceId.value = null
  }
}

const keyword = ref('')
const formVisible = ref(false)
const editing = ref<InvoiceRecord | null>(null)
const cancelledEditLocked = computed(() => (editing.value?.status || '').trim() === '已取消')
/** 新增／编辑弹窗：合约下拉（懒加载，随大厦权限／顶栏范围） */
const contractSelectOptions = ref<ContractRecord[]>([])
const contractSelectLoading = ref(false)
const contractSelectLoadingMore = ref(false)
const contractSelectPage = ref(1)
const contractSelectHasMore = ref(true)
const contractSelectKeyword = ref('')
let contractSelectScrollEl: HTMLElement | null = null
let contractSelectScrollHandler: ((e: Event) => void) | null = null
const users = ref<UserRecord[]>([])

const drawerVisible = ref(false)
const relatedReceivablesDrawer = ref(false)
const relatedReceiptsDrawer = ref(false)
const relatedServiceDetailsDrawer = ref(false)
const relatedCashFlowsVisible = ref(false)
const relatedListInvoice = ref<InvoiceRecord | null>(null)
const cashFlowDrawer = ref(false)
const cashFlowRecord = ref<CashFlowRecord | null>(null)
const current = ref<InvoiceRecord | null>(null)
const detailDirection = ref<'ltr' | 'rtl'>('rtl')
const relationDrawers = ref<InstanceType<typeof RelatedEntityDrawers> | null>(null)

const {
  filters,
  setFilter,
  setSort,
  setDateRange,
  dateRangeOf,
  dateRanges,
  sortOrderOf,
  activeConditionCount,
  clearAll,
  sortKey,
  sortOrder,
  uniqueOptions,
} = useTableSortFilter<InvoiceRecord>()

/** 页头快捷筛选：null=全部；按金可与合约发票叠加 */
const sourceFilter = ref<'contract' | 'short_term' | null>(null)
const depositFilter = ref(false)
const sourceCounts = ref<InvoiceSourceCounts>({
  all: 0,
  contract: 0,
  short_term: 0,
  deposit: 0,
})

const sourceFilterChips = computed(() => [
  {
    key: null as 'contract' | 'short_term' | null,
    label: t('invoice.sourceFilterAll'),
    count: sourceCounts.value.all,
  },
  {
    key: 'contract' as const,
    label: t('invoice.sourceFilterContract'),
    count: sourceCounts.value.contract,
  },
  {
    key: 'short_term' as const,
    label: t('invoice.sourceFilterShortTerm'),
    count: sourceCounts.value.short_term,
  },
])

async function loadSourceCounts() {
  try {
    const { data } = await fetchInvoiceSourceCounts()
    sourceCounts.value = {
      all: data.all ?? 0,
      contract: data.contract ?? 0,
      short_term: data.short_term ?? 0,
      deposit: data.deposit ?? 0,
    }
  } catch {
    /* interceptor */
  }
}

const {
  loading,
  exporting,
  list,
  total,
  page,
  pageSize,
  pageSizes,
  rowIndex,
  resetPage,
  loadList,
  fetchExportRows,
  onClearFilters,
} = useServerPagedList<InvoiceRecord, InvoiceListQuery>({
  keyword,
  sortFilter: { filters, dateRanges, dateRangeOf, sortKey, sortOrder, clearAll },
  buildQuery: ({ keyword: kw, sortBy, sortDir, page: p, pageSize: ps, range, filters: f }) => {
    const created = range('createdAt')
    const invoice = range('invoiceDate')
    const due = range('paymentDueDate')
    const depositOnly =
      sourceFilter.value === 'contract' && depositFilter.value ? true : undefined
    return {
      keyword: kw,
      invoiceCodes: packFilterValues(f.invoiceCode),
      contractCodes: packFilterValues(f.contractCode),
      customerNames: packFilterValues(f.customerName),
      buildingNames: buildingScope.selectedId ? undefined : packFilterValues(f.buildingName),
      roomNames: packFilterValues(f.roomName),
      invoiceTypes: packFilterValues(f.invoiceType),
      amounts: packFilterValues(f.amount),
      status: packFilterValues(f.status)?.join(','),
      collectionStatuses: packFilterValues(f.collectionStatus),
      salesManagers: packFilterValues(f.salesManager),
      sources: packFilterValues(f.source),
      billingKind: packFilterValues(f.billingKind)?.join(','),
      createdBys: packFilterValues(f.createdBy),
      source: sourceFilter.value || undefined,
      depositOnly,
      sortBy,
      sortDir,
      invoiceDateFrom: invoice.from,
      invoiceDateTo: invoice.to,
      invoiceDateEmpty: (f.invoiceDate || []).includes(EMPTY_FILTER_VALUE) || undefined,
      paymentDueDateFrom: due.from,
      paymentDueDateTo: due.to,
      paymentDueDateEmpty: (f.paymentDueDate || []).includes(EMPTY_FILTER_VALUE) || undefined,
      createdAtFrom: created.from,
      createdAtTo: created.to,
      createdAtEmpty: (f.createdAt || []).includes(EMPTY_FILTER_VALUE) || undefined,
      page: p,
      pageSize: ps,
    }
  },
  fetchPage: fetchInvoices,
})

function setSourceFilter(key: 'contract' | 'short_term' | null) {
  if (sourceFilter.value === key) return
  sourceFilter.value = key
  if (key !== 'contract') depositFilter.value = false
  resetPage()
  void loadList()
}

function toggleDepositFilter() {
  if (sourceFilter.value !== 'contract') return
  depositFilter.value = !depositFilter.value
  resetPage()
  void loadList()
}

async function reloadListAndCounts() {
  await Promise.all([loadList(), loadSourceCounts()])
}

const invoiceConditionCount = computed(
  () => activeConditionCount.value + (depositFilter.value ? 1 : 0),
)

function onClearInvoiceFilters() {
  depositFilter.value = false
  onClearFilters()
}

const codeLayoutKey = computed(() =>
  [
    codeColW(t('invoice.fields.invoiceCode'), {
      interactive: true,
      samples: list.value.map((r) => r.invoiceCode),
    }),
    codeColW(t('invoice.fields.contractCode'), {
      interactive: true,
      samples: list.value.map((r) => r.contractCode),
    }),
  ].join('-'),
)

const {
  tableRef,
  selectedCount,
  selectedIds,
  selectedRows,
  onSelectionChange,
  clearSelection,
  selectRows,
} = useTableSelection<InvoiceRecord>()
const batchDeleting = ref(false)
const batchEditVisible = ref(false)
const batchEditing = ref(false)
const batchEditEnable = reactive({
  invoiceType: false,
  description: false,
  amount: false,
  status: false,
  invoiceDate: false,
  paymentDueDate: false,
  salesManagerId: false,
  remark: false,
})
const batchEditForm = reactive({
  invoiceType: DEFAULT_CONTRACT_INVOICE_TYPE as string,
  description: '',
  amount: 0,
  status: '已開票' as string,
  invoiceDate: '' as string,
  paymentDueDate: '' as string,
  salesManagerId: '' as string,
  remark: '',
})
const batchSending = ref(false)
const batchUiKey = ref('common.batchDeleteUi')
const batchFailures = ref<BatchFailureItem[]>([])
const batchResendingId = ref('')
const batchResendingAll = ref(false)
const selectAllLoading = ref(false)
const {
  state: batchState,
  percentage: batchPercentage,
  begin: beginBatch,
  setProgress: setBatchProgress,
  finish: finishBatch,
  close: closeBatch,
} = useBatchProgress()

function syncBatchResultTone() {
  const ok = batchState.ok
  const fail = batchState.fail
  batchState.resultTone = fail === 0 ? 'success' : ok === 0 ? 'error' : 'warning'
}

function onCloseBatch() {
  if (batchResendingAll.value || batchResendingId.value) return
  closeBatch()
  batchFailures.value = []
  batchResendingId.value = ''
  batchResendingAll.value = false
}

watch([keyword, filters, sortKey, sortOrder, dateRanges], () => {
  clearSelection()
})

async function onSelectAll() {
  if (selectAllLoading.value || total.value === 0) return
  selectAllLoading.value = true
  try {
    const rows = await fetchExportRows('filtered')
    await selectRows(rows)
  } finally {
    selectAllLoading.value = false
  }
}

async function onBatchDelete() {
  if (!perms.batchDelete || !selectedIds.value.length || batchSending.value) return
  try {
    await ElMessageBox.confirm(
      t('common.batchDeleteConfirm', { n: selectedIds.value.length }),
      t('common.deleteTitle'),
      { type: 'warning' },
    )
  } catch {
    return
  }
  const ids = [...selectedIds.value]
  const deleteRows = [...selectedRows.value]
  batchUiKey.value = 'common.batchDeleteUi'
  batchFailures.value = []
  batchDeleting.value = true
  beginBatch(ids.length)
  try {
    const { ok, fail, failures } = await runServerBatchDelete(
      ids,
      (chunk) => batchDeleteInvoicesApi(chunk),
      setBatchProgress,
    )
    batchFailures.value = mapBatchDeleteFailures(
      failures,
      deleteRows,
      t('common.batchDeleteFailed'),
    )
    finishBatch(ok, fail)
    clearSelection()
    await reloadListAndCounts()
  } catch {
    batchFailures.value = mapBatchDeleteFailures(
      ids.map((id) => ({ id, message: t('common.batchDeleteFailed') })),
      deleteRows,
      t('common.batchDeleteFailed'),
    )
    finishBatch(0, ids.length)
  } finally {
    batchDeleting.value = false
  }
}

function resetBatchEditForm() {
  batchEditEnable.invoiceType = false
  batchEditEnable.description = false
  batchEditEnable.amount = false
  batchEditEnable.status = false
  batchEditEnable.invoiceDate = false
  batchEditEnable.paymentDueDate = false
  batchEditEnable.salesManagerId = false
  batchEditEnable.remark = false
  batchEditForm.invoiceType = DEFAULT_CONTRACT_INVOICE_TYPE
  batchEditForm.description = ''
  batchEditForm.amount = 0
  batchEditForm.status = '已開票'
  batchEditForm.invoiceDate = ''
  batchEditForm.paymentDueDate = ''
  batchEditForm.salesManagerId = ''
  batchEditForm.remark = ''
}

function openBatchEdit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  resetBatchEditForm()
  batchEditVisible.value = true
}

function buildBatchUpdatePayload(ids: string[]): InvoiceBatchUpdatePayload {
  const payload: InvoiceBatchUpdatePayload = { ids }
  if (batchEditEnable.invoiceType) payload.invoiceType = batchEditForm.invoiceType
  if (batchEditEnable.description) payload.description = batchEditForm.description
  if (batchEditEnable.amount) payload.amount = batchEditForm.amount
  if (batchEditEnable.status) payload.status = batchEditForm.status
  if (batchEditEnable.invoiceDate) {
    payload.invoiceDate = batchEditForm.invoiceDate?.trim() || null
  }
  if (batchEditEnable.paymentDueDate) {
    payload.paymentDueDate = batchEditForm.paymentDueDate?.trim() || null
  }
  if (batchEditEnable.salesManagerId) {
    const id = batchEditForm.salesManagerId.trim()
    payload.salesManagerId = id || null
  }
  if (batchEditEnable.remark) payload.remark = batchEditForm.remark
  return payload
}

async function onBatchEditSubmit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  const enabled = Object.values(batchEditEnable).some(Boolean)
  if (!enabled) {
    await ElMessageBox.alert(t('invoice.batchEdit.needField'), t('common.tip'), { type: 'warning' })
    return
  }
  if (batchEditEnable.invoiceDate && !batchEditForm.invoiceDate?.trim()) {
    await ElMessageBox.alert(t('invoice.invoiceDateRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  if (batchEditEnable.paymentDueDate && !batchEditForm.paymentDueDate?.trim()) {
    await ElMessageBox.alert(t('invoice.paymentDueDateRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  if (batchEditEnable.salesManagerId && !batchEditForm.salesManagerId.trim()) {
    await ElMessageBox.alert(t('invoice.salesManagerRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  const frozenBatch =
    batchEditEnable.invoiceType ||
    batchEditEnable.description ||
    batchEditEnable.amount ||
    batchEditEnable.status ||
    batchEditEnable.invoiceDate ||
    batchEditEnable.paymentDueDate ||
    batchEditEnable.salesManagerId
  if (frozenBatch && selectedRows.value.some((r) => (r.status || '').trim() === '已取消')) {
    await ElMessageBox.alert(t('invoice.cancelledBatchEditRemarkOnly'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const ids = [...selectedIds.value]
  batchEditing.value = true
  try {
    let updated = 0
    const chunkSize = 100
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      const { data } = await batchUpdateInvoicesApi(buildBatchUpdatePayload(chunk))
      updated += data.updated || 0
    }
    batchEditVisible.value = false
    clearSelection()
    await reloadListAndCounts()
    if (updated === ids.length) {
      await ElMessageBox.alert(t('invoice.batchEdit.done', { n: updated }), t('common.tip'), {
        type: 'success',
      })
    } else {
      await ElMessageBox.alert(
        t('invoice.batchEdit.partial', { ok: updated, req: ids.length }),
        t('common.tip'),
        { type: 'warning' },
      )
    }
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e)
    await ElMessageBox.alert(message, t('common.error'), { type: 'error' })
  } finally {
    batchEditing.value = false
  }
}

async function onBatchSendWhatsapp() {
  if (
    !perms.send ||
    batchSending.value ||
    batchDeleting.value ||
    sendingWhatsappId.value ||
    sendChannelBusy.value
  )
    return
  if (!selectedRows.value.length) return

  const rows = selectedRows.value.filter((r) => r.status !== '已取消' && !!r.id)
  const skipped = selectedRows.value.length - rows.length
  if (!rows.length) {
    await ElMessageBox.alert(t('invoice.batchSendEmpty'), t('common.tip'), { type: 'info' })
    return
  }
  const skippedHint =
    skipped > 0 ? t('invoice.batchSendSkipped', { n: skipped }) : ''
  openInvoiceSendChannelDialog('batch', null, skippedHint)
}

async function runInvoiceBatchSendWithChannels(channels: InvoiceSendChannel[]) {
  const rows = selectedRows.value.filter((r) => r.status !== '已取消' && !!r.id)
  if (!rows.length) {
    await ElMessageBox.alert(t('invoice.batchSendEmpty'), t('common.tip'), { type: 'info' })
    return
  }
  lastBatchSendChannels.value = [...channels]

  batchUiKey.value = 'invoice.batchSendUi'
  batchFailures.value = []
  batchResendingId.value = ''
  batchResendingAll.value = false
  batchSending.value = true
  beginBatch(rows.length)
  let ok = 0
  let fail = 0
  let processed = 0
  const failures: BatchFailureItem[] = []
  try {
    await mapPool(rows, INVOICE_BATCH_SEND_CONCURRENCY, async (row) => {
      const label = String(row.invoiceCode || row.id).trim() || row.id
      try {
        const { results, anyOk } = await sendInvoiceViaChannels(row.id, channels)
        if (anyOk) {
          ok += 1
        } else {
          fail += 1
          failures.push({
            id: row.id,
            label,
            message:
              results.map((r) => r.detail).join('\n') || t('invoice.resendInvoiceFailed'),
          })
        }
      } catch (e) {
        fail += 1
        failures.push({
          id: row.id,
          label,
          message: invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed')),
        })
      }
      processed += 1
      setBatchProgress({ current: processed, ok, fail })
    })
    batchFailures.value = failures
    finishBatch(ok, fail)
    clearSelection()
  } catch (e) {
    if (!failures.length) {
      failures.push({
        label: '—',
        message: invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed')),
      })
    }
    batchFailures.value = failures
    finishBatch(ok, fail || rows.length)
  } finally {
    batchSending.value = false
  }
}

async function onBatchFailureResend(item: BatchFailureItem) {
  const id = String(item.id || '').trim()
  if (!id || !perms.send || batchResendingAll.value || batchResendingId.value) return
  const channels = lastBatchSendChannels.value.length
    ? lastBatchSendChannels.value
    : (['whatsapp'] as InvoiceSendChannel[])
  batchResendingId.value = id
  try {
    const { results, anyOk } = await sendInvoiceViaChannels(id, channels)
    if (anyOk) {
      batchFailures.value = batchFailures.value.filter((f) => f.id !== id)
      batchState.ok += 1
      batchState.fail = Math.max(0, batchState.fail - 1)
      syncBatchResultTone()
    } else {
      const msg = results.map((r) => r.detail).join('\n') || t('invoice.resendInvoiceFailed')
      batchFailures.value = batchFailures.value.map((f) =>
        f.id === id ? { ...f, message: msg } : f,
      )
    }
  } catch (e) {
    const msg = invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed'))
    batchFailures.value = batchFailures.value.map((f) =>
      f.id === id ? { ...f, message: msg } : f,
    )
  } finally {
    batchResendingId.value = ''
  }
}

async function onBatchFailureResendAll() {
  if (!perms.send || batchResendingAll.value || batchResendingId.value) return
  const pending = batchFailures.value.filter((f) => !!f.id)
  if (!pending.length) return
  const channels = lastBatchSendChannels.value.length
    ? lastBatchSendChannels.value
    : (['whatsapp'] as InvoiceSendChannel[])
  batchResendingAll.value = true
  try {
    await mapPool(pending, INVOICE_BATCH_SEND_CONCURRENCY, async (item) => {
      const id = String(item.id || '').trim()
      if (!id) return
      try {
        const { results, anyOk } = await sendInvoiceViaChannels(id, channels)
        if (anyOk) {
          batchFailures.value = batchFailures.value.filter((f) => f.id !== id)
          batchState.ok += 1
          batchState.fail = Math.max(0, batchState.fail - 1)
          syncBatchResultTone()
        } else {
          const msg =
            results.map((r) => r.detail).join('\n') || t('invoice.resendInvoiceFailed')
          batchFailures.value = batchFailures.value.map((f) =>
            f.id === id ? { ...f, message: msg } : f,
          )
        }
      } catch (e) {
        const msg = invoiceApiErrorMessage(e, t('invoice.resendInvoiceFailed'))
        batchFailures.value = batchFailures.value.map((f) =>
          f.id === id ? { ...f, message: msg } : f,
        )
      }
    })
  } finally {
    batchResendingAll.value = false
  }
}

const statusFilterOptions = computed(() =>
  INVOICE_STATUSES.map((s) => ({
    value: s,
    label: statusLabel(s),
  })),
)

const COLLECTION_STATUSES = ['pending', 'partial', 'settled'] as const

const collectionStatusFilterOptions = computed(() =>
  COLLECTION_STATUSES.map((s) => ({
    value: s,
    label: collectionStatusLabel(s),
  })),
)

/**
 * 类型列宽：按当前语言合约常见类型文案自适应（中/英各自测宽，互不影响）。
 * 不含短租长文案，避免整列被撑太宽；短租靠 show-overflow-tooltip。
 */
const invoiceTypeWidthLabels = computed(() => [
  t('invoice.types.deposit'),
  t('invoice.types.others'),
  t('invoice.types.chargingPeriod'),
  t('invoice.types.electricity'),
  t('invoice.types.airConditioning'),
  t('invoice.types.managementFee'),
  t('invoice.types.fine'),
  t('invoice.types.handlingFee'),
])

const billingKindFilterOptions = computed(() => [
  { value: 'manual', label: t('invoice.billingKind.manual') },
  { value: 'auto', label: t('invoice.billingKind.auto') },
])

const invoiceTypeFilterOptions = computed(() => {
  const values = [
    ...CONTRACT_INVOICE_TYPES,
    SHORT_TERM_INVOICE_TYPE,
    '10, Other charges',
  ]
  return values.map((value) => ({ value, label: typeLabel(value) || value }))
})

const sourceColumnFilterOptions = computed(() => [
  { value: 'contract', label: t('invoice.source.contract') },
  { value: 'short_term', label: t('invoice.source.short_term') },
])

function uniqueListOptions(
  get: (row: InvoiceRecord) => string | number | null | undefined,
  labelOf?: (value: string) => string,
) {
  return uniqueOptions(list.value, get, labelOf)
}

const invoiceCodeFilterOptions = computed(() =>
  uniqueListOptions((r) => r.invoiceCode),
)
const contractCodeFilterOptions = computed(() =>
  uniqueListOptions((r) => r.contractCode),
)
const roomNameFilterOptions = computed(() =>
  uniqueListOptions((r) => r.roomName || r.roomCode),
)
const amountFilterOptions = computed(() =>
  uniqueListOptions(
    (r) => (r.amount == null ? '' : String(r.amount)),
    (v) => moneyOrDash(Number(v)),
  ),
)
const salesManagerFilterOptions = computed(() =>
  uniqueListOptions((r) => r.salesManager),
)
const createdByFilterOptions = computed(() =>
  uniqueListOptions((r) => r.createdBy),
)
const customerNameFilterOptions = computed(() => {
  const seen = new Set<string>()
  const opts: { value: string; label: string }[] = []
  for (const row of list.value) {
    const name = row.customerName?.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    opts.push({ value: name, label: name })
  }
  return opts.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hant'))
})

const buildingFilterOptions = computed(() => {
  const seen = new Set<string>()
  const opts: { value: string; label: string }[] = []
  for (const b of buildingScope.options) {
    const name = b.name?.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    opts.push({ value: name, label: name })
  }
  return opts.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hant'))
})

const userFilterOptions = computed(() =>
  users.value.map((u) => ({
    value: u.id,
    label: userOptionLabel(u),
  })),
)

const selectedContract = computed(() =>
  contractSelectOptions.value.find((c) => c.id === form.contractId) || null,
)

function contractOptionLabel(
  c: Pick<ContractRecord, 'contractCode' | 'customerName' | 'roomCode'>,
) {
  return `${c.contractCode} · ${c.customerName} · ${c.roomCode}`
}

function shortCustomerOptionLabel(c: Pick<CustomerRecord, 'customerCode' | 'name'>) {
  return `${c.customerCode || ''} ${c.name || ''}`.trim()
}

const dialogWidth = computed(() => (isMobile.value ? '94%' : '920px'))

function defaultFeeRow(partial?: Partial<FeeFormRow>): FeeFormRow {
  return {
    uid: newFeeUid(),
    description: '',
    quantity: 1,
    unitAmount: 0,
    remark: '',
    sortOrder: 0,
    ...partial,
  }
}

/** 新增发票（合约／短租）预填两条服务细节，方便用户改金额 */
function defaultCreateFeeRows(today: string): FeeFormRow[] {
  return [
    defaultFeeRow({ description: 'Deposit', sortOrder: 0 }),
    defaultFeeRow({
      description: `1, Charging Period\n${today}`,
      sortOrder: 1,
    }),
  ]
}

const emptyForm = () => ({
  contractId: '' as string,
  invoiceCode: '',
  invoiceType: DEFAULT_CONTRACT_INVOICE_TYPE as string,
  description: '',
  amount: 0 as number | null,
  status: INVOICE_STATUSES[0] as string,
  invoiceDate: '',
  paymentDueDate: '',
  salesManagerId: '' as string,
  remark: '',
  customerId: '' as string,
  roomId: '' as string,
  rentalStartDate: '' as string,
  rentalEndDate: '' as string,
  rentalDurationText: '' as string,
  referredByCustomerId: '' as string,
  roomInfoText: '' as string,
})

const form = reactive(emptyForm())
/** 表单来源：合约发票 / 短租发票 */
const formSource = ref<'contract' | 'short_term'>('contract')
const isShortTermForm = computed(() => formSource.value === 'short_term')
const shortCustomers = ref<CustomerRecord[]>([])
const shortRooms = ref<RoomRecord[]>([])
const shortCustomerLoading = ref(false)
const shortCustomerLoadingMore = ref(false)
const shortCustomerPage = ref(1)
const shortCustomerHasMore = ref(true)
const shortCustomerKeyword = ref('')
let shortCustomerScrollEl: HTMLElement | null = null
let shortCustomerScrollHandler: ((e: Event) => void) | null = null
const shortRoomLoading = ref(false)
const shortRoomLoadingMore = ref(false)
const shortRoomPage = ref(1)
const shortRoomHasMore = ref(true)
const shortRoomKeyword = ref('')
/** 短租房间下拉：面积档位筛选（空=全部） */
const shortRoomSizeRangeId = ref('')
/** 短租房间下拉：大厦筛选（空=全部；全局已锁大厦时不用） */
const shortRoomBuildingId = ref('')
const shortRoomSizeOptions = ref<RoomConfigOption[]>([])
/** 短租房间下拉实例：筛选交互时用于重新展开 */
const shortRoomSelectRef = ref<{
  focus: () => void
  blur: () => void
  toggleMenu: (event?: Event) => void
} | null>(null)
let shortRoomScrollEl: HTMLElement | null = null
let shortRoomScrollHandler: ((e: Event) => void) | null = null
/** 内层大厦/面积筛选交互中：父下拉若被 click-outside 关掉则立刻重开 */
let shortRoomSuppressClose = false
let shortRoomSuppressCloseTimer: ReturnType<typeof setTimeout> | null = null
let shortRoomFilterPointer = false
let shortRoomFilterPointerBound = false
let shortRoomReopening = false
let shortRoomReloadQueued = false
let shortRoomLoadSeq = 0

/** 顶栏未锁单一大厦时，房间下拉内再提供大厦筛选 */
const shortRoomShowBuildingFilter = computed(
  () => !buildingScope.selectedId && buildingScope.options.length > 1,
)

/** 大厦／尺寸筛选项须盖过房间下拉（teleport 到 body，避免被房间面板挡住） */
const shortRoomFilterPopperStyle = { zIndex: OVERLAY_ABOVE_FEATURE_MENU_Z }

const selectedShortCustomer = computed(
  () => shortCustomers.value.find((c) => c.id === form.customerId.trim()) || null,
)
const selectedShortRoom = computed(
  () => shortRooms.value.find((r) => r.id === form.roomId.trim()) || null,
)

/** 短租收窄用大厦：优先已选房间，其次已选客户，再次顶栏／房间筛选大厦 */
function shortTermFormScopeBuildingId(): string {
  const fromRoom = String(selectedShortRoom.value?.buildingId || '').trim()
  if (fromRoom) return fromRoom
  const fromCustomer = String(selectedShortCustomer.value?.buildingId || '').trim()
  if (fromCustomer) return fromCustomer
  const fromFilter = String(shortRoomBuildingId.value || '').trim()
  if (fromFilter) return fromFilter
  return String(buildingScope.selectedId || '').trim()
}

/** 双方都有所属大厦且不一致 → 跨大厦冲突；任一方未设大厦不视为冲突（兼容旧客户） */
function buildingConflict(roomBid?: string | null, custBid?: string | null) {
  const r = String(roomBid || '').trim()
  const c = String(custBid || '').trim()
  return !!r && !!c && r !== c
}

async function alertCustomerBuildingMismatch() {
  await ElMessageBox.alert(
    t('invoice.customerBuildingMismatch'),
    t('invoice.createShortTerm'),
    { type: 'warning', confirmButtonText: t('common.confirm') },
  )
}

function onShortCustomerChange(customerId: string) {
  const cid = String(customerId || '').trim()
  if (!cid) return
  const cust = shortCustomers.value.find((c) => c.id === cid)
  if (cust) pinShortCustomer(cust)
  const room = selectedShortRoom.value
  if (cust && room && buildingConflict(room.buildingId, cust.buildingId)) {
    form.customerId = ''
    void alertCustomerBuildingMismatch()
    return
  }
  if (cust?.buildingId?.trim()) {
    shortRoomHasMore.value = true
    void loadShortRoomsPage(true)
  }
}

const shortCustomerSelectRef = ref<{ blur: () => void } | null>(null)
const quickCreateCustomerVisible = ref(false)
const quickCreateRoomVisible = ref(false)

function openQuickCreateCustomer() {
  if (!customerPerms.create) return
  shortCustomerSelectRef.value?.blur()
  quickCreateCustomerVisible.value = true
}

function openQuickCreateRoom() {
  if (editing.value || !roomPerms.create) return
  shortRoomSelectRef.value?.blur()
  quickCreateRoomVisible.value = true
}

function onQuickCustomerCreated(customer: CustomerRecord) {
  pinShortCustomer(customer)
  if (!shortCustomers.value.some((c) => c.id === customer.id)) {
    shortCustomers.value = [customer, ...shortCustomers.value]
  }
  form.customerId = customer.id
  onShortCustomerChange(customer.id)
}

async function onQuickRoomCreated(room: RoomRecord) {
  if (!room.allowShortTerm) {
    await ElMessageBox.alert(
      t('invoice.quickCreateRoomNeedShortTerm'),
      t('invoice.createShortTerm'),
      {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      },
    )
    return
  }
  if (!shortRooms.value.some((r) => r.id === room.id)) {
    shortRooms.value = [room, ...shortRooms.value]
  }
  form.roomId = room.id
}

function onShortRoomChange(roomId: string) {
  const rid = String(roomId || '').trim()
  const room = shortRooms.value.find((r) => r.id === rid)
  // 仅内部带出 roomNameText 供保存/预览；表单不再展示「房间信息/尺寸」
  form.roomInfoText = room
    ? [room.roomCode, room.name].filter(Boolean).join(' · ')
    : ''
  if (!rid || !room) return
  const cust = selectedShortCustomer.value
  if (cust && buildingConflict(room.buildingId, cust.buildingId)) {
    form.customerId = ''
    void alertCustomerBuildingMismatch()
  }
  shortCustomerHasMore.value = true
  void loadShortCustomersPage(true)
}

const feeRows = ref<FeeFormRow[]>([])
const FEE_PAGE_SIZE = 5
const feePage = ref(1)
const feeTotalPages = computed(() =>
  Math.max(1, Math.ceil(feeRows.value.length / FEE_PAGE_SIZE) || 1),
)
const pagedFeeRows = computed(() => {
  const start = (feePage.value - 1) * FEE_PAGE_SIZE
  return feeRows.value.slice(start, start + FEE_PAGE_SIZE).map((row, i) => ({
    row,
    index: start + i,
  }))
})

function clampFeePage() {
  feePage.value = Math.min(Math.max(1, feePage.value), feeTotalPages.value)
}

function feeSubtotal(row: Pick<FeeFormRow, 'quantity' | 'unitAmount'>): number {
  return (Number(row.quantity) || 0) * (Number(row.unitAmount) || 0)
}

/** 开票金额 = 服务细节各行小计之和（自动汇总，不可手改） */
const feeAmountTotal = computed(() => {
  const sum = feeRows.value.reduce((acc, r) => acc + feeSubtotal(r), 0)
  return Math.round((sum + Number.EPSILON) * 100) / 100
})

watch(
  feeAmountTotal,
  (n) => {
    form.amount = n
  },
  { immediate: true },
)

function addFeeRow() {
  if (cancelledEditLocked.value) return
  feeRows.value.push(defaultFeeRow())
  feePage.value = Math.ceil(feeRows.value.length / FEE_PAGE_SIZE)
}

function removeFeeRow(idx: number) {
  if (cancelledEditLocked.value) return
  if (feeRows.value.length <= 1) {
    ElMessage.warning(t('invoice.serviceDetailMinOne'))
    return
  }
  feeRows.value.splice(idx, 1)
  clampFeePage()
}

function goToFeeIndex(absoluteIdx: number) {
  feePage.value = Math.floor(absoluteIdx / FEE_PAGE_SIZE) + 1
}

const editingFeeIndexUid = ref<string | null>(null)
const editingFeeIndexFrom = ref(-1)
const editingFeeIndexDraft = ref('')
const feeIndexInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
let feeIndexCommitLock = false
const dragFeeUid = ref<string | null>(null)
const dragOverFeeUid = ref<string | null>(null)

function resolveFeeIndexInput(): HTMLInputElement | null {
  const el = feeIndexInputRef.value
  if (!el) return null
  return Array.isArray(el) ? el[0] ?? null : el
}

function unbindFeeIndexOutside() {
  document.removeEventListener('pointerdown', onFeeIndexOutsidePointerDown, true)
}

function onFeeIndexOutsidePointerDown(e: Event) {
  const input = resolveFeeIndexInput()
  if (!input || !editingFeeIndexUid.value) return
  const t = e.target
  if (t instanceof Node && (input === t || input.contains(t))) return
  // 点任意别处：先写入 DOM 值再提交（不依赖 blur，避免被 overflow 裁切后失焦异常）
  commitEditFeeIndex()
}

async function startEditFeeIndex(uid: string, currentIndex: number) {
  if (cancelledEditLocked.value) return
  if (feeRows.value.length <= 1) return
  unbindFeeIndexOutside()
  feeIndexCommitLock = false
  editingFeeIndexUid.value = uid
  editingFeeIndexFrom.value = currentIndex
  editingFeeIndexDraft.value = String(currentIndex + 1)
  await nextTick()
  const el = resolveFeeIndexInput()
  if (!el) return
  el.focus()
  el.select()
  document.addEventListener('pointerdown', onFeeIndexOutsidePointerDown, true)
}

function cancelEditFeeIndex() {
  unbindFeeIndexOutside()
  editingFeeIndexUid.value = null
  editingFeeIndexFrom.value = -1
  editingFeeIndexDraft.value = ''
}

function commitEditFeeIndex() {
  if (feeIndexCommitLock) return
  feeIndexCommitLock = true
  const input = resolveFeeIndexInput()
  if (input) {
    editingFeeIndexDraft.value = String(input.value ?? '').replace(/\D/g, '')
  }
  const uid = editingFeeIndexUid.value
  const fromIdx = editingFeeIndexFrom.value
  const draft = String(editingFeeIndexDraft.value ?? '').trim()
  cancelEditFeeIndex()
  if (!uid || fromIdx < 0) {
    feeIndexCommitLock = false
    return
  }
  const total = feeRows.value.length
  const raw = Number.parseInt(draft, 10)
  if (!Number.isFinite(raw)) {
    feeIndexCommitLock = false
    return
  }
  const toIdx = Math.min(total, Math.max(1, raw)) - 1
  const list = feeRows.value
  if (list[fromIdx]?.uid !== uid) {
    feeIndexCommitLock = false
    return
  }
  if (toIdx !== fromIdx) {
    const [item] = list.splice(fromIdx, 1)
    list.splice(toIdx, 0, item)
  }
  goToFeeIndex(toIdx)
  feeIndexCommitLock = false
}

function onFeeIndexDraftInput(e: Event) {
  const el = e.target as HTMLInputElement | null
  editingFeeIndexDraft.value = String(el?.value ?? '').replace(/\D/g, '')
}

function onFeeIndexKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    commitEditFeeIndex()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancelEditFeeIndex()
  }
}

function onFeeDragStart(uid: string, e: DragEvent) {
  if (cancelledEditLocked.value) {
    e.preventDefault()
    return
  }
  dragFeeUid.value = uid
  e.dataTransfer?.setData('text/plain', uid)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onFeeDragOver(uid: string, e: DragEvent) {
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  if (dragFeeUid.value && dragFeeUid.value !== uid) {
    dragOverFeeUid.value = uid
  }
}

function onFeeDrop(targetUid: string, e: DragEvent) {
  e.preventDefault()
  const fromUid = dragFeeUid.value || e.dataTransfer?.getData('text/plain')
  dragFeeUid.value = null
  dragOverFeeUid.value = null
  if (!fromUid || fromUid === targetUid) return
  const list = feeRows.value
  const fromIdx = list.findIndex((r) => r.uid === fromUid)
  const toIdx = list.findIndex((r) => r.uid === targetUid)
  if (fromIdx < 0 || toIdx < 0) return
  const [item] = list.splice(fromIdx, 1)
  list.splice(toIdx, 0, item)
}

function onFeeDragEnd() {
  dragFeeUid.value = null
  dragOverFeeUid.value = null
}

function ensureContractOption(inv: InvoiceRecord) {
  if (!inv.contractId) return
  if (contractSelectOptions.value.some((c) => c.id === inv.contractId)) return
  contractSelectOptions.value = [
    {
      id: inv.contractId,
      contractCode: inv.contractCode || '',
      customerId: inv.customerId || '',
      customerName: inv.customerName || '',
      roomId: inv.roomId || '',
      roomCode: inv.roomCode || '',
      roomName: inv.roomName || '',
      roomNameText: inv.roomNameText || '',
      buildingId: null,
      buildingName: '',
      salesManagerId: inv.salesManagerId || '',
    } as ContractRecord,
    ...contractSelectOptions.value,
  ]
}

function userOptionLabel(u: UserRecord) {
  const name = u.displayName?.trim()
  return name || u.account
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

function billingKindLabel(kind?: string | null) {
  return isSystemGeneratedInvoice(kind)
    ? t('invoice.billingKind.auto')
    : t('invoice.billingKind.manual')
}

async function loadUsers() {
  const { data } = await fetchUsers()
  users.value = data
}

function unbindContractSelectScroll() {
  if (contractSelectScrollEl && contractSelectScrollHandler) {
    contractSelectScrollEl.removeEventListener('scroll', contractSelectScrollHandler)
  }
  contractSelectScrollEl = null
  contractSelectScrollHandler = null
}

function bindContractSelectScroll(onReachEnd: () => void) {
  const popper = document.querySelector('.invoice-contract-select-popper')
  const wrap =
    (popper?.querySelector('.el-select-dropdown__wrap') as HTMLElement | null) ||
    (popper?.querySelector('.el-scrollbar__wrap') as HTMLElement | null)
  if (!wrap) return
  let ticking = false
  const handler = () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      ticking = false
      if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight <= 28) onReachEnd()
    })
  }
  wrap.addEventListener('scroll', handler, { passive: true })
  contractSelectScrollEl = wrap
  contractSelectScrollHandler = handler
}

async function restoreContractSelectScroll(top: number) {
  if (!contractSelectScrollEl) return
  await nextTick()
  contractSelectScrollEl.scrollTop = top
}

/** 合约下拉：后端按可访问大厦 + 顶栏 buildingId 过滤 */
async function loadContractsPage(reset: boolean) {
  if (reset) {
    if (contractSelectLoading.value) return
    contractSelectLoading.value = true
  } else {
    if (
      contractSelectLoading.value ||
      contractSelectLoadingMore.value ||
      !contractSelectHasMore.value
    ) {
      return
    }
    contractSelectLoadingMore.value = true
  }
  const page = reset ? 1 : contractSelectPage.value
  const prevTop = contractSelectScrollEl?.scrollTop ?? 0
  const scopeBid = buildingScope.selectedId || undefined
  try {
    const { data } = await fetchContracts({
      keyword: contractSelectKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
      buildingIds: scopeBid ? [scopeBid] : undefined,
    })
    const items = (data.items || []).filter(
      (c) => !scopeBid || !c.buildingId || c.buildingId === scopeBid,
    )
    if (reset) {
      contractSelectOptions.value = keepSelectedInOptions(
        items,
        form.contractId,
        contractSelectOptions.value,
      )
    } else {
      appendUniqueById(contractSelectOptions.value, items)
      await restoreContractSelectScroll(prevTop)
    }
    contractSelectPage.value = page + 1
    contractSelectHasMore.value = (data.items || []).length >= SELECT_PAGE_SIZE
  } catch {
    if (reset) {
      contractSelectOptions.value = keepSelectedInOptions(
        [],
        form.contractId,
        contractSelectOptions.value,
      )
      contractSelectHasMore.value = false
    }
  } finally {
    if (reset) contractSelectLoading.value = false
    else contractSelectLoadingMore.value = false
  }
}

function searchContractsRemote(query: string) {
  contractSelectKeyword.value = query.trim()
  contractSelectHasMore.value = true
  void loadContractsPage(true)
}

async function onContractSelectVisible(open: boolean) {
  unbindContractSelectScroll()
  if (!open) return
  contractSelectKeyword.value = ''
  contractSelectHasMore.value = true
  await loadContractsPage(true)
  await nextTick()
  bindContractSelectScroll(() => {
    void loadContractsPage(false)
  })
}

onMounted(async () => {
  if (!buildingScope.loaded) {
    try {
      await buildingScope.load()
    } catch {
      /* ignore */
    }
  }
  await Promise.all([loadUsers(), loadList(), loadSourceCounts()])
})

watch(
  () => form.contractId,
  (id) => {
    if (!id || editing.value) return
    // 销售经理跟随合约；合约未指定时回退当前登录用户
    const c = contractSelectOptions.value.find((x) => x.id === id)
    const fromContract = c?.salesManagerId?.trim() || ''
    const meId = userStore.user?.id?.trim() || ''
    form.salesManagerId = fromContract || meId
    if (form.salesManagerId) ensureSalesManagerOption(form.salesManagerId)
    // 选合约后刷新带房间后缀的编号预览
    void refreshInvoiceCodePreview({ contractId: id })
  },
)

async function refreshInvoiceCodePreview(opts?: { contractId?: string; roomId?: string }) {
  if (editing.value) return
  try {
    const { data } = await previewInvoiceCodeApi(opts)
    if (formVisible.value && !editing.value) {
      form.invoiceCode = data?.code?.trim() || ''
    }
  } catch {
    /* 预览失败时保留占位提示 */
  }
}

function todayYmd() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 短租租赁起止：本地墙钟 `YYYY-MM-DD HH:mm` */
function nowYmdHm() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${day} ${hh}:${mm}`
}

function normalizeRentalDateTime(v?: string | null) {
  const raw = String(v || '').trim()
  if (!raw) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw} 00:00`
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})/)
  if (m) return `${m[1]} ${m[2]}:${m[3]}`
  return raw
}

/** 与自动开票任务「收款期限延後天數」一致；缺省 3 */
const paymentDueOffsetDays = ref(3)

async function loadPaymentDueOffsetDays() {
  try {
    const { data } = await fetchBillingDefaultsApi()
    const n = Math.trunc(Number(data?.rentPaymentDueOffsetDays))
    paymentDueOffsetDays.value = Number.isFinite(n) ? Math.min(90, Math.max(0, n)) : 3
  } catch {
    paymentDueOffsetDays.value = 3
  }
}

function paymentDueFromInvoiceDate(invoiceDate: string) {
  const d = String(invoiceDate || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return ''
  return addDaysYmd(d, paymentDueOffsetDays.value)
}

function ensureSalesManagerOption(userId: string) {
  const id = userId.trim()
  if (!id || users.value.some((u) => u.id === id)) return
  const me = userStore.user
  if (!me || me.id !== id) return
  users.value = [
    {
      id: me.id,
      account: me.account,
      displayName: me.displayName || '',
    } as UserRecord,
    ...users.value,
  ]
}

function resetCreateFormDefaults(source: 'contract' | 'short_term') {
  formSource.value = source
  Object.assign(form, emptyForm())
  form.invoiceType =
    source === 'short_term' ? SHORT_TERM_INVOICE_TYPE : DEFAULT_CONTRACT_INVOICE_TYPE
  const meId = userStore.user?.id?.trim() || ''
  form.salesManagerId = meId
  const today = todayYmd()
  form.invoiceDate = today
  form.paymentDueDate = paymentDueFromInvoiceDate(today)
  if (source === 'short_term') form.rentalStartDate = nowYmdHm()
  ensureSalesManagerOption(meId)
  feeRows.value = defaultCreateFeeRows(today)
  feePage.value = 1
  stickyShortCustomers.value = []
}

async function openCreate() {
  editing.value = null
  await loadPaymentDueOffsetDays()
  // 列表正筛短租／合约时，新增弹窗跟列表来源；「全部」仍默认合约
  const source = sourceFilter.value === 'short_term' ? 'short_term' : 'contract'
  resetCreateFormDefaults(source)
  contractSelectOptions.value = []
  contractSelectKeyword.value = ''
  contractSelectHasMore.value = true
  shortCustomers.value = []
  shortCustomerKeyword.value = ''
  shortCustomerHasMore.value = true
  formVisible.value = true
  if (source === 'short_term') {
    shortRoomSizeRangeId.value = ''
    shortRoomBuildingId.value = ''
    shortRoomKeyword.value = ''
    // 客户／房间下拉打开时再懒加载，不预拉
  }
  void refreshInvoiceCodePreview()
}

watch(
  () => form.invoiceDate,
  (ymd) => {
    if (!formVisible.value || editing.value) return
    form.paymentDueDate = paymentDueFromInvoiceDate(ymd)
  },
)

/** 新增弹窗内切换合约 / 短租标签页（编辑时不可切换） */
function onCreateSourceTabChange(name: string | number) {
  if (editing.value) return
  const next = name === 'short_term' ? 'short_term' : 'contract'
  if (next === formSource.value) return
  resetCreateFormDefaults(next)
  if (next === 'short_term') {
    shortRoomSizeRangeId.value = ''
    shortRoomBuildingId.value = ''
    shortRoomKeyword.value = ''
    shortCustomers.value = []
    shortCustomerKeyword.value = ''
    shortCustomerHasMore.value = true
    // 未选房间时先预览裸号；选房间后再带房间后缀
    void refreshInvoiceCodePreview()
  } else {
    void refreshInvoiceCodePreview()
  }
}

/** 清空后仍保留曾选客户，避免 seed 项从下拉消失 */
const stickyShortCustomers = ref<CustomerRecord[]>([])

function pinShortCustomer(row: CustomerRecord) {
  if (!row?.id) return
  if (stickyShortCustomers.value.some((c) => c.id === row.id)) return
  stickyShortCustomers.value = [...stickyShortCustomers.value, row]
}

function mergeStickyShortCustomers(items: CustomerRecord[]) {
  const seen = new Set(items.map((c) => c.id))
  const extra = stickyShortCustomers.value.filter((c) => !seen.has(c.id))
  return extra.length ? [...extra, ...items] : items
}

function unbindShortCustomerScroll() {
  if (shortCustomerScrollEl && shortCustomerScrollHandler) {
    shortCustomerScrollEl.removeEventListener('scroll', shortCustomerScrollHandler)
  }
  shortCustomerScrollEl = null
  shortCustomerScrollHandler = null
}

function bindShortCustomerScroll(onReachEnd: () => void) {
  const popper = document.querySelector('.invoice-short-customer-select-popper')
  const wrap =
    (popper?.querySelector('.el-select-dropdown__wrap') as HTMLElement | null) ||
    (popper?.querySelector('.el-scrollbar__wrap') as HTMLElement | null)
  if (!wrap) return
  let ticking = false
  const handler = () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      ticking = false
      if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight <= 28) onReachEnd()
    })
  }
  wrap.addEventListener('scroll', handler, { passive: true })
  shortCustomerScrollEl = wrap
  shortCustomerScrollHandler = handler
}

async function restoreShortCustomerScroll(top: number) {
  if (!shortCustomerScrollEl) return
  await nextTick()
  shortCustomerScrollEl.scrollTop = top
}

/** 短租客户下拉：打开首屏 + 滚到底追加（后端按可访问大厦过滤） */
async function loadShortCustomersPage(reset: boolean) {
  if (reset) {
    if (shortCustomerLoading.value) return
    shortCustomerLoading.value = true
  } else {
    if (
      shortCustomerLoading.value ||
      shortCustomerLoadingMore.value ||
      !shortCustomerHasMore.value
    ) {
      return
    }
    shortCustomerLoadingMore.value = true
  }
  const page = reset ? 1 : shortCustomerPage.value
  const prevTop = shortCustomerScrollEl?.scrollTop ?? 0
  const headerBid = String(buildingScope.selectedId || '').trim()
  const bid = shortTermFormScopeBuildingId()
  try {
    const { data } = await fetchCustomers({
      keyword: shortCustomerKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
      ...(headerBid ? { buildingId: headerBid } : {}),
    })
    const pageItems = bid
      ? (data.items || []).filter((c) => {
          const cb = String(c.buildingId || '').trim()
          return headerBid ? cb === bid : !cb || cb === bid
        })
      : data.items || []
    if (reset) {
      let next = keepSelectedInOptions(pageItems, form.customerId, shortCustomers.value)
      next = keepSelectedInOptions(next, form.referredByCustomerId, shortCustomers.value)
      shortCustomers.value = mergeStickyShortCustomers(next)
    } else {
      appendUniqueById(shortCustomers.value, pageItems)
      await restoreShortCustomerScroll(prevTop)
    }
    shortCustomerPage.value = page + 1
    shortCustomerHasMore.value = (data.items || []).length >= SELECT_PAGE_SIZE
    if (bid && shortCustomerHasMore.value && pageItems.length === 0) {
      if (reset) shortCustomerLoading.value = false
      shortCustomerLoadingMore.value = false
      await loadShortCustomersPage(false)
      return
    }
  } catch {
    if (reset) {
      shortCustomers.value = mergeStickyShortCustomers(
        keepSelectedInOptions([], form.customerId, shortCustomers.value),
      )
      shortCustomerHasMore.value = false
    }
  } finally {
    if (reset) shortCustomerLoading.value = false
    else shortCustomerLoadingMore.value = false
  }
}

function searchShortCustomersRemote(query: string) {
  shortCustomerKeyword.value = query.trim()
  shortCustomerHasMore.value = true
  void loadShortCustomersPage(true)
}

async function onShortCustomerSelectVisible(open: boolean) {
  unbindShortCustomerScroll()
  if (!open) return
  shortCustomerKeyword.value = ''
  shortCustomerHasMore.value = true
  await loadShortCustomersPage(true)
  await nextTick()
  bindShortCustomerScroll(() => {
    void loadShortCustomersPage(false)
  })
}

/** @deprecated 兼容旧调用 */
async function loadShortCustomerOptions(keyword = '') {
  shortCustomerKeyword.value = String(keyword || '').trim()
  shortCustomerHasMore.value = true
  await loadShortCustomersPage(true)
}

watch(
  () => [form.customerId, form.referredByCustomerId] as const,
  ([customerId, referredId]) => {
    for (const id of [customerId, referredId]) {
      const sid = String(id ?? '').trim()
      if (!sid) continue
      const hit = shortCustomers.value.find((c) => c.id === sid)
      if (hit) pinShortCustomer(hit)
    }
  },
)

function shortRoomOptionLabel(r: Pick<RoomRecord, 'roomCode' | 'name' | 'buildingName'>) {
  const parts = [r.roomCode]
  if (r.name?.trim()) parts.push(r.name)
  if (!buildingScope.selectedId && r.buildingName?.trim()) parts.push(r.buildingName)
  return parts.join(' · ')
}

function shortRoomSizeLabel(r: Pick<RoomRecord, 'sizeSqft'>) {
  const n = Number(r.sizeSqft)
  if (!Number.isFinite(n) || n <= 0) return ''
  return t('invoice.shortRoomSizeBadge', { n })
}

function keepSelectedInOptions<T extends { id: string }>(
  items: T[],
  selectedId: string | null | undefined,
  current: T[],
): T[] {
  const sid = String(selectedId ?? '').trim()
  if (!sid || items.some((x) => x.id === sid)) return items
  const keep = current.find((x) => x.id === sid)
  return keep ? [keep, ...items] : items
}

function appendUniqueById<T extends { id: string }>(prev: T[], next: T[]): void {
  if (!next.length) return
  const seen = new Set(prev.map((x) => x.id))
  for (const item of next) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    prev.push(item)
  }
}

function unbindShortRoomScroll() {
  if (shortRoomScrollEl && shortRoomScrollHandler) {
    shortRoomScrollEl.removeEventListener('scroll', shortRoomScrollHandler)
  }
  shortRoomScrollEl = null
  shortRoomScrollHandler = null
}

function bindShortRoomScroll(onReachEnd: () => void) {
  const popper = document.querySelector('.invoice-short-room-select-popper')
  const wrap =
    (popper?.querySelector('.el-select-dropdown__wrap') as HTMLElement | null) ||
    (popper?.querySelector('.el-scrollbar__wrap') as HTMLElement | null)
  if (!wrap) return
  let ticking = false
  const handler = () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      ticking = false
      if (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight <= 28) onReachEnd()
    })
  }
  wrap.addEventListener('scroll', handler, { passive: true })
  shortRoomScrollEl = wrap
  shortRoomScrollHandler = handler
}

async function restoreShortRoomScroll(top: number) {
  if (!shortRoomScrollEl) return
  await nextTick()
  shortRoomScrollEl.scrollTop = top
}

function buildShortRoomSelectQuery(page: number) {
  const sizeId = shortRoomSizeRangeId.value.trim()
  // 已选客户所属大厦优先，保证与客户同大厦；否则顶栏／筛选
  const fromCustomer = String(selectedShortCustomer.value?.buildingId || '').trim()
  const buildingId =
    fromCustomer ||
    buildingScope.selectedId ||
    shortRoomBuildingId.value.trim() ||
    undefined
  return {
    keyword: shortRoomKeyword.value || undefined,
    page,
    pageSize: SHORT_ROOM_PAGE_SIZE,
    allowShortTerm: true as const,
    /** 仅闲置：已有占用中合约／短租中的房间不可选 */
    occupancySummaries: ['idle'] as string[],
    sizeRangeIds: sizeId ? [sizeId] : undefined,
    buildingId: buildingId || undefined,
  }
}

async function ensureShortRoomFilterOptions() {
  if (!shortRoomSizeOptions.value.length) {
    try {
      const { data } = await fetchRoomConfigs({ type: 'size', activeOnly: true })
      shortRoomSizeOptions.value = data || []
    } catch {
      shortRoomSizeOptions.value = []
    }
  }
  if (!buildingScope.loaded) {
    try {
      await buildingScope.load()
    } catch {
      /* ignore */
    }
  }
}

async function loadShortRoomsPage(reset: boolean) {
  if (reset) {
    if (shortRoomLoading.value) {
      shortRoomReloadQueued = true
      return
    }
    shortRoomLoading.value = true
    shortRoomLoadSeq += 1
  } else {
    if (shortRoomLoading.value || shortRoomLoadingMore.value || !shortRoomHasMore.value) return
    shortRoomLoadingMore.value = true
  }
  const seq = shortRoomLoadSeq
  const page = reset ? 1 : shortRoomPage.value
  const prevTop = shortRoomScrollEl?.scrollTop ?? 0
  try {
    const { data } = await fetchRooms(buildShortRoomSelectQuery(page))
    if (seq !== shortRoomLoadSeq) return
    const items = data.items || []
    if (reset) {
      shortRooms.value = keepSelectedInOptions(items, form.roomId, shortRooms.value)
    } else {
      appendUniqueById(shortRooms.value, items)
      await restoreShortRoomScroll(prevTop)
    }
    shortRoomPage.value = page + 1
    shortRoomHasMore.value = items.length >= SHORT_ROOM_PAGE_SIZE
  } catch {
    if (seq !== shortRoomLoadSeq) return
    if (reset) {
      shortRooms.value = keepSelectedInOptions([], form.roomId, shortRooms.value)
      shortRoomHasMore.value = false
    }
  } finally {
    if (seq === shortRoomLoadSeq) {
      if (reset) shortRoomLoading.value = false
      else shortRoomLoadingMore.value = false
    }
    if (reset && seq === shortRoomLoadSeq && shortRoomReloadQueued) {
      shortRoomReloadQueued = false
      void loadShortRoomsPage(true)
    }
  }
}

function searchShortRoomsRemote(query: string) {
  shortRoomKeyword.value = query.trim()
  shortRoomHasMore.value = true
  void loadShortRoomsPage(true)
}

function setShortRoomSizeRange(id: string) {
  const next = String(id ?? '').trim()
  if (shortRoomSizeRangeId.value === next) return
  shortRoomSizeRangeId.value = next
  shortRoomHasMore.value = true
  void loadShortRoomsPage(true)
}

function setShortRoomBuilding(id: string) {
  const next = String(id ?? '').trim()
  if (shortRoomBuildingId.value === next) return
  shortRoomBuildingId.value = next
  shortRoomHasMore.value = true
  void loadShortRoomsPage(true)
}

function armShortRoomSuppressClose() {
  shortRoomSuppressClose = true
  if (shortRoomSuppressCloseTimer) clearTimeout(shortRoomSuppressCloseTimer)
  shortRoomSuppressCloseTimer = setTimeout(() => {
    shortRoomSuppressClose = false
    shortRoomSuppressCloseTimer = null
  }, 800)
}

function isShortRoomFilterTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('.invoice-short-room-filters, .invoice-short-room-filter-popper')
  )
}

function onShortRoomFilterPointerDown(event: PointerEvent) {
  shortRoomFilterPointer = isShortRoomFilterTarget(event.target)
  if (shortRoomFilterPointer) armShortRoomSuppressClose()
}

function bindShortRoomFilterPointer() {
  if (shortRoomFilterPointerBound) return
  document.addEventListener('pointerdown', onShortRoomFilterPointerDown, true)
  shortRoomFilterPointerBound = true
}

function unbindShortRoomFilterPointer() {
  if (!shortRoomFilterPointerBound) return
  document.removeEventListener('pointerdown', onShortRoomFilterPointerDown, true)
  shortRoomFilterPointerBound = false
  shortRoomFilterPointer = false
}

function onShortRoomFilterVisible(_open: boolean) {
  // 打开／选完关闭时都武装，避免内层选项 click 被当成父级 outside
  armShortRoomSuppressClose()
}

function onShortRoomSizeFilterChange(id: string | null | undefined) {
  armShortRoomSuppressClose()
  setShortRoomSizeRange(String(id ?? ''))
}

function onShortRoomBuildingFilterChange(id: string | null | undefined) {
  armShortRoomSuppressClose()
  setShortRoomBuilding(String(id ?? ''))
}

function reopenShortRoomSelect() {
  const sel = shortRoomSelectRef.value
  if (!sel) return
  // filterable 下若 expanded 仍为 true 但面板已藏，直接 toggle 会被吞掉；先 blur 清状态再打开
  shortRoomReopening = true
  sel.blur()
  void nextTick(() => {
    sel.focus()
    sel.toggleMenu()
    shortRoomReopening = false
  })
}

async function onShortRoomSelectVisible(open: boolean) {
  if (!open) {
    unbindShortRoomScroll()
    const keepOpen = shortRoomReopening || shortRoomSuppressClose || shortRoomFilterPointer
    shortRoomFilterPointer = false
    if (keepOpen) {
      shortRoomSuppressClose = false
      if (shortRoomSuppressCloseTimer) {
        clearTimeout(shortRoomSuppressCloseTimer)
        shortRoomSuppressCloseTimer = null
      }
      await nextTick()
      reopenShortRoomSelect()
      return
    }
    unbindShortRoomFilterPointer()
    return
  }
  bindShortRoomFilterPointer()
  await ensureShortRoomFilterOptions()
  shortRoomKeyword.value = ''
  shortRoomHasMore.value = true
  await loadShortRoomsPage(true)
  await nextTick()
  bindShortRoomScroll(() => {
    void loadShortRoomsPage(false)
  })
}

/** @deprecated 兼容旧调用名：打开下拉首屏 */
async function loadShortRoomOptions(keyword = '') {
  shortRoomKeyword.value = String(keyword || '').trim()
  shortRoomHasMore.value = true
  await ensureShortRoomFilterOptions()
  await loadShortRoomsPage(true)
}

watch(
  () => form.roomId,
  (id) => {
    if (!isShortTermForm.value) return
    onShortRoomChange(id)
    // 短租：选房间后预览「自动编号-房间编号」；清空房间则回退裸号预览
    if (!editing.value) {
      const rid = String(id ?? '').trim()
      void refreshInvoiceCodePreview(rid ? { roomId: rid } : undefined)
    }
  },
)

watch(
  () => buildingScope.viewKey,
  () => {
    shortRoomBuildingId.value = ''
    // 顶栏大厦变更：表单下拉按新范围重拉；选中项若不属于新范围则清空
    const scopeBid = buildingScope.selectedId
    if (form.contractId) {
      const c = contractSelectOptions.value.find((x) => x.id === form.contractId)
      if (scopeBid && c?.buildingId && c.buildingId !== scopeBid) {
        form.contractId = ''
      }
    }
    if (form.customerId && isShortTermForm.value) {
      const cust = shortCustomers.value.find((x) => x.id === form.customerId)
      if (scopeBid && cust?.buildingId && cust.buildingId !== scopeBid) {
        form.customerId = ''
      }
    }
    if (form.roomId && isShortTermForm.value) {
      const room = shortRooms.value.find((x) => x.id === form.roomId)
      if (scopeBid && room?.buildingId && room.buildingId !== scopeBid) {
        form.roomId = ''
      }
    }
    contractSelectHasMore.value = true
    contractSelectOptions.value = keepSelectedInOptions(
      [],
      form.contractId,
      contractSelectOptions.value,
    )
    shortCustomerHasMore.value = true
    shortCustomers.value = mergeStickyShortCustomers(
      keepSelectedInOptions([], form.customerId, shortCustomers.value),
    )
    if (!formVisible.value) return
    if (isShortTermForm.value) {
      shortRoomHasMore.value = true
      void loadShortCustomersPage(true)
      void loadShortRoomsPage(true)
    } else {
      void loadContractsPage(true)
    }
  },
)

onBeforeUnmount(() => {
  unbindShortRoomScroll()
  unbindShortRoomFilterPointer()
  unbindShortCustomerScroll()
  unbindContractSelectScroll()
  if (shortRoomSuppressCloseTimer) {
    clearTimeout(shortRoomSuppressCloseTimer)
    shortRoomSuppressCloseTimer = null
  }
})

function newFeeUid() {
  try {
    return crypto.randomUUID()
  } catch {
    return `fee-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
}

function applyInvoiceToForm(row: InvoiceRecord) {
  editing.value = row
  formSource.value = row.source === 'short_term' ? 'short_term' : 'contract'
  if (formSource.value === 'contract') ensureContractOption(row)
  Object.assign(form, {
    contractId: row.contractId || '',
    invoiceCode: row.invoiceCode || '',
    invoiceType:
      row.source === 'short_term'
        ? row.invoiceType || SHORT_TERM_INVOICE_TYPE
        : normalizeContractInvoiceType(row.invoiceType),
    amount: row.amount,
    status: row.status || INVOICE_STATUSES[0],
    invoiceDate: row.invoiceDate || '',
    paymentDueDate: row.paymentDueDate || '',
    salesManagerId: row.salesManagerId || '',
    remark: formatAutoRemarkMultiline(row.remark),
    customerId: row.customerId || '',
    roomId: row.roomId || '',
    rentalStartDate: normalizeRentalDateTime(row.rentalStartDate),
    rentalEndDate: normalizeRentalDateTime(row.rentalEndDate),
    rentalDurationText: row.rentalDurationText || '',
    referredByCustomerId: row.referredByCustomerId || '',
    roomInfoText: [row.roomCode, row.roomName].filter(Boolean).join(' · ') || row.roomNameText || '',
  })
  if (form.salesManagerId) ensureSalesManagerOption(form.salesManagerId)
  if (formSource.value === 'short_term') {
    stickyShortCustomers.value = []
    if (row.customerId) {
      let hit = shortCustomers.value.find((c) => c.id === row.customerId)
      if (!hit) {
        hit = {
          id: row.customerId,
          customerCode: row.customerCode || '',
          name: row.customerName || '',
        } as CustomerRecord
        shortCustomers.value = [hit, ...shortCustomers.value]
      }
      pinShortCustomer(hit)
    }
    if (row.referredByCustomerId) {
      let hit = shortCustomers.value.find((c) => c.id === row.referredByCustomerId)
      if (!hit) {
        hit = {
          id: row.referredByCustomerId,
          customerCode: row.referredByCustomerCode || '',
          name: row.referredByCustomerName || '',
        } as CustomerRecord
        shortCustomers.value = [hit, ...shortCustomers.value]
      }
      pinShortCustomer(hit)
    }
    if (row.roomId && !shortRooms.value.some((r) => r.id === row.roomId)) {
      shortRooms.value = [
        {
          id: row.roomId,
          roomCode: row.roomCode || '',
          name: row.roomName || '',
          sizeSqft: row.roomSizeSqft ?? 0,
          allowShortTerm: true,
        } as RoomRecord,
        ...shortRooms.value,
      ]
    }
  }
  const details = Array.isArray(row.serviceDetails) ? row.serviceDetails : []
  feeRows.value = details.map((f) => ({
    uid: newFeeUid(),
    id: f.id,
    description: f.description || '',
    quantity: f.quantity ?? 0,
    unitAmount: f.unitAmount ?? 0,
    remark: f.remark || '',
    sortOrder: f.sortOrder ?? 0,
  }))
  feePage.value = 1
}

async function openEdit(row: InvoiceRecord) {
  // 先用列表行立刻打开，避免详情请求失败/偏慢时「点了没反应」
  try {
    applyInvoiceToForm(row)
  } catch (e) {
    console.error('[invoice openEdit] apply list row failed', e)
    ElMessage.error(t('invoice.edit') + ' failed')
    return
  }
  formVisible.value = true
  if (formSource.value === 'short_term') {
    shortCustomerHasMore.value = true
    shortRoomHasMore.value = true
    // 已选客户／房间由 applyInvoiceToForm seed；下拉打开时再懒加载
  }
  try {
    const { data } = await fetchInvoice(row.id)
    if (!formVisible.value || editing.value?.id !== row.id || !data?.id) return
    applyInvoiceToForm(data)
  } catch {
    /* 保留列表回填；错误由 interceptor 提示 */
  }
}

function serviceDetailsPayload(): InvoiceServiceDetailRecord[] {
  return feeRows.value
    .filter((r) => r.description.trim())
    .map((r, idx) => ({
      description: r.description.trim(),
      quantity: Number(r.quantity) || 0,
      unitAmount: Number(r.unitAmount) || 0,
      subtotal: feeSubtotal(r),
      remark: r.remark?.trim() || undefined,
      sortOrder: idx,
    }))
}

function draftFromForm(): InvoicePreviewDraft {
  const details = serviceDetailsPayload()
  const contract = selectedContract.value
  const customerId = isShortTermForm.value
    ? form.customerId.trim()
    : form.customerId.trim() || contract?.customerId || editing.value?.customerId || ''
  const roomId = isShortTermForm.value
    ? form.roomId.trim()
    : form.roomId.trim() || contract?.roomId || editing.value?.roomId || ''
  const roomNameText =
    form.roomInfoText.trim() ||
    (contract
      ? [contract.roomCode, contract.roomName].filter(Boolean).join(' · ')
      : '') ||
    editing.value?.roomNameText ||
    undefined
  return {
    contractId: isShortTermForm.value
      ? undefined
      : form.contractId.trim() || editing.value?.contractId || undefined,
    customerId: customerId || undefined,
    roomId: roomId || undefined,
    invoiceCode: form.invoiceCode.trim() || undefined,
    invoiceType: form.invoiceType || undefined,
    description: isShortTermForm.value
      ? form.rentalDurationText.trim() || undefined
      : form.invoiceType || undefined,
    amount: form.amount == null ? 0 : Number(form.amount) || 0,
    invoiceDate: form.invoiceDate || null,
    paymentDueDate: form.paymentDueDate || null,
    status: editing.value ? form.status || undefined : '已開票',
    roomNameText,
    remark: form.remark.trim() || undefined,
    serviceDetails: details,
  }
}

async function onPreviewInvoiceDraft() {
  if (previewingDraft.value) return
  if (isShortTermForm.value) {
    if (!form.customerId.trim()) {
      ElMessage.warning(t('invoice.customerRequired'))
      return
    }
    if (!form.roomId.trim()) {
      ElMessage.warning(t('invoice.roomRequired'))
      return
    }
    if (
      buildingConflict(selectedShortRoom.value?.buildingId, selectedShortCustomer.value?.buildingId)
    ) {
      await alertCustomerBuildingMismatch()
      return
    }
  } else if (!form.contractId.trim()) {
    ElMessage.warning(t('invoice.contractRequired'))
    return
  }
  if (!String(form.invoiceDate || '').trim()) {
    ElMessage.warning(t('invoice.invoiceDateRequired'))
    return
  }
  if (!String(form.paymentDueDate || '').trim()) {
    ElMessage.warning(t('invoice.paymentDueDateRequired'))
    return
  }
  const draft = draftFromForm()
  if (!draft.customerId || !draft.roomId) {
    ElMessage.warning(t('invoice.previewNeedCustomerRoom'))
    return
  }
  previewingDraft.value = true
  try {
    await previewInvoiceDraftPdfApi(draft, editing.value?.id || null)
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('invoice.printInvoiceFailed')
    ElMessage.error(msg)
  } finally {
    previewingDraft.value = false
  }
}

function payloadFromForm(): InvoiceWritePayload {
  if (isShortTermForm.value) {
    return {
      source: 'short_term',
      customerId: form.customerId.trim(),
      roomId: form.roomId.trim(),
      invoiceCode: editing.value ? form.invoiceCode.trim() || undefined : undefined,
      invoiceType: SHORT_TERM_INVOICE_TYPE,
      // 界面已隐藏发票描述；新增时用租期描述作打印回退，编辑不传以免清空
      description: editing.value
        ? undefined
        : form.rentalDurationText.trim() || undefined,
      amount: form.amount == null ? undefined : Number(form.amount) || 0,
      status: editing.value ? form.status || undefined : '已開票',
      invoiceDate: form.invoiceDate || undefined,
      paymentDueDate: form.paymentDueDate || undefined,
      salesManagerId: form.salesManagerId.trim() || null,
      rentalStartDate: form.rentalStartDate || undefined,
      rentalEndDate: form.rentalEndDate || undefined,
      rentalDurationText: form.rentalDurationText.trim() || undefined,
      referredByCustomerId: form.referredByCustomerId.trim() || null,
      roomNameText: form.roomInfoText.trim() || undefined,
      remark: form.remark.trim() || undefined,
      serviceDetails: serviceDetailsPayload(),
    }
  }
  // 房间名称文本 / WhatsApp / 短租编号 / 应收帐引用 / 开票附件 / notes：
  // 旧系统兼容或打印快照字段，表单不再编辑；新增由后端从合约带出，编辑不传以免清空库内旧值
  return {
    source: 'contract',
    contractId: form.contractId.trim(),
    // 新增不传编号，由后端自动编号；编辑才带表单值
    invoiceCode: editing.value ? form.invoiceCode.trim() || undefined : undefined,
    invoiceType: form.invoiceType || undefined,
    // 界面已隐藏发票描述；新增写英文类型作打印回退，编辑不传以免覆盖系统自动周期文案
    description: editing.value ? undefined : form.invoiceType || undefined,
    amount: form.amount == null ? undefined : Number(form.amount) || 0,
    // 新增提交即为已开票；编辑用表单状态
    status: editing.value ? form.status || undefined : '已開票',
    invoiceDate: form.invoiceDate || undefined,
    paymentDueDate: form.paymentDueDate || undefined,
    salesManagerId: form.salesManagerId.trim() || null,
    remark: form.remark.trim() || undefined,
    serviceDetails: serviceDetailsPayload(),
  }
}

async function saveForm() {
  if (cancelledEditLocked.value && editing.value) {
    try {
      await updateInvoiceApi(
        editing.value.id,
        { remark: form.remark.trim() || '' },
        { silentError: true },
      )
      invalidateInvoicePdfCache(editing.value.id)
      await ElMessageBox.alert(t('invoice.updated'), t('invoice.edit'), {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      })
      formVisible.value = false
      await reloadListAndCounts()
    } catch (e) {
      const raw =
        e && typeof e === 'object' && 'response' in e
          ? (e as { response?: { data?: { message?: string | string[] } } }).response?.data
              ?.message
          : undefined
      const msg = Array.isArray(raw)
        ? raw.join('; ')
        : typeof raw === 'string' && raw.trim()
          ? raw
          : e instanceof Error && e.message
            ? e.message
            : t('common.error')
      await ElMessageBox.alert(msg, t('invoice.edit'), {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      })
    }
    return
  }
  if (isShortTermForm.value) {
    if (!form.customerId.trim()) {
      await ElMessageBox.alert(t('invoice.customerRequired'), t('common.tip'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      })
      return
    }
    if (!form.salesManagerId.trim()) {
      await ElMessageBox.alert(t('invoice.salesManagerRequired'), t('common.tip'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      })
      return
    }
    if (!form.roomId.trim()) {
      await ElMessageBox.alert(t('invoice.roomRequired'), t('common.tip'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      })
      return
    }
    if (
      buildingConflict(selectedShortRoom.value?.buildingId, selectedShortCustomer.value?.buildingId)
    ) {
      await alertCustomerBuildingMismatch()
      return
    }
    if (!form.rentalStartDate?.trim() || !form.rentalEndDate?.trim()) {
      await ElMessageBox.alert(t('invoice.rentalDatesRequired'), t('common.tip'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      })
      return
    }
  } else if (!form.contractId.trim()) {
    await ElMessageBox.alert(t('invoice.contractRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  if (!String(form.invoiceDate || '').trim()) {
    await ElMessageBox.alert(t('invoice.invoiceDateRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  if (!String(form.paymentDueDate || '').trim()) {
    await ElMessageBox.alert(t('invoice.paymentDueDateRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  if (!serviceDetailsPayload().length) {
    await ElMessageBox.alert(t('invoice.serviceDetailMinOne'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  try {
    const payload = payloadFromForm()
    const silent = isShortTermForm.value
    if (editing.value) {
      await updateInvoiceApi(editing.value.id, payload, { silentError: silent })
      invalidateInvoicePdfCache(editing.value.id)
      await ElMessageBox.alert(t('invoice.updated'), t('invoice.edit'), {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      })
    } else {
      await createInvoiceApi(payload, { silentError: silent })
      await ElMessageBox.alert(t('invoice.created'), t('invoice.create'), {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      })
    }
    formVisible.value = false
    await reloadListAndCounts()
  } catch (e) {
    if (!isShortTermForm.value) return
    const raw =
      e && typeof e === 'object' && 'response' in e
        ? (e as { response?: { data?: { message?: string | string[] } } }).response?.data
            ?.message
        : undefined
    const msg = Array.isArray(raw)
      ? raw.join('; ')
      : typeof raw === 'string' && raw.trim()
        ? raw
        : e instanceof Error && e.message
          ? e.message
          : 'Request failed'
    try {
      await ElMessageBox.alert(msg, t('invoice.createShortTerm'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      })
    } catch {
      /* dismiss */
    }
  }
}

function invoiceSourceLabel(row: InvoiceRecord) {
  return row.source === 'short_term'
    ? t('invoice.source.short_term')
    : t('invoice.source.contract')
}

async function onDelete(row: InvoiceRecord) {
  try {
    await ElMessageBox.confirm(
      t('invoice.deleteConfirm', { code: row.invoiceCode || row.id }),
      t('common.deleteTitle'),
      { type: 'warning' },
    )
    await deleteInvoiceApi(row.id)
    ElMessage.success(t('invoice.deleted'))
    await reloadListAndCounts()
  } catch {
    /* cancel */
  }
}

async function openDetail(row: InvoiceRecord, direction: 'ltr' | 'rtl' = 'rtl') {
  try {
    const { data } = await fetchInvoice(row.id)
    current.value = data
    detailDirection.value = direction
    drawerVisible.value = true
  } catch {
    /* interceptor */
  }
}

function openReceivablesSide(row: InvoiceRecord) {
  if (!row.receivableCount) return
  relatedListInvoice.value = row
  relatedReceivablesDrawer.value = true
}
function openReceiptsSide(row: InvoiceRecord) {
  if (!row.receiptCount) return
  relatedListInvoice.value = row
  relatedReceiptsDrawer.value = true
}
function openCashFlowsSide(row: InvoiceRecord) {
  if (!(row.cashFlowCount ?? 0)) return
  relatedListInvoice.value = row
  relatedCashFlowsVisible.value = true
}
async function openCashFlowSide(row: CashFlowRecord) {
  try {
    const { data } = await fetchCashFlow(row.id)
    cashFlowRecord.value = data
  } catch {
    cashFlowRecord.value = row
  }
  cashFlowDrawer.value = true
}
function openServiceDetailsSide(row: InvoiceRecord) {
  if (!row.serviceDetailCount) return
  relatedListInvoice.value = row
  relatedServiceDetailsDrawer.value = true
}
function onOpenReceivableFromRelated(row: ReceivableRecord) {
  void relationDrawers.value?.openReceivableSide(row.id)
}
function onOpenReceiptFromRelated(row: ReceiptRecord) {
  void relationDrawers.value?.openReceiptSide(row.id)
}
function onOpenServiceDetailFromRelated(row: InvoiceServiceDetailListRecord) {
  void relationDrawers.value?.openServiceDetailSide(row.id)
}

function onRowClick(row: InvoiceRecord, column: { type?: string } | undefined, event: Event) {
  if (column?.type === 'selection') return
  const el = event.target as HTMLElement | null
  if (el?.closest('.action-pills, button, a, .el-switch, input, textarea, .el-checkbox, .el-table-column--selection')) return
  void openDetail(row, 'rtl')
}

async function openContractSide(contractId?: string | null, _direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openContractSide(contractId)
}

async function openCustomerSide(customerId?: string | null, direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openCustomerSide(customerId, direction)
}

async function openRoomSide(roomId?: string | null, direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openRoomSide(roomId, direction)
}

async function openBuildingSide(buildingId?: string | null) {
  await relationDrawers.value?.openBuildingSide(buildingId)
}

function moneyOrDash(v: number | null | undefined): string {
  return v == null ? '—' : formatMoney(v)
}

const importInputRef = ref<HTMLInputElement | null>(null)
const {
  state: importState,
  percentage: importPercentage,
  importing,
  begin: beginImport,
  setTotal: setImportTotal,
  setPreparing: setImportPreparing,
  setProcessing: setImportProcessing,
  bump: bumpImport,
  appendIssues: appendImportIssues,
  finish: finishImport,
  fail: failImport,
  close: closeImport,
} = useImportProgress()

function onDataIoCommand(cmd: string | number) {
  if (cmd === 'import') {
    importInputRef.value?.click()
    return
  }
  if (cmd === 'template') {
    downloadImportTemplate()
    return
  }
  const scope = exportScopeFromCommand(cmd)
  if (scope) void exportInvoicesXlsx(scope)
}

function downloadImportTemplate() {
  const example = invoiceIoTemplateExampleRow(t)
  const ws = XLSX.utils.json_to_sheet([example])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Invoices')
  XLSX.writeFile(wb, 'invoices-import-template.xlsx')
  ElMessage.success(t('invoice.templateDone'))
}

async function exportInvoicesXlsx(scope: 'page' | 'filtered' | 'all') {
  try {
    exporting.value = true
    let rows: InvoiceRecord[]
    if (scope === 'page') {
      rows = [...list.value]
    } else {
      rows = await fetchExportRows(scope)
    }
    if (!rows.length) {
      ElMessage.warning(t('invoice.exportEmpty'))
      return
    }
    const sheetRows = rows.map((r) => invoiceToIoRow(r, t))
    const ws = XLSX.utils.json_to_sheet(sheetRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Invoices')
    const day = new Date().toISOString().slice(0, 10)
    XLSX.writeFile(wb, `invoices-${exportFileSuffix(scope)}-${day}.xlsx`)
    ElMessage.success(t('invoice.exportDone', { n: rows.length }))
  } catch {
    ElMessage.error(t('invoice.importFailed'))
  } finally {
    exporting.value = false
  }
}

async function onImportFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!perms.import) {
    ElMessage.warning(t('invoice.importAdminOnly'))
    return
  }

  beginImport({
    fileName: file.name,
    statKeys: ['created', 'skipped', 'failed'],
  })
  try {
    setImportPreparing()
    const buf = await file.arrayBuffer()
    const wb = XLSX.read(buf, { type: 'array' })
    const sheet = wb.Sheets[wb.SheetNames[0]]
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
    if (!rawRows.length) {
      finishImport({
        tone: 'warning',
        message: t('invoice.importEmpty'),
      })
      return
    }

    const payloads: InvoiceImportPayload[] = []
    for (const row of rawRows) {
      const parsed = rowToInvoiceIoPayload(row, t)
      if (!parsed) {
        bumpImport('skipped')
        appendImportIssues([
          {
            status: 'skipped',
            reason: t('common.importUi.parseSkipped'),
            keys: {
              合約編號: String(row['合約編號'] ?? row['合约编号'] ?? ''),
              發票編號: String(row['發票編號'] ?? row['发票编号'] ?? ''),
            },
          },
        ])
        continue
      }
      payloads.push(parsed)
    }

    setImportTotal(rawRows.length)
    const batches = chunkArray(payloads, IMPORT_BATCH_SIZE)
    let processed = importState.stats.skipped
    for (const batch of batches) {
      processed += batch.length
      setImportProcessing(Math.min(processed, rawRows.length))
      try {
        const { data } = await importInvoicesApi(batch)
        if (data.created) bumpImport('created', data.created)
        if (data.skipped) bumpImport('skipped', data.skipped)
        if (data.failed) bumpImport('failed', data.failed)
        appendImportIssues(data.issues)
      } catch (e) {
        bumpImport('failed', batch.length)
        const reason = importCatchReason(e, t('common.importUi.batchRequestFailed'))
        appendImportIssues(
          batch.map((it) => ({
            status: 'failed' as const,
            reason,
            keys: {
              合約編號: it.contractCode || '',
              發票編號: it.invoiceCode || '',
            },
          })),
        )
      }
    }

    await reloadListAndCounts()
    finishImport()
  } catch (e) {
    failImport(importCatchReason(e, t('invoice.importFailed')))
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head admin-page-head--with-chips">
      <RefreshListButton :loading="loading" @refresh="() => void reloadListAndCounts()" />
      <h2>{{ t('menu.invoices') }}</h2>
      <BuildingChipsRail
        :watch-key="`${sourceFilterChips.map((c) => `${c.key}:${c.count}`).join('|')}|${sourceFilter}|${depositFilter}|${sourceCounts.deposit}`"
      >
        <div class="building-chips" role="tablist" :aria-label="t('invoice.sourceFilterAria')">
          <button
            v-for="chip in sourceFilterChips"
            :key="chip.key ?? 'all'"
            type="button"
            class="building-chip"
            role="tab"
            :class="{ 'is-active': sourceFilter === chip.key }"
            :aria-selected="sourceFilter === chip.key"
            @click="setSourceFilter(chip.key)"
          >
            <span class="building-chip__name">{{ chip.label }}</span>
            <span class="building-chip__count">({{ chip.count }})</span>
          </button>
          <template v-if="sourceFilter === 'contract'">
            <span class="building-chips__sep" aria-hidden="true">|</span>
            <button
              type="button"
              class="building-chip"
              role="tab"
              :class="{ 'is-active': depositFilter }"
              :aria-selected="depositFilter"
              @click="toggleDepositFilter"
            >
              <span class="building-chip__name">{{ t('invoice.sourceFilterDeposit') }}</span>
              <span class="building-chip__count">({{ sourceCounts.deposit }})</span>
            </button>
          </template>
        </div>
      </BuildingChipsRail>
      <div class="head-actions">
        <el-input
          v-model="keyword"
          clearable
          class="head-search"
          :prefix-icon="Search"
          :placeholder="t('invoice.searchPlaceholder')"
        />
        <ClearTableFiltersButton :count="invoiceConditionCount" @clear="onClearInvoiceFilters" />
        <el-dropdown
          v-if="perms.whatsappTest"
          trigger="click"
          placement="bottom-end"
          popper-class="invoice-wa-test-popper"
          :disabled="!!sendingWhatsappId"
          @command="onWhatsappTestCommand"
        >
          <el-button
            v-admin-glow="perms.codes.whatsappTest"
            class="invoice-wa-test-btn"
            :loading="!!sendingWhatsappId"
          >
            <el-icon class="invoice-wa-test-btn__icon"><ChatDotRound /></el-icon>
            <span class="invoice-wa-test-btn__label">{{ t('invoice.whatsappTestSend') }}</span>
            <el-icon class="invoice-wa-test-btn__caret"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item :command="WA_TEST_CAT_REMINDER" class="invoice-wa-test-item">
                <span class="invoice-wa-test-item__icon invoice-wa-test-item__icon--reminder">
                  <el-icon><Bell /></el-icon>
                </span>
                <span class="invoice-wa-test-item__text">
                  <span class="invoice-wa-test-item__title">{{ t('invoice.whatsappTestReminder') }}</span>
                  <span class="invoice-wa-test-item__hint">{{ t('invoice.whatsappTestReminderHint') }}</span>
                </span>
              </el-dropdown-item>
              <el-dropdown-item :command="WA_TEST_CAT_LATE_FEE" class="invoice-wa-test-item">
                <span class="invoice-wa-test-item__icon invoice-wa-test-item__icon--late">
                  <el-icon><WarningFilled /></el-icon>
                </span>
                <span class="invoice-wa-test-item__text">
                  <span class="invoice-wa-test-item__title">{{ t('invoice.whatsappTestLateFee') }}</span>
                  <span class="invoice-wa-test-item__hint">{{ t('invoice.whatsappTestLateFeeHint') }}</span>
                </span>
              </el-dropdown-item>
              <el-dropdown-item :command="WA_TEST_CAT_MONTHLY" class="invoice-wa-test-item">
                <span class="invoice-wa-test-item__icon invoice-wa-test-item__icon--monthly">
                  <el-icon><Tickets /></el-icon>
                </span>
                <span class="invoice-wa-test-item__text">
                  <span class="invoice-wa-test-item__title">{{ t('invoice.whatsappTestMonthly') }}</span>
                  <span class="invoice-wa-test-item__hint">{{ t('invoice.whatsappTestMonthlyHint') }}</span>
                </span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button
          v-if="perms.send"
          v-admin-glow="perms.codes.send"
          class="invoice-batch-send-btn"
          :disabled="
            batchSending ||
            batchDeleting ||
            selectAllLoading ||
            !!sendingWhatsappId ||
            selectedCount === 0
          "
          @click="onBatchSendWhatsapp"
        >
          <el-icon class="invoice-head-btn__icon"><ChatDotRound /></el-icon>
          <span>{{ t('invoice.batchSend') }}</span>
        </el-button>
        <el-button
          v-if="perms.create"
          v-admin-glow="perms.codes.create"
          type="primary"
          class="lb-btn-primary invoice-create-btn"
          @click="openCreate"
        >
          <el-icon class="invoice-head-btn__icon"><Plus /></el-icon>
          <span>{{ t('invoice.create') }}</span>
        </el-button>
        <el-dropdown
          trigger="hover"
          placement="bottom-end"
          popper-class="room-io-popper"
          @command="onDataIoCommand"
        >
          <el-button class="room-io-btn" :aria-label="t('invoice.dataIo')" :loading="importing || exporting">
            <el-icon :size="16"><ExportIcon /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-if="perms.import" v-admin-glow="perms.codes.import" command="import">
                <el-icon><Upload /></el-icon>
                <span>{{ t('invoice.import') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="template">
                <el-icon><Download /></el-icon>
                <span>{{ t('invoice.downloadTemplate') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="export-page" divided>
                <el-icon><Download /></el-icon>
                <span>{{ t('common.exportPage') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="export-filtered">
                <el-icon><Download /></el-icon>
                <span>{{ t('common.exportFiltered') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="export-all">
                <el-icon><Download /></el-icon>
                <span>{{ t('common.exportAll') }}</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <input
          ref="importInputRef"
          type="file"
          class="room-io-file"
          accept=".xlsx,.xls,.csv"
          @change="onImportFile"
        />
      </div>
    </div>

    <div class="table-card">
      <div
        class="table-scroll"
        v-loading="loading"
        element-loading-background="rgba(247, 250, 248, 0.78)"
      >
        <el-table
          ref="tableRef"
          :key="`${tableLayoutKey}-${codeLayoutKey}-${invoiceActionColWidth}`"
          :data="list"
          row-key="id"
          height="100%"
          stripe
          border
          scrollbar-always-on
          style="width: 100%"
          @selection-change="onSelectionChange"
          @row-click="onRowClick"
        >
          <el-table-column
            type="selection"
            width="48"
            fixed="left"
            align="center"
            header-align="center"
            reserve-selection
          />
          <el-table-column
            type="index"
            :index="rowIndex"
            label="#"
            width="44"
            fixed="left"
            align="center"
            header-align="center"
          />
          <el-table-column
            :width="codeColW(t('invoice.fields.invoiceCode'), { interactive: true, samples: list.map((r) => r.invoiceCode) })"
            class-name="col-code"
            label-class-name="col-code"
            fixed="left"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.invoiceCode')"
                filterable
                sortable
                :options="invoiceCodeFilterOptions"
                :model-value="filters.invoiceCode || []"
                :sort-order="sortOrderOf('invoiceCode')"
                @update:model-value="(v) => setFilter('invoiceCode', v)"
                @update:sort-order="(v) => setSort('invoiceCode', v)"
              />
            </template>
            <template #default="{ row }">{{ row.invoiceCode || '—' }}</template>
          </el-table-column>
          <el-table-column
            :width="codeColW(t('invoice.fields.contractCode'), { interactive: true, samples: list.map((r) => r.contractCode) })"
            class-name="col-code"
            label-class-name="col-code"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.contractCode')"
                filterable
                sortable
                :options="contractCodeFilterOptions"
                :model-value="filters.contractCode || []"
                :sort-order="sortOrderOf('contractCode')"
                @update:model-value="(v) => setFilter('contractCode', v)"
                @update:sort-order="(v) => setSort('contractCode', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.contractId"
                type="button"
                class="fk-link"
                :title="row.contractCode"
                @click.stop="openContractSide(row.contractId)"
              >
                {{ row.contractCode || '—' }}
              </button>
              <span v-else>{{ row.contractCode || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('invoice.fields.customerName'), { interactive: true, kind: 'name' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.customerName')"
                filterable
                sortable
                :options="customerNameFilterOptions"
                :model-value="filters.customerName || []"
                :sort-order="sortOrderOf('customerName')"
                @update:model-value="(v) => setFilter('customerName', v)"
                @update:sort-order="(v) => setSort('customerName', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.customerId"
                type="button"
                class="fk-link"
                :title="row.customerName"
                @click.stop="openCustomerSide(row.customerId)"
              >
                {{ row.customerName || '—' }}
              </button>
              <span v-else>{{ row.customerName || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            v-if="!buildingScope.selectedId"
            prop="buildingName"
            :min-width="colW(t('invoice.fields.buildingName'), { interactive: true, contentMin: 180 })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.buildingName')"
                filterable
                sortable
                :options="buildingFilterOptions"
                :model-value="filters.buildingName || []"
                :sort-order="sortOrderOf('buildingName')"
                @update:model-value="(v) => setFilter('buildingName', v)"
                @update:sort-order="(v) => setSort('buildingName', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.buildingId"
                type="button"
                class="fk-link"
                @click.stop="openBuildingSide(row.buildingId)"
              >
                {{ row.buildingName || '—' }}
              </button>
              <span v-else>{{ row.buildingName || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="codeColW(t('invoice.fields.roomName'), { interactive: true, samples: list.map((r) => r.roomName || r.roomCode) })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.roomName')"
                filterable
                sortable
                :options="roomNameFilterOptions"
                :model-value="filters.roomName || []"
                :sort-order="sortOrderOf('roomName')"
                @update:model-value="(v) => setFilter('roomName', v)"
                @update:sort-order="(v) => setSort('roomName', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.roomId"
                type="button"
                class="fk-link"
                :title="row.roomName || row.roomCode"
                @click.stop="openRoomSide(row.roomId)"
              >
                {{ row.roomName || row.roomCode || '—' }}
              </button>
              <span v-else>{{ row.roomName || row.roomCode || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="
              plainLabelsColW(t('invoice.fields.invoiceType'), invoiceTypeWidthLabels, {
                interactive: true,
              })
            "
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.invoiceType')"
                filterable
                sortable
                :options="invoiceTypeFilterOptions"
                :model-value="filters.invoiceType || []"
                :sort-order="sortOrderOf('invoiceType')"
                @update:model-value="(v) => setFilter('invoiceType', v)"
                @update:sort-order="(v) => setSort('invoiceType', v)"
              />
            </template>
            <template #default="{ row }">{{ typeLabel(row.invoiceType) || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.amount'), { interactive: true, contentMin: 100 })"
            align="right"
            header-align="right"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.amount')"
                filterable
                sortable
                :options="amountFilterOptions"
                :model-value="filters.amount || []"
                :sort-order="sortOrderOf('amount')"
                @update:model-value="(v) => setFilter('amount', v)"
                @update:sort-order="(v) => setSort('amount', v)"
              />
            </template>
            <template #default="{ row }">{{ moneyOrDash(row.amount) }}</template>
          </el-table-column>
          <el-table-column
            :min-width="dateColW(t('invoice.fields.invoiceDate'), { interactive: true })"
            class-name="col-date"
            label-class-name="col-date"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.invoiceDate')"
                sortable
                date-range
                :model-value="filters.invoiceDate || []"
                :sort-order="sortOrderOf('invoiceDate')"
                :date-range-value="dateRangeOf('invoiceDate')"
                @update:sort-order="(v) => setSort('invoiceDate', v)"
                @update:model-value="(v) => setFilter('invoiceDate', v)"
                @update:date-range-value="(v) => setDateRange('invoiceDate', v)"
              />
            </template>
            <template #default="{ row }">{{ row.invoiceDate || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="dateColW(t('invoice.fields.paymentDueDate'), { interactive: true })"
            class-name="col-date"
            label-class-name="col-date"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.paymentDueDate')"
                sortable
                date-range
                :model-value="filters.paymentDueDate || []"
                :sort-order="sortOrderOf('paymentDueDate')"
                :date-range-value="dateRangeOf('paymentDueDate')"
                @update:sort-order="(v) => setSort('paymentDueDate', v)"
                @update:model-value="(v) => setFilter('paymentDueDate', v)"
                @update:date-range-value="(v) => setDateRange('paymentDueDate', v)"
              />
            </template>
            <template #default="{ row }">{{ row.paymentDueDate || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="
              statusColW(
                t('invoice.fields.status'),
                statusFilterOptions.map((o) => o.label),
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.status')"
                filterable
                sortable
                :options="statusFilterOptions"
                :model-value="filters.status || []"
                :sort-order="sortOrderOf('status')"
                @update:model-value="(v) => setFilter('status', v)"
                @update:sort-order="(v) => setSort('status', v)"
              />
            </template>
            <template #default="{ row }">
              <StatusBadge
                :tone="invoiceStatusTone(row.status)"
                :label="statusLabel(row.status)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="
              Math.max(
                96,
                statusColW(
                  t('invoice.fields.collectionStatus'),
                  collectionStatusFilterOptions.map((o) => o.label),
                ) - 18,
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.collectionStatus')"
                filterable
                sortable
                :options="collectionStatusFilterOptions"
                :model-value="filters.collectionStatus || []"
                :sort-order="sortOrderOf('collectionStatus')"
                @update:model-value="(v) => setFilter('collectionStatus', v)"
                @update:sort-order="(v) => setSort('collectionStatus', v)"
              />
            </template>
            <template #default="{ row }">
              <StatusBadge
                :tone="collectionStatusTone(row.collectionStatus)"
                :label="collectionStatusLabel(row.collectionStatus)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.salesManager'), { interactive: true, contentMin: 100 })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.salesManager')"
                filterable
                sortable
                :options="salesManagerFilterOptions"
                :model-value="filters.salesManager || []"
                :sort-order="sortOrderOf('salesManager')"
                @update:model-value="(v) => setFilter('salesManager', v)"
                @update:sort-order="(v) => setSort('salesManager', v)"
              />
            </template>
            <template #default="{ row }">{{ row.salesManager || '—' }}</template>
          </el-table-column>
          <el-table-column
            :label="t('invoice.fields.remark')"
            :min-width="textColW(t('invoice.fields.remark'), { kind: 'long' })"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ formatInvoiceRemarkInline(row.remark, t) || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="statusColW(t('invoice.fields.source'), [t('invoice.source.contract'), t('invoice.source.short_term')])"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.source')"
                filterable
                sortable
                :options="sourceColumnFilterOptions"
                :model-value="filters.source || []"
                :sort-order="sortOrderOf('source')"
                @update:model-value="(v) => setFilter('source', v)"
                @update:sort-order="(v) => setSort('source', v)"
              />
            </template>
            <template #default="{ row }">
              <StatusBadge
                :tone="row.source === 'short_term' ? 'signing' : 'idle'"
                :label="invoiceSourceLabel(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.serviceDetailCount'), { interactive: true, contentMin: 96 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.serviceDetailCount')"
                sortable
                :sort-order="sortOrderOf('serviceDetailCount')"
                @update:sort-order="(v) => setSort('serviceDetailCount', v)"
              />
            </template>
            <template #default="{ row }">
              <CountListPill
                :count="row.serviceDetailCount ?? 0"
                @click="openServiceDetailsSide(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.receivableCount'), { interactive: true, contentMin: 80 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.receivableCount')"
                sortable
                :sort-order="sortOrderOf('receivableCount')"
                @update:sort-order="(v) => setSort('receivableCount', v)"
              />
            </template>
            <template #default="{ row }">
              <CountListPill :count="row.receivableCount ?? 0" @click="openReceivablesSide(row)" />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.receiptCount'), { interactive: true, contentMin: 80 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.receiptCount')"
                sortable
                :sort-order="sortOrderOf('receiptCount')"
                @update:sort-order="(v) => setSort('receiptCount', v)"
              />
            </template>
            <template #default="{ row }">
              <CountListPill :count="row.receiptCount ?? 0" @click="openReceiptsSide(row)" />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('invoice.fields.cashFlowCount'), { interactive: true, contentMin: 88 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader :label="t('invoice.fields.cashFlowCount')" />
            </template>
            <template #default="{ row }">
              <CountListPill :count="row.cashFlowCount ?? 0" @click="openCashFlowsSide(row)" />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="
              statusColW(
                t('invoice.fields.billingKind'),
                billingKindFilterOptions.map((o) => o.label),
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('invoice.fields.billingKind')"
                filterable
                sortable
                :sort-order="sortOrderOf('billingKind')"
                :options="billingKindFilterOptions"
                :model-value="filters.billingKind || []"
                @update:sort-order="(v) => setSort('billingKind', v)"
                @update:model-value="(v) => setFilter('billingKind', v)"
              />
            </template>
            <template #default="{ row }">
              <StatusBadge
                :tone="invoiceBillingKindTone(row.billingKind)"
                :label="billingKindLabel(row.billingKind)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="auditUserColWidth"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('common.createdBy')"
                filterable
                sortable
                :options="createdByFilterOptions"
                :model-value="filters.createdBy || []"
                :sort-order="sortOrderOf('createdBy')"
                @update:model-value="(v) => setFilter('createdBy', v)"
                @update:sort-order="(v) => setSort('createdBy', v)"
              />
            </template>
            <template #default="{ row }">{{ row.createdBy || '—' }}</template>
          </el-table-column>
          <el-table-column
            :width="datetimeColWidth"
            class-name="col-datetime"
            label-class-name="col-datetime"
          >
            <template #header>
              <TableColumnHeader
                :label="t('common.createdAt')"
                sortable
                date-range
                :model-value="filters.createdAt || []"
                :sort-order="sortOrderOf('createdAt')"
                :date-range-value="dateRangeOf('createdAt')"
                @update:sort-order="(v) => setSort('createdAt', v)"
                @update:model-value="(v) => setFilter('createdAt', v)"
                @update:date-range-value="(v) => setDateRange('createdAt', v)"
              />
            </template>
            <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column
            :label="t('common.actions')"
            :width="invoiceActionColWidth"
            fixed="right"
            class-name="col-actions"
            label-class-name="col-actions"
          >
            <template #default="{ row }">
              <div class="action-pills" @click.stop>
                <ActionDetailButton @click="openDetail(row)" />
                <button
                  type="button"
                  class="action-pill action-pill--leave"
                  :disabled="printingInvoiceId === row.id"
                  @mouseenter="prefetchInvoicePdfApi(row.id)"
                  @focus="prefetchInvoicePdfApi(row.id)"
                  @click.stop="onPrintInvoice(row)"
                >
                  {{ t('invoice.printInvoice') }}
                </button>
                <button
                  v-if="perms.update"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--edit"
                  @click.stop="openEdit(row)"
                >
                  {{ t('common.edit') }}
                </button>
                <button
                  v-if="perms.send"
                  v-admin-glow="perms.codes.send"
                  type="button"
                  class="action-pill action-pill--info"
                  :disabled="
                    batchSending || sendingWhatsappId === row.id || row.status === '已取消'
                  "
                  @click.stop="onResendInvoice(row)"
                >
                  {{ t('invoice.resendInvoice') }}
                </button>
                <button
                  v-if="refundPerms.create"
                  v-admin-glow="refundPerms.codes.create"
                  type="button"
                  class="action-pill action-pill--accent"
                  :disabled="!canRefundInvoice(row)"
                  @click.stop="openRefund(row)"
                >
                  {{ t('invoice.refund') }}
                </button>
                <button
                  v-if="perms.update"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--cancel-contract"
                  :disabled="!canCancelInvoice(row) || cancellingInvoiceId === row.id"
                  @click.stop="onCancelInvoice(row)"
                >
                  {{ t('invoice.cancel') }}
                </button>
                <button
                  v-if="perms.delete" v-admin-glow="perms.codes.delete"
                  type="button"
                  class="action-pill action-pill--danger"
                  @click.stop="onDelete(row)"
                >
                  {{ t('common.delete') }}
                </button>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <div class="table-pagination">
        <TablePagination
          v-model:page="page"
          v-model:page-size="pageSize"
          :total="total"
          :page-sizes="pageSizes"
          :selected-count="selectedCount"
          enable-select-all
          :select-all-loading="selectAllLoading"
          @select-all="onSelectAll"
          @clear-selection="clearSelection"
        >
          <template v-if="perms.batchDelete || userStore.isSuperAdmin" #batch>
            <button
              v-if="userStore.isSuperAdmin"
              type="button"
              class="lb-pager__batch-btn lb-pager__batch-btn--primary"
              :disabled="batchEditing || batchDeleting || batchSending || selectAllLoading"
              @click="openBatchEdit"
            >
              {{ t('invoice.batchEdit.action') }}
            </button>
            <button
              v-if="perms.batchDelete"
              v-admin-glow="perms.codes.batchDelete"
              type="button"
              class="lb-pager__batch-btn"
              :disabled="batchDeleting || batchEditing || batchSending || selectAllLoading"
              @click="onBatchDelete"
            >
              {{ t('common.batchDelete') }}
            </button>
          </template>
        </TablePagination>
      </div>
    </div>

    <InvoiceRefundDialog
      v-model="refundDialogVisible"
      :invoice="refundTarget"
      @done="reloadListAndCounts"
    />

    <InvoiceDetailDrawer
      v-model="drawerVisible"
      :record="current"
      :desktop-direction="detailDirection"
      @open-contract="(id) => openContractSide(id, 'ltr')"
      @open-customer="(id) => openCustomerSide(id, 'ltr')"
      @open-room="(id) => openRoomSide(id, 'ltr')"
      @open-receivable-ref="
        ({ code, invoiceId }) =>
          relationDrawers?.openReceivableByCode(code, { invoiceId })
      "
      @open-receivables="openReceivablesSide"
      @open-receipts="openReceiptsSide"
      @open-cash-flows="openCashFlowsSide"
      @open-service-details="openServiceDetailsSide"
    />
    <RelatedServiceDetailsDrawer
      v-model="relatedServiceDetailsDrawer"
      :invoice-id="relatedListInvoice?.id"
      :title-context="relatedListInvoice?.invoiceCode || ''"
      desktop-direction="ltr"
      @open-service-detail="onOpenServiceDetailFromRelated"
    />
    <RelatedReceivablesDrawer
      v-model="relatedReceivablesDrawer"
      :invoice-id="relatedListInvoice?.id"
      :title-context="relatedListInvoice?.invoiceCode || ''"
      desktop-direction="ltr"
      @open-receivable="onOpenReceivableFromRelated"
      @open-invoice="(id) => relationDrawers?.openInvoiceSide(id)"
      @open-contract="(id) => relationDrawers?.openContractSide(id)"
      @changed="reloadListAndCounts"
    />
    <RelatedReceiptsDrawer
      v-model="relatedReceiptsDrawer"
      :invoice-id="relatedListInvoice?.id"
      :title-context="relatedListInvoice?.invoiceCode || ''"
      desktop-direction="ltr"
      @open-receipt="onOpenReceiptFromRelated"
      @open-receipt-by-id="(id) => relationDrawers?.openReceiptSide(id)"
      @open-invoice="(id) => relationDrawers?.openInvoiceSide(id)"
      @open-contract="(id) => relationDrawers?.openContractSide(id)"
      @open-receivable="(id) => relationDrawers?.openReceivableSide(id)"
      @changed="reloadListAndCounts"
    />
    <RelatedEntityDrawers ref="relationDrawers" @changed="reloadListAndCounts" />
    <RelatedCashFlowsDrawer
      v-model="relatedCashFlowsVisible"
      :invoice-id="relatedListInvoice?.id"
      :title-context="relatedListInvoice?.invoiceCode || ''"
      desktop-direction="ltr"
      @open-cash-flow="openCashFlowSide"
      @open-receipt="(id) => relationDrawers?.openReceiptSide(id)"
      @open-refund-order="(id) => relationDrawers?.openRefundOrderSide(id)"
    />
    <CashFlowDetailDrawer
      v-model="cashFlowDrawer"
      :record="cashFlowRecord"
      @open-contract="(id) => relationDrawers?.openContractSide(id)"
      @open-customer="(id) => relationDrawers?.openCustomerSide(id)"
      @open-receipt="(id) => relationDrawers?.openReceiptSide(id)"
      @open-refund-order="(id) => relationDrawers?.openRefundOrderSide(id)"
    />

    <el-dialog
      v-model="formVisible"
      :title="
        editing
          ? isShortTermForm
            ? t('invoice.editShortTerm')
            : t('invoice.edit')
          : t('invoice.create')
      "
      :width="dialogWidth"
      :fullscreen="isMobile"
      destroy-on-close
      class="lb-dialog"
    >
      <div v-if="!editing" class="invoice-source-switch">
        <el-radio-group
          :model-value="formSource"
          class="lb-yesno-seg invoice-source-seg"
          @change="onCreateSourceTabChange"
        >
          <el-radio-button value="contract">{{ t('invoice.createContract') }}</el-radio-button>
          <el-radio-button value="short_term">{{ t('invoice.createShortTerm') }}</el-radio-button>
        </el-radio-group>
      </div>
      <el-form label-position="top" class="invoice-form">
        <div v-if="isShortTermForm" class="form-grid">
          <el-form-item :label="t('invoice.fields.invoiceCode')">
            <el-input
              v-model="form.invoiceCode"
              disabled
              :placeholder="editing ? undefined : t('invoice.codeAutoHint')"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.customerName')" required>
            <SelectWithViewAction
              clearable
              :disabled="!form.customerId"
              @view="openCustomerSide(form.customerId, 'ltr')"
            >
              <el-select
                ref="shortCustomerSelectRef"
                v-model="form.customerId"
                clearable
                value-on-clear=""
                filterable
                remote
                reserve-keyword
                fit-input-width
                style="width: 100%"
                popper-class="invoice-short-customer-select-popper"
                :remote-method="searchShortCustomersRemote"
                :loading="shortCustomerLoading"
                :placeholder="t('invoice.fields.customerName')"
                :disabled="cancelledEditLocked"
                @visible-change="onShortCustomerSelectVisible"
                @change="onShortCustomerChange"
              >
                <el-option
                  v-for="c in shortCustomers"
                  :key="c.id"
                  :label="shortCustomerOptionLabel(c)"
                  :value="c.id"
                  :title="shortCustomerOptionLabel(c)"
                >
                  <span class="select-option-ellipsis" :title="shortCustomerOptionLabel(c)">
                    {{ shortCustomerOptionLabel(c) }}
                  </span>
                </el-option>
                <template #empty>
                  <div class="invoice-short-room-empty">{{ t('invoice.shortCustomerEmpty') }}</div>
                </template>
                <template v-if="customerPerms.create" #footer>
                  <button
                    v-admin-glow="customerPerms.codes.create"
                    type="button"
                    class="contract-select-create"
                    @mousedown.stop.prevent
                    @click.stop="openQuickCreateCustomer"
                  >
                    {{ t('invoice.quickCreateCustomer') }}
                  </button>
                </template>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.salesManager')" required>
            <el-select
              v-model="form.salesManagerId"
              clearable
              value-on-clear=""
              filterable
              fit-input-width
              style="width: 100%"
              popper-class="invoice-sales-manager-select-popper"
              :placeholder="t('invoice.fields.salesManager')"
              :disabled="cancelledEditLocked"
            >
              <el-option
                v-for="u in users"
                :key="u.id"
                :label="userOptionLabel(u)"
                :value="u.id"
                :title="userOptionLabel(u)"
              >
                <span class="select-option-ellipsis" :title="userOptionLabel(u)">
                  {{ userOptionLabel(u) }}
                </span>
              </el-option>
            </el-select>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.roomName')" required>
            <SelectWithViewAction
              clearable
              :disabled="!form.roomId || !!editing"
              @view="openRoomSide(form.roomId, 'ltr')"
            >
              <el-select
                ref="shortRoomSelectRef"
                v-model="form.roomId"
                clearable
                value-on-clear=""
                filterable
                remote
                reserve-keyword
                style="width: 100%"
                popper-class="invoice-short-room-select-popper"
                :remote-method="searchShortRoomsRemote"
                :loading="shortRoomLoading"
                :placeholder="t('invoice.fields.roomName')"
                :disabled="!!editing"
                @visible-change="onShortRoomSelectVisible"
              >
                <template #header>
                  <div
                    class="invoice-short-room-filters"
                    role="group"
                    :aria-label="t('invoice.shortRoomFilterAria')"
                    @mousedown.stop="armShortRoomSuppressClose"
                    @click.stop
                  >
                    <el-select
                      v-if="shortRoomShowBuildingFilter"
                      :model-value="shortRoomBuildingId || undefined"
                      size="small"
                      clearable
                      value-on-clear=""
                      filterable
                      :teleported="false"
                      class="invoice-short-room-filter-select"
                      popper-class="invoice-short-room-filter-popper"
                      :popper-style="shortRoomFilterPopperStyle"
                      :placeholder="t('invoice.shortRoomFilterBuildingAll')"
                      @mousedown.stop="armShortRoomSuppressClose"
                      @visible-change="onShortRoomFilterVisible"
                      @change="onShortRoomBuildingFilterChange"
                    >
                      <el-option
                        v-for="b in buildingScope.options"
                        :key="b.id"
                        :label="b.name"
                        :value="b.id"
                        :title="b.name"
                      >
                        <span class="select-option-ellipsis" :title="b.name">{{ b.name }}</span>
                      </el-option>
                    </el-select>
                    <el-select
                      :model-value="shortRoomSizeRangeId || undefined"
                      size="small"
                      clearable
                      value-on-clear=""
                      :teleported="false"
                      class="invoice-short-room-filter-select"
                      popper-class="invoice-short-room-filter-popper"
                      :popper-style="shortRoomFilterPopperStyle"
                      :placeholder="t('invoice.shortRoomFilterSizeAll')"
                      @mousedown.stop="armShortRoomSuppressClose"
                      @visible-change="onShortRoomFilterVisible"
                      @change="onShortRoomSizeFilterChange"
                    >
                      <el-option
                        v-for="o in shortRoomSizeOptions"
                        :key="o.id"
                        :label="o.label"
                        :value="o.id"
                        :title="o.label"
                      >
                        <span class="select-option-ellipsis" :title="o.label">{{ o.label }}</span>
                      </el-option>
                    </el-select>
                  </div>
                </template>
                <el-option
                  v-for="r in shortRooms"
                  :key="r.id"
                  :label="shortRoomOptionLabel(r)"
                  :value="r.id"
                  :title="shortRoomOptionLabel(r)"
                >
                  <div class="contract-room-option">
                    <span class="select-option-ellipsis" :title="shortRoomOptionLabel(r)">
                      {{ shortRoomOptionLabel(r) }}
                    </span>
                    <span
                      v-if="shortRoomSizeLabel(r)"
                      class="invoice-short-room-option__size"
                    >
                      {{ shortRoomSizeLabel(r) }}
                    </span>
                  </div>
                </el-option>
                <!-- remote + 无选项时 EP 会藏下拉且 expanded 卡死；有 empty 槽才会保持展开 -->
                <template #empty>
                  <div class="invoice-short-room-empty">{{ t('invoice.shortRoomEmpty') }}</div>
                </template>
                <template v-if="!editing && roomPerms.create" #footer>
                  <button
                    v-admin-glow="roomPerms.codes.create"
                    type="button"
                    class="contract-select-create"
                    @mousedown.stop.prevent
                    @click.stop="openQuickCreateRoom"
                  >
                    {{ t('invoice.quickCreateRoom') }}
                  </button>
                </template>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.invoiceDate')" required>
            <el-date-picker
              v-model="form.invoiceDate"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.paymentDueDate')" required>
            <el-date-picker
              v-model="form.paymentDueDate"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.rentalStartDate')" required>
            <el-date-picker
              v-model="form.rentalStartDate"
              type="datetime"
              format="YYYY-MM-DD HH:mm"
              value-format="YYYY-MM-DD HH:mm"
              class="invoice-rental-datetime"
              popper-class="invoice-rental-datetime-popper"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.rentalEndDate')" required>
            <el-date-picker
              v-model="form.rentalEndDate"
              type="datetime"
              format="YYYY-MM-DD HH:mm"
              value-format="YYYY-MM-DD HH:mm"
              class="invoice-rental-datetime"
              popper-class="invoice-rental-datetime-popper"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.amount')" required>
            <el-input-number
              :model-value="feeAmountTotal"
              :min="0"
              :precision="2"
              :controls="false"
              disabled
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item v-if="editing" :label="t('invoice.fields.status')">
            <el-select
              clearable
              value-on-clear=""
              v-model="form.status"
              fit-input-width
              style="width: 100%"
              popper-class="invoice-status-select-popper"
              :disabled="cancelledEditLocked"
            >
              <el-option
                v-for="s in INVOICE_STATUSES"
                :key="s"
                :label="statusLabel(s)"
                :value="s"
              />
            </el-select>
          </el-form-item>
        </div>

        <div v-else class="form-grid">
          <!-- 发票编号在合约左侧：新增预览自动编号（不可编辑，灰色）；选合约后带房间后缀；编辑只读原号 -->
          <el-form-item :label="t('invoice.fields.invoiceCode')">
            <el-input
              v-model="form.invoiceCode"
              disabled
              :placeholder="editing ? undefined : t('invoice.codeAutoHint')"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.contractCode')" required>
            <SelectWithViewAction
              clearable
              :disabled="!form.contractId"
              @view="openContractSide(form.contractId, 'ltr')"
            >
              <el-select
                clearable
                value-on-clear=""
                v-model="form.contractId"
                filterable
                remote
                reserve-keyword
                fit-input-width
                style="width: 100%"
                popper-class="invoice-contract-select-popper"
                :placeholder="t('invoice.fields.contractCode')"
                :disabled="!!editing"
                :remote-method="searchContractsRemote"
                :loading="contractSelectLoading"
                @visible-change="onContractSelectVisible"
              >
                <el-option
                  v-for="c in contractSelectOptions"
                  :key="c.id"
                  :label="contractOptionLabel(c)"
                  :value="c.id"
                  :title="contractOptionLabel(c)"
                >
                  <span class="select-option-ellipsis" :title="contractOptionLabel(c)">
                    {{ contractOptionLabel(c) }}
                  </span>
                </el-option>
                <template #empty>
                  <div class="invoice-short-room-empty">{{ t('invoice.contractSelectEmpty') }}</div>
                </template>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.customerName')">
            <SelectWithViewAction
              control="input"
              :disabled="!(selectedContract?.customerId || editing?.customerId)"
              @view="
                openCustomerSide(selectedContract?.customerId || editing?.customerId, 'ltr')
              "
            >
              <el-input
                :model-value="selectedContract?.customerName || editing?.customerName || ''"
                disabled
              />
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.roomName')">
            <SelectWithViewAction
              control="input"
              :disabled="!(selectedContract?.roomId || editing?.roomId)"
              @view="openRoomSide(selectedContract?.roomId || editing?.roomId, 'ltr')"
            >
              <el-input
                :model-value="
                  selectedContract
                    ? `${selectedContract.roomCode}${selectedContract.roomName ? ' · ' + selectedContract.roomName : ''}`
                    : editing
                      ? `${editing.roomCode}${editing.roomName ? ' · ' + editing.roomName : ''}`
                      : ''
                "
                disabled
              />
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.invoiceType')">
            <el-select
              clearable
              value-on-clear=""
              v-model="form.invoiceType"
              fit-input-width
              style="width: 100%"
              popper-class="invoice-type-select-popper"
              :disabled="cancelledEditLocked"
            >
              <el-option
                v-for="s in CONTRACT_INVOICE_TYPES"
                :key="s"
                :label="typeLabel(s)"
                :value="s"
              />
            </el-select>
          </el-form-item>
          <!-- 新增固定已开票，不展示；编辑可改状态 -->
          <el-form-item v-if="editing" :label="t('invoice.fields.status')">
            <el-select
              clearable
              value-on-clear=""
              v-model="form.status"
              fit-input-width
              style="width: 100%"
              popper-class="invoice-status-select-popper"
              :disabled="cancelledEditLocked"
            >
              <el-option
                v-for="s in INVOICE_STATUSES"
                :key="s"
                :label="statusLabel(s)"
                :value="s"
              />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('invoice.fields.amount')" required>
            <el-input-number
              :model-value="feeAmountTotal"
              :min="0"
              :precision="2"
              :controls="false"
              disabled
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.invoiceDate')" required>
            <el-date-picker
              v-model="form.invoiceDate"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
          <el-form-item :label="t('invoice.fields.paymentDueDate')" required>
            <el-date-picker
              v-model="form.paymentDueDate"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
              :disabled="cancelledEditLocked"
            />
          </el-form-item>
        </div>

        <section class="form-section form-section--fees">
          <div class="period-section-head">
            <div class="period-section-head__left">
              <h3>{{ t('invoice.sections.serviceDetails') }}</h3>
              <el-button
                type="primary"
                size="small"
                plain
                :icon="Plus"
                class="period-add-btn"
                :disabled="cancelledEditLocked"
                @click="addFeeRow"
              >
                {{ t('invoice.addServiceDetailRow') }}
              </el-button>
            </div>
            <div v-if="feeRows.length > FEE_PAGE_SIZE" class="period-table-pager">
              <el-pagination
                v-model:current-page="feePage"
                :page-size="FEE_PAGE_SIZE"
                :total="feeRows.length"
                layout="total, prev, pager, next"
                small
                background
                class="period-pager"
              />
            </div>
          </div>
          <div class="period-table-wrap">
            <div
              class="period-table fee-table"
              role="table"
              :style="{ '--period-page-size': FEE_PAGE_SIZE }"
            >
              <div class="period-table__head" role="row">
                <div class="period-table__cell period-table__cell--index" role="columnheader">#</div>
                <div class="period-table__cell fee-table__cell--desc" role="columnheader">
                  <span class="req">*</span>{{ t('invoice.fields.feeDescription') }}
                </div>
                <div class="period-table__cell fee-table__cell--qty" role="columnheader">
                  <span class="req">*</span>{{ t('invoice.fields.feeQuantity') }}
                </div>
                <div class="period-table__cell fee-table__cell--unit" role="columnheader">
                  <span class="req">*</span>{{ t('invoice.fields.feeUnitAmount') }}
                </div>
                <div class="period-table__cell fee-table__cell--sub" role="columnheader">
                  {{ t('invoice.fields.feeSubtotal') }}
                </div>
                <div class="period-table__cell fee-table__cell--remark" role="columnheader">
                  {{ t('invoice.fields.feeRemark') }}
                </div>
                <div class="period-table__cell fee-table__cell--actions" role="columnheader"></div>
              </div>
              <div
                class="period-table__body"
                :class="{ 'period-table__body--fixed': feeRows.length > FEE_PAGE_SIZE }"
              >
                <div
                  v-for="{ row: fee, index: idx } in pagedFeeRows"
                  :key="fee.uid"
                  class="period-table__row"
                  role="row"
                  :class="{
                    'is-dragging': dragFeeUid === fee.uid,
                    'is-drag-over': dragOverFeeUid === fee.uid,
                    'is-editing-index': editingFeeIndexUid === fee.uid,
                  }"
                  @dragover="onFeeDragOver(fee.uid, $event)"
                  @drop="onFeeDrop(fee.uid, $event)"
                  @dragleave="dragOverFeeUid === fee.uid && (dragOverFeeUid = null)"
                >
                  <div
                    class="period-table__cell period-table__cell--index"
                    :class="{ 'is-editing-index': editingFeeIndexUid === fee.uid }"
                    role="cell"
                  >
                    <button
                      type="button"
                      class="period-row__handle"
                      :draggable="!cancelledEditLocked"
                      :disabled="cancelledEditLocked"
                      :title="t('invoice.dragServiceDetail')"
                      aria-label="drag"
                      @dragstart="onFeeDragStart(fee.uid, $event)"
                      @dragend="onFeeDragEnd"
                    >
                      <el-icon :size="14"><Rank /></el-icon>
                    </button>
                    <input
                      v-if="editingFeeIndexUid === fee.uid"
                      ref="feeIndexInputRef"
                      :value="editingFeeIndexDraft"
                      class="period-row__index-input"
                      type="text"
                      inputmode="numeric"
                      pattern="[0-9]*"
                      maxlength="4"
                      :aria-label="t('invoice.editServiceDetailIndex')"
                      @input="onFeeIndexDraftInput"
                      @keydown="onFeeIndexKeydown"
                      @blur="commitEditFeeIndex"
                    />
                    <button
                      v-else
                      type="button"
                      class="period-row__index"
                      :title="t('invoice.editServiceDetailIndexHint')"
                      @dblclick.stop="startEditFeeIndex(fee.uid, idx)"
                    >
                      {{ idx + 1 }}
                    </button>
                  </div>
                  <div class="period-table__cell fee-table__cell--desc" role="cell">
                    <el-input
                      v-model="fee.description"
                      type="textarea"
                      :rows="2"
                      resize="none"
                      class="fee-table__textarea"
                      :placeholder="t('invoice.fields.feeDescription')"
                      :disabled="cancelledEditLocked"
                    />
                  </div>
                  <div class="period-table__cell fee-table__cell--qty" role="cell">
                    <el-input-number
                      v-model="fee.quantity"
                      :min="0"
                      :precision="2"
                      controls-position="right"
                      style="width: 100%"
                      :disabled="cancelledEditLocked"
                    />
                  </div>
                  <div class="period-table__cell fee-table__cell--unit" role="cell">
                    <el-input-number
                      v-model="fee.unitAmount"
                      :min="0"
                      :precision="2"
                      controls-position="right"
                      style="width: 100%"
                      :disabled="cancelledEditLocked"
                    />
                  </div>
                  <div class="period-table__cell fee-table__cell--sub" role="cell">
                    {{ formatMoney(feeSubtotal(fee)) }}
                  </div>
                  <div class="period-table__cell fee-table__cell--remark" role="cell">
                    <el-input
                      v-model="fee.remark"
                      type="textarea"
                      :rows="2"
                      resize="none"
                      class="fee-table__textarea"
                      :placeholder="t('invoice.fields.feeRemark')"
                      :disabled="cancelledEditLocked"
                    />
                  </div>
                  <div class="period-table__cell fee-table__cell--actions" role="cell">
                    <el-button
                      type="danger"
                      link
                      :icon="Delete"
                      :disabled="cancelledEditLocked"
                      @click="removeFeeRow(idx)"
                    />
                  </div>
                </div>
                <div v-if="!feeRows.length" class="fee-table__empty">
                  {{ t('invoice.noServiceDetailRows') }}
                </div>
              </div>
            </div>
          </div>
        </section>

        <el-form-item :label="t('invoice.fields.remark')" class="invoice-form__remark">
          <el-input v-model="form.remark" type="textarea" :autosize="{ minRows: 2, maxRows: 12 }" />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button :loading="previewingDraft" @click="onPreviewInvoiceDraft">
            {{ t('invoice.previewInvoice') }}
          </el-button>
          <el-button :disabled="previewingDraft" @click="formVisible = false">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            class="lb-btn-primary"
            :disabled="previewingDraft"
            @click="saveForm"
          >
            {{ t('common.save') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <CustomerCreateDialog
      v-model="quickCreateCustomerVisible"
      :default-building-id="shortTermFormScopeBuildingId()"
      @saved="onQuickCustomerCreated"
    />
    <RoomCreateDialog
      v-model="quickCreateRoomVisible"
      :default-building-id="shortTermFormScopeBuildingId()"
      default-allow-short-term
      @saved="onQuickRoomCreated"
    />

    <ImportProgressDialog
      v-model="importState.visible"
      :phase="importState.phase"
      :file-name="importState.fileName"
      :total="importState.total"
      :current="importState.current"
      :percentage="importPercentage"
      :status-key="importState.statusKey"
      :stats="importState.stats"
      :result-tone="importState.resultTone"
      :result-message="importState.resultMessage"
      :result-stat-keys="importState.resultStatKeys"
      :issues="importState.issues"
      @close="closeImport"
    />

    <BatchProgressDialog
      v-model="batchState.visible"
      :phase="batchState.phase"
      :total="batchState.total"
      :current="batchState.current"
      :percentage="batchPercentage"
      :ok="batchState.ok"
      :fail="batchState.fail"
      :result-tone="batchState.resultTone"
      :ui-key="batchUiKey"
      :failures="batchFailures"
      :allow-resend="batchUiKey === 'invoice.batchSendUi' && perms.send"
      :resending-id="batchResendingId"
      :resending-all="batchResendingAll"
      @close="onCloseBatch"
      @resend="onBatchFailureResend"
      @resend-all="onBatchFailureResendAll"
    />

    <el-dialog
      v-model="batchEditVisible"
      :title="t('invoice.batchEdit.title')"
      width="560px"
      class="lb-dialog"
      destroy-on-close
    >
      <p class="form-hint" style="margin-top: 0">
        {{ t('invoice.batchEdit.hint', { n: selectedCount }) }}
      </p>
      <div class="batch-edit-fields">
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.invoiceType">
            {{ t('invoice.fields.invoiceType') }}
          </el-checkbox>
          <el-select
            v-model="batchEditForm.invoiceType"
            clearable
            value-on-clear=""
            fit-input-width
            :disabled="!batchEditEnable.invoiceType"
            :placeholder="t('common.pleaseSelect')"
            style="width: 100%"
          >
            <el-option
              v-for="opt in invoiceTypeFilterOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.description">
            {{ t('invoice.fields.description') }}
          </el-checkbox>
          <el-input
            v-model="batchEditForm.description"
            type="textarea"
            :rows="2"
            :disabled="!batchEditEnable.description"
            :placeholder="t('invoice.fields.description')"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.amount">
            {{ t('invoice.fields.amount') }}
          </el-checkbox>
          <el-input-number
            v-model="batchEditForm.amount"
            :min="0"
            :precision="2"
            :step="100"
            :disabled="!batchEditEnable.amount"
            controls-position="right"
            style="width: 100%"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.status">
            {{ t('invoice.fields.status') }}
          </el-checkbox>
          <el-select
            v-model="batchEditForm.status"
            clearable
            value-on-clear=""
            fit-input-width
            :disabled="!batchEditEnable.status"
            :placeholder="t('common.pleaseSelect')"
            style="width: 100%"
          >
            <el-option
              v-for="opt in statusFilterOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.invoiceDate">
            {{ t('invoice.fields.invoiceDate') }}
          </el-checkbox>
          <el-date-picker
            v-model="batchEditForm.invoiceDate"
            type="date"
            value-format="YYYY-MM-DD"
            :teleported="false"
            :disabled="!batchEditEnable.invoiceDate"
            style="width: 100%"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.paymentDueDate">
            {{ t('invoice.fields.paymentDueDate') }}
          </el-checkbox>
          <el-date-picker
            v-model="batchEditForm.paymentDueDate"
            type="date"
            value-format="YYYY-MM-DD"
            :teleported="false"
            :disabled="!batchEditEnable.paymentDueDate"
            style="width: 100%"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.salesManagerId">
            {{ t('invoice.fields.salesManager') }}
          </el-checkbox>
          <el-select
            v-model="batchEditForm.salesManagerId"
            clearable
            value-on-clear=""
            filterable
            fit-input-width
            :disabled="!batchEditEnable.salesManagerId"
            :placeholder="t('invoice.fields.salesManager')"
            style="width: 100%"
          >
            <el-option
              v-for="u in users"
              :key="u.id"
              :label="userOptionLabel(u)"
              :value="u.id"
              :title="userOptionLabel(u)"
            />
          </el-select>
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.remark">
            {{ t('invoice.fields.remark') }}
          </el-checkbox>
          <el-input
            v-model="batchEditForm.remark"
            type="textarea"
            :rows="2"
            :disabled="!batchEditEnable.remark"
            :placeholder="t('invoice.fields.remark')"
          />
        </div>
      </div>
      <template #footer>
        <el-button :disabled="batchEditing" @click="batchEditVisible = false">
          {{ t('common.cancel') }}
        </el-button>
        <el-button type="primary" :loading="batchEditing" @click="onBatchEditSubmit">
          {{ t('common.confirm') }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="sendChannelDialogVisible"
      class="lb-dialog invoice-send-channel-dialog"
      :title="sendChannelDialogTitle"
      width="520px"
      :close-on-click-modal="!sendChannelBusy"
      :close-on-press-escape="!sendChannelBusy"
      :show-close="!sendChannelBusy"
      destroy-on-close
      @closed="onInvoiceSendChannelDialogClosed"
    >
      <template v-if="sendChannelPhase === 'pick'">
        <p class="invoice-send-channel__lead">
          <template v-if="sendChannelMode === 'single'">
            {{
              t('invoice.sendChannelLeadSingle', {
                code: sendChannelTarget?.invoiceCode || sendChannelTarget?.id || '—',
                customer: sendChannelTarget?.customerName || '—',
              })
            }}
          </template>
          <template v-else>
            {{ t('invoice.sendChannelLeadBatch', { n: selectedCount }) }}
            <template v-if="batchSendSkippedHint">
              <br />
              {{ batchSendSkippedHint }}
            </template>
          </template>
        </p>
        <div class="invoice-send-channel__label">{{ t('receipt.sendChannelLabel') }}</div>
        <el-checkbox-group v-model="sendChannelSelected" class="invoice-send-channel__group">
          <div class="invoice-send-channel__row">
            <el-checkbox value="whatsapp">{{ t('receipt.sendChannelWhatsapp') }}</el-checkbox>
            <span class="invoice-send-channel__dest">
              {{ sendChannelWhatsappDestText }}
            </span>
          </div>
          <div class="invoice-send-channel__row">
            <el-checkbox value="email">{{ t('receipt.sendChannelEmail') }}</el-checkbox>
            <span class="invoice-send-channel__dest">
              {{ sendChannelEmailDestText }}
            </span>
          </div>
        </el-checkbox-group>
      </template>

      <div v-else-if="sendChannelPhase === 'sending'" class="invoice-send-channel__sending">
        <el-icon class="is-loading" :size="22"><Loading /></el-icon>
        <span>{{ t('receipt.sendSendingHint') }}</span>
      </div>

      <div v-else class="invoice-send-channel__result" :data-tone="sendChannelResultTone">
        <p class="invoice-send-channel__result-lead">
          {{
            sendChannelResultTone === 'success'
              ? t('receipt.sendResultAllOk')
              : sendChannelResultTone === 'error'
                ? t('receipt.sendResultAllFail')
                : t('receipt.sendResultPartial')
          }}
        </p>
        <ul class="invoice-send-channel__result-list">
          <li
            v-for="item in sendChannelResults"
            :key="item.channel"
            class="invoice-send-channel__result-item"
            :data-ok="item.ok ? '1' : '0'"
          >
            <span class="invoice-send-channel__result-badge">
              {{ item.ok ? t('receipt.sendResultOk') : t('receipt.sendResultFail') }}
            </span>
            <span class="invoice-send-channel__result-detail">{{ item.detail }}</span>
          </li>
        </ul>
      </div>

      <template #footer>
        <template v-if="sendChannelPhase === 'pick'">
          <el-button @click="closeInvoiceSendChannelDialog">{{ t('common.cancel') }}</el-button>
          <el-button
            type="primary"
            class="lb-btn-primary"
            :disabled="!sendChannelSelected.length || sendChannelBusy"
            @click="confirmInvoiceSendChannelDialog"
          >
            {{ t('invoice.resendInvoice') }}
          </el-button>
        </template>
        <template v-else-if="sendChannelPhase === 'sending'">
          <el-button type="primary" class="lb-btn-primary" disabled loading>
            {{ t('receipt.sendSendingTitle') }}
          </el-button>
        </template>
        <template v-else>
          <el-button type="primary" class="lb-btn-primary" @click="closeInvoiceSendChannelDialog">
            {{ t('common.confirm') }}
          </el-button>
        </template>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head-search {
  width: min(280px, 42vw);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 16px;
}

.form-grid .span-2 {
  grid-column: 1 / -1;
}

.select-option-ellipsis {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.invoice-source-switch {
  display: flex;
  justify-content: flex-start;
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.invoice-source-seg.lb-yesno-seg {
  width: 100%;
  max-width: 420px;
}

.invoice-source-seg :deep(.el-radio-button) {
  flex: 1 1 0;
}

.invoice-source-seg :deep(.el-radio-button__inner) {
  width: 100%;
  padding: 8px 14px;
  font-weight: 650;
  font-size: 0.88rem;
}

.invoice-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.invoice-form :deep(.el-form-item__label) {
  margin-bottom: 4px !important;
  line-height: 1.2;
}

/* 短租起止时间：日期时间字偏长，EP 默认偏小，略放大与其它表单项对齐 */
.invoice-form :deep(.invoice-rental-datetime.el-date-editor) {
  font-size: 15px;
}
.invoice-form :deep(.invoice-rental-datetime .el-input__inner),
.invoice-form :deep(.invoice-rental-datetime .el-input__wrapper) {
  font-size: 15px;
}

.form-section--fees {
  margin-top: 12px;
  margin-bottom: 10px;
  padding-top: 8px;
  padding-bottom: 6px;
  border-top: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.invoice-form__remark {
  margin-top: 4px;
  margin-bottom: 0;
}

.period-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  min-height: 28px;
}

.period-section-head__left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.period-section-head h3 {
  margin: 0;
}

.period-add-btn {
  --el-button-bg-color: color-mix(in srgb, var(--lb-brand) 10%, #fff);
  --el-button-border-color: color-mix(in srgb, var(--lb-brand) 35%, #fff);
  --el-button-text-color: var(--lb-brand);
  --el-button-hover-bg-color: color-mix(in srgb, var(--lb-brand) 18%, #fff);
  --el-button-hover-border-color: var(--lb-brand);
  --el-button-hover-text-color: var(--lb-brand);
  font-weight: 600;
  border-radius: 999px;
  padding: 4px 12px;
  height: 26px;
}

.period-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  border-radius: 8px;
  background: #fff;
}

.period-table-pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  margin-left: auto;
  padding: 2px 4px 2px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.period-pager.el-pagination {
  --el-pagination-button-bg-color: #fff;
  --el-pagination-hover-color: var(--lb-brand, #0f4a32);
  --el-pagination-button-color: var(--lb-muted, #666);
  font-weight: 600;
  gap: 2px;
}

.period-pager :deep(.el-pagination__total) {
  margin-right: 4px;
  color: var(--lb-muted, #666);
  font-size: 0.78rem;
  font-weight: 650;
}

.period-pager :deep(.btn-prev),
.period-pager :deep(.btn-next),
.period-pager :deep(.el-pager li) {
  min-width: 26px !important;
  height: 26px !important;
  line-height: 26px !important;
  border-radius: 7px !important;
  margin: 0 2px !important;
}

.period-pager :deep(.el-pager li.is-active) {
  background: var(--lb-brand, #0f4a32) !important;
  color: #fff !important;
  font-weight: 700;
}

.period-pager :deep(.btn-prev:hover:not(:disabled)),
.period-pager :deep(.btn-next:hover:not(:disabled)),
.period-pager :deep(.el-pager li:hover:not(.is-active)) {
  color: var(--lb-brand, #0f4a32);
}

.period-table {
  --period-row-h: 44px;
  --period-page-size: 5;
  display: grid;
  min-width: 720px;
}

/* 服务细节：描述/备注固定两行高度，可换行，超出框内纵向滚动 */
.fee-table.period-table {
  --period-row-h: 72px;
  --fee-textarea-h: 48px;
}

.fee-table.period-table .period-table__head,
.fee-table.period-table .period-table__row {
  display: grid;
  /* 序号列：介于原 52 与过窄 36 之间，把手+数字不被挡，仍比原来省空隙 */
  grid-template-columns:
    44px
    minmax(152px, 1.75fr)
    112px
    112px
    80px
    minmax(128px, 1.3fr)
    36px;
  align-items: center;
  column-gap: 4px;
  padding: 0 6px;
}

.fee-table .period-table__cell--index {
  gap: 0;
}

.fee-table .period-row__handle {
  width: 16px;
}

.fee-table .period-row__index {
  min-width: 0.9rem;
  padding: 0;
}

/* 序号列变窄后，绝对定位输入框勿溢出到描述列（会被 body overflow 裁切，导致点外部无法 blur 提交） */
.fee-table .period-row__index-input {
  position: static;
  left: auto;
  top: auto;
  transform: none;
  width: 1.65rem;
  min-width: 1.65rem;
  flex: 0 0 auto;
}

.fee-table.period-table .period-table__row {
  padding-top: 6px;
  padding-bottom: 6px;
}

.period-table__head {
  min-height: 34px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border-bottom: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e8e8e8);
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #333);
  font-size: 0.78rem;
  font-weight: 700;
}

.period-table__body {
  background: #fff;
}

.period-table__body--fixed {
  box-sizing: border-box;
  height: calc(var(--period-row-h) * var(--period-page-size));
  min-height: calc(var(--period-row-h) * var(--period-page-size));
  overflow: hidden;
}

.period-table__row {
  box-sizing: border-box;
  min-height: var(--period-row-h);
  height: var(--period-row-h);
  border-bottom: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  transition: background 0.12s ease, box-shadow 0.12s ease;
  background: #fff;
}

.period-table__body:not(.period-table__body--fixed) .period-table__row:last-child {
  border-bottom: none;
}

.period-table__row.is-dragging {
  opacity: 0.45;
}

.period-table__row.is-editing-index {
  position: relative;
  z-index: 4;
  overflow: visible;
}

.period-table__row.is-drag-over {
  background: color-mix(in srgb, var(--lb-brand) 6%, #fff);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-brand) 35%, #fff);
}

.period-table__cell {
  display: flex;
  align-items: center;
  min-width: 0;
}

.period-table__cell--index {
  gap: 1px;
  justify-content: flex-start;
  position: relative;
  z-index: 1;
  overflow: visible;
}

.period-table__cell--index.is-editing-index {
  z-index: 5;
}

.fee-table__cell--actions {
  justify-content: center;
}

.fee-table .period-table__row .fee-table__cell--sub {
  justify-content: flex-end;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  color: var(--lb-brand, #0f4a32);
}

.period-table__head .req {
  color: #e35d5d;
  margin-right: 2px;
}

.period-row__handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lb-muted, #666);
  cursor: grab;
  flex: 0 0 auto;
}

.period-row__handle:hover {
  background: color-mix(in srgb, var(--lb-brand) 10%, #fff);
  color: var(--lb-brand);
}

.period-row__handle:active {
  cursor: grabbing;
}

.period-row__index {
  appearance: none;
  flex: 0 0 auto;
  min-width: 1rem;
  margin: 0;
  padding: 0 1px;
  border: none;
  border-radius: 4px;
  background: transparent;
  text-align: center;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--lb-muted, #666);
  cursor: text;
  line-height: 1.4;
}

.period-row__index:hover {
  background: color-mix(in srgb, var(--lb-brand) 10%, #fff);
  color: var(--lb-brand);
}

.period-row__index-input {
  box-sizing: border-box;
  position: absolute;
  left: 18px;
  top: 50%;
  z-index: 6;
  width: 2.4rem;
  min-width: 2.4rem;
  height: 24px;
  margin: 0;
  padding: 0 3px;
  border: 1px solid var(--lb-brand, #0f4a32);
  border-radius: 5px;
  background: #fff;
  color: var(--lb-brand, #0f4a32);
  font: inherit;
  font-size: 0.8rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: center;
  line-height: 22px;
  outline: none;
  transform: translateY(-50%);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--lb-brand, #0f4a32) 18%, transparent);
}

.fee-table__empty {
  padding: 18px 12px;
  text-align: center;
  color: var(--lb-muted, #666);
  font-size: 0.84rem;
}

.fee-table__cell--desc,
.fee-table__cell--remark {
  align-self: stretch;
}

.fee-table__textarea {
  width: 100%;
}

.fee-table__textarea :deep(.el-textarea__inner) {
  box-sizing: border-box;
  height: var(--fee-textarea-h) !important;
  min-height: var(--fee-textarea-h) !important;
  max-height: var(--fee-textarea-h) !important;
  line-height: 1.35;
  padding: 4px 8px;
  resize: none;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
  box-shadow: 0 0 0 1px #dbe4df inset;
}

.period-table__row :deep(.el-input__wrapper),
.period-table__row :deep(.el-select__wrapper) {
  min-height: 30px;
  box-shadow: 0 0 0 1px #dbe4df inset;
}

.period-table__row :deep(.el-input-number) {
  width: 100%;
}

.period-table__row :deep(.el-input-number .el-input__wrapper) {
  padding-left: 8px;
  padding-right: 8px;
}

.period-table__row :deep(.el-input-number.is-controls-right .el-input__wrapper) {
  padding-right: 36px;
}

.room-io-file {
  display: none;
}

/* 页头操作钮：统一高度／左右内边距，并取消 EP 相邻按钮默认 margin */
.head-actions {
  gap: 8px;
}

.head-actions :deep(.el-dropdown) {
  display: inline-flex;
  vertical-align: middle;
}

.head-actions :deep(.el-button) {
  margin-left: 0 !important;
}

.head-actions :deep(.el-button + .el-button) {
  margin-left: 0 !important;
}

.invoice-head-btn__icon {
  margin-right: 6px;
  font-size: 16px;
}

.invoice-wa-test-btn,
.invoice-batch-send-btn,
.invoice-create-btn {
  height: 32px !important;
  min-height: 32px !important;
  padding: 0 14px !important;
  border-radius: 8px !important;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.invoice-wa-test-btn {
  --wa-green: #1fa855;
  --wa-green-dark: #188c46;
  border: 1px solid var(--wa-green) !important;
  background: var(--wa-green) !important;
  color: #fff !important;
  box-shadow: 0 1px 2px rgba(31, 168, 85, 0.22);
}

.invoice-batch-send-btn {
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #d8d8d8) !important;
  background: #fff !important;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 72%, #222) !important;
}

.invoice-batch-send-btn:hover,
.invoice-batch-send-btn:focus {
  border-color: var(--lb-brand, #0f4a32) !important;
  color: var(--lb-brand, #0f4a32) !important;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #fff) !important;
}

.invoice-batch-send-btn.is-disabled {
  opacity: 0.55;
}

.invoice-wa-test-btn:hover,
.invoice-wa-test-btn:focus {
  border-color: var(--wa-green-dark) !important;
  background: var(--wa-green-dark) !important;
  color: #fff !important;
}

.invoice-wa-test-btn.is-disabled,
.invoice-wa-test-btn.is-loading {
  opacity: 0.72;
}

/*
 * 超管独占描边：全局 .lb-admin-only-glow 是品牌浅绿，叠在 WhatsApp 绿底上看不见。
 * 这里改用白描边 + 外圈微光，保证对比度。
 */
.invoice-wa-test-btn.lb-admin-only-glow,
.invoice-wa-test-btn.lb-admin-only-glow:hover,
.invoice-wa-test-btn.lb-admin-only-glow:focus {
  box-shadow:
    0 0 0 1.5px rgba(255, 255, 255, 0.95),
    0 0 0 3px rgba(255, 255, 255, 0.55),
    0 0 12px 2px rgba(255, 255, 255, 0.35) !important;
  animation: invoice-wa-test-admin-glow-pulse 2.6s ease-in-out infinite;
}

@keyframes invoice-wa-test-admin-glow-pulse {
  0%,
  100% {
    box-shadow:
      0 0 0 1.5px rgba(255, 255, 255, 0.88),
      0 0 0 3px rgba(255, 255, 255, 0.42),
      0 0 10px 2px rgba(255, 255, 255, 0.28);
  }
  50% {
    box-shadow:
      0 0 0 1.5px #fff,
      0 0 0 3.5px rgba(255, 255, 255, 0.7),
      0 0 16px 3px rgba(255, 255, 255, 0.45);
  }
}

@media (prefers-reduced-motion: reduce) {
  .invoice-wa-test-btn.lb-admin-only-glow {
    animation: none;
  }
}

.invoice-wa-test-btn__icon {
  margin-right: 6px;
  font-size: 16px;
}

.invoice-wa-test-btn__label {
  line-height: 1;
}

.invoice-wa-test-btn__caret {
  margin-left: 6px;
  font-size: 12px;
  opacity: 0.9;
}

.head-actions :deep(.room-io-btn) {
  width: 32px;
  height: 32px !important;
  min-height: 32px !important;
  padding: 0 !important;
}
</style>

<style>
/* teleported 下拉：与测发按钮配套 */
.invoice-wa-test-popper.el-popper {
  border-radius: 12px !important;
  border: 1px solid color-mix(in srgb, #1fa855 16%, #e6e6e6) !important;
  box-shadow: 0 10px 28px rgba(18, 52, 36, 0.12) !important;
  padding: 0 !important;
  overflow: hidden;
}

.invoice-wa-test-popper .el-dropdown-menu {
  padding: 6px !important;
  border: none !important;
  background: #fff !important;
}

.invoice-wa-test-popper .el-dropdown-menu__item.invoice-wa-test-item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 248px;
  height: auto !important;
  padding: 12px 14px !important;
  margin: 2px 0;
  border-radius: 8px;
  line-height: 1.35;
}

.invoice-wa-test-popper .el-dropdown-menu__item.invoice-wa-test-item:not(.is-disabled):hover {
  background: color-mix(in srgb, #1fa855 8%, #fff) !important;
  color: inherit !important;
}

.invoice-wa-test-item__icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  font-size: 17px;
  line-height: 1;
}

.invoice-wa-test-item__icon .el-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1em;
  height: 1em;
  margin: 0;
  font-size: inherit;
  line-height: 1;
  vertical-align: middle;
}

.invoice-wa-test-item__icon .el-icon svg {
  display: block;
  width: 1em;
  height: 1em;
}

.invoice-wa-test-item__icon--reminder {
  color: #3d7ea6;
  background: color-mix(in srgb, #3d7ea6 14%, #fff);
}

.invoice-wa-test-item__icon--late {
  color: #c45c2a;
  background: color-mix(in srgb, #c45c2a 14%, #fff);
}

.invoice-wa-test-item__icon--monthly {
  color: #1fa855;
  background: color-mix(in srgb, #1fa855 14%, #fff);
}

.invoice-wa-test-item__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.invoice-wa-test-item__title {
  font-size: 15px;
  font-weight: 600;
  color: #1f2d27;
}

.invoice-wa-test-item__hint {
  font-size: 13px;
  color: #5f6f67;
  white-space: nowrap;
}

.invoice-send-channel__lead {
  margin: 0 0 14px;
  font-size: 15.5px;
  line-height: 1.55;
  color: var(--el-text-color-regular);
  white-space: pre-wrap;
}

.invoice-send-channel__label {
  margin-bottom: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.invoice-send-channel__group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 15px;
}

.invoice-send-channel__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
}

.invoice-send-channel__dest {
  min-width: 0;
  color: var(--el-text-color-regular);
  font-size: 15px;
  line-height: 1.45;
  word-break: break-all;
}

.invoice-send-channel__sending {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 72px;
  font-size: 15.5px;
  color: var(--el-text-color-regular);
}

.invoice-send-channel__result-lead {
  margin: 0 0 12px;
  font-size: 16px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.invoice-send-channel__result[data-tone='success'] .invoice-send-channel__result-lead {
  color: var(--el-color-success);
}

.invoice-send-channel__result[data-tone='warning'] .invoice-send-channel__result-lead {
  color: var(--el-color-warning);
}

.invoice-send-channel__result[data-tone='error'] .invoice-send-channel__result-lead {
  color: var(--el-color-danger);
}

.invoice-send-channel__result-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.invoice-send-channel__result-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 15px;
  line-height: 1.5;
  color: var(--el-text-color-regular);
}

.invoice-send-channel__result-badge {
  flex: 0 0 auto;
  margin-top: 1px;
  padding: 0 7px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 700;
  line-height: 22px;
}

.invoice-send-channel__result-item[data-ok='1'] .invoice-send-channel__result-badge {
  color: var(--el-color-success);
  background: var(--el-color-success-light-9);
}

.invoice-send-channel__result-item[data-ok='0'] .invoice-send-channel__result-badge {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}

.invoice-send-channel__result-detail {
  min-width: 0;
  flex: 1;
  white-space: pre-wrap;
  word-break: break-word;
}

.form-hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--lb-muted, #666);
}

.batch-edit-fields {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: 12px;
  row-gap: 12px;
  margin-top: 12px;
}

.batch-edit-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: center;
}

.batch-edit-row--top {
  align-items: start;
}

.batch-edit-row--top :deep(.el-checkbox) {
  padding-top: 6px;
}
</style>
