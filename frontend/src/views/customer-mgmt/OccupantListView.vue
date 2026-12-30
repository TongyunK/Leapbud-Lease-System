<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Download, Plus, Search, Upload } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import * as XLSX from 'xlsx'
import {
  createOccupantApi,
  deleteOccupantApi,
  batchDeleteOccupantsApi,
  batchUpdateOccupantsApi,
  fetchOccupants,
  importOccupantsApi,
  updateOccupantApi,
} from '@/api/occupants'
import type { OccupantBatchUpdatePayload, OccupantWritePayload, OccupantListQuery } from '@/api/occupants'
import { fetchCustomers } from '@/api/customers'
import { fetchBuildings } from '@/api/buildings'
import type { CustomerRecord, OccupantRecord } from '@/types/customer'
import type { BuildingRecord } from '@/types/building'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useServerPagedList } from '@/composables/useServerPagedList'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import AttachmentField from '@/components/AttachmentField.vue'
import OccupantDetailDrawer from '@/components/OccupantDetailDrawer.vue'
import ActionDetailButton from '@/components/ActionDetailButton.vue'
import RelatedEntityDrawers from '@/components/RelatedEntityDrawers.vue'
import SelectWithViewAction from '@/components/SelectWithViewAction.vue'
import ExportIcon from '@/components/icons/ExportIcon.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import ImportProgressDialog from '@/components/ImportProgressDialog.vue'
import BatchProgressDialog from '@/components/BatchProgressDialog.vue'
import { useUserStore } from '@/stores/user'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useImportProgress } from '@/composables/useImportProgress'
import { formatDateTime } from '@/utils/format'
import {
  formatWhatsappPhoneDisplay,
  normalizeWhatsappPhone,
} from '@/utils/whatsappPhone'
import { packFilterValues } from '@/utils/columnFilter'
import { ACTION_COL_ICON, useActionColWidth } from '@/composables/useActionColWidth'
import { useTableColWidth } from '@/composables/useTableColWidth'
import {
  occupantIoTemplateExampleRow,
  occupantToIoRow,
  rowToOccupantIoPayload,
} from '@/utils/occupantExport'
import { chunkArray, IMPORT_BATCH_SIZE } from '@/utils/chunk'
import { importCatchReason } from '@/utils/importError'
import { exportFileSuffix, exportScopeFromCommand } from '@/utils/exportScope'
import { useTableSelection, runServerBatchDelete, mapBatchDeleteFailures } from '@/composables/useTableSelection'
import { useBatchProgress } from '@/composables/useBatchProgress'
import {
  formatOccupantNotifyChannels,
  parseOccupantNotifyChannels,
  type OccupantNotifyChannel,
} from '@/constants/notifyChannels'
import { useOpenNotifyChannels } from '@/composables/useOpenNotifyChannels'

const { t } = useI18n()
const { occupantChannelOptions, defaultOccupantChannels } = useOpenNotifyChannels()

function notifyChannelLabel(ch: OccupantNotifyChannel) {
  return t(`occupant.notifyChannel.${ch}`)
}
const route = useRoute()
const userStore = useUserStore()
const isMobile = useIsMobile()
const perms = useResourcePermissions('occupants')
const { actionColW } = useActionColWidth()
const listActionColWidth = computed(() =>
  actionColW([
    ACTION_COL_ICON,
    perms.update && t('common.edit'),
    perms.delete && t('common.delete'),
  ]),
)
const { colW, textColW, codeColW, datetimeColWidth, tableLayoutKey } = useTableColWidth()

const keyword = ref('')
/** Silent filter from ?customerId= (no header dropdown) */
const customerIdFilter = ref('')
const formVisible = ref(false)
const drawerVisible = ref(false)
const relationDrawers = ref<InstanceType<typeof RelatedEntityDrawers> | null>(null)
const editing = ref<OccupantRecord | null>(null)
const current = ref<OccupantRecord | null>(null)
const customers = ref<CustomerRecord[]>([])
const buildings = ref<BuildingRecord[]>([])
const occupantDrawerDirection = ref<'ltr' | 'rtl'>('rtl')

const sortFilter = useTableSortFilter<OccupantRecord>()
const {
  filters,
  setFilter,
  setSort,
  setDateRange,
  dateRangeOf,
  sortOrderOf,
  activeConditionCount,
  sortKey,
  sortOrder,
  dateRanges,
  uniqueOptions,
} = sortFilter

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
  resetPage,
} = useServerPagedList<OccupantRecord, OccupantListQuery>({
  keyword,
  sortFilter,
  buildQuery: ({ keyword: kw, sortBy, sortDir, page: p, pageSize: ps, range, filters: f }) => ({
    keyword: kw,
    customerId: customerIdFilter.value || undefined,
    names: packFilterValues(f.name),
    mobilePhones: packFilterValues(f.mobilePhone),
    customerNames: packFilterValues(f.customerName),
    sortBy,
    sortDir,
    createdAtFrom: range('createdAt').from,
    createdAtTo: range('createdAt').to,
    page: p,
    pageSize: ps,
  }),
  fetchPage: fetchOccupants,
})

const {
  tableRef,
  selectedCount,
  selectedIds,
  selectedRows,
  onSelectionChange,
  clearSelection,
  selectRows,
} = useTableSelection<OccupantRecord>()
const batchDeleting = ref(false)
const batchEditVisible = ref(false)
const batchEditing = ref(false)
const batchEditEnable = reactive({
  name: false,
  whatsapp: false,
  mobilePhone: false,
  contactPhone: false,
  email: false,
  fax: false,
  address: false,
  notifyChannels: false,
  idCardNo: false,
  remark: false,
})
const batchEditForm = reactive({
  name: '',
  whatsapp: '',
  mobilePhone: '',
  contactPhone: '',
  email: '',
  fax: '',
  address: '',
  notifyChannels: [...defaultOccupantChannels.value] as OccupantNotifyChannel[],
  idCardNo: '',
  remark: '',
})
const selectAllLoading = ref(false)
const {
  state: batchState,
  percentage: batchPercentage,
  begin: beginBatch,
  setProgress: setBatchProgress,
  finish: finishBatch,
  close: closeBatch,
} = useBatchProgress()

watch([keyword, customerIdFilter, filters, sortKey, sortOrder, dateRanges], () => {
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
  if (!perms.batchDelete || !selectedIds.value.length) return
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
  batchDeleting.value = true
  beginBatch(ids.length)
  try {
    const { ok, fail, failures } = await runServerBatchDelete(ids, (chunk) => batchDeleteOccupantsApi(chunk), setBatchProgress)
    finishBatch(
      ok,
      fail,
      mapBatchDeleteFailures(failures, deleteRows, t('common.batchDeleteFailed')),
    )
    clearSelection()
    await loadList()
  } catch {
    finishBatch(
      0,
      ids.length,
      mapBatchDeleteFailures(
        ids.map((id) => ({ id, message: t('common.batchDeleteFailed') })),
        deleteRows,
        t('common.batchDeleteFailed'),
      ),
    )
  } finally {
    batchDeleting.value = false
  }
}

function resetBatchEditForm() {
  for (const key of Object.keys(batchEditEnable) as (keyof typeof batchEditEnable)[]) {
    batchEditEnable[key] = false
  }
  batchEditForm.name = ''
  batchEditForm.whatsapp = ''
  batchEditForm.mobilePhone = ''
  batchEditForm.contactPhone = ''
  batchEditForm.email = ''
  batchEditForm.fax = ''
  batchEditForm.address = ''
  batchEditForm.notifyChannels = [...defaultOccupantChannels.value]
  batchEditForm.idCardNo = ''
  batchEditForm.remark = ''
}

function openBatchEdit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  resetBatchEditForm()
  batchEditVisible.value = true
}

function buildBatchUpdatePayload(ids: string[]): OccupantBatchUpdatePayload {
  const payload: OccupantBatchUpdatePayload = { ids }
  if (batchEditEnable.name) payload.name = batchEditForm.name
  if (batchEditEnable.whatsapp) {
    payload.whatsapp = normalizeWhatsappPhone(batchEditForm.whatsapp)
  }
  if (batchEditEnable.mobilePhone) payload.mobilePhone = batchEditForm.mobilePhone
  if (batchEditEnable.contactPhone) payload.contactPhone = batchEditForm.contactPhone
  if (batchEditEnable.email) payload.email = batchEditForm.email
  if (batchEditEnable.fax) payload.fax = batchEditForm.fax
  if (batchEditEnable.address) payload.address = batchEditForm.address
  if (batchEditEnable.notifyChannels) {
    payload.notifyChannels = [...batchEditForm.notifyChannels]
  }
  if (batchEditEnable.idCardNo) payload.idCardNo = batchEditForm.idCardNo
  if (batchEditEnable.remark) payload.remark = batchEditForm.remark
  return payload
}

async function onBatchEditSubmit() {
  if (!userStore.isSuperAdmin || !selectedIds.value.length) return
  const enabled = Object.values(batchEditEnable).some(Boolean)
  if (!enabled) {
    await ElMessageBox.alert(t('occupant.batchEdit.needField'), t('common.tip'), { type: 'warning' })
    return
  }
  if (batchEditEnable.notifyChannels && !batchEditForm.notifyChannels.length) {
    await ElMessageBox.alert(t('occupant.notifyChannelsRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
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
      const { data } = await batchUpdateOccupantsApi(buildBatchUpdatePayload(chunk))
      updated += data.updated || 0
    }
    batchEditVisible.value = false
    clearSelection()
    await loadList()
    if (updated === ids.length) {
      await ElMessageBox.alert(t('occupant.batchEdit.done', { n: updated }), t('common.success'), {
        type: 'success',
      })
    } else {
      await ElMessageBox.alert(
        t('occupant.batchEdit.partial', { ok: updated, req: ids.length }),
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

function uniqueListOptions(
  get: (row: OccupantRecord) => string | number | null | undefined,
  labelOf?: (value: string) => string,
) {
  return uniqueOptions(list.value, get, labelOf)
}

const nameFilterOptions = computed(() => uniqueListOptions((r) => r.name))
const mobilePhoneFilterOptions = computed(() => uniqueListOptions((r) => r.mobilePhone))

const customerFilterOptions = computed(() =>
  customers.value.map((c) => ({
    value: c.id,
    label: `${c.customerCode} · ${c.name}`,
  })),
)

const customerNameFilterOptions = computed(() => {
  const seen = new Set<string>()
  const opts: { value: string; label: string }[] = []
  for (const c of customers.value) {
    const name = c.name?.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    opts.push({ value: name, label: name })
  }
  return opts.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hant'))
})

watch(customerIdFilter, () => {
  if (page.value !== 1) page.value = 1
  else void loadList()
})

const dialogWidth = computed(() => (isMobile.value ? '94%' : '760px'))

const emptyForm = () => ({
  name: '',
  customerId: '' as string,
  whatsapp: '',
  mobilePhone: '',
  contactPhone: '',
  email: '',
  fax: '',
  address: '',
  notifyChannels: [...defaultOccupantChannels.value] as OccupantNotifyChannel[],
  idCardNo: '',
  idCardImage: '',
  addressProofCopy: '',
  remark: '',
})

const form = reactive(emptyForm())

async function loadCustomers() {
  const [{ data }, buildingsRes] = await Promise.all([
    fetchCustomers(),
    fetchBuildings({ activeOnly: false }),
  ])
  customers.value = data.items
  buildings.value = buildingsRes.data.items
}

function syncFilterFromRoute() {
  const q = route.query.customerId
  const next = typeof q === 'string' ? q : ''
  if (customerIdFilter.value !== next) customerIdFilter.value = next
}

onMounted(async () => {
  syncFilterFromRoute()
  await Promise.all([loadCustomers(), loadList()])
})

watch(
  () => route.query.customerId,
  () => {
    syncFilterFromRoute()
  },
)

function openCreate() {
  editing.value = null
  Object.assign(form, emptyForm())
  if (customerIdFilter.value) form.customerId = customerIdFilter.value
  formVisible.value = true
}

function openEdit(row: OccupantRecord) {
  editing.value = row
  const channels = parseOccupantNotifyChannels(row.notifyChannels)
  Object.assign(form, {
    name: row.name || '',
    customerId: row.customerId || '',
    whatsapp: formatOccupantWhatsapp(row.whatsapp || ''),
    mobilePhone: row.mobilePhone || '',
    contactPhone: row.contactPhone || '',
    email: row.email || '',
    fax: row.fax || '',
    address: row.address || '',
    notifyChannels: channels.length
      ? channels.filter((ch) => occupantChannelOptions.value.includes(ch))
      : [...defaultOccupantChannels.value],
    idCardNo: row.idCardNo || '',
    idCardImage: row.idCardImage || '',
    addressProofCopy: row.addressProofCopy || '',
    remark: row.remark || '',
  })
  formVisible.value = true
}

function formatOccupantWhatsapp(raw: string) {
  const n = normalizeWhatsappPhone(raw)
  return n ? formatWhatsappPhoneDisplay(n) : ''
}

function onWhatsappBlur() {
  const raw = form.whatsapp.trim()
  if (!raw) return
  form.whatsapp = formatOccupantWhatsapp(raw)
}

function onBatchWhatsappBlur() {
  if (!batchEditEnable.whatsapp) return
  const raw = batchEditForm.whatsapp.trim()
  if (!raw) return
  batchEditForm.whatsapp = formatOccupantWhatsapp(raw)
}

function payloadFromForm() {
  const customerId = form.customerId.trim() || undefined
  return {
    name: form.name.trim(),
    customerId,
    whatsapp: normalizeWhatsappPhone(form.whatsapp),
    mobilePhone: form.mobilePhone.trim(),
    contactPhone: form.contactPhone.trim(),
    email: form.email.trim(),
    fax: form.fax.trim(),
    address: form.address.trim(),
    notifyChannels: [...form.notifyChannels],
    idCardNo: form.idCardNo.trim(),
    idCardImage: form.idCardImage.trim(),
    addressProofCopy: form.addressProofCopy.trim(),
    remark: form.remark.trim(),
  }
}

async function saveForm() {
  if (!form.name.trim()) {
    ElMessage.warning(t('occupant.nameRequired'))
    return
  }
  if (!form.whatsapp.trim()) {
    ElMessage.warning(t('occupant.whatsappRequired'))
    return
  }
  if (!form.mobilePhone.trim()) {
    ElMessage.warning(t('occupant.mobilePhoneRequired'))
    return
  }
  if (!form.notifyChannels.length) {
    await ElMessageBox.alert(t('occupant.notifyChannelsRequired'), t('common.tip'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
    return
  }
  try {
    const payload = payloadFromForm()
    if (editing.value) {
      await updateOccupantApi(editing.value.id, {
        ...payload,
        customerId: payload.customerId ?? null,
      })
      ElMessage.success(t('occupant.updated'))
    } else {
      await createOccupantApi(payload)
      ElMessage.success(t('occupant.created'))
    }
    formVisible.value = false
    await loadList()
    resetPage()
  } catch {
    /* interceptor */
  }
}

async function onDelete(row: OccupantRecord) {
  try {
    await ElMessageBox.confirm(t('occupant.deleteConfirm', { name: row.name }), t('common.deleteTitle'), {
      type: 'warning',
    })
    await deleteOccupantApi(row.id)
    ElMessage.success(t('occupant.deleted'))
    await loadList()
  } catch {
    /* cancel */
  }
}

function displayCustomer(row: OccupantRecord) {
  return row.customerName || row.relatedCustomerName || '—'
}

function openDetail(row: OccupantRecord, direction: 'ltr' | 'rtl' = 'rtl') {
  current.value = row
  occupantDrawerDirection.value = direction
  drawerVisible.value = true
}

function onRowClick(row: OccupantRecord, column: { type?: string } | undefined, event: Event) {
  if (column?.type === 'selection') return
  const el = event.target as HTMLElement | null
  if (el?.closest('.action-pills, button, a, .el-switch, input, textarea, .el-checkbox, .el-table-column--selection')) return
  openDetail(row, 'rtl')
}

async function openCustomerSide(customerId?: string | null) {
  await relationDrawers.value?.openCustomerSide(customerId, 'ltr')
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
  if (scope) {
    exportOccupantsXlsx(scope)
  }
}

function downloadImportTemplate() {
  const example = occupantIoTemplateExampleRow(t)
  const ws = XLSX.utils.json_to_sheet([example])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Occupants')
  XLSX.writeFile(wb, 'occupants-import-template.xlsx')
  ElMessage.success(t('occupant.templateDone'))
}

async function exportOccupantsXlsx(scope: 'page' | 'filtered' | 'all') {
  try {
    exporting.value = true
    let rows: OccupantRecord[]
    if (scope === 'page') {
      rows = [...list.value]
    } else {
      rows = await fetchExportRows(scope)
    }
    if (!rows.length) {
      ElMessage.warning(t('occupant.exportEmpty'))
      return
    }
    const sheetRows = rows.map((r) => occupantToIoRow(r, t))
    const ws = XLSX.utils.json_to_sheet(sheetRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Occupants')
    const day = new Date().toISOString().slice(0, 10)
    XLSX.writeFile(wb, `occupants-${exportFileSuffix(scope)}-${day}.xlsx`)
    ElMessage.success(t('occupant.exportDone', { n: rows.length }))
  } catch {
    ElMessage.error(t('occupant.importFailed'))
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
    ElMessage.warning(t('occupant.importAdminOnly'))
    return
  }

  beginImport({
    fileName: file.name,
    statKeys: ['created', 'skipped', 'unlinked', 'failed'],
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
        message: t('occupant.importEmpty'),
      })
      return
    }

    // 解析阶段：无效行计入跳过；去重交给后端（并按批提交）
    const payloads: OccupantWritePayload[] = []
    for (const row of rawRows) {
      const parsed = rowToOccupantIoPayload(row, t)
      if (!parsed) {
        bumpImport('skipped')
        appendImportIssues([
          {
            status: 'skipped',
            reason: t('common.importUi.parseSkipped'),
            keys: {
              姓名: String(row['姓名'] ?? row['使用者姓名'] ?? ''),
              客戶編號: String(row['客戶編號'] ?? row['客户编号'] ?? ''),
              關聯客戶: String(row['關聯客戶'] ?? row['关联客户'] ?? row['客戶名稱'] ?? row['客户名称'] ?? ''),
            },
          },
        ])
        continue
      }
      payloads.push({
        name: parsed.name,
        customerCode: parsed.customerCode,
        relatedCustomerName: parsed.relatedCustomerName,
        whatsapp: parsed.whatsapp,
        mobilePhone: parsed.mobilePhone,
        contactPhone: parsed.contactPhone,
        email: parsed.email,
        fax: parsed.fax,
        address: parsed.address,
        idCardNo: parsed.idCardNo,
        idCardImage: parsed.idCardImage,
        addressProofCopy: parsed.addressProofCopy,
        remark: parsed.remark,
      })
    }

    setImportTotal(rawRows.length)
    const batches = chunkArray(payloads, IMPORT_BATCH_SIZE)
    let processed = importState.stats.skipped
    for (const batch of batches) {
      processed += batch.length
      setImportProcessing(Math.min(processed, rawRows.length))
      try {
        const { data } = await importOccupantsApi(batch)
        if (data.created) bumpImport('created', data.created)
        if (data.skipped) bumpImport('skipped', data.skipped)
        if (data.unlinked) bumpImport('unlinked', data.unlinked)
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
              姓名: it.name || '',
              客戶編號: it.customerCode || '',
              關聯客戶: it.relatedCustomerName || '',
            },
          })),
        )
      }
    }

    await Promise.all([loadList(), loadCustomers()])
    resetPage()
    finishImport()
  } catch (e) {
    failImport(importCatchReason(e, t('occupant.importFailed')))
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head">
      <RefreshListButton :loading="loading" @refresh="loadList" />
      <h2>{{ t('menu.occupants') }}</h2>
      <div class="head-actions">
        <el-input
          v-model="keyword"
          clearable
          class="head-search"
          :prefix-icon="Search"
          :placeholder="t('occupant.searchPlaceholder')"
        />
        <ClearTableFiltersButton :count="activeConditionCount" @clear="onClearFilters" />
        <el-button
          v-if="perms.create" v-admin-glow="perms.codes.create"
          type="primary"
          :icon="Plus"
          class="lb-btn-primary"
          @click="openCreate"
        >
          {{ t('occupant.create') }}
        </el-button>
        <el-dropdown
          trigger="hover"
          placement="bottom-end"
          popper-class="room-io-popper"
          @command="onDataIoCommand"
        >
          <el-button class="room-io-btn" :aria-label="t('occupant.dataIo')" :loading="importing || exporting">
            <el-icon :size="16"><ExportIcon /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-if="perms.import" v-admin-glow="perms.codes.import" command="import">
                <el-icon><Upload /></el-icon>
                <span>{{ t('occupant.import') }}</span>
              </el-dropdown-item>
              <el-dropdown-item command="template">
                <el-icon><Download /></el-icon>
                <span>{{ t('occupant.downloadTemplate') }}</span>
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
          :key="`${tableLayoutKey}-${listActionColWidth}`"
          class="occupant-table--clickable"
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
            width="52"
            fixed="left"
            align="center"
            header-align="center"
          />
          <el-table-column
            prop="name"
            :min-width="textColW(t('occupant.fields.name'), { interactive: true, kind: 'name' })"
            fixed="left"
          >
            <template #header>
              <TableColumnHeader
                :label="t('occupant.fields.name')"
                filterable
                sortable
                :options="nameFilterOptions"
                :model-value="filters.name || []"
                :sort-order="sortOrderOf('name')"
                @update:model-value="(v) => setFilter('name', v)"
                @update:sort-order="(v) => setSort('name', v)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="textColW(t('occupant.fields.customer'), { interactive: true, kind: 'name' })"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('occupant.fields.customer')"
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
                :title="displayCustomer(row)"
                @click.stop="openCustomerSide(row.customerId)"
              >
                {{ displayCustomer(row) }}
              </button>
              <span v-else>{{ displayCustomer(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column
            prop="mobilePhone"
            :min-width="colW(t('occupant.fields.mobilePhone'), { interactive: true, contentMin: 120 })"
          >
            <template #header>
              <TableColumnHeader
                :label="t('occupant.fields.mobilePhone')"
                filterable
                sortable
                :options="mobilePhoneFilterOptions"
                :model-value="filters.mobilePhone || []"
                :sort-order="sortOrderOf('mobilePhone')"
                @update:model-value="(v) => setFilter('mobilePhone', v)"
                @update:sort-order="(v) => setSort('mobilePhone', v)"
              />
            </template>
          </el-table-column>
          <el-table-column
            prop="whatsapp"
            :label="t('occupant.fields.whatsapp')"
            class-name="col-code"
            label-class-name="col-code"
            :min-width="
              codeColW(t('occupant.fields.whatsapp'), {
                samples: list.map(
                  (r) => formatWhatsappPhoneDisplay(r.whatsapp) || r.whatsapp || '',
                ),
              })
            "
          >
            <template #default="{ row }">
              {{ formatWhatsappPhoneDisplay(row.whatsapp) || row.whatsapp || '-' }}
            </template>
          </el-table-column>
          <el-table-column
            prop="email"
            :label="t('occupant.fields.email')"
            :min-width="colW(t('occupant.fields.email'), { contentMin: 180 })"
            show-overflow-tooltip
          />
          <el-table-column
            :label="t('occupant.fields.notifyChannels')"
            :min-width="colW(t('occupant.fields.notifyChannels'), { contentMin: 140 })"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              {{
                formatOccupantNotifyChannels(row.notifyChannels, notifyChannelLabel) ||
                t('occupant.notifyChannelsUnset')
              }}
            </template>
          </el-table-column>
          <el-table-column
            prop="idCardNo"
            :label="t('occupant.fields.idCardNo')"
            :min-width="colW(t('occupant.fields.idCardNo'), { contentMin: 160 })"
          />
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
            :width="listActionColWidth"
            fixed="right"
            class-name="col-actions"
            label-class-name="col-actions"
          >
            <template #default="{ row }">
              <div class="action-pills" @click.stop>
                <ActionDetailButton @click="openDetail(row)" />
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
              :disabled="batchEditing || batchDeleting || selectAllLoading"
              @click="openBatchEdit"
            >
              {{ t('occupant.batchEdit.action') }}
            </button>
            <button
              v-if="perms.batchDelete"
              v-admin-glow="perms.codes.batchDelete"
              type="button"
              class="lb-pager__batch-btn"
              :disabled="batchDeleting || batchEditing || selectAllLoading"
              @click="onBatchDelete"
            >
              {{ t('common.batchDelete') }}
            </button>
          </template>
        </TablePagination>
      </div>
    </div>

    <OccupantDetailDrawer
      v-model="drawerVisible"
      :occupant="current"
      :desktop-direction="occupantDrawerDirection"
      @open-customer="openCustomerSide"
    />
    <RelatedEntityDrawers ref="relationDrawers" />

    <el-dialog
      v-model="formVisible"
      :title="editing ? t('occupant.edit') : t('occupant.create')"
      :width="dialogWidth"
      :fullscreen="isMobile"
      destroy-on-close
      class="lb-dialog"
    >
      <el-form label-position="top" class="occupant-form">
        <div class="form-grid">
          <el-form-item :label="t('occupant.fields.name')" required>
            <el-input v-model="form.name" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.customer')">
            <SelectWithViewAction
              clearable
              :disabled="!form.customerId"
              @view="openCustomerSide(form.customerId)"
            >
              <el-select
                v-model="form.customerId"
                clearable
                value-on-clear=""
                filterable
                fit-input-width
                style="width: 100%"
                popper-class="occupant-customer-select-popper"
                :placeholder="t('occupant.fields.customer')"
              >
                <el-option
                  v-for="opt in customerFilterOptions"
                  :key="opt.value"
                  :label="opt.label"
                  :value="opt.value"
                  :title="opt.label"
                >
                  <span class="select-option-ellipsis" :title="opt.label">{{ opt.label }}</span>
                </el-option>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
          <el-form-item :label="t('occupant.fields.whatsapp')" required>
            <el-input
              v-model="form.whatsapp"
              :placeholder="t('occupant.whatsappHint')"
              @blur="onWhatsappBlur"
            />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.mobilePhone')" required>
            <el-input v-model="form.mobilePhone" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.contactPhone')">
            <el-input v-model="form.contactPhone" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.email')">
            <el-input v-model="form.email" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.fax')">
            <el-input v-model="form.fax" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.notifyChannels')" required>
            <el-checkbox-group v-model="form.notifyChannels" class="occupant-notify-channels">
              <el-checkbox v-for="ch in occupantChannelOptions" :key="ch" :value="ch">
                {{ notifyChannelLabel(ch) }}
              </el-checkbox>
            </el-checkbox-group>
          </el-form-item>
          <el-form-item :label="t('occupant.fields.idCardNo')">
            <el-input v-model="form.idCardNo" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.address')" class="span-2">
            <el-input v-model="form.address" type="textarea" :rows="2" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.idCardImage')" class="span-2">
            <AttachmentField v-model="form.idCardImage" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.addressProofCopy')" class="span-2">
            <AttachmentField v-model="form.addressProofCopy" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.remark')" class="span-2">
            <el-input v-model="form.remark" type="textarea" :rows="2" />
          </el-form-item>
        </div>
        <AuditDetailSection
          v-if="editing"
          :created-by="editing.createdBy"
          :created-at="editing.createdAt"
          :updated-by="editing.updatedBy"
          :updated-at="editing.updatedAt"
        />
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="formVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" class="lb-btn-primary" @click="saveForm">
            {{ t('common.save') }}
          </el-button>
        </div>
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
      :failures="batchState.failures"
      @close="closeBatch"
    />

    <el-dialog
      v-model="batchEditVisible"
      :title="t('occupant.batchEdit.title')"
      width="560px"
      class="lb-dialog"
      destroy-on-close
    >
      <p class="form-hint" style="margin-top: 0">
        {{ t('occupant.batchEdit.hint', { n: selectedCount }) }}
      </p>
      <div class="batch-edit-fields">
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.name">{{ t('occupant.fields.name') }}</el-checkbox>
          <el-input v-model="batchEditForm.name" :disabled="!batchEditEnable.name" />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.whatsapp">{{ t('occupant.fields.whatsapp') }}</el-checkbox>
          <el-input
            v-model="batchEditForm.whatsapp"
            :disabled="!batchEditEnable.whatsapp"
            :placeholder="t('occupant.whatsappHint')"
            @blur="onBatchWhatsappBlur"
          />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.mobilePhone">{{ t('occupant.fields.mobilePhone') }}</el-checkbox>
          <el-input v-model="batchEditForm.mobilePhone" :disabled="!batchEditEnable.mobilePhone" />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.contactPhone">
            {{ t('occupant.fields.contactPhone') }}
          </el-checkbox>
          <el-input v-model="batchEditForm.contactPhone" :disabled="!batchEditEnable.contactPhone" />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.email">{{ t('occupant.fields.email') }}</el-checkbox>
          <el-input v-model="batchEditForm.email" :disabled="!batchEditEnable.email" />
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.fax">{{ t('occupant.fields.fax') }}</el-checkbox>
          <el-input v-model="batchEditForm.fax" :disabled="!batchEditEnable.fax" />
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.notifyChannels">
            {{ t('occupant.fields.notifyChannels') }}
          </el-checkbox>
          <el-checkbox-group
            v-model="batchEditForm.notifyChannels"
            class="occupant-notify-channels"
            :disabled="!batchEditEnable.notifyChannels"
          >
            <el-checkbox
              v-for="ch in occupantChannelOptions"
              :key="ch"
              :value="ch"
              :disabled="!batchEditEnable.notifyChannels"
            >
              {{ notifyChannelLabel(ch) }}
            </el-checkbox>
          </el-checkbox-group>
        </div>
        <div class="batch-edit-row">
          <el-checkbox v-model="batchEditEnable.idCardNo">{{ t('occupant.fields.idCardNo') }}</el-checkbox>
          <el-input v-model="batchEditForm.idCardNo" :disabled="!batchEditEnable.idCardNo" />
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.address">{{ t('occupant.fields.address') }}</el-checkbox>
          <el-input
            v-model="batchEditForm.address"
            type="textarea"
            :rows="2"
            :disabled="!batchEditEnable.address"
          />
        </div>
        <div class="batch-edit-row batch-edit-row--top">
          <el-checkbox v-model="batchEditEnable.remark">{{ t('occupant.fields.remark') }}</el-checkbox>
          <el-input
            v-model="batchEditForm.remark"
            type="textarea"
            :rows="2"
            :disabled="!batchEditEnable.remark"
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
.form-hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--lb-muted, #666);
}

.occupant-notify-channels {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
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

.occupant-table--clickable :deep(.el-table__body tr) {
  cursor: pointer;
}

.occupant-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.occupant-form :deep(.el-form-item__label) {
  margin-bottom: 4px !important;
  line-height: 1.2;
}

.path-input :deep(.el-input__inner) {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
</style>
