<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CopyDocument, Download, Refresh, Search, Upload } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import * as XLSX from 'xlsx'
import {
  fetchWhatsappSendLog,
  fetchWhatsappSendLogs,
  importWhatsappSendLogsApi,
  refreshWhatsappSendLogStatus,
  refreshWhatsappSendLogStatusBatch,
} from '@/api/whatsapp-send-logs'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'
import type { WhatsappSendLogListQuery, WhatsappSendLogRecord } from '@/types/whatsapp-send-log'
import {
  WHATSAPP_SEND_CONTENT_CATEGORIES,
  WHATSAPP_SEND_LOG_CHANNELS,
  WHATSAPP_SEND_LOG_STATUSES,
  isEmailSendLog,
} from '@/types/whatsapp-send-log'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useServerPagedList } from '@/composables/useServerPagedList'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import { useOverlayStackZ } from '@/composables/useOverlayStackZ'
import { useBatchProgress } from '@/composables/useBatchProgress'
import { useImportProgress } from '@/composables/useImportProgress'
import {
  BATCH_DELETE_CHUNK_SIZE,
  useTableSelection,
} from '@/composables/useTableSelection'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import ActionDetailButton from '@/components/ActionDetailButton.vue'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import AttachmentLink from '@/components/AttachmentLink.vue'
import RelatedEntityDrawers from '@/components/RelatedEntityDrawers.vue'
import BatchProgressDialog from '@/components/BatchProgressDialog.vue'
import ImportProgressDialog from '@/components/ImportProgressDialog.vue'
import ExportIcon from '@/components/icons/ExportIcon.vue'
import { ACTION_COL_ICON, useActionColWidth } from '@/composables/useActionColWidth'
import { useTableColWidth } from '@/composables/useTableColWidth'
import { whatsappSendLogStatusTone } from '@/constants/statusBadges'
import { formatDateTime } from '@/utils/format'
import { packFilterValues } from '@/utils/columnFilter'
import { chunkArray, IMPORT_BATCH_SIZE } from '@/utils/chunk'
import { importCatchReason } from '@/utils/importError'
import { exportFileSuffix, exportScopeFromCommand } from '@/utils/exportScope'
import {
  rowToWhatsappSendLogIoPayload,
  whatsappSendLogIoTemplateExampleRow,
  whatsappSendLogToIoRow,
  type WhatsappSendLogImportPayload,
} from '@/utils/whatsappSendLogExport'

const { t } = useI18n()
const perms = useResourcePermissions('whatsappSendLogs')
const isMobile = useIsMobile()
const { actionColW } = useActionColWidth()
const listActionColWidth = computed(() =>
  actionColW([
    ACTION_COL_ICON,
    perms.update && t('whatsappSendLog.refreshStatus'),
  ]),
)
const { colW, textColW, codeColW, statusColW, datetimeColWidth, tableLayoutKey } =
  useTableColWidth()
const refreshingId = ref('')
const batchRefreshing = ref(false)
const selectAllLoading = ref(false)

const keyword = ref('')

const {
  filters,
  setFilter,
  setSort,
  setDateRange,
  dateRangeOf,
  sortOrderOf,
  uniqueOptions,
  activeConditionCount,
  clearAll,
  dateRanges,
  sortKey,
  sortOrder,
} = useTableSortFilter<WhatsappSendLogRecord>()

const statusFilterOptions = computed(() =>
  WHATSAPP_SEND_LOG_STATUSES.map((value) => ({
    value,
    label: statusLabel(value),
  })),
)

const channelFilterOptions = computed(() =>
  WHATSAPP_SEND_LOG_CHANNELS.map((value) => ({
    value,
    label: t(`whatsappSendLog.channel.${value}`),
  })),
)

/** 页头快捷：全部 / WhatsApp / Email（与表头「發送方式」筛选同步） */
const channelFilterChips = computed(() => [
  { key: null as null | 'whatsapp' | 'email', label: t('whatsappSendLog.channelFilterAll') },
  { key: 'whatsapp' as const, label: t('whatsappSendLog.channel.whatsapp') },
  { key: 'email' as const, label: t('whatsappSendLog.channel.email') },
])

const activeChannelChip = computed(() => {
  const vals = (filters.channel || []).map((v) => String(v).trim().toLowerCase()).filter(Boolean)
  if (vals.length === 1 && (vals[0] === 'whatsapp' || vals[0] === 'email')) {
    return vals[0] as 'whatsapp' | 'email'
  }
  return null
})

function setChannelChip(key: null | 'whatsapp' | 'email') {
  if (key === activeChannelChip.value) return
  setFilter('channel', key ? [key] : [])
}

const sendContentFilterOptions = computed(() =>
  WHATSAPP_SEND_CONTENT_CATEGORIES.map((value) => ({
    value,
    label: sendContentLabel(value),
  })),
)

const {
  loading,
  exporting,
  list,
  total,
  page,
  pageSize,
  pageSizes,
  rowIndex,
  loadList,
  fetchExportRows,
  onClearFilters,
} = useServerPagedList<WhatsappSendLogRecord, WhatsappSendLogListQuery>({
  keyword,
  sortFilter: { filters, dateRanges, dateRangeOf, sortKey, sortOrder, clearAll },
  buildQuery: ({ keyword: kw, sortBy, sortDir, page: p, pageSize: ps, range, filters: f }) => {
    const created = range('createdAt')
    const updated = range('updatedAt')
    return {
      keyword: kw,
      statuses: packFilterValues(f.status)?.join(','),
      categoryCodes: packFilterValues(f.categoryCode)?.join(','),
      channels: packFilterValues(f.channel)?.join(','),
      sendCodes: packFilterValues(f.sendCode)?.join(','),
      toNumbers: packFilterValues(f.toNumber)?.join(','),
      customerNames: packFilterValues(f.customerName)?.join(','),
      contractCodes: packFilterValues(f.contractCode)?.join(','),
      templateCodes: packFilterValues(f.templateCode)?.join(','),
      invoiceCodes: packFilterValues(f.invoiceCode)?.join(','),
      receiptCodes: packFilterValues(f.receiptCode)?.join(','),
      createdAtFrom: created.from,
      createdAtTo: created.to,
      updatedAtFrom: updated.from,
      updatedAtTo: updated.to,
      sortBy,
      sortDir,
      page: p,
      pageSize: ps,
    }
  },
  fetchPage: fetchWhatsappSendLogs,
})

const sendCodeFilterOptions = computed(() => uniqueOptions(list.value, (r) => r.sendCode))
const toNumberFilterOptions = computed(() => uniqueOptions(list.value, (r) => r.toNumber))
const customerNameFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => r.customerName),
)
const contractCodeFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => r.contractCode),
)
const templateCodeFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => r.templateCode),
)
const invoiceCodeFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => r.invoiceCode),
)
const receiptCodeFilterOptions = computed(() =>
  uniqueOptions(list.value, (r) => r.receiptCode),
)

const {
  tableRef,
  selectedCount,
  selectedIds,
  selectedRows,
  onSelectionChange,
  clearSelection,
  selectRows,
} = useTableSelection<WhatsappSendLogRecord>()

const {
  state: batchState,
  percentage: batchPercentage,
  begin: beginBatch,
  setProgress: setBatchProgress,
  finish: finishBatch,
  close: closeBatch,
} = useBatchProgress()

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

watch([keyword, filters, sortKey, sortOrder, dateRanges], () => {
  clearSelection()
})

const drawerVisible = ref(false)
const detailLoading = ref(false)
const detail = ref<WhatsappSendLogRecord | null>(null)
const detailDrawerZ = ref<number | undefined>()
const relationDrawers = ref<InstanceType<typeof RelatedEntityDrawers> | null>(null)
const { allocZ, raiseFloor } = useOverlayStackZ()

const drawerSize = computed(() => (isMobile.value ? '100%' : '640px'))
const drawerDirection = computed(() => (isMobile.value ? 'btt' : 'rtl'))

watch(drawerVisible, (open) => {
  if (open) {
    detailDrawerZ.value = allocZ()
    raiseFloor(detailDrawerZ.value)
  } else {
    detailDrawerZ.value = undefined
  }
})

onMounted(async () => {
  await loadList()
  void autoRefreshStatusOnEnter()
})

function dash(v?: string | null) {
  const s = (v ?? '').trim()
  return s || '—'
}

function statusLabel(status: string) {
  const key = (status || '').trim().toLowerCase()
  const i18nKey = `whatsappSendLog.status.${key}`
  return t(i18nKey) === i18nKey ? status || '—' : t(i18nKey)
}

function sendContentLabel(categoryOrContent: string, fallback?: string) {
  const key = (categoryOrContent || '').trim()
  if (!key) return dash(fallback)
  const i18nKey = `whatsappSendLog.sendContent.${key}`
  const translated = t(i18nKey)
  if (translated !== i18nKey) return translated
  return dash(fallback || key)
}

function sendContentOf(row: WhatsappSendLogRecord) {
  return sendContentLabel(row.categoryCode, row.sendContent || row.sendType)
}

function channelOf(row: WhatsappSendLogRecord) {
  return isEmailSendLog(row)
    ? t('whatsappSendLog.channel.email')
    : t('whatsappSendLog.channel.whatsapp')
}

function sendModeLabel(mode: string) {
  const key = (mode || '').trim().toLowerCase()
  const i18nKey = `whatsappSendLog.sendMode.${key}`
  return t(i18nKey) === i18nKey ? dash(mode) : t(i18nKey)
}

function formatJsonBlock(raw: string) {
  const s = (raw || '').trim()
  if (!s) return '—'
  try {
    return JSON.stringify(JSON.parse(s), null, 2)
  } catch {
    return s
  }
}

const copiedJsonKey = ref('')
let copiedJsonTimer: ReturnType<typeof setTimeout> | null = null

async function copyJsonText(key: string, raw: string) {
  const text = formatJsonBlock(raw)
  if (!text || text === '—') return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
  } catch {
    await ElMessageBox.alert(t('whatsappSendLog.copyFailed'), t('common.tip'), {
      type: 'error',
    })
    return
  }
  copiedJsonKey.value = key
  if (copiedJsonTimer) clearTimeout(copiedJsonTimer)
  copiedJsonTimer = setTimeout(() => {
    if (copiedJsonKey.value === key) copiedJsonKey.value = ''
    copiedJsonTimer = null
  }, 1400)
}

async function openDetail(row: WhatsappSendLogRecord) {
  detail.value = row
  drawerVisible.value = true
  detailLoading.value = true
  try {
    const { data } = await fetchWhatsappSendLog(row.id)
    detail.value = data
  } catch (err: unknown) {
    const message =
      err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: string }).message || '')
        : ''
    await ElMessageBox.alert(
      message || t('whatsappSendLog.loadDetailFailed'),
      t('common.tip'),
    )
    drawerVisible.value = false
    detail.value = null
  } finally {
    detailLoading.value = false
  }
}

/** 回应 JSON / responseData 相同时只保留一份 */
function showResponseData(row: WhatsappSendLogRecord) {
  const a = (row.responseJson || '').trim()
  const b = (row.responseData || '').trim()
  if (!b) return false
  if (!a) return true
  try {
    return JSON.stringify(JSON.parse(a)) !== JSON.stringify(JSON.parse(b))
  } catch {
    return a !== b
  }
}

function relatedZ() {
  return { zIndex: detailDrawerZ.value }
}

function openRelatedCustomer() {
  void relationDrawers.value?.openCustomerSide(detail.value?.customerId, 'ltr', relatedZ())
}

function openRelatedContact() {
  void relationDrawers.value?.openOccupantSide(detail.value?.contactId, 'ltr', relatedZ())
}

function openRelatedContract() {
  void relationDrawers.value?.openContractSide(detail.value?.contractId, relatedZ())
}

function openRelatedRoom() {
  void relationDrawers.value?.openRoomSide(detail.value?.roomId, 'ltr', relatedZ())
}

function openRelatedInvoice() {
  void relationDrawers.value?.openInvoiceSide(detail.value?.invoiceId, relatedZ())
}

function openRelatedReceipt() {
  void relationDrawers.value?.openReceiptSide(detail.value?.receiptId, relatedZ())
}

function openCustomerFromList(row: WhatsappSendLogRecord) {
  void relationDrawers.value?.openCustomerSide(row.customerId, 'ltr')
}

function openContractFromList(row: WhatsappSendLogRecord) {
  void relationDrawers.value?.openContractSide(row.contractId)
}

function openInvoiceFromList(row: WhatsappSendLogRecord) {
  void relationDrawers.value?.openInvoiceSide(row.invoiceId)
}

function openReceiptFromList(row: WhatsappSendLogRecord) {
  void relationDrawers.value?.openReceiptSide(row.receiptId)
}

async function onRefreshStatus(row: WhatsappSendLogRecord) {
  if (!row.providerMessageId?.trim()) {
    await ElMessageBox.alert(t('whatsappSendLog.refreshStatusNeedId'), t('common.tip'))
    return
  }
  refreshingId.value = row.id
  try {
    const { data } = await refreshWhatsappSendLogStatus(row.id)
    const idx = list.value.findIndex((r) => r.id === row.id)
    if (idx >= 0) list.value[idx] = { ...list.value[idx], ...data }
    if (detail.value?.id === row.id) detail.value = { ...detail.value, ...data }
    await ElMessageBox.alert(
      t('whatsappSendLog.refreshStatusSuccess', { status: statusLabel(data.status) }),
      t('common.tip'),
    )
  } catch (err: unknown) {
    await ElMessageBox.alert(
      extractApiErrorMessage(err) || t('whatsappSendLog.refreshStatusFailed'),
      t('common.tip'),
    )
  } finally {
    refreshingId.value = ''
  }
}

function idsWithProviderMessage(rows: WhatsappSendLogRecord[]) {
  return rows.filter((r) => !!r.providerMessageId?.trim()).map((r) => r.id)
}

/** 已读／失败为渠道终态，全局检索不再重复拉取 */
const TERMINAL_REFRESH_STATUSES = new Set(['read', 'failed'])

function idsNeedingStatusRefresh(rows: WhatsappSendLogRecord[]) {
  return rows
    .filter((r) => {
      if (isEmailSendLog(r)) return false
      if (!r.providerMessageId?.trim()) return false
      const st = String(r.status || '')
        .trim()
        .toLowerCase()
      return !TERMINAL_REFRESH_STATUSES.has(st)
    })
    .map((r) => r.id)
}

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

/**
 * 分块调用后端批量检索（每块最多 100，后端并发 5），并刷新当前页列表。
 * silent：进入页自动跑时不弹进度／结果窗。
 */
async function runBatchRefresh(ids: string[], opts?: { silent?: boolean }) {
  const silent = !!opts?.silent
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) {
    if (!silent) {
      await ElMessageBox.alert(t('whatsappSendLog.refreshStatusEmpty'), t('common.tip'), {
        type: 'warning',
      })
    }
    return
  }
  batchRefreshing.value = true
  if (!silent) beginBatch(unique.length)
  let ok = 0
  let fail = 0
  let processed = 0
  try {
    for (const chunk of chunkArray(unique, BATCH_DELETE_CHUNK_SIZE)) {
      try {
        const { data } = await refreshWhatsappSendLogStatusBatch(chunk)
        ok += data.ok || 0
        fail += data.fail || 0
      } catch {
        fail += chunk.length
      }
      processed += chunk.length
      if (!silent) setBatchProgress({ current: processed, ok, fail })
    }
    if (!silent) finishBatch(ok, fail)
    await loadList()
  } catch {
    if (!silent) finishBatch(ok, fail || unique.length)
  } finally {
    batchRefreshing.value = false
  }
}

/** 进入页面自动全局检索：无确认、无结果弹窗；无可刷新时静默跳过 */
async function autoRefreshStatusOnEnter() {
  if (!perms.update || batchRefreshing.value || activeChannelChip.value === 'email') return
  try {
    const rows = await fetchExportRows('filtered')
    const ids = idsNeedingStatusRefresh(rows)
    if (!ids.length) return
    await runBatchRefresh(ids, { silent: true })
  } catch {
    /* ignore */
  }
}

async function onRefreshStatusAll() {
  if (!perms.update || batchRefreshing.value || activeChannelChip.value === 'email') return
  try {
    const rows = await fetchExportRows('filtered')
    const ids = idsNeedingStatusRefresh(rows)
    if (!ids.length) {
      await ElMessageBox.alert(t('whatsappSendLog.refreshStatusAllEmpty'), t('common.tip'), {
        type: 'info',
      })
      return
    }
    await ElMessageBox.confirm(
      t('whatsappSendLog.refreshStatusAllConfirm', { n: ids.length }),
      t('whatsappSendLog.refreshStatusAll'),
      {
        type: 'info',
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
      },
    )
    await runBatchRefresh(ids)
  } catch {
    /* cancel */
  }
}

async function onRefreshStatusSelected() {
  if (!perms.update || batchRefreshing.value || !selectedIds.value.length) return
  const ids = idsWithProviderMessage(selectedRows.value)
  if (!ids.length) {
    await ElMessageBox.alert(t('whatsappSendLog.refreshStatusEmpty'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  try {
    await ElMessageBox.confirm(
      t('whatsappSendLog.refreshStatusSelectedConfirm', { n: ids.length }),
      t('whatsappSendLog.refreshStatusSelected'),
      {
        type: 'info',
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
      },
    )
  } catch {
    return
  }
  await runBatchRefresh(ids)
}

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
  if (scope) void exportLogsXlsx(scope)
}

function downloadImportTemplate() {
  const example = whatsappSendLogIoTemplateExampleRow(t)
  const ws = XLSX.utils.json_to_sheet([example])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'WhatsappSendLogs')
  XLSX.writeFile(wb, 'whatsapp-send-logs-import-template.xlsx')
  void ElMessageBox.alert(t('whatsappSendLog.templateDone'), t('common.tip'), { type: 'success' })
}

async function exportLogsXlsx(scope: 'page' | 'filtered' | 'all') {
  try {
    exporting.value = true
    let rows: WhatsappSendLogRecord[]
    if (scope === 'page') {
      rows = [...list.value]
    } else {
      rows = await fetchExportRows(scope)
    }
    if (!rows.length) {
      await ElMessageBox.alert(t('whatsappSendLog.exportEmpty'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
    const sheetRows = rows.map((r) => whatsappSendLogToIoRow(r, t))
    const ws = XLSX.utils.json_to_sheet(sheetRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'WhatsappSendLogs')
    const day = new Date().toISOString().slice(0, 10)
    XLSX.writeFile(wb, `whatsapp-send-logs-${exportFileSuffix(scope)}-${day}.xlsx`)
    await ElMessageBox.alert(t('whatsappSendLog.exportDone', { n: rows.length }), t('common.tip'), {
      type: 'success',
    })
  } catch {
    await ElMessageBox.alert(t('whatsappSendLog.importFailed'), t('common.tip'), { type: 'error' })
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
    await ElMessageBox.alert(t('whatsappSendLog.importAdminOnly'), t('common.tip'), {
      type: 'warning',
    })
    return
  }

  beginImport({
    fileName: file.name,
    statKeys: ['created', 'updated', 'skipped', 'failed'],
  })
  try {
    setImportPreparing()
    const buf = await file.arrayBuffer()
    const wb = XLSX.read(buf, { type: 'array' })
    const sheet = wb.Sheets[wb.SheetNames[0]!]
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
    if (!rawRows.length) {
      finishImport({
        tone: 'warning',
        message: t('whatsappSendLog.importEmpty'),
      })
      return
    }

    const payloads: WhatsappSendLogImportPayload[] = []
    for (const row of rawRows) {
      const parsed = rowToWhatsappSendLogIoPayload(row, t)
      if (!parsed) {
        bumpImport('skipped')
        appendImportIssues([
          {
            status: 'skipped',
            reason: t('common.importUi.parseSkipped'),
            keys: {
              發送編號: String(row['發送編號'] ?? row['发送编号'] ?? ''),
              接收方號碼: String(row['接收方號碼'] ?? row['接收方号码'] ?? ''),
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
        const { data } = await importWhatsappSendLogsApi(batch)
        if (data.created) bumpImport('created', data.created)
        if (data.updated) bumpImport('updated', data.updated)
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
              發送編號: it.sendCode || '',
              接收方號碼: it.toNumber || '',
            },
          })),
        )
      }
    }

    await loadList()
    finishImport()
  } catch (e) {
    failImport(importCatchReason(e, t('whatsappSendLog.importFailed')))
  }
}

</script>

<template>
  <div class="admin-page whatsapp-send-log-page">
    <div class="admin-page-head admin-page-head--with-chips">
      <RefreshListButton :loading="loading" @refresh="loadList" />
      <h2>{{ t('menu.whatsappSendLogs') }}</h2>
      <BuildingChipsRail :watch-key="channelFilterChips.map((c) => String(c.key)).join('|')">
        <div class="building-chips" role="tablist" :aria-label="t('whatsappSendLog.channelFilterAria')">
          <button
            v-for="chip in channelFilterChips"
            :key="chip.key ?? 'all'"
            type="button"
            class="building-chip"
            role="tab"
            :class="{ 'is-active': activeChannelChip === chip.key }"
            :aria-selected="activeChannelChip === chip.key"
            @click="setChannelChip(chip.key)"
          >
            <span class="building-chip__name">{{ chip.label }}</span>
          </button>
        </div>
      </BuildingChipsRail>
      <div class="head-actions">
        <ClearTableFiltersButton :count="activeConditionCount" @clear="onClearFilters" />
        <el-input
          v-model="keyword"
          clearable
          class="head-search"
          :prefix-icon="Search"
          :placeholder="t('whatsappSendLog.searchPlaceholder')"
        />
        <el-button
          v-if="perms.update"
          v-admin-glow="perms.codes.update"
          type="primary"
          :icon="Refresh"
          class="lb-btn-primary"
          :loading="batchRefreshing"
          :disabled="loading || selectAllLoading || activeChannelChip === 'email'"
          @click="onRefreshStatusAll"
        >
          {{ t('whatsappSendLog.refreshStatusAll') }}
        </el-button>
        <el-dropdown
          trigger="hover"
          placement="bottom-end"
          popper-class="room-io-popper"
          @command="onDataIoCommand"
        >
          <el-button
            class="room-io-btn"
            :aria-label="t('whatsappSendLog.dataIo')"
            :loading="importing || exporting"
          >
            <el-icon :size="16"><ExportIcon /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-if="perms.import"
                v-admin-glow="perms.codes.import"
                command="import"
              >
                <el-icon><Upload /></el-icon>
                <span>{{ t('whatsappSendLog.import') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="template">
                <el-icon><Download /></el-icon>
                <span>{{ t('whatsappSendLog.downloadTemplate') }}</span>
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
          :key="tableLayoutKey"
          :data="list"
          row-key="id"
          height="100%"
          stripe
          border
          style="width: 100%"
          @selection-change="onSelectionChange"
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
            width="52"
            fixed="left"
            align="center"
            header-align="center"
          />
          <el-table-column
            :min-width="
              codeColW(t('whatsappSendLog.fields.sendCode'), {
                interactive: true,
                samples: list.map((r) => r.sendCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.sendCode')"
                filterable
                sortable
                :options="sendCodeFilterOptions"
                :model-value="filters.sendCode || []"
                :sort-order="sortOrderOf('sendCode')"
                @update:model-value="(v) => setFilter('sendCode', v)"
                @update:sort-order="(v) => setSort('sendCode', v)"
              />
            </template>
            <template #default="{ row }">{{ dash(row.sendCode) }}</template>
          </el-table-column>
          <el-table-column
            :min-width="
              textColW(t('whatsappSendLog.fields.sendContent'), {
                interactive: true,
                kind: 'name',
                contentMin: 200,
              })
            "
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.sendContent')"
                filterable
                sortable
                :options="sendContentFilterOptions"
                :model-value="filters.categoryCode || []"
                :sort-order="sortOrderOf('sendContent')"
                @update:model-value="(v) => setFilter('categoryCode', v)"
                @update:sort-order="(v) => setSort('sendContent', v)"
              />
            </template>
            <template #default="{ row }">{{ sendContentOf(row) }}</template>
          </el-table-column>
          <el-table-column
            v-if="!activeChannelChip"
            :min-width="
              statusColW(
                t('whatsappSendLog.fields.channel'),
                channelFilterOptions.map((o) => o.label),
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.channel')"
                filterable
                sortable
                :options="channelFilterOptions"
                :model-value="filters.channel || []"
                :sort-order="sortOrderOf('channel')"
                @update:model-value="(v) => setFilter('channel', v)"
                @update:sort-order="(v) => setSort('channel', v)"
              />
            </template>
            <template #default="{ row }">{{ channelOf(row) }}</template>
          </el-table-column>
          <el-table-column
            :min-width="
              statusColW(
                t('whatsappSendLog.fields.status'),
                statusFilterOptions.map((o) => o.label),
              )
            "
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.status')"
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
                :tone="whatsappSendLogStatusTone(row.status)"
                :label="statusLabel(row.status)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('whatsappSendLog.fields.toNumber'), { interactive: true, contentMin: 200 })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.toNumber')"
                filterable
                sortable
                :options="toNumberFilterOptions"
                :model-value="filters.toNumber || []"
                :sort-order="sortOrderOf('toNumber')"
                @update:model-value="(v) => setFilter('toNumber', v)"
                @update:sort-order="(v) => setSort('toNumber', v)"
              />
            </template>
            <template #default="{ row }">{{ dash(row.toNumber) }}</template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('whatsappSendLog.fields.customerName'), { interactive: true, kind: 'name' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.customerName')"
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
                @click.stop="openCustomerFromList(row)"
              >
                {{ row.customerName || '—' }}
              </button>
              <template v-else>{{ dash(row.customerName) }}</template>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="
              codeColW(t('whatsappSendLog.fields.contractCode'), {
                interactive: true,
                samples: list.map((r) => r.contractCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.contractCode')"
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
                @click.stop="openContractFromList(row)"
              >
                {{ row.contractCode || '—' }}
              </button>
              <template v-else>{{ dash(row.contractCode) }}</template>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('whatsappSendLog.fields.templateCode'), { interactive: true, kind: 'name', contentMin: 220 })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.templateCode')"
                filterable
                sortable
                :options="templateCodeFilterOptions"
                :model-value="filters.templateCode || []"
                :sort-order="sortOrderOf('templateCode')"
                @update:model-value="(v) => setFilter('templateCode', v)"
                @update:sort-order="(v) => setSort('templateCode', v)"
              />
            </template>
            <template #default="{ row }">{{ dash(row.templateCode) }}</template>
          </el-table-column>
          <el-table-column
            :min-width="
              codeColW(t('whatsappSendLog.fields.invoiceCode'), {
                interactive: true,
                samples: list.map((r) => r.invoiceCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.invoiceCode')"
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
                @click.stop="openInvoiceFromList(row)"
              >
                {{ row.invoiceCode || '—' }}
              </button>
              <template v-else>{{ dash(row.invoiceCode) }}</template>
            </template>
          </el-table-column>
          <el-table-column
            :min-width="
              codeColW(t('whatsappSendLog.fields.receiptCode'), {
                interactive: true,
                samples: list.map((r) => r.receiptCode),
              })
            "
            class-name="col-code"
            label-class-name="col-code"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.receiptCode')"
                filterable
                sortable
                :options="receiptCodeFilterOptions"
                :model-value="filters.receiptCode || []"
                :sort-order="sortOrderOf('receiptCode')"
                @update:model-value="(v) => setFilter('receiptCode', v)"
                @update:sort-order="(v) => setSort('receiptCode', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="row.receiptId"
                type="button"
                class="fk-link"
                @click.stop="openReceiptFromList(row)"
              >
                {{ row.receiptCode || '—' }}
              </button>
              <template v-else>{{ dash(row.receiptCode) }}</template>
            </template>
          </el-table-column>
          <el-table-column
            prop="createdAt"
            :width="datetimeColWidth"
            class-name="col-datetime"
            label-class-name="col-datetime"
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.createdAt')"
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
            prop="updatedAt"
            :width="datetimeColWidth"
            class-name="col-datetime"
            label-class-name="col-datetime"
          >
            <template #header>
              <TableColumnHeader
                :label="t('whatsappSendLog.fields.updatedAt')"
                sortable
                date-range
                :model-value="filters.updatedAt || []"
                :sort-order="sortOrderOf('updatedAt')"
                :date-range-value="dateRangeOf('updatedAt')"
                @update:sort-order="(v) => setSort('updatedAt', v)"
                @update:model-value="(v) => setFilter('updatedAt', v)"
                @update:date-range-value="(v) => setDateRange('updatedAt', v)"
              />
            </template>
            <template #default="{ row }">{{ formatDateTime(row.updatedAt) }}</template>
          </el-table-column>
          <el-table-column
            :label="t('common.actions')"
            :width="listActionColWidth"
            fixed="right"
            class-name="col-actions"
            label-class-name="col-actions"
          >
            <template #default="{ row }">
              <div class="action-pills">
                <ActionDetailButton @click="openDetail(row)" />
                <button
                  v-if="perms.update"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--edit"
                  :disabled="refreshingId === row.id || !row.providerMessageId"
                  @click="onRefreshStatus(row)"
                >
                  {{ t('whatsappSendLog.refreshStatus') }}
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
          <template v-if="perms.update" #batch>
            <button
              v-admin-glow="perms.codes.update"
              type="button"
              class="lb-pager__batch-btn"
              :disabled="batchRefreshing || selectAllLoading || !selectedCount"
              @click="onRefreshStatusSelected"
            >
              {{ t('whatsappSendLog.refreshStatusSelected') }}
            </button>
          </template>
        </TablePagination>
      </div>
    </div>

    <el-drawer
      v-model="drawerVisible"
      :size="drawerSize"
      :direction="drawerDirection"
      class="responsive-drawer whatsapp-send-log-drawer"
      append-to-body
      destroy-on-close
      :z-index="detailDrawerZ"
    >
      <template #header="{ titleId, titleClass }">
        <DrawerDetailHeader
          :title-id="titleId"
          :title-class="titleClass"
          :title="t('whatsappSendLog.detailTitle')"
          :code="detail?.sendCode"
        />
      </template>
      <div v-loading="detailLoading" class="drawer-body">
        <template v-if="detail">
          <section class="detail-section">
            <h3>{{ t('whatsappSendLog.sections.basic') }}</h3>
            <dl class="detail-grid two">
              <div>
                <dt>{{ t('whatsappSendLog.fields.sendCode') }}</dt>
                <dd>{{ dash(detail.sendCode) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.status') }}</dt>
                <dd>
                  <StatusBadge
                    :tone="whatsappSendLogStatusTone(detail.status)"
                    :label="statusLabel(detail.status)"
                  />
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.providerMessageId') }}</dt>
                <dd class="mono">{{ dash(detail.providerMessageId) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.sendContent') }}</dt>
                <dd>{{ sendContentOf(detail) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.channel') }}</dt>
                <dd>{{ detail ? channelOf(detail) : '—' }}</dd>
                <dt>{{ t('whatsappSendLog.fields.sendType') }}</dt>
                <dd>{{ dash(detail.sendType) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.templateCode') }}</dt>
                <dd>{{ dash(detail.templateCode) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.sendMode') }}</dt>
                <dd>{{ sendModeLabel(detail.sendMode) }}</dd>
              </div>
            </dl>
          </section>

          <section class="detail-section">
            <h3>{{ t('whatsappSendLog.sections.numbers') }}</h3>
            <dl class="detail-grid two">
              <div>
                <dt>{{ t('whatsappSendLog.fields.fromNumber') }}</dt>
                <dd>{{ dash(detail.fromNumber) }}</dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.toNumber') }}</dt>
                <dd>{{ dash(detail.toNumber) }}</dd>
              </div>
            </dl>
          </section>

          <section class="detail-section">
            <h3>{{ t('whatsappSendLog.sections.content') }}</h3>
            <dl class="detail-grid">
              <div class="full">
                <dt>{{ t('whatsappSendLog.fields.content') }}</dt>
                <dd>
                  <div class="json-block-wrap">
                    <el-tooltip
                      :content="
                        copiedJsonKey === 'content'
                          ? t('whatsappSendLog.copied')
                          : t('whatsappSendLog.copyTip')
                      "
                      placement="top"
                      :hide-after="copiedJsonKey === 'content' ? 900 : 0"
                    >
                      <button
                        type="button"
                        class="json-block__copy"
                        :class="{ 'is-copied': copiedJsonKey === 'content' }"
                        :aria-label="t('whatsappSendLog.copyTip')"
                        @click="copyJsonText('content', detail.content)"
                      >
                        <el-icon :size="16">
                          <Check v-if="copiedJsonKey === 'content'" />
                          <CopyDocument v-else />
                        </el-icon>
                      </button>
                    </el-tooltip>
                    <pre class="json-block">{{ formatJsonBlock(detail.content) }}</pre>
                  </div>
                </dd>
              </div>
              <div class="full">
                <dt>{{ t('whatsappSendLog.fields.attachment') }}</dt>
                <dd>
                  <AttachmentLink v-if="detail.attachment" :value="detail.attachment" />
                  <template v-else>—</template>
                </dd>
              </div>
            </dl>
          </section>

          <section class="detail-section">
            <h3>{{ t('whatsappSendLog.sections.related') }}</h3>
            <dl class="detail-grid two">
              <div>
                <dt>{{ t('whatsappSendLog.fields.customerName') }}</dt>
                <dd>
                  <button
                    v-if="detail.customerId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedCustomer"
                  >
                    {{ detail.customerName || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.customerName) }}</template>
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.contactName') }}</dt>
                <dd>
                  <button
                    v-if="detail.contactId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedContact"
                  >
                    {{ detail.contactName || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.contactName) }}</template>
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.contractCode') }}</dt>
                <dd>
                  <button
                    v-if="detail.contractId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedContract"
                  >
                    {{ detail.contractCode || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.contractCode) }}</template>
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.roomCode') }}</dt>
                <dd>
                  <button
                    v-if="detail.roomId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedRoom"
                  >
                    {{ detail.roomCode || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.roomCode) }}</template>
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.invoiceCode') }}</dt>
                <dd>
                  <button
                    v-if="detail.invoiceId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedInvoice"
                  >
                    {{ detail.invoiceCode || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.invoiceCode) }}</template>
                </dd>
              </div>
              <div>
                <dt>{{ t('whatsappSendLog.fields.receiptCode') }}</dt>
                <dd>
                  <button
                    v-if="detail.receiptId"
                    type="button"
                    class="fk-link"
                    @click="openRelatedReceipt"
                  >
                    {{ detail.receiptCode || '—' }}
                  </button>
                  <template v-else>{{ dash(detail.receiptCode) }}</template>
                </dd>
              </div>
            </dl>
          </section>

          <section class="detail-section">
            <h3>{{ t('whatsappSendLog.sections.payload') }}</h3>
            <dl class="detail-grid">
              <div>
                <dt>{{ t('whatsappSendLog.fields.responseStatus') }}</dt>
                <dd>{{ dash(detail.responseStatus) }}</dd>
              </div>
              <div class="full">
                <dt>{{ t('whatsappSendLog.fields.responseJson') }}</dt>
                <dd>
                  <div class="json-block-wrap">
                    <el-tooltip
                      :content="
                        copiedJsonKey === 'responseJson'
                          ? t('whatsappSendLog.copied')
                          : t('whatsappSendLog.copyTip')
                      "
                      placement="top"
                      :hide-after="copiedJsonKey === 'responseJson' ? 900 : 0"
                    >
                      <button
                        type="button"
                        class="json-block__copy"
                        :class="{ 'is-copied': copiedJsonKey === 'responseJson' }"
                        :aria-label="t('whatsappSendLog.copyTip')"
                        @click="copyJsonText('responseJson', detail.responseJson)"
                      >
                        <el-icon :size="16">
                          <Check v-if="copiedJsonKey === 'responseJson'" />
                          <CopyDocument v-else />
                        </el-icon>
                      </button>
                    </el-tooltip>
                    <pre class="json-block">{{ formatJsonBlock(detail.responseJson) }}</pre>
                  </div>
                </dd>
              </div>
              <div v-if="showResponseData(detail)" class="full">
                <dt>{{ t('whatsappSendLog.fields.responseData') }}</dt>
                <dd>
                  <div class="json-block-wrap">
                    <el-tooltip
                      :content="
                        copiedJsonKey === 'responseData'
                          ? t('whatsappSendLog.copied')
                          : t('whatsappSendLog.copyTip')
                      "
                      placement="top"
                      :hide-after="copiedJsonKey === 'responseData' ? 900 : 0"
                    >
                      <button
                        type="button"
                        class="json-block__copy"
                        :class="{ 'is-copied': copiedJsonKey === 'responseData' }"
                        :aria-label="t('whatsappSendLog.copyTip')"
                        @click="copyJsonText('responseData', detail.responseData)"
                      >
                        <el-icon :size="16">
                          <Check v-if="copiedJsonKey === 'responseData'" />
                          <CopyDocument v-else />
                        </el-icon>
                      </button>
                    </el-tooltip>
                    <pre class="json-block">{{ formatJsonBlock(detail.responseData) }}</pre>
                  </div>
                </dd>
              </div>
            </dl>
          </section>

          <AuditDetailSection
            hide-updated-by
            :created-by="detail.createdBy"
            :created-at="detail.createdAt"
            :created-at-label="t('whatsappSendLog.fields.createdAt')"
            :updated-at="detail.updatedAt"
            :updated-at-label="t('whatsappSendLog.fields.updatedAt')"
          />
        </template>
        <p v-else class="empty-hint">{{ t('whatsappSendLog.empty') }}</p>
      </div>
    </el-drawer>

    <RelatedEntityDrawers ref="relationDrawers" />

    <BatchProgressDialog
      v-model="batchState.visible"
      ui-key="whatsappSendLog.batchRefreshUi"
      :phase="batchState.phase"
      :total="batchState.total"
      :current="batchState.current"
      :percentage="batchPercentage"
      :ok="batchState.ok"
      :fail="batchState.fail"
      :result-tone="batchState.resultTone"
      @close="closeBatch"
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
  </div>
</template>

<style scoped>
.room-io-file {
  display: none;
}

.pre-wrap {
  white-space: pre-wrap;
  word-break: break-word;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: inherit;
  word-break: break-all;
}

.json-block-wrap {
  position: relative;
}

.json-block__copy {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #8b9290;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}

.json-block__copy:hover {
  color: #4b5563;
  background: color-mix(in srgb, #111827 6%, transparent);
}

.json-block__copy.is-copied {
  color: var(--lb-brand, #0f4a32);
}

.json-block {
  margin: 0;
  padding: 10px 40px 10px 12px;
  max-height: 240px;
  overflow: auto;
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: var(--lb-surface-muted, #f3f5f4);
  border-radius: 8px;
  border: 1px solid var(--lb-border, #e5e7eb);
}

.drawer-body {
  min-height: 120px;
}

.empty-hint {
  color: var(--lb-text-muted, #6b7280);
  text-align: center;
  padding: 24px 0;
}
</style>