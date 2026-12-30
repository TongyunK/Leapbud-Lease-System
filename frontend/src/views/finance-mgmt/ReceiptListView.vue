<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  Plus,
  QuestionFilled,
  Search,
  Download,
  Upload,
  ChatDotRound,
  Loading,
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import * as XLSX from 'xlsx'
import {
  createReceiptApi,
  deleteReceiptApi,
  batchDeleteReceiptsApi,
  batchUpdateReceiptsApi,
  deleteReceiptAttachmentApi,
  fetchReceipt,
  fetchReceiptKindCounts,
  fetchReceipts,
  importReceiptsApi,
  fetchReceiptAttachmentBlob,
  previewReceiptCodeApi,
  sendReceiptWhatsappApi,
  sendReceiptEmailApi,
  updateReceiptApi,
  uploadReceiptAttachmentsApi,
} from '@/api/receipts'
import { mapPool } from '@/utils/asyncPool'
import type {
  ReceiptBatchUpdatePayload,
  ReceiptKindCounts,
  ReceiptWritePayload,
  ReceiptListQuery,
} from '@/api/receipts'
import { fetchCustomer, fetchCustomers } from '@/api/customers'
import { fetchContracts } from '@/api/contracts'
import { fetchInvoice, fetchInvoices } from '@/api/invoices'
import { fetchReceivables } from '@/api/receivables'
import type {
  ReceiptAllocationRecord,
  ReceiptAttachmentRecord,
  ReceiptRecord,
} from '@/types/receipt'
import { RECEIPT_KINDS, RECEIPT_PAYMENT_METHODS } from '@/types/receipt'
import { isPdfAttachment, isImageAttachment } from '@/utils/attachmentUrl'
import { packFilterValues } from '@/utils/columnFilter'
import StatusBadge from '@/components/StatusBadge.vue'
import CountListPill from '@/components/CountListPill.vue'
import { receiptKindTone, receivableValidityKey } from '@/constants/statusBadges'
import type { CustomerRecord, OccupantContactFields } from '@/types/customer'
import {
  formatWhatsappPhoneDisplay,
  normalizeWhatsappPhone,
} from '@/utils/whatsappPhone'
import type { ContractRecord } from '@/types/contract'
import type { InvoiceRecord } from '@/types/invoice'
import type { ReceivableRecord } from '@/types/receivable'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useServerPagedList } from '@/composables/useServerPagedList'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import ReceiptDetailDrawer from '@/components/ReceiptDetailDrawer.vue'
import CashFlowDetailDrawer from '@/components/CashFlowDetailDrawer.vue'
import RelatedCashFlowsDrawer from '@/components/RelatedCashFlowsDrawer.vue'
import RelatedEntityDrawers from '@/components/RelatedEntityDrawers.vue'
import type { CashFlowRecord } from '@/types/cash-flow'
import { fetchCashFlow } from '@/api/cash-flows'
import SelectWithViewAction from '@/components/SelectWithViewAction.vue'
import ExportIcon from '@/components/icons/ExportIcon.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import ImportProgressDialog from '@/components/ImportProgressDialog.vue'
import BatchProgressDialog from '@/components/BatchProgressDialog.vue'
import type { BatchFailureItem } from '@/components/BatchProgressDialog.vue'
import { useUserStore } from '@/stores/user'
import { useBuildingScopeStore } from '@/stores/buildingScope'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useImportProgress } from '@/composables/useImportProgress'
import { formatDateTime, formatMoney } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'
import { formatAutoRemarkInline, formatAutoRemarkMultiline } from '@/utils/autoRemark'
import {
  formatBookingDepositChangeLog,
  isStructuredBookingDepositChangeLog,
} from '@/utils/bookingDepositChangeLog'
import ActionDetailButton from '@/components/ActionDetailButton.vue'
import { ACTION_COL_ICON, measureActionColWidth } from '@/composables/useActionColWidth'
import { previewReceiptPdfApi, prefetchReceiptPdfApi } from '@/api/document-templates'
import { useTableColWidth } from '@/composables/useTableColWidth'
import {
  receiptIoTemplateExampleRow,
  receiptToIoRow,
  rowToReceiptIoPayload,
} from '@/utils/receiptExport'
import type { ReceiptImportPayload } from '@/utils/receiptExport'
import { chunkArray, IMPORT_BATCH_SIZE } from '@/utils/chunk'
import { importCatchReason } from '@/utils/importError'
import { exportFileSuffix, exportScopeFromCommand } from '@/utils/exportScope'
import { useTableSelection, runServerBatchDelete, mapBatchDeleteFailures } from '@/composables/useTableSelection'
import { useBatchProgress } from '@/composables/useBatchProgress'

const { t, locale } = useI18n()
const userStore = useUserStore()
const buildingScope = useBuildingScopeStore()
const isMobile = useIsMobile()
const perms = useResourcePermissions('receipts')
const receiptActionColWidth = computed(() => {
  void locale.value
  // 按实际主列按钮测宽（与合约表同一套 CELL_PAD_RIGHT）
  const labels = [ACTION_COL_ICON, t('receipt.printReceipt')]
  if (perms.update) {
    labels.push(t('receipt.sendReceipt'), t('common.edit'))
  }
  if (perms.delete) labels.push(t('common.delete'))
  return measureActionColWidth(labels)
})

const printingReceiptId = ref<string | null>(null)
const sendingWhatsappId = ref<string | null>(null)

function receiptApiErrorMessage(e: unknown, fallback: string) {
  return extractApiErrorMessage(e, fallback)
}

type ReceiptSendChannel = 'whatsapp' | 'email'
type ReceiptSendChannelResult = {
  channel: ReceiptSendChannel
  ok: boolean
  detail: string
}

const sendChannelDialogVisible = ref(false)
const sendChannelMode = ref<'single' | 'batch'>('single')
const sendChannelPhase = ref<'pick' | 'sending' | 'result'>('pick')
const sendChannelTarget = ref<ReceiptRecord | null>(null)
const sendChannelSelected = ref<ReceiptSendChannel[]>([])
const sendChannelResults = ref<ReceiptSendChannelResult[]>([])
const sendChannelBusy = ref(false)
const sendChannelDestLoading = ref(false)
const sendChannelWaTo = ref('')
const sendChannelEmailTo = ref('')
const sendChannelBatchWaTos = ref<string[]>([])
const sendChannelBatchEmailTos = ref<string[]>([])
const sendChannelCustomerCache = new Map<string, OccupantContactFields | null>()
const sendChannelInvoiceWaCache = new Map<string, string>()

const sendChannelDialogTitle = computed(() => {
  if (sendChannelPhase.value === 'result') return t('receipt.sendResultTitle')
  if (sendChannelPhase.value === 'sending') return t('receipt.sendSendingTitle')
  return sendChannelMode.value === 'batch' ? t('receipt.batchSend') : t('receipt.sendReceipt')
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

function plausibleReceiptSendEmail(raw?: string | null) {
  const email = String(raw || '').trim()
  if (!email || !email.includes('@') || email.length < 5) return ''
  return email
}

/** 与后端手动发送 WhatsApp 相同：主使用者 WhatsApp → 关联发票号码 → 手机 → 联络电话 */
function resolveReceiptSendWhatsapp(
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

async function loadReceiptSendOccupant(customerId: string) {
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

async function loadReceiptSendInvoiceWhatsapp(invoiceId: string) {
  const id = invoiceId.trim()
  if (!id) return ''
  if (sendChannelInvoiceWaCache.has(id)) return sendChannelInvoiceWaCache.get(id) || ''
  try {
    const { data } = await fetchInvoice(id, { silentError: true })
    const number = String(data?.whatsappNumber || '').trim()
    sendChannelInvoiceWaCache.set(id, number)
    return number
  } catch {
    sendChannelInvoiceWaCache.set(id, '')
    return ''
  }
}

async function resolveReceiptSendDestinations(row: ReceiptRecord) {
  if (row.sendWhatsappTo != null || row.sendEmailTo != null) {
    return {
      whatsapp: String(row.sendWhatsappTo || '').trim(),
      email: String(row.sendEmailTo || '').trim(),
    }
  }
  const [occupant, invoiceWhatsapp] = await Promise.all([
    loadReceiptSendOccupant(row.customerId || ''),
    loadReceiptSendInvoiceWhatsapp(row.invoiceId || ''),
  ])
  return {
    whatsapp: resolveReceiptSendWhatsapp(invoiceWhatsapp, occupant),
    email: plausibleReceiptSendEmail(occupant?.email),
  }
}

function uniqueSendDestinations(values: string[]) {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))]
}

const sendChannelWhatsappDestText = computed(() => {
  if (sendChannelDestLoading.value) return t('receipt.sendChannelDestLoading')
  if (sendChannelMode.value === 'batch') {
    const list = sendChannelBatchWaTos.value.map((v) => formatWhatsappPhoneDisplay(v) || v)
    if (!list.length) return t('receipt.sendChannelDestMissingWa')
    return list.join('、')
  }
  const raw = sendChannelWaTo.value
  if (!raw) return t('receipt.sendChannelDestMissingWa')
  return formatWhatsappPhoneDisplay(raw) || raw
})

const sendChannelEmailDestText = computed(() => {
  if (sendChannelDestLoading.value) return t('receipt.sendChannelDestLoading')
  if (sendChannelMode.value === 'batch') {
    const list = sendChannelBatchEmailTos.value
    if (!list.length) return t('receipt.sendChannelDestMissingEmail')
    return list.join('、')
  }
  return sendChannelEmailTo.value || t('receipt.sendChannelDestMissingEmail')
})

/** 批量收据并发数：兼顾 SMTP／PDF 与 WhatsApp 限流 */
const RECEIPT_BATCH_SEND_CONCURRENCY = 3

async function loadReceiptSendChannelDestinations() {
  sendChannelDestLoading.value = true
  sendChannelWaTo.value = ''
  sendChannelEmailTo.value = ''
  sendChannelBatchWaTos.value = []
  sendChannelBatchEmailTos.value = []
  try {
    if (sendChannelMode.value === 'single') {
      const row = sendChannelTarget.value
      if (!row) return
      const dest = await resolveReceiptSendDestinations(row)
      sendChannelWaTo.value = dest.whatsapp
      sendChannelEmailTo.value = dest.email
      return
    }
    const rows = selectedRows.value.filter((r) => !!r.id)
    const dests = await mapPool(rows, RECEIPT_BATCH_SEND_CONCURRENCY, (row) =>
      resolveReceiptSendDestinations(row),
    )
    sendChannelBatchWaTos.value = uniqueSendDestinations(dests.map((d) => d.whatsapp))
    sendChannelBatchEmailTos.value = uniqueSendDestinations(dests.map((d) => d.email))
  } finally {
    sendChannelDestLoading.value = false
  }
}

function openSendChannelDialog(mode: 'single' | 'batch', row?: ReceiptRecord | null) {
  sendChannelMode.value = mode
  sendChannelTarget.value = row || null
  sendChannelSelected.value = []
  sendChannelPhase.value = 'pick'
  sendChannelResults.value = []
  sendChannelBusy.value = false
  sendChannelDialogVisible.value = true
  void loadReceiptSendChannelDestinations()
}

function closeSendChannelDialog() {
  if (sendChannelBusy.value) return
  sendChannelDialogVisible.value = false
}

function onSendChannelDialogClosed() {
  sendChannelTarget.value = null
  sendChannelPhase.value = 'pick'
  sendChannelResults.value = []
  sendChannelBusy.value = false
  sendChannelDestLoading.value = false
  sendChannelWaTo.value = ''
  sendChannelEmailTo.value = ''
  sendChannelBatchWaTos.value = []
  sendChannelBatchEmailTos.value = []
  sendChannelCustomerCache.clear()
  sendChannelInvoiceWaCache.clear()
}

/** 按所选渠道发送；同收据多渠道并行；返回各渠道明细 */
async function sendReceiptViaChannels(
  id: string,
  channels: ReceiptSendChannel[],
): Promise<{ results: ReceiptSendChannelResult[]; anyOk: boolean }> {
  const tasks: Array<Promise<ReceiptSendChannelResult>> = []
  if (channels.includes('whatsapp')) {
    tasks.push(
      (async () => {
        try {
          const { data } = await sendReceiptWhatsappApi(id)
          return {
            channel: 'whatsapp' as const,
            ok: true,
            detail: t('receipt.sendReceiptChannelWa', { to: data.to || '—' }),
          }
        } catch (e) {
          return {
            channel: 'whatsapp' as const,
            ok: false,
            detail: t('receipt.sendReceiptChannelWaFail', {
              msg: receiptApiErrorMessage(e, t('receipt.sendReceiptFailed')),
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
          const { data } = await sendReceiptEmailApi(id)
          return {
            channel: 'email' as const,
            ok: true,
            detail: t('receipt.sendReceiptChannelEmail', { to: data.to || '—' }),
          }
        } catch (e) {
          return {
            channel: 'email' as const,
            ok: false,
            detail: t('receipt.sendReceiptChannelEmailFail', {
              msg: receiptApiErrorMessage(e, t('receipt.sendReceiptFailed')),
            }),
          }
        }
      })(),
    )
  }
  const results = await Promise.all(tasks)
  return { results, anyOk: results.some((r) => r.ok) }
}

async function onSendReceipt(row: ReceiptRecord) {
  if (!row?.id || sendingWhatsappId.value || batchSending.value || sendChannelBusy.value) return
  openSendChannelDialog('single', row)
}

async function confirmSendChannelDialog() {
  if (sendChannelPhase.value === 'result') {
    closeSendChannelDialog()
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
    await runBatchSendWithChannels(channels)
    return
  }
  const row = sendChannelTarget.value
  if (!row?.id) return
  sendChannelBusy.value = true
  sendChannelPhase.value = 'sending'
  sendingWhatsappId.value = row.id
  try {
    const { results } = await sendReceiptViaChannels(row.id, channels)
    sendChannelResults.value = results
    sendChannelPhase.value = 'result'
  } finally {
    sendingWhatsappId.value = null
    sendChannelBusy.value = false
  }
}

async function onPrintReceipt(row: ReceiptRecord) {
  if (!row?.id || printingReceiptId.value) return
  printingReceiptId.value = row.id
  try {
    await previewReceiptPdfApi(row.id, { autoPrint: false })
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : t('receipt.printReceiptFailed')
    ElMessage.error(msg)
  } finally {
    printingReceiptId.value = null
  }
}
const {
  colW,
  textColW,
  codeColW,
  statusColW,
  datetimeColWidth,
  auditUserColWidth,
  dateColW,
  tableLayoutKey,
} = useTableColWidth()

const keyword = ref('')
const formVisible = ref(false)
const editing = ref<ReceiptRecord | null>(null)

/** 表单下拉：打开再拉首屏 + 滚动追加（禁止全量预拉） */
const SELECT_PAGE_SIZE = 20
type ReceiptCustomerOpt = Pick<CustomerRecord, 'id' | 'customerCode' | 'name'>
type ReceiptContractOpt = Pick<ContractRecord, 'id' | 'contractCode' | 'customerId' | 'customerName'>
type ReceiptInvoiceOpt = Pick<
  InvoiceRecord,
  'id' | 'invoiceCode' | 'customerId' | 'contractId' | 'customerName' | 'status'
>
type ReceiptReceivableOpt = Pick<
  ReceivableRecord,
  | 'id'
  | 'receivableCode'
  | 'customerId'
  | 'contractId'
  | 'invoiceId'
  | 'customerName'
  | 'receivableAmount'
  | 'invoiceStatus'
>

const customerSelectOptions = ref<ReceiptCustomerOpt[]>([])
const customerSelectLoading = ref(false)
const customerSelectLoadingMore = ref(false)
const customerSelectPage = ref(1)
const customerSelectHasMore = ref(true)
const customerSelectKeyword = ref('')
let customerSelectScrollEl: HTMLElement | null = null
let customerSelectScrollHandler: ((e: Event) => void) | null = null

const contractSelectOptions = ref<ReceiptContractOpt[]>([])
const contractSelectLoading = ref(false)
const contractSelectLoadingMore = ref(false)
const contractSelectPage = ref(1)
const contractSelectHasMore = ref(true)
const contractSelectKeyword = ref('')
let contractSelectScrollEl: HTMLElement | null = null
let contractSelectScrollHandler: ((e: Event) => void) | null = null

const invoiceSelectOptions = ref<ReceiptInvoiceOpt[]>([])
const invoiceSelectLoading = ref(false)
const invoiceSelectLoadingMore = ref(false)
const invoiceSelectPage = ref(1)
const invoiceSelectHasMore = ref(true)
const invoiceSelectKeyword = ref('')
let invoiceSelectScrollEl: HTMLElement | null = null
let invoiceSelectScrollHandler: ((e: Event) => void) | null = null

const receivableSelectOptions = ref<ReceiptReceivableOpt[]>([])
const receivableSelectLoading = ref(false)
const receivableSelectLoadingMore = ref(false)
const receivableSelectPage = ref(1)
const receivableSelectHasMore = ref(true)
const receivableSelectKeyword = ref('')
let receivableSelectScrollEl: HTMLElement | null = null
let receivableSelectScrollHandler: ((e: Event) => void) | null = null

/** 清空后仍保留曾选项，避免 seed 项一点 × 就从下拉消失 */
const stickyContractOption = ref<ReceiptContractOpt | null>(null)
const stickyInvoiceOption = ref<ReceiptInvoiceOpt | null>(null)
const stickyReceivableOption = ref<ReceiptReceivableOpt | null>(null)

const drawerVisible = ref(false)
const current = ref<ReceiptRecord | null>(null)
const detailDirection = ref<'ltr' | 'rtl'>('rtl')
const relationDrawers = ref<InstanceType<typeof RelatedEntityDrawers> | null>(null)
const relatedCashFlowsVisible = ref(false)
const relatedListReceipt = ref<ReceiptRecord | null>(null)
const cashFlowDrawer = ref(false)
const cashFlowRecord = ref<CashFlowRecord | null>(null)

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
} = useTableSortFilter<ReceiptRecord>()

/** 页头快捷筛选：全部 / 发票收据 / 定金收据（互斥） */
const kindChipFilter = ref<'all' | 'invoice' | 'booking_deposit'>('all')
const kindChipCounts = ref<ReceiptKindCounts>({
  all: 0,
  invoice: 0,
  booking_deposit: 0,
})

const kindChips = computed(() => [
  {
    key: 'all' as const,
    label: t('receipt.kindFilterAll'),
    count: kindChipCounts.value.all,
  },
  {
    key: 'invoice' as const,
    label: t('receipt.kind.invoice'),
    count: kindChipCounts.value.invoice,
  },
  {
    key: 'booking_deposit' as const,
    label: t('receipt.kind.booking_deposit'),
    count: kindChipCounts.value.booking_deposit,
  },
])

async function loadKindChipCounts() {
  try {
    const { data } = await fetchReceiptKindCounts()
    kindChipCounts.value = {
      all: data.all ?? 0,
      invoice: data.invoice ?? 0,
      booking_deposit: data.booking_deposit ?? 0,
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
} = useServerPagedList<ReceiptRecord, ReceiptListQuery>({
  keyword,
  sortFilter: { filters, dateRanges, dateRangeOf, sortKey, sortOrder, clearAll },
  buildQuery: ({ keyword: kw, sortBy, sortDir, page: p, pageSize: ps, range, filters: f }) => {
    const created = range('createdAt')
    const payment = range('paymentDate')
    const chipKey = kindChipFilter.value
    return {
      keyword: kw,
      customerNames: packFilterValues(f.customerName),
      paymentMethod: packFilterValues(f.paymentMethod),
      kinds:
        chipKey === 'all' ? packFilterValues(f.kind) : [chipKey],
      cashFlowCounts: packFilterValues(f.cashFlowCount),
      receiptCodes: packFilterValues(f.receiptCode),
      contractCodes: packFilterValues(f.contractCode),
      invoiceCodes: packFilterValues(f.invoiceCode),
      receivableCodes: packFilterValues(f.receivableCode),
      amounts: packFilterValues(f.amount),
      remarks: packFilterValues(f.remark),
      changeLogs: packFilterValues(f.changeLog),
      createdBys: packFilterValues(f.createdBy),
      sortBy,
      sortDir,
      paymentDateFrom: payment.from,
      paymentDateTo: payment.to,
      createdAtFrom: created.from,
      createdAtTo: created.to,
      page: p,
      pageSize: ps,
    }
  },
  fetchPage: fetchReceipts,
})

const cashFlowCountFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => String(r.cashFlowCount ?? 0)),
)

async function reloadListAndCounts() {
  await Promise.all([loadList(), loadKindChipCounts()])
}

function setKindChipFilter(key: 'all' | 'invoice' | 'booking_deposit') {
  if (kindChipFilter.value === key) return
  kindChipFilter.value = key
  if (filters.kind?.length) setFilter('kind', [])
  resetPage()
  void loadList()
}

function onClearReceiptFilters() {
  kindChipFilter.value = 'all'
  onClearFilters()
  void loadKindChipCounts()
}

const receiptConditionCount = computed(
  () => activeConditionCount.value + (kindChipFilter.value !== 'all' ? 1 : 0),
)

function openCashFlowsSide(row: ReceiptRecord) {
  if (!(row.cashFlowCount ?? 0)) return
  relatedListReceipt.value = row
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

/** 多发票／多应收会拼成「A, B, C」；列宽只按单个编号测，避免被拼接串撑开 */
function joinedCodeSamples(values: Array<string | null | undefined>) {
  return values.flatMap((v) =>
    String(v || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

const codeLayoutKey = computed(() =>
  [
    codeColW(t('receipt.fields.receiptCode'), {
      interactive: true,
      samples: list.value.map((r) => r.receiptCode),
    }),
    codeColW(t('receipt.fields.contractCode'), {
      interactive: true,
      samples: list.value.map((r) => r.contractCode),
    }),
    codeColW(t('receipt.fields.invoiceCode'), {
      interactive: true,
      samples: joinedCodeSamples(list.value.map((r) => r.invoiceCode)),
    }),
    codeColW(t('receipt.fields.receivableCode'), {
      interactive: true,
      samples: joinedCodeSamples(list.value.map((r) => r.receivableCode)),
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
} = useTableSelection<ReceiptRecord>()
const batchDeleting = ref(false)
const batchEditVisible = ref(false)
const batchEditing = ref(false)
const batchEditEnable = reactive({
  paymentDate: false,
  paymentMethod: false,
  remark: false,
})
const batchEditForm = reactive({
  paymentDate: '' as string,
  paymentMethod: RECEIPT_PAYMENT_METHODS[0] as string,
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
      (chunk) => batchDeleteReceiptsApi(chunk),
      setBatchProgress,
    )
    batchFailures.value = mapBatchDeleteFailures(
      failures,
      deleteRows,
      t('common.batchDeleteFailed'),
    )
    finishBatch(ok, fail)
    clearSelection()
    await Promise.all([loadList(), loadKindChipCounts()])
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
  batchEditEnable.paymentDate = false
  batchEditEnable.paymentMethod = false
  batchEditEnable.remark = false
  batchEditForm.paymentDate = ''
  batchEditForm.paymentMethod = RECEIPT_PAYMENT_METHODS[0]
  batchEditForm.remark = ''
}

function openBatchEdit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  resetBatchEditForm()
  batchEditVisible.value = true
}

function buildBatchUpdatePayload(ids: string[]): ReceiptBatchUpdatePayload {
  const payload: ReceiptBatchUpdatePayload = { ids }
  if (batchEditEnable.paymentDate) {
    payload.paymentDate = batchEditForm.paymentDate?.trim() || null
  }
  if (batchEditEnable.paymentMethod) payload.paymentMethod = batchEditForm.paymentMethod
  if (batchEditEnable.remark) payload.remark = batchEditForm.remark
  return payload
}

async function onBatchEditSubmit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  const enabled = Object.values(batchEditEnable).some(Boolean)
  if (!enabled) {
    await ElMessageBox.alert(t('receipt.batchEdit.needField'), t('common.tip'), { type: 'warning' })
    return
  }
  if (batchEditEnable.paymentMethod && !batchEditForm.paymentMethod?.trim()) {
    await ElMessageBox.alert(t('receivable.receivePaymentNeedMethod'), t('common.tip'), {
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
      const { data } = await batchUpdateReceiptsApi(buildBatchUpdatePayload(chunk))
      updated += data.updated || 0
    }
    batchEditVisible.value = false
    clearSelection()
    await Promise.all([loadList(), loadKindChipCounts()])
    if (updated === ids.length) {
      await ElMessageBox.alert(t('receipt.batchEdit.done', { n: updated }), t('common.tip'), {
        type: 'success',
      })
    } else {
      await ElMessageBox.alert(
        t('receipt.batchEdit.partial', { ok: updated, req: ids.length }),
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

/** 批量重发时沿用上次所选渠道 */
const lastBatchSendChannels = ref<ReceiptSendChannel[]>(['whatsapp'])

async function onBatchSendWhatsapp() {
  if (!perms.update || batchSending.value || batchDeleting.value || sendingWhatsappId.value) return
  if (!selectedRows.value.length) return

  const rows = selectedRows.value.filter((r) => !!r.id)
  if (!rows.length) {
    await ElMessageBox.alert(t('receipt.batchSendEmpty'), t('common.tip'), { type: 'info' })
    return
  }
  openSendChannelDialog('batch')
}

async function runBatchSendWithChannels(channels: ReceiptSendChannel[]) {
  const rows = selectedRows.value.filter((r) => !!r.id)
  if (!rows.length) {
    await ElMessageBox.alert(t('receipt.batchSendEmpty'), t('common.tip'), { type: 'info' })
    return
  }
  lastBatchSendChannels.value = [...channels]

  batchUiKey.value = 'receipt.batchSendUi'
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
    await mapPool(rows, RECEIPT_BATCH_SEND_CONCURRENCY, async (row) => {
      const label = String(row.receiptCode || row.id).trim() || row.id
      try {
        const { results, anyOk } = await sendReceiptViaChannels(row.id, channels)
        if (anyOk) {
          ok += 1
        } else {
          fail += 1
          failures.push({
            id: row.id,
            label,
            message:
              results.map((r) => r.detail).join('\n') || t('receipt.sendReceiptFailed'),
          })
        }
      } catch (e) {
        fail += 1
        failures.push({
          id: row.id,
          label,
          message: receiptApiErrorMessage(e, t('receipt.sendReceiptFailed')),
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
        message: receiptApiErrorMessage(e, t('receipt.sendReceiptFailed')),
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
  if (!id || !perms.update || batchResendingAll.value || batchResendingId.value) return
  batchResendingId.value = id
  try {
    const { results, anyOk } = await sendReceiptViaChannels(id, lastBatchSendChannels.value)
    if (anyOk) {
      batchFailures.value = batchFailures.value.filter((f) => f.id !== id)
      batchState.ok += 1
      batchState.fail = Math.max(0, batchState.fail - 1)
      syncBatchResultTone()
    } else {
      const msg = results.map((r) => r.detail).join('\n') || t('receipt.sendReceiptFailed')
      batchFailures.value = batchFailures.value.map((f) =>
        f.id === id ? { ...f, message: msg } : f,
      )
    }
  } catch (e) {
    const msg = receiptApiErrorMessage(e, t('receipt.sendReceiptFailed'))
    batchFailures.value = batchFailures.value.map((f) =>
      f.id === id ? { ...f, message: msg } : f,
    )
  } finally {
    batchResendingId.value = ''
  }
}

async function onBatchFailureResendAll() {
  if (!perms.update || batchResendingAll.value || batchResendingId.value) return
  const pending = batchFailures.value.filter((f) => !!f.id)
  if (!pending.length) return
  batchResendingAll.value = true
  try {
    await mapPool(pending, RECEIPT_BATCH_SEND_CONCURRENCY, async (item) => {
      const id = String(item.id || '').trim()
      if (!id) return
      try {
        const { results, anyOk } = await sendReceiptViaChannels(id, lastBatchSendChannels.value)
        if (anyOk) {
          batchFailures.value = batchFailures.value.filter((f) => f.id !== id)
          batchState.ok += 1
          batchState.fail = Math.max(0, batchState.fail - 1)
          syncBatchResultTone()
        } else {
          const msg =
            results.map((r) => r.detail).join('\n') || t('receipt.sendReceiptFailed')
          batchFailures.value = batchFailures.value.map((f) =>
            f.id === id ? { ...f, message: msg } : f,
          )
        }
      } catch (e) {
        const msg = receiptApiErrorMessage(e, t('receipt.sendReceiptFailed'))
        batchFailures.value = batchFailures.value.map((f) =>
          f.id === id ? { ...f, message: msg } : f,
        )
      }
    })
  } finally {
    batchResendingAll.value = false
  }
}

/** 表头筛选：从当前列表页聚合，避免全量拉选项 */
function uniqLabelOptions(values: Array<string | null | undefined>) {
  const seen = new Set<string>()
  const opts: { value: string; label: string }[] = []
  for (const raw of values) {
    const v = raw?.trim()
    if (!v || seen.has(v)) continue
    seen.add(v)
    opts.push({ value: v, label: v })
  }
  return opts
}

const receiptCodeFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.receiptCode)),
)
const amountFilterOptions = computed(() =>
  uniqLabelOptions(
    list.value.map((r) => (r.amount == null ? '' : String(r.amount))),
  ).map((o) => ({ ...o, label: moneyOrDash(Number(o.value)) })),
)
const remarkFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.remark)),
)
const changeLogFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.changeLog)).map((o) => ({
    ...o,
    label: formatReceiptChangeLogCell(o.value) || o.value,
  })),
)

function formatReceiptChangeLog(raw?: string | null) {
  const text = (raw || '').trim()
  if (!text) return ''
  return formatBookingDepositChangeLog(text, (key, values) => t(key, values))
}

/** 列表列单行省略：多行用分号拼成一行 */
function formatReceiptChangeLogCell(raw?: string | null) {
  const full = formatReceiptChangeLog(raw)
  if (!full) return ''
  return full
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('；')
}

const createdByFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.createdBy)),
)

const customerNameFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.customerName)).sort((a, b) =>
    a.label.localeCompare(b.label, 'zh-Hant'),
  ),
)

const paymentMethodFilterOptions = computed(() =>
  RECEIPT_PAYMENT_METHODS.map((m) => ({ value: m, label: m })),
)

const kindFilterOptions = computed(() =>
  RECEIPT_KINDS.map((k) => ({ value: k, label: t(`receipt.kind.${k}`) })),
)

function kindLabel(kind?: string | null) {
  const k = (kind || 'invoice').trim()
  const key = `receipt.kind.${k}`
  return t(key) === key ? k : t(key)
}

function receiptAmountRefundedHint(row: ReceiptRecord) {
  if (row.refundStatus !== 'full' && row.refundStatus !== 'partial') return ''
  const refunded = Number(row.refundedAmount)
  const amt = Number.isFinite(refunded) ? refunded : 0
  return t('receipt.refundedAmountLine', { amount: formatMoney(amt) })
}

const contractCodeFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.contractCode)),
)

const invoiceCodeFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.invoiceCode)),
)

const receivableCodeFilterOptions = computed(() =>
  uniqLabelOptions(list.value.map((r) => r.receivableCode)),
)

const dialogWidth = computed(() => (isMobile.value ? '94%' : '720px'))

const emptyForm = () => ({
  customerId: '' as string,
  receiptCode: '',
  kind: 'invoice' as string,
  contractId: '' as string,
  invoiceId: '' as string,
  receivableId: '' as string,
  paymentDate: '',
  paymentMethod: RECEIPT_PAYMENT_METHODS[0] as string,
  amount: null as number | null,
  remark: '',
  changeLog: '',
})

const form = reactive(emptyForm())
/** 编辑多应收合并收据时的分摊只读行 */
const formAllocations = ref<ReceiptAllocationRecord[]>([])
const formExistingAttachments = ref<ReceiptAttachmentRecord[]>([])
const formPendingAttachments = ref<Array<{ key: string; file: File }>>([])
const formRemovedAttachmentIds = ref<string[]>([])
const attachmentFileInput = ref<HTMLInputElement | null>(null)
const saving = ref(false)
const formAttUrlById = ref<Record<string, string>>({})
const formAttObjectUrls: string[] = []
const formPendingPreviewUrls = ref<string[]>([])
const formImageViewerVisible = ref(false)
const formImageViewerList = ref<string[]>([])
const formImageViewerIndex = ref(0)

const isMultiAllocationEdit = computed(
  () => !!editing.value && formAllocations.value.length > 1,
)

function revokeFormAttObjectUrls() {
  for (const u of formAttObjectUrls) URL.revokeObjectURL(u)
  formAttObjectUrls.length = 0
  formAttUrlById.value = {}
}

function revokeFormPendingPreviewUrls() {
  for (const u of formPendingPreviewUrls.value) URL.revokeObjectURL(u)
  formPendingPreviewUrls.value = []
}

function syncFormPendingPreviewUrls() {
  revokeFormPendingPreviewUrls()
  formPendingPreviewUrls.value = formPendingAttachments.value.map((p) =>
    URL.createObjectURL(p.file),
  )
}

function resetFormAttachments() {
  formExistingAttachments.value = []
  formPendingAttachments.value = []
  formRemovedAttachmentIds.value = []
  revokeFormAttObjectUrls()
  revokeFormPendingPreviewUrls()
  formImageViewerVisible.value = false
  formImageViewerList.value = []
  formImageViewerIndex.value = 0
}

function onPickAttachments(ev: Event) {
  const input = ev.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  for (const file of files) {
    if (file.size > 20 * 1024 * 1024) {
      ElMessage.warning(t('attachment.tooLarge'))
      continue
    }
    formPendingAttachments.value.push({
      key: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      file,
    })
  }
  syncFormPendingPreviewUrls()
}

function removePendingAttachment(key: string) {
  formPendingAttachments.value = formPendingAttachments.value.filter((p) => p.key !== key)
  syncFormPendingPreviewUrls()
}

function removeExistingAttachment(id: string) {
  formExistingAttachments.value = formExistingAttachments.value.filter((a) => a.id !== id)
  if (!formRemovedAttachmentIds.value.includes(id)) {
    formRemovedAttachmentIds.value.push(id)
  }
}

function attachmentExtLabel(fileName: string) {
  const ext = (fileName.split('.').pop() || '').toUpperCase()
  if (!ext || ext.length > 5) return 'FILE'
  return ext
}

function attachmentIconClass(fileName: string) {
  if (isPdfAttachment(fileName)) return 'receipt-form-att__icon--pdf'
  if (isImageAttachment(fileName)) return 'receipt-form-att__icon--img'
  return 'receipt-form-att__icon--file'
}

async function resolveFormExistingAttUrl(att: ReceiptAttachmentRecord): Promise<string> {
  if (att.publicUrl) return att.publicUrl
  if (formAttUrlById.value[att.id]) return formAttUrlById.value[att.id]
  const receiptId = editing.value?.id
  if (!receiptId) return ''
  try {
    const blob = await fetchReceiptAttachmentBlob(receiptId, att.id)
    const url = URL.createObjectURL(blob)
    formAttObjectUrls.push(url)
    formAttUrlById.value = { ...formAttUrlById.value, [att.id]: url }
    return url
  } catch {
    return ''
  }
}

async function previewExistingAttachment(att: ReceiptAttachmentRecord) {
  const url = att.publicUrl || formAttUrlById.value[att.id] || (await resolveFormExistingAttUrl(att))
  if (!url) return
  if (isImageAttachment(att.fileName)) {
    const images = formExistingAttachments.value.filter((a) => isImageAttachment(a.fileName))
    const urls: string[] = []
    for (const img of images) {
      const u = img.publicUrl || formAttUrlById.value[img.id] || (await resolveFormExistingAttUrl(img))
      if (u) urls.push(u)
    }
    formImageViewerList.value = urls
    formImageViewerIndex.value = Math.max(0, urls.indexOf(url))
    formImageViewerVisible.value = true
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

function previewPendingAttachment(key: string) {
  const idx = formPendingAttachments.value.findIndex((p) => p.key === key)
  const item = idx >= 0 ? formPendingAttachments.value[idx] : null
  const url = idx >= 0 ? formPendingPreviewUrls.value[idx] : ''
  if (!item || !url) return
  if (isImageAttachment(item.file.name) || item.file.type.startsWith('image/')) {
    const imageIdxs = formPendingAttachments.value
      .map((p, i) =>
        isImageAttachment(p.file.name) || p.file.type.startsWith('image/') ? i : -1,
      )
      .filter((i) => i >= 0)
    formImageViewerList.value = imageIdxs
      .map((i) => formPendingPreviewUrls.value[i]!)
      .filter(Boolean)
    formImageViewerIndex.value = Math.max(0, imageIdxs.indexOf(idx))
    formImageViewerVisible.value = true
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

function keepSelectedInOptions<T extends { id: string }>(
  items: T[],
  selectedId: string | null | undefined,
  current: T[],
  sticky?: T | null,
): T[] {
  const sid = String(selectedId ?? '').trim()
  const out = [...items]
  const seen = new Set(out.map((x) => x.id))
  const keepers: T[] = []
  if (sid && !seen.has(sid)) {
    const keep = current.find((x) => x.id === sid) || (sticky?.id === sid ? sticky : null)
    if (keep) keepers.push(keep)
  }
  if (sticky?.id && !seen.has(sticky.id) && sticky.id !== sid) {
    keepers.push(sticky)
  }
  return keepers.length ? [...keepers, ...out] : out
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

function unbindSelectScroll(
  el: HTMLElement | null,
  handler: ((e: Event) => void) | null,
): void {
  if (el && handler) el.removeEventListener('scroll', handler)
}

function bindSelectScroll(
  popperClass: string,
  onReachEnd: () => void,
): { el: HTMLElement | null; handler: ((e: Event) => void) | null } {
  const popper = document.querySelector(`.${popperClass}`)
  const wrap =
    (popper?.querySelector('.el-select-dropdown__wrap') as HTMLElement | null) ||
    (popper?.querySelector('.el-scrollbar__wrap') as HTMLElement | null)
  if (!wrap) return { el: null, handler: null }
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
  return { el: wrap, handler }
}

async function restoreSelectScroll(el: HTMLElement | null, top: number) {
  if (!el) return
  await nextTick()
  el.scrollTop = top
}

async function attachSelectScroll(popperClass: string, onReachEnd: () => void) {
  await nextTick()
  let bound = bindSelectScroll(popperClass, onReachEnd)
  if (!bound.el) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()))
    bound = bindSelectScroll(popperClass, onReachEnd)
  }
  return bound
}

function customerOptionLabel(c: ReceiptCustomerOpt) {
  return `${c.customerCode} · ${c.name}`
}
function contractOptionLabel(c: ReceiptContractOpt) {
  return `${c.contractCode} · ${c.customerName}`
}
function invoiceOptionLabel(inv: ReceiptInvoiceOpt) {
  return `${inv.invoiceCode} · ${inv.customerName}`
}
function receivableOptionLabel(r: ReceiptReceivableOpt) {
  return `${r.receivableCode} · ${r.customerName}`
}

async function loadCustomersPage(reset: boolean) {
  if (reset) {
    if (customerSelectLoading.value) return
    customerSelectLoading.value = true
  } else {
    if (
      customerSelectLoading.value ||
      customerSelectLoadingMore.value ||
      !customerSelectHasMore.value
    ) {
      return
    }
    customerSelectLoadingMore.value = true
  }
  const page = reset ? 1 : customerSelectPage.value
  const scrollEl = customerSelectScrollEl
  const prevTop = scrollEl?.scrollTop ?? 0
  try {
    const { data } = await fetchCustomers({
      keyword: customerSelectKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
    })
    const items: ReceiptCustomerOpt[] = data.items.map((c) => ({
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
    }))
    if (reset) {
      customerSelectOptions.value = keepSelectedInOptions(
        items,
        form.customerId,
        customerSelectOptions.value,
      )
    } else {
      appendUniqueById(customerSelectOptions.value, items)
      await restoreSelectScroll(scrollEl, prevTop)
    }
    customerSelectPage.value = page + 1
    customerSelectHasMore.value = data.items.length >= SELECT_PAGE_SIZE
  } catch {
    if (reset) {
      customerSelectOptions.value = keepSelectedInOptions(
        [],
        form.customerId,
        customerSelectOptions.value,
      )
      customerSelectHasMore.value = false
    }
  } finally {
    if (reset) customerSelectLoading.value = false
    else customerSelectLoadingMore.value = false
  }
}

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
  const scrollEl = contractSelectScrollEl
  const prevTop = scrollEl?.scrollTop ?? 0
  try {
    const { data } = await fetchContracts({
      keyword: contractSelectKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
    })
    const items: ReceiptContractOpt[] = data.items.map((c) => ({
      id: c.id,
      contractCode: c.contractCode,
      customerId: c.customerId,
      customerName: c.customerName,
    }))
    if (reset) {
      contractSelectOptions.value = keepSelectedInOptions(
        items,
        form.contractId,
        contractSelectOptions.value,
        stickyContractOption.value,
      )
    } else {
      appendUniqueById(contractSelectOptions.value, items)
      await restoreSelectScroll(scrollEl, prevTop)
    }
    contractSelectPage.value = page + 1
    contractSelectHasMore.value = data.items.length >= SELECT_PAGE_SIZE
  } catch {
    if (reset) {
      contractSelectOptions.value = keepSelectedInOptions(
        [],
        form.contractId,
        contractSelectOptions.value,
        stickyContractOption.value,
      )
      contractSelectHasMore.value = false
    }
  } finally {
    if (reset) contractSelectLoading.value = false
    else contractSelectLoadingMore.value = false
  }
}

async function loadInvoicesPage(reset: boolean) {
  if (reset) {
    if (invoiceSelectLoading.value) return
    invoiceSelectLoading.value = true
  } else {
    if (
      invoiceSelectLoading.value ||
      invoiceSelectLoadingMore.value ||
      !invoiceSelectHasMore.value
    ) {
      return
    }
    invoiceSelectLoadingMore.value = true
  }
  const page = reset ? 1 : invoiceSelectPage.value
  const scrollEl = invoiceSelectScrollEl
  const prevTop = scrollEl?.scrollTop ?? 0
  try {
    const { data } = await fetchInvoices({
      keyword: invoiceSelectKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
    })
    const items: ReceiptInvoiceOpt[] = data.items
      .filter((inv) => inv.status !== '已取消')
      .map((inv) => ({
        id: inv.id,
        invoiceCode: inv.invoiceCode,
        customerId: inv.customerId,
        contractId: inv.contractId,
        customerName: inv.customerName,
        status: inv.status,
      }))
    if (reset) {
      invoiceSelectOptions.value = keepSelectedInOptions(
        items,
        form.invoiceId,
        invoiceSelectOptions.value,
        stickyInvoiceOption.value,
      )
    } else {
      appendUniqueById(invoiceSelectOptions.value, items)
      await restoreSelectScroll(scrollEl, prevTop)
    }
    invoiceSelectPage.value = page + 1
    invoiceSelectHasMore.value = data.items.length >= SELECT_PAGE_SIZE
  } catch {
    if (reset) {
      invoiceSelectOptions.value = keepSelectedInOptions(
        [],
        form.invoiceId,
        invoiceSelectOptions.value,
        stickyInvoiceOption.value,
      )
      invoiceSelectHasMore.value = false
    }
  } finally {
    if (reset) invoiceSelectLoading.value = false
    else invoiceSelectLoadingMore.value = false
  }
}

async function loadReceivablesPage(reset: boolean) {
  if (reset) {
    if (receivableSelectLoading.value) return
    receivableSelectLoading.value = true
  } else {
    if (
      receivableSelectLoading.value ||
      receivableSelectLoadingMore.value ||
      !receivableSelectHasMore.value
    ) {
      return
    }
    receivableSelectLoadingMore.value = true
  }
  const page = reset ? 1 : receivableSelectPage.value
  const scrollEl = receivableSelectScrollEl
  const prevTop = scrollEl?.scrollTop ?? 0
  try {
    const { data } = await fetchReceivables({
      keyword: receivableSelectKeyword.value || undefined,
      page,
      pageSize: SELECT_PAGE_SIZE,
      validity: 'active',
    })
    const items: ReceiptReceivableOpt[] = data.items.map((r) => ({
      id: r.id,
      receivableCode: r.receivableCode,
      customerId: r.customerId,
      contractId: r.contractId,
      invoiceId: r.invoiceId,
      customerName: r.customerName,
      receivableAmount: r.receivableAmount,
      invoiceStatus: r.invoiceStatus,
    }))
    if (reset) {
      receivableSelectOptions.value = keepSelectedInOptions(
        items,
        form.receivableId,
        receivableSelectOptions.value,
        stickyReceivableOption.value,
      )
    } else {
      appendUniqueById(receivableSelectOptions.value, items)
      await restoreSelectScroll(scrollEl, prevTop)
    }
    receivableSelectPage.value = page + 1
    receivableSelectHasMore.value = data.items.length >= SELECT_PAGE_SIZE
  } catch {
    if (reset) {
      receivableSelectOptions.value = keepSelectedInOptions(
        [],
        form.receivableId,
        receivableSelectOptions.value,
        stickyReceivableOption.value,
      )
      receivableSelectHasMore.value = false
    }
  } finally {
    if (reset) receivableSelectLoading.value = false
    else receivableSelectLoadingMore.value = false
  }
}

watch(
  () => form.contractId,
  (id) => {
    const sid = String(id ?? '').trim()
    if (!sid) return
    const hit = contractSelectOptions.value.find((c) => c.id === sid)
    if (hit) stickyContractOption.value = hit
  },
)
watch(
  () => form.invoiceId,
  (id) => {
    const sid = String(id ?? '').trim()
    if (!sid) return
    const hit = invoiceSelectOptions.value.find((c) => c.id === sid)
    if (hit) stickyInvoiceOption.value = hit
  },
)
watch(
  () => form.receivableId,
  (id) => {
    const sid = String(id ?? '').trim()
    if (!sid) return
    const hit = receivableSelectOptions.value.find((c) => c.id === sid)
    if (hit) stickyReceivableOption.value = hit
  },
)

function searchCustomersRemote(query: string) {
  customerSelectKeyword.value = query.trim()
  customerSelectHasMore.value = true
  void loadCustomersPage(true)
}
function searchContractsRemote(query: string) {
  contractSelectKeyword.value = query.trim()
  contractSelectHasMore.value = true
  void loadContractsPage(true)
}
function searchInvoicesRemote(query: string) {
  invoiceSelectKeyword.value = query.trim()
  invoiceSelectHasMore.value = true
  void loadInvoicesPage(true)
}
function searchReceivablesRemote(query: string) {
  receivableSelectKeyword.value = query.trim()
  receivableSelectHasMore.value = true
  void loadReceivablesPage(true)
}

async function onCustomerSelectVisible(open: boolean) {
  unbindSelectScroll(customerSelectScrollEl, customerSelectScrollHandler)
  customerSelectScrollEl = null
  customerSelectScrollHandler = null
  if (!open) return
  customerSelectKeyword.value = ''
  customerSelectHasMore.value = true
  await loadCustomersPage(true)
  const bound = await attachSelectScroll('receipt-customer-select-popper', () => {
    void loadCustomersPage(false)
  })
  customerSelectScrollEl = bound.el
  customerSelectScrollHandler = bound.handler
}

async function onContractSelectVisible(open: boolean) {
  unbindSelectScroll(contractSelectScrollEl, contractSelectScrollHandler)
  contractSelectScrollEl = null
  contractSelectScrollHandler = null
  if (!open) return
  contractSelectKeyword.value = ''
  contractSelectHasMore.value = true
  await loadContractsPage(true)
  const bound = await attachSelectScroll('receipt-contract-select-popper', () => {
    void loadContractsPage(false)
  })
  contractSelectScrollEl = bound.el
  contractSelectScrollHandler = bound.handler
}

async function onInvoiceSelectVisible(open: boolean) {
  unbindSelectScroll(invoiceSelectScrollEl, invoiceSelectScrollHandler)
  invoiceSelectScrollEl = null
  invoiceSelectScrollHandler = null
  if (!open) return
  invoiceSelectKeyword.value = ''
  invoiceSelectHasMore.value = true
  await loadInvoicesPage(true)
  const bound = await attachSelectScroll('receipt-invoice-select-popper', () => {
    void loadInvoicesPage(false)
  })
  invoiceSelectScrollEl = bound.el
  invoiceSelectScrollHandler = bound.handler
}

async function onReceivableSelectVisible(open: boolean) {
  unbindSelectScroll(receivableSelectScrollEl, receivableSelectScrollHandler)
  receivableSelectScrollEl = null
  receivableSelectScrollHandler = null
  if (!open) return
  receivableSelectKeyword.value = ''
  receivableSelectHasMore.value = true
  await loadReceivablesPage(true)
  const bound = await attachSelectScroll('receipt-receivable-select-popper', () => {
    void loadReceivablesPage(false)
  })
  receivableSelectScrollEl = bound.el
  receivableSelectScrollHandler = bound.handler
}

function onReceivableSelected() {
  const row = receivableSelectOptions.value.find((r) => r.id === form.receivableId)
  if (!row) return
  if (!form.customerId) form.customerId = row.customerId || ''
  if (!form.contractId) form.contractId = row.contractId || ''
  if (!form.invoiceId) form.invoiceId = row.invoiceId || ''
  if (form.amount == null && row.receivableAmount != null) form.amount = row.receivableAmount
  if (row.customerId && !customerSelectOptions.value.some((c) => c.id === row.customerId)) {
    customerSelectOptions.value = [
      {
        id: row.customerId,
        customerCode: '',
        name: row.customerName || row.customerId,
      },
      ...customerSelectOptions.value,
    ]
  }
  if (row.contractId && !contractSelectOptions.value.some((c) => c.id === row.contractId)) {
    contractSelectOptions.value = [
      {
        id: row.contractId,
        contractCode: '',
        customerId: row.customerId,
        customerName: row.customerName,
      },
      ...contractSelectOptions.value,
    ]
  }
  if (row.invoiceId && !invoiceSelectOptions.value.some((c) => c.id === row.invoiceId)) {
    invoiceSelectOptions.value = [
      {
        id: row.invoiceId,
        invoiceCode: '',
        customerId: row.customerId,
        contractId: row.contractId,
        customerName: row.customerName,
      },
      ...invoiceSelectOptions.value,
    ]
  }
}

function onInvoiceSelected() {
  const row = invoiceSelectOptions.value.find((inv) => inv.id === form.invoiceId)
  if (!row) return
  if (!form.customerId) form.customerId = row.customerId || ''
  if (!form.contractId) form.contractId = row.contractId || ''
  if (row.customerId && !customerSelectOptions.value.some((c) => c.id === row.customerId)) {
    customerSelectOptions.value = [
      {
        id: row.customerId,
        customerCode: '',
        name: row.customerName || row.customerId,
      },
      ...customerSelectOptions.value,
    ]
  }
  if (row.contractId && !contractSelectOptions.value.some((c) => c.id === row.contractId)) {
    contractSelectOptions.value = [
      {
        id: row.contractId,
        contractCode: '',
        customerId: row.customerId,
        customerName: row.customerName,
      },
      ...contractSelectOptions.value,
    ]
  }
}

function onContractSelected() {
  const row = contractSelectOptions.value.find((c) => c.id === form.contractId)
  if (!row) return
  if (!form.customerId) form.customerId = row.customerId || ''
  if (row.customerId && !customerSelectOptions.value.some((c) => c.id === row.customerId)) {
    customerSelectOptions.value = [
      {
        id: row.customerId,
        customerCode: '',
        name: row.customerName || row.customerId,
      },
      ...customerSelectOptions.value,
    ]
  }
}

function resetFormSelectOptions() {
  customerSelectOptions.value = []
  contractSelectOptions.value = []
  invoiceSelectOptions.value = []
  receivableSelectOptions.value = []
  stickyContractOption.value = null
  stickyInvoiceOption.value = null
  stickyReceivableOption.value = null
  customerSelectKeyword.value = ''
  contractSelectKeyword.value = ''
  invoiceSelectKeyword.value = ''
  receivableSelectKeyword.value = ''
  customerSelectHasMore.value = true
  contractSelectHasMore.value = true
  invoiceSelectHasMore.value = true
  receivableSelectHasMore.value = true
}

function seedFormSelectsFromRow(row: ReceiptRecord) {
  customerSelectOptions.value = row.customerId
    ? [
        {
          id: row.customerId,
          customerCode: row.customerCode || '',
          name: row.customerName || row.customerId,
        },
      ]
    : []
  contractSelectOptions.value = row.contractId
    ? [
        {
          id: row.contractId,
          contractCode: row.contractCode || '',
          customerId: row.customerId,
          customerName: row.customerName,
        },
      ]
    : []
  invoiceSelectOptions.value = row.invoiceId
    ? [
        {
          id: row.invoiceId,
          invoiceCode: row.invoiceCode || '',
          customerId: row.customerId,
          contractId: row.contractId || '',
          customerName: row.customerName,
        },
      ]
    : []
  receivableSelectOptions.value = row.receivableId
    ? [
        {
          id: row.receivableId,
          receivableCode: row.receivableCode || '',
          customerId: row.customerId,
          contractId: row.contractId || '',
          invoiceId: row.invoiceId || '',
          customerName: row.customerName,
          receivableAmount: row.amount,
        },
      ]
    : []
}

onMounted(async () => {
  await Promise.all([loadList(), loadKindChipCounts()])
})

onBeforeUnmount(() => {
  unbindSelectScroll(customerSelectScrollEl, customerSelectScrollHandler)
  unbindSelectScroll(contractSelectScrollEl, contractSelectScrollHandler)
  unbindSelectScroll(invoiceSelectScrollEl, invoiceSelectScrollHandler)
  unbindSelectScroll(receivableSelectScrollEl, receivableSelectScrollHandler)
  revokeFormAttObjectUrls()
  revokeFormPendingPreviewUrls()
})

watch(
  () => buildingScope.viewKey,
  () => {
    void loadKindChipCounts()
  },
)

async function openCreate() {
  editing.value = null
  formAllocations.value = []
  Object.assign(form, emptyForm())
  resetFormAttachments()
  resetFormSelectOptions()
  formVisible.value = true
  try {
    const { data } = await previewReceiptCodeApi()
    if (formVisible.value && !editing.value) {
      form.receiptCode = data?.code?.trim() || ''
    }
  } catch {
    /* 预览失败时保留占位提示 */
  }
}

async function openEdit(row: ReceiptRecord) {
  editing.value = row
  let detail = row
  try {
    const { data } = await fetchReceipt(row.id)
    if (data) detail = data
  } catch {
    /* 列表行兜底 */
  }
  editing.value = detail
  const allocs = [...(detail.allocations || [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
  )
  formAllocations.value = allocs
  const primaryReceivableId =
    detail.receivableId || (allocs.length === 1 ? allocs[0]!.receivableId : '') || ''
  Object.assign(form, {
    customerId: detail.customerId || '',
    receiptCode: detail.receiptCode || '',
    kind: detail.kind || 'invoice',
    contractId: detail.contractId || '',
    invoiceId: detail.invoiceId || '',
    receivableId: primaryReceivableId,
    paymentDate: detail.paymentDate || '',
    paymentMethod: detail.paymentMethod || RECEIPT_PAYMENT_METHODS[0],
    amount: detail.amount,
    remark: formatAutoRemarkMultiline(detail.remark),
    changeLog: detail.changeLog || '',
  })
  revokeFormAttObjectUrls()
  revokeFormPendingPreviewUrls()
  formImageViewerVisible.value = false
  formExistingAttachments.value = [...(detail.attachments || [])]
  formPendingAttachments.value = []
  formRemovedAttachmentIds.value = []
  seedFormSelectsFromRow(detail)
  if (allocs.length === 1 && allocs[0] && !detail.receivableId) {
    const a = allocs[0]
    receivableSelectOptions.value = [
      {
        id: a.receivableId,
        receivableCode: a.receivableCode,
        invoiceCode: a.invoiceCode,
        customerName: detail.customerName,
        contractCode: detail.contractCode,
      } as ReceivableRecord,
    ]
  }
  formVisible.value = true
}

function payloadFromForm(): ReceiptWritePayload {
  // 编辑不可改金额（与后端校验一致）；多摊另不可改应收／收款方式
  // 新增不传编号，由后端自动编号；编辑才带表单值
  // 修改记录由系统维护，弹窗不提交 changeLog
  const receiptCodePayload = editing.value
    ? form.receiptCode.trim() || undefined
    : undefined
  if (isMultiAllocationEdit.value) {
    return {
      customerId: form.customerId.trim() || undefined,
      receiptCode: receiptCodePayload,
      kind: form.kind || undefined,
      contractId: form.contractId.trim() || null,
      paymentDate: form.paymentDate || undefined,
      remark: form.remark.trim() || undefined,
    }
  }
  if (editing.value) {
    return {
      customerId: form.customerId.trim() || undefined,
      receiptCode: receiptCodePayload,
      kind: form.kind || undefined,
      contractId: form.contractId.trim() || null,
      invoiceId: form.invoiceId.trim() || null,
      receivableId: form.receivableId.trim() || null,
      paymentDate: form.paymentDate || undefined,
      paymentMethod: form.paymentMethod || undefined,
      remark: form.remark.trim() || undefined,
    }
  }
  return {
    customerId: form.customerId.trim() || undefined,
    receiptCode: receiptCodePayload,
    kind: form.kind || undefined,
    contractId: form.contractId.trim() || null,
    invoiceId: form.invoiceId.trim() || null,
    receivableId: form.receivableId.trim() || null,
    paymentDate: form.paymentDate || undefined,
    paymentMethod: form.paymentMethod || undefined,
    amount: form.amount == null ? undefined : Number(form.amount) || 0,
    remark: form.remark.trim() || undefined,
  }
}

async function syncFormAttachments(receiptId: string) {
  for (const id of formRemovedAttachmentIds.value) {
    await deleteReceiptAttachmentApi(receiptId, id)
  }
  const pending = formPendingAttachments.value.map((p) => p.file)
  if (pending.length) {
    await uploadReceiptAttachmentsApi(receiptId, pending)
  }
}

async function saveForm() {
  if (
    !form.customerId.trim() &&
    !form.receivableId.trim() &&
    !form.invoiceId.trim() &&
    !isMultiAllocationEdit.value
  ) {
    await ElMessageBox.alert(
      t('receipt.customerRequired'),
      editing.value ? t('receipt.edit') : t('receipt.create'),
      {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
      },
    )
    return
  }
  if (!editing.value) {
    const inv = invoiceSelectOptions.value.find((r) => r.id === form.invoiceId)
    const recv = receivableSelectOptions.value.find((r) => r.id === form.receivableId)
    if (inv?.status === '已取消' || receivableValidityKey(recv?.invoiceStatus) === 'invalid') {
      await ElMessageBox.alert(
        t('receivable.receivePaymentInvoiceCancelled'),
        t('receipt.create'),
        {
          type: 'warning',
          confirmButtonText: t('common.confirm'),
        },
      )
      return
    }
  }
  saving.value = true
  try {
    const payload = payloadFromForm()
    let receiptId = editing.value?.id || ''
    if (editing.value) {
      await updateReceiptApi(editing.value.id, payload, { silentError: true })
      receiptId = editing.value.id
      await ElMessageBox.alert(t('receipt.updated'), t('receipt.edit'), {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      })
    } else {
      const { data } = await createReceiptApi(payload, { silentError: true })
      receiptId = data.id
      await ElMessageBox.alert(t('receipt.created'), t('receipt.create'), {
        type: 'success',
        confirmButtonText: t('common.confirm'),
      })
    }
    if (receiptId) {
      await syncFormAttachments(receiptId)
    }
    formVisible.value = false
    formAllocations.value = []
    resetFormAttachments()
    await Promise.all([loadList(), loadKindChipCounts()])
  } catch (e) {
    const msg = extractApiErrorMessage(e, t('common.failed'))
    try {
      await ElMessageBox.alert(msg, editing.value ? t('receipt.edit') : t('receipt.create'), {
        type: 'error',
        confirmButtonText: t('common.confirm'),
      })
    } catch {
      /* dismiss */
    }
  } finally {
    saving.value = false
  }
}

async function onDelete(row: ReceiptRecord) {
  try {
    await ElMessageBox.confirm(
      t('receipt.deleteConfirm', { code: row.receiptCode || row.id }),
      t('common.deleteTitle'),
      { type: 'warning' },
    )
    await deleteReceiptApi(row.id)
    ElMessage.success(t('receipt.deleted'))
    await Promise.all([loadList(), loadKindChipCounts()])
  } catch {
    /* cancel */
  }
}

async function openDetail(row: ReceiptRecord, direction: 'ltr' | 'rtl' = 'rtl') {
  try {
    const { data } = await fetchReceipt(row.id)
    current.value = data
    detailDirection.value = direction
    drawerVisible.value = true
  } catch {
    /* interceptor */
  }
}

function onRowClick(row: ReceiptRecord, column: { type?: string } | undefined, event: Event) {
  if (column?.type === 'selection') return
  const el = event.target as HTMLElement | null
  if (
    el?.closest(
      '.action-pills, button, a, .el-switch, input, textarea, .el-checkbox, .el-table-column--selection',
    )
  )
    return
  void openDetail(row, 'rtl')
}

async function openInvoiceSide(invoiceId?: string | null, _direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openInvoiceSide(invoiceId)
}

async function openContractSide(contractId?: string | null, _direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openContractSide(contractId)
}

async function openReceivableSide(receivableId?: string | null, _direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openReceivableSide(receivableId)
}

async function openCustomerSide(customerId?: string | null, direction: 'ltr' | 'rtl' = 'ltr') {
  await relationDrawers.value?.openCustomerSide(customerId, direction)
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
  if (scope) void exportReceiptsXlsx(scope)
}

function downloadImportTemplate() {
  const example = receiptIoTemplateExampleRow(t)
  const ws = XLSX.utils.json_to_sheet([example])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Receipts')
  XLSX.writeFile(wb, 'receipts-import-template.xlsx')
  ElMessage.success(t('receipt.templateDone'))
}

async function exportReceiptsXlsx(scope: 'page' | 'filtered' | 'all') {
  try {
    exporting.value = true
    let rows: ReceiptRecord[]
    if (scope === 'page') {
      rows = [...list.value]
    } else {
      rows = await fetchExportRows(scope)
    }
    if (!rows.length) {
      ElMessage.warning(t('receipt.exportEmpty'))
      return
    }
    const sheetRows = rows.map((r) => receiptToIoRow(r, t))
    const ws = XLSX.utils.json_to_sheet(sheetRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Receipts')
    const day = new Date().toISOString().slice(0, 10)
    XLSX.writeFile(wb, `receipts-${exportFileSuffix(scope)}-${day}.xlsx`)
    ElMessage.success(t('receipt.exportDone', { n: rows.length }))
  } catch {
    ElMessage.error(t('receipt.importFailed'))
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
    ElMessage.warning(t('receipt.importAdminOnly'))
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
        message: t('receipt.importEmpty'),
      })
      return
    }

    const payloads: ReceiptImportPayload[] = []
    for (const raw of rawRows) {
      const parsed = rowToReceiptIoPayload(raw, t)
      if (!parsed) {
        bumpImport('skipped')
        appendImportIssues([
          {
            status: 'skipped',
            reason: t('common.importUi.parseSkipped'),
            keys: {
              收據編號: String(raw['收據編號'] ?? raw['收据编号'] ?? ''),
              客戶編號: String(raw['客戶編號'] ?? raw['客户编号'] ?? ''),
              客戶名稱: String(raw['客戶名稱'] ?? raw['客户名称'] ?? ''),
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
        const { data } = await importReceiptsApi(batch)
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
              收據編號: it.receiptCode || '',
              客戶編號: it.customerCode || '',
              客戶名稱: it.customerName || '',
            },
          })),
        )
      }
    }

    await Promise.all([loadList(), loadKindChipCounts()])
    finishImport()
  } catch (e) {
    failImport(importCatchReason(e, t('receipt.importFailed')))
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head admin-page-head--with-chips">
      <RefreshListButton :loading="loading" @refresh="() => void reloadListAndCounts()" />
      <h2>{{ t('menu.receipts') }}</h2>
      <BuildingChipsRail :watch-key="kindChips.map((c) => `${c.key}:${c.count}`).join('|')">
        <div class="building-chips" role="tablist" :aria-label="t('receipt.kindFilterAria')">
          <button
            v-for="chip in kindChips"
            :key="chip.key"
            type="button"
            class="building-chip"
            role="tab"
            :class="{ 'is-active': kindChipFilter === chip.key }"
            :aria-selected="kindChipFilter === chip.key"
            @click="setKindChipFilter(chip.key)"
          >
            <span class="building-chip__name">{{ chip.label }}</span>
            <span class="building-chip__count">({{ chip.count }})</span>
          </button>
        </div>
      </BuildingChipsRail>
      <div class="head-actions">
        <el-input
          v-model="keyword"
          clearable
          class="head-search"
          :prefix-icon="Search"
          :placeholder="t('receipt.searchPlaceholder')"
        />
        <ClearTableFiltersButton :count="receiptConditionCount" @clear="onClearReceiptFilters" />
        <el-button
          v-if="perms.update"
          v-admin-glow="perms.codes.update"
          class="receipt-batch-send-btn"
          :disabled="
            batchSending ||
            batchDeleting ||
            selectAllLoading ||
            !!sendingWhatsappId ||
            selectedCount === 0
          "
          @click="onBatchSendWhatsapp"
        >
          <el-icon class="receipt-head-btn__icon"><ChatDotRound /></el-icon>
          <span>{{ t('receipt.batchSend') }}</span>
        </el-button>
        <el-button
          v-if="perms.create"
          v-admin-glow="perms.codes.create"
          type="primary"
          class="lb-btn-primary receipt-create-btn"
          @click="openCreate"
        >
          <el-icon class="receipt-head-btn__icon"><Plus /></el-icon>
          <span>{{ t('receipt.create') }}</span>
        </el-button>
        <el-dropdown
          trigger="hover"
          placement="bottom-end"
          popper-class="room-io-popper"
          @command="onDataIoCommand"
        >
          <el-button
            class="room-io-btn"
            :aria-label="t('receipt.dataIo')"
            :loading="importing || exporting"
          >
            <el-icon :size="16"><ExportIcon /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-if="perms.import" v-admin-glow="perms.codes.import" command="import">
                <el-icon><Upload /></el-icon>
                <span>{{ t('receipt.import') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="template">
                <el-icon><Download /></el-icon>
                <span>{{ t('receipt.downloadTemplate') }}</span>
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
          :key="`${tableLayoutKey}-${codeLayoutKey}-${receiptActionColWidth}`"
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
            :width="
              codeColW(t('receipt.fields.receiptCode'), {
                interactive: true,
                samples: list.map((r) => r.receiptCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            fixed="left"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.receiptCode')"
                filterable
                sortable
                :options="receiptCodeFilterOptions"
                :model-value="filters.receiptCode || []"
                :sort-order="sortOrderOf('receiptCode')"
                @update:model-value="(v) => setFilter('receiptCode', v)"
                @update:sort-order="(v) => setSort('receiptCode', v)"
              />
            </template>
            <template #default="{ row }">{{ row.receiptCode || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="
              statusColW(
                t('receipt.fields.kind'),
                kindFilterOptions.map((o) => o.label),
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.kind')"
                filterable
                sortable
                :options="kindFilterOptions"
                :model-value="filters.kind || []"
                :sort-order="sortOrderOf('kind')"
                @update:model-value="(v) => setFilter('kind', v)"
                @update:sort-order="(v) => setSort('kind', v)"
              />
            </template>
            <template #default="{ row }">
              <StatusBadge
                :tone="receiptKindTone(row.kind)"
                :label="kindLabel(row.kind)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('receipt.fields.customerName'), { interactive: true, kind: 'name' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.customerName')"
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
            :width="
              codeColW(t('receipt.fields.contractCode'), {
                interactive: true,
                samples: list.map((r) => r.contractCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.contractCode')"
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
            :width="
              codeColW(t('receipt.fields.invoiceCode'), {
                interactive: true,
                samples: joinedCodeSamples(list.map((r) => r.invoiceCode)),
              })
            "
            class-name="col-joined-code"
            label-class-name="col-joined-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.invoiceCode')"
                filterable
                sortable
                :options="invoiceCodeFilterOptions"
                :model-value="filters.invoiceCode || []"
                :sort-order="sortOrderOf('invoiceCode')"
                @update:model-value="(v) => setFilter('invoiceCode', v)"
                @update:sort-order="(v) => setSort('invoiceCode', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.invoiceId"
                type="button"
                class="fk-link"
                :title="row.invoiceCode"
                @click.stop="openInvoiceSide(row.invoiceId)"
              >
                {{ row.invoiceCode || '—' }}
              </button>
              <span v-else class="joined-code-text" :title="row.invoiceCode || undefined">{{
                row.invoiceCode || '—'
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :width="
              codeColW(t('receipt.fields.receivableCode'), {
                interactive: true,
                samples: joinedCodeSamples(list.map((r) => r.receivableCode)),
              })
            "
            class-name="col-joined-code"
            label-class-name="col-joined-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.receivableCode')"
                filterable
                sortable
                :options="receivableCodeFilterOptions"
                :model-value="filters.receivableCode || []"
                :sort-order="sortOrderOf('receivableCode')"
                @update:model-value="(v) => setFilter('receivableCode', v)"
                @update:sort-order="(v) => setSort('receivableCode', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.receivableId"
                type="button"
                class="fk-link"
                :title="row.receivableCode"
                @click.stop="openReceivableSide(row.receivableId)"
              >
                {{ row.receivableCode || '—' }}
              </button>
              <span v-else class="joined-code-text" :title="row.receivableCode || undefined">{{
                row.receivableCode || '—'
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="dateColW(t('receipt.fields.paymentDate'), { interactive: true })"
            class-name="col-date"
            label-class-name="col-date"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.paymentDate')"
                sortable
                date-range
                :model-value="filters.paymentDate || []"
                :sort-order="sortOrderOf('paymentDate')"
                :date-range-value="dateRangeOf('paymentDate')"
                @update:sort-order="(v) => setSort('paymentDate', v)"
                @update:model-value="(v) => setFilter('paymentDate', v)"
                @update:date-range-value="(v) => setDateRange('paymentDate', v)"
              />
            </template>
            <template #default="{ row }">{{ row.paymentDate || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('receipt.fields.paymentMethod'), { interactive: true, contentMin: 110 })"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.paymentMethod')"
                filterable
                sortable
                :options="paymentMethodFilterOptions"
                :model-value="filters.paymentMethod || []"
                :sort-order="sortOrderOf('paymentMethod')"
                @update:model-value="(v) => setFilter('paymentMethod', v)"
                @update:sort-order="(v) => setSort('paymentMethod', v)"
              />
            </template>
            <template #default="{ row }">{{ row.paymentMethod || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('receipt.fields.amount'), { interactive: true, contentMin: 112 })"
            align="right"
            header-align="right"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.amount')"
                filterable
                sortable
                :options="amountFilterOptions"
                :model-value="filters.amount || []"
                :sort-order="sortOrderOf('amount')"
                @update:model-value="(v) => setFilter('amount', v)"
                @update:sort-order="(v) => setSort('amount', v)"
              />
            </template>
            <template #default="{ row }">
              <span
                class="receipt-amount-cell"
                :class="{
                  'is-full': row.refundStatus === 'full',
                  'is-partial': row.refundStatus === 'partial',
                }"
              >
                <span class="receipt-amount-cell__main">{{ moneyOrDash(row.amount) }}</span>
                <span
                  v-if="row.refundStatus === 'full' || row.refundStatus === 'partial'"
                  class="receipt-amount-cell__refunded"
                >
                  {{ receiptAmountRefundedHint(row) }}
                </span>
              </span>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('receipt.fields.remark'), { interactive: true, kind: 'long' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.remark')"
                filterable
                sortable
                :options="remarkFilterOptions"
                :model-value="filters.remark || []"
                :sort-order="sortOrderOf('remark')"
                @update:model-value="(v) => setFilter('remark', v)"
                @update:sort-order="(v) => setSort('remark', v)"
              />
            </template>
            <template #default="{ row }">{{ formatAutoRemarkInline(row.remark) || '—' }}</template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('receipt.fields.attachments'), { contentMin: 80 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader :label="t('receipt.fields.attachments')" />
            </template>
            <template #default="{ row }">
              <CountListPill
                :count="row.attachments?.length ?? 0"
                @click="openDetail(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('receipt.fields.cashFlowCount'), { interactive: true, contentMin: 88 })"
            align="center"
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.cashFlowCount')"
                filterable
                sortable
                :options="cashFlowCountFilterOptions"
                :model-value="filters.cashFlowCount || []"
                :sort-order="sortOrderOf('cashFlowCount')"
                @update:model-value="(v) => setFilter('cashFlowCount', v)"
                @update:sort-order="(v) => setSort('cashFlowCount', v)"
              />
            </template>
            <template #default="{ row }">
              <CountListPill :count="row.cashFlowCount ?? 0" @click="openCashFlowsSide(row)" />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('receipt.fields.changeLog'), { interactive: true, kind: 'long' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('receipt.fields.changeLog')"
                filterable
                sortable
                :options="changeLogFilterOptions"
                :model-value="filters.changeLog || []"
                :sort-order="sortOrderOf('changeLog')"
                @update:model-value="(v) => setFilter('changeLog', v)"
                @update:sort-order="(v) => setSort('changeLog', v)"
              />
            </template>
            <template #default="{ row }">
              <span class="change-log-cell">
                {{ formatReceiptChangeLogCell(row.changeLog) || '—' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column :min-width="auditUserColWidth" show-overflow-tooltip>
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
            :width="receiptActionColWidth"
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
                  :disabled="printingReceiptId === row.id"
                  @mouseenter="prefetchReceiptPdfApi(row.id)"
                  @focus="prefetchReceiptPdfApi(row.id)"
                  @click.stop="onPrintReceipt(row)"
                >
                  {{ t('receipt.printReceipt') }}
                </button>
                <button
                  v-if="perms.update"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--info"
                  :disabled="batchSending || sendingWhatsappId === row.id"
                  @click.stop="onSendReceipt(row)"
                >
                  {{ t('receipt.sendReceipt') }}
                </button>
                <button
                  v-if="perms.update" v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--edit"
                  @click.stop="openEdit(row)"
                >
                  {{ t('common.edit') }}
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
              {{ t('receipt.batchEdit.action') }}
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

    <ReceiptDetailDrawer
      v-model="drawerVisible"
      :record="current"
      :desktop-direction="detailDirection"
      @open-customer="(id) => openCustomerSide(id, 'ltr')"
      @open-contract="(id) => openContractSide(id, 'ltr')"
      @open-invoice="(id) => openInvoiceSide(id, 'ltr')"
      @open-receivable="(id) => openReceivableSide(id, 'ltr')"
      @open-cash-flows="openCashFlowsSide"
      @booking-deposit-changed="() => Promise.all([loadList(), loadKindChipCounts()])"
    />
    <RelatedEntityDrawers
      ref="relationDrawers"
      @changed="() => Promise.all([loadList(), loadKindChipCounts()])"
    />
    <RelatedCashFlowsDrawer
      v-model="relatedCashFlowsVisible"
      :receipt-id="relatedListReceipt?.id"
      :title-context="relatedListReceipt?.receiptCode || ''"
      @open-cash-flow="openCashFlowSide"
      @open-receipt="(id) => relationDrawers?.openReceiptSide(id)"
      @open-refund-order="(id) => relationDrawers?.openRefundOrderSide(id)"
    />
    <CashFlowDetailDrawer
      v-model="cashFlowDrawer"
      :record="cashFlowRecord"
      @open-contract="(id) => openContractSide(id, 'ltr')"
      @open-customer="(id) => openCustomerSide(id, 'ltr')"
      @open-receipt="(id) => relationDrawers?.openReceiptSide(id)"
      @open-refund-order="(id) => relationDrawers?.openRefundOrderSide(id)"
    />

    <el-dialog
      v-model="formVisible"
      :title="editing ? t('receipt.edit') : t('receipt.create')"
      :width="dialogWidth"
      :fullscreen="isMobile"
      destroy-on-close
      class="lb-dialog"
    >
      <el-form label-position="top" class="fee-form">
        <div class="form-grid">
          <el-form-item :label="t('receipt.fields.receiptCode')">
            <el-input
              v-model="form.receiptCode"
              disabled
              :placeholder="editing ? undefined : t('receipt.codeAutoHint')"
            />
          </el-form-item>
          <el-form-item :label="t('receipt.fields.kind')">
            <el-select clearable value-on-clear="" fit-input-width v-model="form.kind" style="width: 100%">
              <el-option
                v-for="k in RECEIPT_KINDS"
                :key="k"
                :label="kindLabel(k)"
                :value="k"
              />
            </el-select>
          </el-form-item>
          <el-form-item v-if="!isMultiAllocationEdit" :label="t('receipt.fields.receivableCode')">
            <SelectWithViewAction
              clearable
              :disabled="!form.receivableId"
              @view="openReceivableSide(form.receivableId, 'ltr')"
            >
              <el-select
                v-model="form.receivableId"
                clearable
                value-on-clear=""
                filterable
                remote
                reserve-keyword
                fit-input-width
                style="width: 100%"
                popper-class="receipt-receivable-select-popper"
                :placeholder="t('receipt.fields.receivableCode')"
                :remote-method="searchReceivablesRemote"
                :loading="receivableSelectLoading"
                @visible-change="onReceivableSelectVisible"
                @change="onReceivableSelected"
              >
                <el-option
                  v-for="opt in receivableSelectOptions"
                  :key="opt.id"
                  :label="receivableOptionLabel(opt)"
                  :value="opt.id"
                  :title="receivableOptionLabel(opt)"
                >
                  <span class="select-option-ellipsis" :title="receivableOptionLabel(opt)">
                    {{ receivableOptionLabel(opt) }}
                  </span>
                </el-option>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('receipt.fields.customerName')" required>
            <SelectWithViewAction
              clearable
              :disabled="!form.customerId"
              @view="openCustomerSide(form.customerId, 'ltr')"
            >
              <el-select
                clearable
                value-on-clear=""
                v-model="form.customerId"
                filterable
                remote
                reserve-keyword
                fit-input-width
                style="width: 100%"
                popper-class="receipt-customer-select-popper"
                :placeholder="t('receipt.fields.customerName')"
                :remote-method="searchCustomersRemote"
                :loading="customerSelectLoading"
                @visible-change="onCustomerSelectVisible"
              >
                <el-option
                  v-for="opt in customerSelectOptions"
                  :key="opt.id"
                  :label="customerOptionLabel(opt)"
                  :value="opt.id"
                  :title="customerOptionLabel(opt)"
                >
                  <span class="select-option-ellipsis" :title="customerOptionLabel(opt)">
                    {{ customerOptionLabel(opt) }}
                  </span>
                </el-option>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('receipt.fields.contractCode')">
            <SelectWithViewAction
              clearable
              :disabled="!form.contractId"
              @view="openContractSide(form.contractId, 'ltr')"
            >
              <el-select
                v-model="form.contractId"
                clearable
                value-on-clear=""
                filterable
                remote
                reserve-keyword
                fit-input-width
                style="width: 100%"
                popper-class="receipt-contract-select-popper"
                :placeholder="t('receipt.fields.contractCode')"
                :remote-method="searchContractsRemote"
                :loading="contractSelectLoading"
                @visible-change="onContractSelectVisible"
                @change="onContractSelected"
              >
                <el-option
                  v-for="opt in contractSelectOptions"
                  :key="opt.id"
                  :label="contractOptionLabel(opt)"
                  :value="opt.id"
                  :title="contractOptionLabel(opt)"
                >
                  <span class="select-option-ellipsis" :title="contractOptionLabel(opt)">
                    {{ contractOptionLabel(opt) }}
                  </span>
                </el-option>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('receipt.fields.paymentDate')">
            <el-date-picker
              v-model="form.paymentDate"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item :label="t('receipt.fields.paymentMethod')">
            <el-select
              clearable
              value-on-clear=""
              fit-input-width
              v-model="form.paymentMethod"
              filterable
              style="width: 100%"
              :disabled="isMultiAllocationEdit"
            >
              <el-option
                v-for="m in RECEIPT_PAYMENT_METHODS"
                :key="m"
                :label="m"
                :value="m"
              />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('receipt.fields.amount')">
            <el-input-number
              v-model="form.amount"
              :min="0"
              :precision="2"
              :step="1"
              controls-position="right"
              :disabled="!!editing"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item :label="t('receipt.fields.attachments')" class="span-2">
            <div class="receipt-form-att">
              <div
                v-for="att in formExistingAttachments"
                :key="att.id"
                class="receipt-form-att__chip-wrap"
              >
                <button
                  type="button"
                  class="receipt-form-att__chip receipt-form-att__chip--clickable"
                  :title="t('attachment.preview')"
                  @click="previewExistingAttachment(att)"
                >
                  <span
                    class="receipt-form-att__icon"
                    :class="attachmentIconClass(att.fileName)"
                  >
                    {{ attachmentExtLabel(att.fileName) }}
                  </span>
                  <span class="receipt-form-att__name">{{ att.fileName }}</span>
                </button>
                <button
                  type="button"
                  class="receipt-form-att__remove"
                  :aria-label="t('common.delete')"
                  :title="t('common.delete')"
                  @click="removeExistingAttachment(att.id)"
                >
                  ×
                </button>
              </div>
              <div
                v-for="p in formPendingAttachments"
                :key="p.key"
                class="receipt-form-att__chip-wrap"
              >
                <button
                  type="button"
                  class="receipt-form-att__chip receipt-form-att__chip--pending receipt-form-att__chip--clickable"
                  :title="t('attachment.preview')"
                  @click="previewPendingAttachment(p.key)"
                >
                  <span
                    class="receipt-form-att__icon"
                    :class="attachmentIconClass(p.file.name)"
                  >
                    {{ attachmentExtLabel(p.file.name) }}
                  </span>
                  <span class="receipt-form-att__name">{{ p.file.name }}</span>
                </button>
                <button
                  type="button"
                  class="receipt-form-att__remove"
                  :aria-label="t('common.delete')"
                  :title="t('common.delete')"
                  @click="removePendingAttachment(p.key)"
                >
                  ×
                </button>
              </div>
              <button
                type="button"
                class="receipt-form-att__add"
                :disabled="saving"
                @click="attachmentFileInput?.click()"
              >
                + {{ t('receipt.addAttachments') }}
              </button>
              <input
                ref="attachmentFileInput"
                type="file"
                class="receipt-form-att__input"
                multiple
                @change="onPickAttachments"
              />
            </div>
            <AttachmentImageViewer
              v-if="formImageViewerVisible && formImageViewerList.length"
              :url-list="formImageViewerList"
              :initial-index="formImageViewerIndex"
              @close="formImageViewerVisible = false"
            />
          </el-form-item>
          <el-form-item
            v-if="isMultiAllocationEdit"
            class="span-2"
          >
            <template #label>
              <span class="form-label-with-tip">
                {{ t('receipt.sections.allocations') }}
                <el-tooltip :content="t('receipt.multiAllocEditHint')" placement="top">
                  <el-icon class="form-label-tip" :size="14"><QuestionFilled /></el-icon>
                </el-tooltip>
              </span>
            </template>
            <ul class="receipt-alloc-form">
              <li v-for="a in formAllocations" :key="a.id" class="receipt-alloc-form__row">
                <button
                  type="button"
                  class="fk-link"
                  @click="openReceivableSide(a.receivableId, 'ltr')"
                >
                  {{ a.invoiceCode || a.receivableCode || '—' }}
                </button>
                <strong>{{ moneyOrDash(a.amount) }}</strong>
              </li>
            </ul>
          </el-form-item>
          <el-form-item :label="t('receipt.fields.remark')" class="span-2">
            <el-input v-model="form.remark" type="textarea" :autosize="{ minRows: 2, maxRows: 12 }" />
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="formVisible = false">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" class="lb-btn-primary" :loading="saving" @click="saveForm">
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="sendChannelDialogVisible"
      class="lb-dialog receipt-send-channel-dialog"
      :title="sendChannelDialogTitle"
      width="520px"
      :close-on-click-modal="!sendChannelBusy"
      :close-on-press-escape="!sendChannelBusy"
      :show-close="!sendChannelBusy"
      destroy-on-close
      @closed="onSendChannelDialogClosed"
    >
      <template v-if="sendChannelPhase === 'pick'">
        <p class="receipt-send-channel__lead">
          <template v-if="sendChannelMode === 'single'">
            {{
              t('receipt.sendChannelLeadSingle', {
                code: sendChannelTarget?.receiptCode || sendChannelTarget?.id || '—',
                customer: sendChannelTarget?.customerName || '—',
              })
            }}
          </template>
          <template v-else>
            {{ t('receipt.sendChannelLeadBatch', { n: selectedCount }) }}
          </template>
        </p>
        <div class="receipt-send-channel__label">{{ t('receipt.sendChannelLabel') }}</div>
        <el-checkbox-group v-model="sendChannelSelected" class="receipt-send-channel__group">
          <div class="receipt-send-channel__row">
            <el-checkbox value="whatsapp">{{ t('receipt.sendChannelWhatsapp') }}</el-checkbox>
            <span class="receipt-send-channel__dest">
              {{ sendChannelWhatsappDestText }}
            </span>
          </div>
          <div class="receipt-send-channel__row">
            <el-checkbox value="email">{{ t('receipt.sendChannelEmail') }}</el-checkbox>
            <span class="receipt-send-channel__dest">
              {{ sendChannelEmailDestText }}
            </span>
          </div>
        </el-checkbox-group>
      </template>

      <div v-else-if="sendChannelPhase === 'sending'" class="receipt-send-channel__sending">
        <el-icon class="is-loading" :size="22"><Loading /></el-icon>
        <span>{{ t('receipt.sendSendingHint') }}</span>
      </div>

      <div v-else class="receipt-send-channel__result" :data-tone="sendChannelResultTone">
        <p class="receipt-send-channel__result-lead">
          {{
            sendChannelResultTone === 'success'
              ? t('receipt.sendResultAllOk')
              : sendChannelResultTone === 'error'
                ? t('receipt.sendResultAllFail')
                : t('receipt.sendResultPartial')
          }}
        </p>
        <ul class="receipt-send-channel__result-list">
          <li
            v-for="item in sendChannelResults"
            :key="item.channel"
            class="receipt-send-channel__result-item"
            :data-ok="item.ok ? '1' : '0'"
          >
            <span class="receipt-send-channel__result-badge">
              {{ item.ok ? t('receipt.sendResultOk') : t('receipt.sendResultFail') }}
            </span>
            <span class="receipt-send-channel__result-detail">{{ item.detail }}</span>
          </li>
        </ul>
      </div>

      <template #footer>
        <template v-if="sendChannelPhase === 'pick'">
          <el-button @click="closeSendChannelDialog">{{ t('common.cancel') }}</el-button>
          <el-button
            type="primary"
            class="lb-btn-primary"
            :disabled="!sendChannelSelected.length || sendChannelBusy"
            @click="confirmSendChannelDialog"
          >
            {{ t('receipt.sendReceipt') }}
          </el-button>
        </template>
        <template v-else-if="sendChannelPhase === 'sending'">
          <el-button type="primary" class="lb-btn-primary" disabled loading>
            {{ t('receipt.sendSendingTitle') }}
          </el-button>
        </template>
        <template v-else>
          <el-button type="primary" class="lb-btn-primary" @click="closeSendChannelDialog">
            {{ t('common.confirm') }}
          </el-button>
        </template>
      </template>
    </el-dialog>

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
      :allow-resend="batchUiKey === 'receipt.batchSendUi' && perms.update"
      :resending-id="batchResendingId"
      :resending-all="batchResendingAll"
      @close="onCloseBatch"
      @resend="onBatchFailureResend"
      @resend-all="onBatchFailureResendAll"
    />

    <el-dialog
      v-model="batchEditVisible"
      :title="t('receipt.batchEdit.title')"
      width="560px"
      class="lb-dialog"
      destroy-on-close
    >
      <p class="form-hint" style="margin-top: 0">
        {{ t('receipt.batchEdit.hint', { n: selectedCount }) }}
      </p>
      <div class="batch-edit-fields">
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.paymentDate">
            {{ t('receipt.fields.paymentDate') }}
          </el-checkbox>
          <el-date-picker
            v-model="batchEditForm.paymentDate"
            type="date"
            value-format="YYYY-MM-DD"
            :teleported="false"
            :disabled="!batchEditEnable.paymentDate"
            style="width: 100%"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.paymentMethod">
            {{ t('receipt.fields.paymentMethod') }}
          </el-checkbox>
          <el-select
            v-model="batchEditForm.paymentMethod"
            fit-input-width
            :disabled="!batchEditEnable.paymentMethod"
            :placeholder="t('common.pleaseSelect')"
            style="width: 100%"
          >
            <el-option
              v-for="m in RECEIPT_PAYMENT_METHODS"
              :key="m"
              :label="m"
              :value="m"
            />
          </el-select>
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.remark">
            {{ t('receipt.fields.remark') }}
          </el-checkbox>
          <el-input
            v-model="batchEditForm.remark"
            type="textarea"
            :rows="2"
            :disabled="!batchEditEnable.remark"
            :placeholder="t('receipt.fields.remark')"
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
  </div>
</template>

<style scoped>
.table-card :deep(.el-table .col-joined-code .cell) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.joined-code-text {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

.receipt-amount-cell {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  line-height: 1.25;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.receipt-amount-cell.is-full .receipt-amount-cell__main {
  color: var(--lb-muted, #8a9690);
  text-decoration: line-through;
}

.receipt-amount-cell__refunded {
  font-size: 12px;
  font-weight: 650;
  color: #c45656;
}

.receipt-amount-cell.is-full .receipt-amount-cell__refunded {
  color: #909399;
  text-decoration: none;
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

.head-search {
  width: min(280px, 42vw);
}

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

.receipt-head-btn__icon {
  margin-right: 6px;
  font-size: 16px;
}

.receipt-batch-send-btn,
.receipt-create-btn {
  height: 32px !important;
  min-height: 32px !important;
  padding: 0 14px !important;
  border-radius: 8px !important;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.receipt-batch-send-btn {
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #d8d8d8) !important;
  background: #fff !important;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 72%, #222) !important;
}

.receipt-batch-send-btn:hover,
.receipt-batch-send-btn:focus {
  border-color: var(--lb-brand, #0f4a32) !important;
  color: var(--lb-brand, #0f4a32) !important;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #fff) !important;
}

.receipt-batch-send-btn.is-disabled {
  opacity: 0.55;
}

.head-actions :deep(.room-io-btn) {
  width: 32px;
  height: 32px !important;
  min-height: 32px !important;
  padding: 0 !important;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 16px;
}

.form-grid .span-2 {
  grid-column: 1 / -1;
}

.form-label-with-tip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.form-label-tip {
  color: var(--lb-muted, #666);
  cursor: help;
  vertical-align: middle;
}

.receipt-alloc-form {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.receipt-alloc-form__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
}

.receipt-alloc-form__row .fk-link {
  flex: 0 1 auto;
  width: auto;
  max-width: calc(100% - 7em);
}

.receipt-alloc-form__row strong {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  color: var(--lb-brand, #0f4a32);
}

.select-option-ellipsis {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fee-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.room-io-file {
  display: none;
}

.receipt-form-att {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.receipt-form-att__chip-wrap {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
}

.receipt-form-att__chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  margin: 0;
  padding: 4px 8px;
  border: 1px solid var(--lb-border, #e0e0e0);
  border-radius: 8px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f7f7f7);
  font: inherit;
  color: inherit;
  text-align: left;
}

.receipt-form-att__chip--pending {
  border-style: dashed;
  background: #fff;
}

.receipt-form-att__chip--clickable {
  cursor: pointer;
}

.receipt-form-att__chip--clickable:hover {
  border-color: #3a7bd5;
  background: #f0f6fc;
}

.receipt-form-att__icon {
  flex: 0 0 auto;
  min-width: 28px;
  height: 18px;
  padding: 0 4px;
  border-radius: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  background: #5a6a62;
}

.receipt-form-att__icon--pdf {
  background: #c0392b;
}

.receipt-form-att__icon--img {
  background: #2a6b4d;
}

.receipt-form-att__icon--file {
  background: #4a5d72;
}

.receipt-form-att__name {
  min-width: 0;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.86rem;
}

.receipt-form-att__remove {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--el-text-color-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.receipt-form-att__remove:hover {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}

.receipt-form-att__add {
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #3a7bd5;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.receipt-form-att__add:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.receipt-form-att__input {
  display: none;
}

.change-log-cell {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.receipt-send-channel__lead {
  margin: 0 0 14px;
  font-size: 15.5px;
  line-height: 1.55;
  color: var(--el-text-color-regular);
  white-space: pre-wrap;
}

.receipt-send-channel__label {
  margin-bottom: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.receipt-send-channel__group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 15px;
}

.receipt-send-channel__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
}

.receipt-send-channel__dest {
  min-width: 0;
  color: var(--el-text-color-regular);
  font-size: 15px;
  line-height: 1.45;
  word-break: break-all;
}

.receipt-send-channel__sending {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 72px;
  font-size: 15.5px;
  color: var(--el-text-color-regular);
}

.receipt-send-channel__result-lead {
  margin: 0 0 12px;
  font-size: 16px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.receipt-send-channel__result[data-tone='success'] .receipt-send-channel__result-lead {
  color: var(--el-color-success);
}

.receipt-send-channel__result[data-tone='warning'] .receipt-send-channel__result-lead {
  color: var(--el-color-warning);
}

.receipt-send-channel__result[data-tone='error'] .receipt-send-channel__result-lead {
  color: var(--el-color-danger);
}

.receipt-send-channel__result-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.receipt-send-channel__result-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 15px;
  line-height: 1.5;
  color: var(--el-text-color-regular);
}

.receipt-send-channel__result-badge {
  flex: 0 0 auto;
  margin-top: 1px;
  padding: 0 7px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 700;
  line-height: 22px;
}

.receipt-send-channel__result-item[data-ok='1'] .receipt-send-channel__result-badge {
  color: var(--el-color-success);
  background: var(--el-color-success-light-9);
}

.receipt-send-channel__result-item[data-ok='0'] .receipt-send-channel__result-badge {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}

.receipt-send-channel__result-detail {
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
