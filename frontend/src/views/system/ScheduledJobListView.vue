<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Clock, EditPen, QuestionFilled, Search, Timer } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import {
  fetchScheduledJobLogs,
  fetchScheduledJobs,
  runScheduledJobApi,
  updateScheduledJobApi,
} from '@/api/scheduled-jobs'
import { fetchWhatsappTemplateCategories } from '@/api/whatsapp-template-categories'
import type {
  ScheduledJobLogRecord,
  ScheduledJobRecord,
  ScheduledJobRecurrence,
  ScheduledJobTaskParams,
} from '@/types/scheduled-job'
import type { WhatsappTemplateCategory } from '@/types/whatsapp'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useClientPagination } from '@/composables/useClientPagination'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import { measureActionColWidth } from '@/composables/useActionColWidth'
import { useTableColWidth } from '@/composables/useTableColWidth'
import { formatDateTime } from '@/utils/format'
import {
  formatScheduledJobResultChips,
  type ScheduledJobResultChip,
} from '@/utils/scheduledJobResultMessage'
import {
  MONTH_DAY_VALUES,
  RECURRENCE_OPTIONS,
  WEEKDAY_VALUES,
  WEEK_ORDINAL_VALUES,
  defaultRecurrenceConfig,
  mmDdToYearly,
  parseRecurrenceConfig,
  serializeRecurrenceConfig,
  validateRecurrenceConfig,
  yearlyToMmDd,
  type ScheduledJobRecurrenceConfig,
} from '@/utils/scheduledJobRecurrence'
import { useOpenNotifyChannels } from '@/composables/useOpenNotifyChannels'
import type { OccupantNotifyChannel } from '@/constants/notifyChannels'

const HANDLER_RENT_INVOICE_DUE = 'rent_invoice_due'
const HANDLER_WHATSAPP_PAYMENT_REMINDER = 'whatsapp_payment_reminder'
const HANDLER_WHATSAPP_FINAL_DUE = 'whatsapp_final_due'
const HANDLER_WHATSAPP_LATE_FEE = 'whatsapp_late_fee'
const HANDLER_WHATSAPP_RECEIPT_CONFIRM = 'whatsapp_receipt_confirm'

const CHANNEL_OPTIONS_BASE = [
  { value: 'whatsapp' as const, always: true },
  { value: 'email' as const, always: false },
  { value: 'sms' as const, always: false },
] as const

function emptyTaskParams(): ScheduledJobTaskParams {
  return {
    rentInvoiceLeadDays: 7,
    paymentDueOffsetDays: 3,
    reminderDaysBeforeDue: 2,
    lateFeeIntervalDays: 3,
    lateFeeBaseAmount: 100,
    lateFeeNotifyEnabled: true,
    sendEnabled: true,
    channels: ['whatsapp'],
    whatsappCategoryCode: '',
  }
}

const { t, locale } = useI18n()
const perms = useResourcePermissions('scheduledJobs')
const isMobile = useIsMobile()
const { colW, textColW, codeColW, statusColW, datetimeColWidth, tableLayoutKey } =
  useTableColWidth()
const { openNotifyChannels, isChannelOpen } = useOpenNotifyChannels()

const loading = ref(false)
const keyword = ref('')
const list = ref<ScheduledJobRecord[]>([])
const runningIds = ref<Set<string>>(new Set())
const togglingIds = ref<Set<string>>(new Set())

const formVisible = ref(false)
const logsVisible = ref(false)
const editing = ref<ScheduledJobRecord | null>(null)
const logsLoading = ref(false)
const logs = ref<ScheduledJobLogRecord[]>([])
const logsJobId = ref('')
const logsJobName = ref('')
const logsTableRef = ref<{ doLayout?: () => void } | null>(null)
const logsLayoutTick = ref(0)
let logsScrollRo: ResizeObserver | null = null
let logsFsMo: MutationObserver | null = null

function doLogsTableLayout() {
  void nextTick(() => {
    logsTableRef.value?.doLayout?.()
  })
}

/** 全屏切换时 remount，保证高度重算；普通刷新只 doLayout */
function remountLogsTable() {
  logsLayoutTick.value += 1
  doLogsTableLayout()
}

function bindLogsAdaptiveLayout() {
  unbindLogsAdaptiveLayout()
  const dialog = document.querySelector('.scheduled-job-logs-dialog') as HTMLElement | null
  const scrollEl = dialog?.querySelector('.job-logs__scroll') as HTMLElement | null
  if (scrollEl && typeof ResizeObserver !== 'undefined') {
    logsScrollRo = new ResizeObserver(() => {
      doLogsTableLayout()
    })
    logsScrollRo.observe(scrollEl)
  }
  if (dialog && typeof MutationObserver !== 'undefined') {
    let prevFs = dialog.classList.contains('lb-dialog--content-fs')
    logsFsMo = new MutationObserver(() => {
      const nextFs = dialog.classList.contains('lb-dialog--content-fs')
      if (nextFs === prevFs) return
      prevFs = nextFs
      remountLogsTable()
    })
    logsFsMo.observe(dialog, { attributes: true, attributeFilter: ['class'] })
  }
  doLogsTableLayout()
}

function unbindLogsAdaptiveLayout() {
  logsScrollRo?.disconnect()
  logsScrollRo = null
  logsFsMo?.disconnect()
  logsFsMo = null
}

const form = reactive({
  name: '',
  handlerLabel: '',
  handlerDescription: '',
  runTime: '01:00',
  recurrence: 'daily' as ScheduledJobRecurrence,
  weekdays: [] as number[],
  monthDays: [] as number[],
  weekOrdinal: 1 as number,
  monthWeekday: 1 as number,
  yearlyMmDd: '01-01',
  taskParams: emptyTaskParams(),
})

const editingHandlerKey = computed(() => editing.value?.handlerKey || '')
const isEventJobEditing = computed(() => editing.value?.scheduleKind === 'event')
const showRentTaskParams = computed(() => editingHandlerKey.value === HANDLER_RENT_INVOICE_DUE)
const showReminderTaskParams = computed(
  () => editingHandlerKey.value === HANDLER_WHATSAPP_PAYMENT_REMINDER,
)
const showLateFeeTaskParams = computed(() => editingHandlerKey.value === HANDLER_WHATSAPP_LATE_FEE)
const showSendChannelsEditor = computed(() =>
  [
    HANDLER_RENT_INVOICE_DUE,
    HANDLER_WHATSAPP_PAYMENT_REMINDER,
    HANDLER_WHATSAPP_FINAL_DUE,
    HANDLER_WHATSAPP_LATE_FEE,
    HANDLER_WHATSAPP_RECEIPT_CONFIRM,
  ].includes(editingHandlerKey.value),
)
/** 租金自动开票／期限前催繳／最後繳費日／收据确认／逾期手續費已接通 Email；SMS 仍为即將；再 ∩ 系统开放 */
const channelOptions = computed(() => {
  const emailReady =
    editingHandlerKey.value === HANDLER_WHATSAPP_RECEIPT_CONFIRM ||
    editingHandlerKey.value === HANDLER_RENT_INVOICE_DUE ||
    editingHandlerKey.value === HANDLER_WHATSAPP_PAYMENT_REMINDER ||
    editingHandlerKey.value === HANDLER_WHATSAPP_FINAL_DUE ||
    editingHandlerKey.value === HANDLER_WHATSAPP_LATE_FEE
  void openNotifyChannels.value
  return CHANNEL_OPTIONS_BASE.filter((opt) =>
    isChannelOpen(opt.value as OccupantNotifyChannel),
  ).map((opt) => ({
    value: opt.value,
    enabled: opt.always || (opt.value === 'email' && emailReady),
  }))
})
const showTaskParamsEditor = computed(
  () =>
    showRentTaskParams.value ||
    showReminderTaskParams.value ||
    showLateFeeTaskParams.value ||
    showSendChannelsEditor.value,
)
const waCategoryOptions = ref<WhatsappTemplateCategory[]>([])
const waCategoryLoading = ref(false)

const editingWhatsappCategoryCode = computed({
  get: () => form.taskParams.whatsappCategoryCode || '',
  set: (v: string) => {
    form.taskParams.whatsappCategoryCode = v || ''
  },
})

/** 关闭发送时 filterable 下拉禁用常不显示已选名，改用只读框展示 */
const editingWhatsappCategoryLabel = computed(() => {
  const code = String(form.taskParams.whatsappCategoryCode || '').trim()
  if (!code) return ''
  const hit = waCategoryOptions.value.find((c) => c.code === code)
  return hit?.label || editing.value?.whatsappCategoryLabel || code
})

async function loadWaCategories() {
  waCategoryLoading.value = true
  try {
    const { data } = await fetchWhatsappTemplateCategories({ activeOnly: true })
    const list = Array.isArray(data) ? data : []
    const code = String(form.taskParams.whatsappCategoryCode || '').trim()
    if (code && !list.some((c) => c.code === code)) {
      list.unshift({
        id: `sticky_${code}`,
        code,
        label: editing.value?.whatsappCategoryLabel || code,
        badgeTone: 'neutral',
        languageCode: '',
        paramRecipe: { body: [] },
        remark: '',
        sortOrder: -1,
        active: true,
        templateCount: 0,
        createdBy: '',
        createdAt: '',
        updatedBy: '',
        updatedAt: '',
      })
    }
    waCategoryOptions.value = list
  } catch {
    waCategoryOptions.value = []
  } finally {
    waCategoryLoading.value = false
  }
}

function channelLabels(channels?: string[] | null): string {
  const list = Array.isArray(channels) && channels.length ? channels : ['whatsapp']
  return list
    .map((c) => t(`scheduledJob.channels.${c}`))
    .filter(Boolean)
    .join(' / ')
}

function resolveSendEnabled(p?: ScheduledJobTaskParams | null): boolean {
  if (!p) return true
  if (p.sendEnabled != null) return !!p.sendEnabled
  if (p.lateFeeNotifyEnabled != null) return !!p.lateFeeNotifyEnabled
  return true
}

function channelSummaryWithCategory(row: ScheduledJobRecord, channelsLabel: string): string {
  const cat = row.whatsappCategoryLabel || row.whatsappCategoryCode
  if (!cat) return channelsLabel
  const list = Array.isArray(row.taskParams?.channels) ? row.taskParams!.channels! : ['whatsapp']
  if (!list.includes('whatsapp')) return channelsLabel
  return channelsLabel.replace(
    t('scheduledJob.channels.whatsapp'),
    `${t('scheduledJob.channels.whatsapp')}（${cat}）`,
  )
}

function taskParamsSummary(row: ScheduledJobRecord): string {
  const p = row.taskParams
  const sendOn = resolveSendEnabled(p)
  const chRaw = sendOn ? channelLabels(p?.channels) : t('scheduledJob.sendOff')
  const ch = sendOn ? channelSummaryWithCategory(row, chRaw) : chRaw
  if (row.handlerKey === HANDLER_RENT_INVOICE_DUE) {
    return t('scheduledJob.paramsSummaryLead', {
      n: p?.rentInvoiceLeadDays ?? '—',
      due: p?.paymentDueOffsetDays ?? '—',
      channels: ch,
    })
  }
  if (row.handlerKey === HANDLER_WHATSAPP_PAYMENT_REMINDER) {
    return t('scheduledJob.paramsSummaryReminder', {
      n: p?.reminderDaysBeforeDue ?? '—',
      channels: ch,
    })
  }
  if (row.handlerKey === HANDLER_WHATSAPP_LATE_FEE) {
    return t('scheduledJob.paramsSummaryLateFee', {
      interval: p?.lateFeeIntervalDays ?? '—',
      base: p?.lateFeeBaseAmount ?? '—',
      notify: sendOn ? t('common.yes') : t('common.no'),
      channels: ch,
    })
  }
  if (
    row.handlerKey === HANDLER_WHATSAPP_FINAL_DUE ||
    row.handlerKey === HANDLER_WHATSAPP_RECEIPT_CONFIRM
  ) {
    return t('scheduledJob.paramsSummaryChannels', { channels: ch })
  }
  return t('scheduledJob.paramsSummaryNone')
}

function hydrateTaskParams(row: ScheduledJobRecord) {
  const base = emptyTaskParams()
  const src = row.taskParams || {}
  Object.assign(form.taskParams, base, src, {
    sendEnabled: resolveSendEnabled(src),
    channels:
      Array.isArray(src.channels) && src.channels.length
        ? [...src.channels]
        : [...(base.channels || ['whatsapp'])],
    whatsappCategoryCode:
      String(src.whatsappCategoryCode || row.whatsappCategoryCode || '').trim() || '',
  })
}

function buildTaskParamsPayload(): ScheduledJobTaskParams {
  const channels =
    Array.isArray(form.taskParams.channels) && form.taskParams.channels.length
      ? [...form.taskParams.channels]
      : ['whatsapp']
  const sendEnabled = form.taskParams.sendEnabled !== false
  const whatsappCategoryCode =
    String(form.taskParams.whatsappCategoryCode || '').trim() || undefined
  if (showRentTaskParams.value) {
    const offsetRaw = Math.trunc(Number(form.taskParams.paymentDueOffsetDays))
    return {
      rentInvoiceLeadDays: Number(form.taskParams.rentInvoiceLeadDays) || 7,
      paymentDueOffsetDays: Number.isFinite(offsetRaw) ? Math.min(90, Math.max(0, offsetRaw)) : 3,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  if (showReminderTaskParams.value) {
    return {
      reminderDaysBeforeDue: Number(form.taskParams.reminderDaysBeforeDue) || 2,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  if (showLateFeeTaskParams.value) {
    return {
      lateFeeIntervalDays: Number(form.taskParams.lateFeeIntervalDays) || 3,
      lateFeeBaseAmount: Number(form.taskParams.lateFeeBaseAmount) || 0,
      lateFeeNotifyEnabled: sendEnabled,
      sendEnabled,
      channels,
      whatsappCategoryCode,
    }
  }
  return { sendEnabled, channels, whatsappCategoryCode }
}

function weekdayLabel(d: number) {
  return t(`scheduledJob.weekdays.${d}`)
}

function weekOrdinalLabel(w: number) {
  return t(`scheduledJob.weekOrdinal.${String(w)}`)
}

function cycleDetail(recurrence: string, rawCfg: string): string {
  const cfg = parseRecurrenceConfig(rawCfg)
  switch (recurrence) {
    case 'weekly': {
      const days = (cfg.weekdays || []).map(Number).sort((a, b) => a - b)
      if (!days.length) return ''
      return days.map(weekdayLabel).join('、')
    }
    case 'monthly_days': {
      const days = (cfg.days || []).map(Number).sort((a, b) => a - b)
      if (!days.length) return ''
      return days.map((d) => t('scheduledJob.monthDay', { d })).join('、')
    }
    case 'monthly_weekday':
      return `${weekOrdinalLabel(Number(cfg.week ?? 1))}${weekdayLabel(Number(cfg.weekday ?? 1))}`
    case 'yearly': {
      const m = Number(cfg.month) || 1
      const d = Number(cfg.day) || 1
      return t('scheduledJob.yearlyDate', { m, d })
    }
    default:
      return ''
  }
}

function cycleLabel(row: ScheduledJobRecord) {
  if (row.scheduleKind === 'event') {
    return t('scheduledJob.cycleEvent')
  }
  if (row.scheduleKind === 'once') {
    return row.onceAt ? formatDateTime(row.onceAt) : '—'
  }
  const detail = cycleDetail(row.recurrence, row.recurrenceConfig)
  const base = t('scheduledJob.cycleAt', {
    recurrence: t(`scheduledJob.recurrence.${row.recurrence}`),
    time: row.runTime || '—',
  })
  return detail ? `${base}（${detail}）` : base
}

function isEventJob(row: ScheduledJobRecord) {
  return row.scheduleKind === 'event'
}

/** 操作列：运行 + 编辑并排；勿过窄导致换行堆叠 */
const actionColWidth = computed(() => {
  void locale.value
  return measureActionColWidth([t('scheduledJob.run'), t('common.edit')])
})
const showActionCol = computed(() => perms.update)

/** 名称按实际文案测宽（+ 编辑图标余量） */
const nameColWidth = computed(
  () =>
    codeColW(t('scheduledJob.fields.name'), {
      interactive: true,
      samples: list.value.map((r) => r.name),
    }) + 22,
)

/** 周期胶囊：文案 + 图标/内边距 */
const cycleColWidth = computed(
  () =>
    Math.max(
      128,
      codeColW(t('scheduledJob.fields.cycle'), {
        interactive: true,
        samples: list.value.map((r) => cycleLabel(r)),
      }) + 36,
    ),
)

/** 执行功能：仅标题；说明悬停 tooltip，不占表行高度 */
const handlerColWidth = computed(() =>
  colW(t('scheduledJob.fields.handler'), { interactive: true, contentMin: 168 }),
)

const taskParamsColWidth = computed(() =>
  textColW(t('scheduledJob.fields.taskParams'), { interactive: false, kind: 'long' }),
)

const logsColWidth = computed(() => colW(t('scheduledJob.fields.logs'), { contentMin: 56 }))

/** 状态列：开关宽度即可，勿按 StatusBadge 估宽 */
const enabledColWidth = computed(() =>
  colW(t('scheduledJob.fields.enabled'), { interactive: true, contentMin: 88 }),
)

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
  apply: applySortFilter,
  sortKey,
  sortOrder,
  uniqueOptions,
} = useTableSortFilter<ScheduledJobRecord>()

const enabledFilterOptions = computed(() => [
  { value: 'true', label: t('scheduledJob.status.on') },
  { value: 'false', label: t('scheduledJob.status.off') },
])

const columnGetters = {
  name: (o: ScheduledJobRecord) => o.name,
  enabled: (o: ScheduledJobRecord) => String(o.enabled),
  runTime: (o: ScheduledJobRecord) => cycleLabel(o),
  handlerLabel: (o: ScheduledJobRecord) => o.handlerLabel || o.handlerKey,
  nextRunAt: (o: ScheduledJobRecord) => o.nextRunAt || '',
}

const nameFilterOptions = computed(() => uniqueOptions(list.value, (o) => o.name))
const runTimeFilterOptions = computed(() => uniqueOptions(list.value, (o) => cycleLabel(o)))
const handlerLabelFilterOptions = computed(() =>
  uniqueOptions(list.value, (o) => o.handlerLabel || o.handlerKey),
)

const sorted = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const base = kw
    ? list.value.filter((row) => {
        const hay = [row.name, row.handlerLabel, row.handlerKey, row.runTime, row.remark]
          .join(' ')
          .toLowerCase()
        return hay.includes(kw)
      })
    : list.value
  const applied = applySortFilter(base, columnGetters)
  if (!sortKey.value) {
    return [...applied].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-Hant'),
    )
  }
  return applied
})

const { page, pageSize, pageSizes, paged, total, rowIndex, resetPage } =
  useClientPagination(sorted)

watch([filters, dateRanges, sortKey, sortOrder, keyword], () => resetPage(), { deep: true })

const dialogWidth = computed(() => {
  if (isMobile.value) return '96%'
  return showTaskParamsEditor.value ? '720px' : '640px'
})
const logsDialogWidth = computed(() => (isMobile.value ? '96%' : '860px'))

/** 年历仅取月日；用固定年份驱动 date-picker */
const yearlyPickerValue = computed({
  get: () => `2000-${form.yearlyMmDd}`,
  set: (v: string | null) => {
    const m = String(v || '').match(/(\d{2})-(\d{2})$/)
    form.yearlyMmDd = m ? `${m[1]}-${m[2]}` : '01-01'
  },
})

function applyConfigToForm(cfg: ScheduledJobRecurrenceConfig) {
  form.weekdays = [...(cfg.weekdays || [])]
  form.monthDays = [...(cfg.days || [])]
  form.weekOrdinal = Number(cfg.week ?? 1)
  form.monthWeekday = Number(cfg.weekday ?? 1)
  form.yearlyMmDd = yearlyToMmDd(cfg)
}

function currentFormConfig(): ScheduledJobRecurrenceConfig {
  switch (form.recurrence) {
    case 'weekly':
      return { weekdays: [...form.weekdays] }
    case 'monthly_days':
      return { days: [...form.monthDays] }
    case 'monthly_weekday':
      return { week: form.weekOrdinal, weekday: form.monthWeekday }
    case 'yearly':
      return mmDdToYearly(form.yearlyMmDd)
    default:
      return {}
  }
}

function onRecurrenceChange(next: ScheduledJobRecurrence | string) {
  const key = (next || 'daily') as ScheduledJobRecurrence
  form.recurrence = key
  applyConfigToForm(defaultRecurrenceConfig(key))
}

async function loadList() {
  loading.value = true
  try {
    const { data } = await fetchScheduledJobs()
    list.value = data
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void loadList()
})

async function toggleEnabled(row: ScheduledJobRecord) {
  if (!perms.update || togglingIds.value.has(row.id)) return
  const next = !row.enabled
  togglingIds.value = new Set(togglingIds.value).add(row.id)
  try {
    await updateScheduledJobApi(row.id, { enabled: next })
    row.enabled = next
    await ElMessageBox.alert(
      next ? t('scheduledJob.enabledOn') : t('scheduledJob.enabledOff'),
      t('common.tip'),
      { type: 'success', confirmButtonText: t('common.confirm') },
    )
    await loadList()
  } catch {
    /* interceptor */
  } finally {
    const s = new Set(togglingIds.value)
    s.delete(row.id)
    togglingIds.value = s
  }
}

async function onRun(row: ScheduledJobRecord) {
  if (!perms.update || runningIds.value.has(row.id) || isEventJob(row)) return
  runningIds.value = new Set(runningIds.value).add(row.id)
  try {
    await runScheduledJobApi(row.id)
    await ElMessageBox.alert(t('scheduledJob.runDone'), t('common.tip'), {
      type: 'success',
      confirmButtonText: t('common.confirm'),
    })
    await loadList()
  } catch {
    /* interceptor */
  } finally {
    const s = new Set(runningIds.value)
    s.delete(row.id)
    runningIds.value = s
  }
}

function openEdit(row: ScheduledJobRecord) {
  editing.value = row
  form.name = row.name
  form.handlerLabel = row.handlerLabel || row.handlerKey
  form.handlerDescription = row.handlerDescription || ''
  form.runTime = row.runTime || '01:00'
  const recurrence = (row.recurrence as ScheduledJobRecurrence) || 'daily'
  form.recurrence = recurrence
  const parsed = parseRecurrenceConfig(row.recurrenceConfig)
  const merged = { ...defaultRecurrenceConfig(recurrence), ...parsed }
  applyConfigToForm(merged)
  hydrateTaskParams(row)
  formVisible.value = true
  void loadWaCategories()
}

async function saveForm() {
  if (!editing.value || !perms.update) return
  if (!form.name.trim()) {
    await ElMessageBox.alert(t('scheduledJob.nameRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  if (
    showSendChannelsEditor.value &&
    form.taskParams.sendEnabled !== false &&
    (form.taskParams.channels || []).includes('whatsapp') &&
    !String(form.taskParams.whatsappCategoryCode || '').trim()
  ) {
    await ElMessageBox.alert(t('scheduledJob.whatsappCategoryRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const eventJob = isEventJobEditing.value
  if (!eventJob) {
    if (!/^\d{1,2}:\d{2}$/.test(form.runTime.trim())) {
      await ElMessageBox.alert(t('scheduledJob.runTimeRequired'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
    const cfg = currentFormConfig()
    const invalid = validateRecurrenceConfig(form.recurrence, cfg)
    if (invalid === 'weekly') {
      await ElMessageBox.alert(t('scheduledJob.weeklyRequired'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
    if (invalid === 'monthly_days') {
      await ElMessageBox.alert(t('scheduledJob.monthDaysRequired'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
    if (invalid === 'yearly') {
      await ElMessageBox.alert(t('scheduledJob.yearlyRequired'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
  }
  try {
    const payload: Parameters<typeof updateScheduledJobApi>[1] = {
      name: form.name.trim(),
      taskParams: buildTaskParamsPayload(),
    }
    if (!eventJob) {
      payload.runTime = form.runTime.trim()
      payload.recurrence = form.recurrence
      payload.recurrenceConfig = serializeRecurrenceConfig(form.recurrence, currentFormConfig())
    }
    await updateScheduledJobApi(editing.value.id, payload)
    await ElMessageBox.alert(t('scheduledJob.updated'), t('common.tip'), { type: 'success' })
    formVisible.value = false
    await loadList()
  } catch {
    /* interceptor */
  }
}

async function loadLogs(jobId?: string) {
  const id = String(jobId || logsJobId.value || '').trim()
  if (!id) return
  logsLoading.value = true
  try {
    const { data } = await fetchScheduledJobLogs(id, 100)
    logs.value = Array.isArray(data) ? data : []
  } catch {
    /* interceptor */
  } finally {
    logsLoading.value = false
    await nextTick()
    doLogsTableLayout()
  }
}

async function openLogs(row: ScheduledJobRecord) {
  logsJobId.value = row.id
  logsJobName.value = row.name
  logsVisible.value = true
  logs.value = []
  resetLogsPage()
  await nextTick()
  bindLogsAdaptiveLayout()
  await loadLogs(row.id)
}

async function refreshLogs() {
  if (logsLoading.value) return
  await loadLogs()
}

watch(logsVisible, (open) => {
  if (!open) {
    unbindLogsAdaptiveLayout()
    logsJobId.value = ''
  }
})

onUnmounted(() => {
  unbindLogsAdaptiveLayout()
})

function logStatusLabel(status: string) {
  const key = `scheduledJob.logStatus.${status}`
  const translated = t(key)
  return translated === key ? status : translated
}

function triggerLabel(trigger: string) {
  if (trigger === 'manual') return t('scheduledJob.trigger.manual')
  if (trigger === 'auto') return t('scheduledJob.trigger.auto')
  return trigger
}

const {
  page: logsPage,
  pageSize: logsPageSize,
  pageSizes: logsPageSizes,
  paged: logsPaged,
  total: logsTotal,
  rowIndex: logsRowIndex,
  resetPage: resetLogsPage,
} = useClientPagination(logs, { pageSize: 10 })

const logsSuccessCount = computed(
  () => logs.value.filter((r) => r.status === 'success').length,
)
const logsFailedCount = computed(
  () => logs.value.filter((r) => r.status === 'failed').length,
)

/** 结果芯片：结构化 JSON 按当前语言渲染；旧中文纯文本仍按「；」拆分 */
function logResultChips(message: string | null | undefined) {
  void locale.value
  return formatScheduledJobResultChips(message, (key, params) => t(key, params || {}))
}

async function openLogResultDetail(chip: ScheduledJobResultChip) {
  const detail = String(chip.detail || '').trim()
  if (!detail) return
  const lines = detail
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const body = lines.map((line) => escapeHtml(line)).join('<br/>')
  await ElMessageBox.alert(body || escapeHtml(detail), chip.text || t('scheduledJob.result.reasonsDetailTitle'), {
    type: chip.fail ? 'warning' : 'info',
    dangerouslyUseHTMLString: true,
  })
}

function escapeHtml(s: string) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 结果列按当前页芯片总宽估 min-width（原因明细改为按钮，不再按全文估宽） */
const logsMessageColMinWidth = computed(() => {
  void locale.value
  const headerMin = textColW(t('scheduledJob.logFields.message'), { kind: 'long' })
  let contentMin = 280
  for (const row of logsPaged.value) {
    const chips = logResultChips(row.message)
    if (!chips.length) continue
    const w =
      chips.reduce((acc, c) => acc + String(c.text).length * 13 + 28, 0) + 16
    if (w > contentMin) contentMin = w
  }
  return Math.min(Math.max(headerMin, contentMin), 720)
})
</script>

<template>
  <div class="admin-page scheduled-jobs-page">
    <div class="admin-page-head">
      <RefreshListButton :loading="loading" @refresh="loadList" />
      <div class="head-title-block">
        <h2>{{ t('menu.scheduledJobs') }}</h2>
      </div>
      <div class="head-actions">
        <ClearTableFiltersButton :count="activeConditionCount" @clear="clearAll" />
        <el-input
          v-model="keyword"
          clearable
          class="head-search"
          :prefix-icon="Search"
          :placeholder="t('scheduledJob.searchPlaceholder')"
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
          :key="tableLayoutKey"
          :data="paged"
          row-key="id"
          height="100%"
          stripe
          border
          style="width: 100%"
        >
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
            :min-width="nameColWidth"
            class-name="col-code"
            label-class-name="col-code"
          >
            <template #header>
              <TableColumnHeader
                :label="t('scheduledJob.fields.name')"
                filterable
                sortable
                :options="nameFilterOptions"
                :model-value="filters.name || []"
                :sort-order="sortOrderOf('name')"
                @update:model-value="(v) => setFilter('name', v)"
                @update:sort-order="(v) => setSort('name', v)"
              />
            </template>
            <template #default="{ row }">
              <button
                v-if="perms.update"
                type="button"
                class="name-edit-link"
                @click="openEdit(row)"
              >
                <span class="name-edit-link__text">{{ row.name }}</span>
                <el-icon :size="14" class="name-edit-link__icon"><EditPen /></el-icon>
              </button>
              <span v-else class="name-edit-link__text">{{ row.name }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :width="enabledColWidth"
            align="center"
            header-align="center"
            class-name="col-switch"
            label-class-name="col-switch"
          >
            <template #header>
              <TableColumnHeader
                :label="t('scheduledJob.fields.enabled')"
                filterable
                :options="enabledFilterOptions"
                :model-value="filters.enabled || []"
                @update:model-value="(v) => setFilter('enabled', v)"
              />
            </template>
            <template #default="{ row }">
              <el-switch
                :model-value="row.enabled"
                :disabled="!perms.update || togglingIds.has(row.id)"
                @change="() => toggleEnabled(row)"
              />
            </template>
          </el-table-column>
          <el-table-column :width="cycleColWidth">
            <template #header>
              <TableColumnHeader
                :label="t('scheduledJob.fields.cycle')"
                filterable
                sortable
                :options="runTimeFilterOptions"
                :model-value="filters.runTime || []"
                :sort-order="sortOrderOf('runTime')"
                @update:model-value="(v) => setFilter('runTime', v)"
                @update:sort-order="(v) => setSort('runTime', v)"
              />
            </template>
            <template #default="{ row }">
              <span class="cycle-chip">
                <el-icon :size="14" class="cycle-chip__icon"><Timer /></el-icon>
                {{ cycleLabel(row) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column :min-width="handlerColWidth">
            <template #header>
              <TableColumnHeader
                :label="t('scheduledJob.fields.handler')"
                filterable
                sortable
                :options="handlerLabelFilterOptions"
                :model-value="filters.handlerLabel || []"
                :sort-order="sortOrderOf('handlerLabel')"
                @update:model-value="(v) => setFilter('handlerLabel', v)"
                @update:sort-order="(v) => setSort('handlerLabel', v)"
              />
            </template>
            <template #default="{ row }">
              <el-tooltip
                :content="row.handlerDescription || row.handlerLabel || row.handlerKey"
                placement="top"
                :disabled="!row.handlerDescription"
                :show-after="350"
              >
                <span class="handler-cell__title">{{ row.handlerLabel || row.handlerKey }}</span>
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column :min-width="taskParamsColWidth">
            <template #header>
              <span>{{ t('scheduledJob.fields.taskParams') }}</span>
            </template>
            <template #default="{ row }">
              <span class="task-params-cell" :title="taskParamsSummary(row)">{{
                taskParamsSummary(row)
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            :width="datetimeColWidth"
            class-name="col-datetime"
            label-class-name="col-datetime"
          >
            <template #header>
              <TableColumnHeader
                :label="t('scheduledJob.fields.nextRunAt')"
                sortable
                date-range
                :model-value="filters.nextRunAt || []"
                :sort-order="sortOrderOf('nextRunAt')"
                :date-range-value="dateRangeOf('nextRunAt')"
                @update:sort-order="(v) => setSort('nextRunAt', v)"
                @update:model-value="(v) => setFilter('nextRunAt', v)"
                @update:date-range-value="(v) => setDateRange('nextRunAt', v)"
              />
            </template>
            <template #default="{ row }">
              {{
                isEventJob(row)
                  ? t('scheduledJob.nextRunEvent')
                  : row.nextRunAtDisplay || formatDateTime(row.nextRunAt) || '—'
              }}
            </template>
          </el-table-column>
          <el-table-column
            :width="logsColWidth"
            align="center"
            header-align="center"
          >
            <template #header>
              <TableColumnHeader :label="t('scheduledJob.fields.logs')" />
            </template>
            <template #default="{ row }">
              <button type="button" class="log-link" @click="openLogs(row)">
                {{ t('scheduledJob.viewLogs') }}
              </button>
            </template>
          </el-table-column>
          <el-table-column
            v-if="showActionCol"
            :label="t('common.actions')"
            :width="actionColWidth"
            fixed="right"
            class-name="col-actions"
            label-class-name="col-actions"
          >
            <template #default="{ row }">
              <div class="action-pills">
                <button
                  v-if="perms.update && !isEventJob(row)"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--info"
                  :disabled="runningIds.has(row.id)"
                  @click="onRun(row)"
                >
                  {{ t('scheduledJob.run') }}
                </button>
                <button
                  v-if="perms.update"
                  v-admin-glow="perms.codes.update"
                  type="button"
                  class="action-pill action-pill--edit"
                  @click="openEdit(row)"
                >
                  {{ t('common.edit') }}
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
        />
      </div>
    </div>

    <el-dialog
      v-model="formVisible"
      :title="t('scheduledJob.edit')"
      :width="dialogWidth"
      class="scheduled-job-dialog"
      destroy-on-close
    >
      <el-form label-position="top" class="scheduled-job-form" @submit.prevent>
        <div class="job-form-grid">
          <el-form-item :label="t('scheduledJob.fields.name')" required class="job-form-grid__full">
            <el-input v-model="form.name" maxlength="120" show-word-limit />
          </el-form-item>

          <el-form-item :label="t('scheduledJob.fields.handler')" class="job-form-grid__full">
            <div class="handler-readonly" aria-readonly="true">
              <div class="handler-readonly__icon" aria-hidden="true">
                <el-icon :size="18"><Timer /></el-icon>
              </div>
              <div class="handler-readonly__body">
                <div class="handler-readonly__title">{{ form.handlerLabel }}</div>
                <div v-if="form.handlerDescription" class="handler-readonly__desc">
                  {{ form.handlerDescription }}
                </div>
              </div>
            </div>
          </el-form-item>

          <el-form-item
            v-if="isEventJobEditing"
            :label="t('scheduledJob.fields.cycle')"
            class="job-form-grid__full"
          >
            <div class="handler-readonly" aria-readonly="true">
              <div class="handler-readonly__icon" aria-hidden="true">
                <el-icon :size="18"><Timer /></el-icon>
              </div>
              <div class="handler-readonly__body">
                <div class="handler-readonly__title">{{ t('scheduledJob.cycleEvent') }}</div>
                <div class="handler-readonly__desc">
                  {{ t('scheduledJob.cycleEventHint') }}
                </div>
              </div>
            </div>
          </el-form-item>

          <el-form-item
            v-if="editing?.scheduleKind === 'once'"
            :label="t('scheduledJob.fields.runTime')"
            required
            class="job-form-grid__full"
          >
            <el-time-picker
              v-model="form.runTime"
              format="HH:mm"
              value-format="HH:mm"
              :prefix-icon="Clock"
              :clearable="false"
              class="job-time-picker"
              style="width: 100%"
            />
          </el-form-item>
        </div>

        <section
          v-if="editing?.scheduleKind !== 'once' && !isEventJobEditing"
          class="recurrence-card"
        >
          <header class="recurrence-card__head">
            <span class="recurrence-card__title">
              {{ t('scheduledJob.fields.recurrence') }}
              <el-tooltip :content="t('scheduledJob.recurrenceHint')" placement="top">
                <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
              </el-tooltip>
            </span>
          </header>

          <el-radio-group
            :model-value="form.recurrence"
            class="recurrence-tabs"
            @change="onRecurrenceChange"
          >
            <el-radio-button
              v-for="key in RECURRENCE_OPTIONS"
              :key="key"
              :value="key"
            >
              {{ t(`scheduledJob.recurrence.${key}`) }}
            </el-radio-button>
          </el-radio-group>

          <div v-if="form.recurrence === 'weekly'" class="recurrence-panel">
            <el-checkbox-group v-model="form.weekdays" class="weekday-checks">
              <el-checkbox
                v-for="d in WEEKDAY_VALUES"
                :key="d"
                :value="d"
                class="weekday-chip"
                border
              >
                {{ weekdayLabel(d) }}
              </el-checkbox>
            </el-checkbox-group>
          </div>

          <div v-else-if="form.recurrence === 'monthly_days'" class="recurrence-panel">
            <div class="recurrence-panel__label">{{ t('scheduledJob.selectDate') }}</div>
            <el-select
              clearable
              fit-input-width
              v-model="form.monthDays"
              multiple
              filterable
              collapse-tags
              collapse-tags-tooltip
              :max-collapse-tags="6"
              :placeholder="t('common.pleaseSelect')"
              style="width: 100%"
            >
              <el-option
                v-for="d in MONTH_DAY_VALUES"
                :key="d"
                :label="String(d)"
                :value="d"
              />
            </el-select>
          </div>

          <div
            v-else-if="form.recurrence === 'monthly_weekday'"
            class="recurrence-panel recurrence-panel--row"
          >
            <el-select clearable value-on-clear="" fit-input-width v-model="form.weekOrdinal" class="recurrence-select">
              <el-option
                v-for="w in WEEK_ORDINAL_VALUES"
                :key="w"
                :label="weekOrdinalLabel(w)"
                :value="w"
              />
            </el-select>
            <el-select clearable value-on-clear="" fit-input-width v-model="form.monthWeekday" class="recurrence-select">
              <el-option
                v-for="d in WEEKDAY_VALUES"
                :key="d"
                :label="weekdayLabel(d)"
                :value="d"
              />
            </el-select>
          </div>

          <div v-else-if="form.recurrence === 'yearly'" class="recurrence-panel">
            <el-date-picker
              v-model="yearlyPickerValue"
              type="date"
              format="MM-DD"
              value-format="YYYY-MM-DD"
              :placeholder="t('common.pleaseSelect')"
              style="width: 100%"
            />
          </div>

          <div class="recurrence-runtime">
            <div class="recurrence-runtime__label">
              <span class="recurrence-runtime__req">*</span>
              {{ t('scheduledJob.fields.runTime') }}
              <span
                v-if="form.recurrence !== 'daily'"
                class="recurrence-runtime__hint"
              >{{ t('scheduledJob.recurrenceHint') }}</span>
            </div>
            <el-time-picker
              v-model="form.runTime"
              format="HH:mm"
              value-format="HH:mm"
              :prefix-icon="Clock"
              :clearable="false"
              class="job-time-picker"
              style="width: 100%"
            />
          </div>
        </section>

        <section v-if="showTaskParamsEditor" class="task-params-card">
          <template v-if="showRentTaskParams">
            <div class="task-param-row">
              <div class="task-param-row__label">
                <span>{{ t('scheduledJob.paramRentLeadDays') }}</span>
                <el-tooltip :content="t('scheduledJob.paramRentLeadDaysHint')" placement="top">
                  <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
                </el-tooltip>
              </div>
              <div class="task-param-row__control">
                <el-input-number
                  v-model="form.taskParams.rentInvoiceLeadDays"
                  :min="1"
                  :max="90"
                  :step="1"
                  controls-position="right"
                  class="task-param-number"
                />
                <span class="task-param-row__unit">{{ t('scheduledJob.unitDays') }}</span>
              </div>
            </div>
            <div class="task-param-row">
              <div class="task-param-row__label">
                <span>{{ t('scheduledJob.paramPaymentDueOffsetDays') }}</span>
                <el-tooltip
                  :content="t('scheduledJob.paramPaymentDueOffsetDaysHint')"
                  placement="top"
                >
                  <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
                </el-tooltip>
              </div>
              <div class="task-param-row__control">
                <el-input-number
                  v-model="form.taskParams.paymentDueOffsetDays"
                  :min="0"
                  :max="90"
                  :step="1"
                  controls-position="right"
                  class="task-param-number"
                />
                <span class="task-param-row__unit">{{ t('scheduledJob.unitDays') }}</span>
              </div>
            </div>
          </template>

          <div v-if="showReminderTaskParams" class="task-param-row">
            <div class="task-param-row__label">
              <span>{{ t('scheduledJob.paramReminderDays') }}</span>
              <el-tooltip :content="t('scheduledJob.paramReminderDaysHint')" placement="top">
                <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
              </el-tooltip>
            </div>
            <div class="task-param-row__control">
              <el-input-number
                v-model="form.taskParams.reminderDaysBeforeDue"
                :min="1"
                :max="30"
                :step="1"
                controls-position="right"
                class="task-param-number"
              />
              <span class="task-param-row__unit">{{ t('scheduledJob.unitDays') }}</span>
            </div>
          </div>

          <template v-if="showLateFeeTaskParams">
            <div class="task-param-row">
              <div class="task-param-row__label">
                <span>{{ t('scheduledJob.paramLateFeeInterval') }}</span>
                <el-tooltip :content="t('scheduledJob.paramLateFeeIntervalHint')" placement="top">
                  <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
                </el-tooltip>
              </div>
              <div class="task-param-row__control">
                <el-input-number
                  v-model="form.taskParams.lateFeeIntervalDays"
                  :min="1"
                  :max="90"
                  :step="1"
                  controls-position="right"
                  class="task-param-number"
                />
                <span class="task-param-row__unit">{{ t('scheduledJob.unitDays') }}</span>
              </div>
            </div>
            <div class="task-param-row">
              <div class="task-param-row__label">
                <span>{{ t('scheduledJob.paramLateFeeBase') }}</span>
                <el-tooltip :content="t('scheduledJob.paramLateFeeBaseHint')" placement="top">
                  <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
                </el-tooltip>
              </div>
              <div class="task-param-row__control">
                <el-input-number
                  v-model="form.taskParams.lateFeeBaseAmount"
                  :min="0"
                  :step="1"
                  controls-position="right"
                  class="task-param-number"
                />
              </div>
            </div>
          </template>

          <div class="task-param-row">
            <div class="task-param-row__label">
              <span>{{ t('scheduledJob.paramSendEnabled') }}</span>
              <el-tooltip :content="t('scheduledJob.paramSendEnabledHint')" placement="top">
                <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
              </el-tooltip>
            </div>
            <div class="task-param-row__control">
              <el-switch v-model="form.taskParams.sendEnabled" />
            </div>
          </div>

          <div class="task-param-row">
            <div class="task-param-row__label">
              <span>{{ t('scheduledJob.paramChannels') }}</span>
              <el-tooltip :content="t('scheduledJob.paramChannelsHint')" placement="top">
                <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
              </el-tooltip>
            </div>
            <div class="task-param-row__control task-param-row__control--channels">
              <el-checkbox-group
                v-model="form.taskParams.channels"
                class="task-channel-group"
                :disabled="form.taskParams.sendEnabled === false"
              >
                <el-checkbox
                  v-for="opt in channelOptions"
                  :key="opt.value"
                  :value="opt.value"
                  :disabled="!opt.enabled || form.taskParams.sendEnabled === false"
                >
                  {{ t(`scheduledJob.channels.${opt.value}`) }}
                  <span v-if="!opt.enabled" class="task-channel-soon">
                    {{ t('scheduledJob.channelSoon') }}
                  </span>
                </el-checkbox>
              </el-checkbox-group>
            </div>
          </div>

          <div
            v-if="
              showSendChannelsEditor &&
              (form.taskParams.channels || []).includes('whatsapp')
            "
            class="task-param-row"
          >
            <div class="task-param-row__label">
              <span class="task-param-row__req">*</span>
              <span>{{ t('scheduledJob.paramWhatsappCategory') }}</span>
              <el-tooltip :content="t('scheduledJob.paramWhatsappCategoryHint')" placement="top">
                <el-icon class="form-label-tip" :size="16"><QuestionFilled /></el-icon>
              </el-tooltip>
            </div>
            <div class="task-param-row__control">
              <el-select
                v-if="form.taskParams.sendEnabled !== false"
                v-model="editingWhatsappCategoryCode"
                filterable
                clearable
                value-on-clear=""
                :loading="waCategoryLoading"
                class="task-category-select"
                :placeholder="t('scheduledJob.paramWhatsappCategoryPlaceholder')"
              >
                <el-option
                  v-for="cat in waCategoryOptions"
                  :key="cat.id"
                  :label="cat.label"
                  :value="cat.code"
                >
                  <span class="task-category-option-label">{{ cat.label }}</span>
                  <span class="task-category-option-code">{{ cat.code }}</span>
                </el-option>
              </el-select>
              <el-input
                v-else
                :model-value="editingWhatsappCategoryLabel"
                disabled
                class="task-category-select"
              />
            </div>
          </div>
        </section>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="formVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button
            v-if="perms.update"
            v-admin-glow="perms.codes.update"
            type="primary"
            class="lb-btn-primary"
            @click="saveForm"
          >
            {{ t('common.confirm') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog
      v-model="logsVisible"
      class="lb-dialog scheduled-job-logs-dialog"
      :title="t('scheduledJob.logsTitle', { name: logsJobName })"
      :width="logsDialogWidth"
      destroy-on-close
    >
      <div class="job-logs">
        <div class="job-logs__toolbar">
          <RefreshListButton :loading="logsLoading" @refresh="() => void refreshLogs()" />
          <div v-if="logs.length" class="job-logs__summary">
            <span class="job-logs__stat">
              <span class="job-logs__stat-label">{{ t('scheduledJob.logsTotal') }}</span>
              <strong>{{ logsTotal }}</strong>
            </span>
            <span class="job-logs__stat job-logs__stat--ok">
              <span class="job-logs__stat-label">{{ t('scheduledJob.logStatus.success') }}</span>
              <strong>{{ logsSuccessCount }}</strong>
            </span>
            <span class="job-logs__stat job-logs__stat--fail">
              <span class="job-logs__stat-label">{{ t('scheduledJob.logStatus.failed') }}</span>
              <strong>{{ logsFailedCount }}</strong>
            </span>
          </div>
        </div>

        <div
          class="table-card job-logs__card"
          v-loading="logsLoading"
          element-loading-background="rgba(247, 250, 248, 0.78)"
        >
          <div class="table-scroll job-logs__scroll">
            <el-table
              ref="logsTableRef"
              :key="`job-logs-${tableLayoutKey}-${logsLayoutTick}`"
              :data="logsPaged"
              row-key="id"
              height="100%"
              stripe
              border
              style="width: 100%"
            >
              <el-table-column type="index" :index="logsRowIndex" label="#" :width="52" />
              <el-table-column
                :label="t('scheduledJob.logFields.startedAt')"
                :width="datetimeColWidth"
                class-name="col-datetime"
                label-class-name="col-datetime"
              >
                <template #default="{ row }">
                  <div class="job-logs__time">
                    <el-icon class="job-logs__time-icon"><Clock /></el-icon>
                    <span>{{ row.startedAtDisplay || formatDateTime(row.startedAt) }}</span>
                  </div>
                </template>
              </el-table-column>
              <el-table-column
                :label="t('scheduledJob.logFields.trigger')"
                :width="
                  statusColW(
                    t('scheduledJob.logFields.trigger'),
                    [t('scheduledJob.trigger.manual'), t('scheduledJob.trigger.auto')],
                    { interactive: false },
                  )
                "
                class-name="col-log-trigger"
                label-class-name="col-log-trigger"
              >
                <template #default="{ row }">
                  <span
                    class="job-logs__trigger"
                    :class="
                      row.trigger === 'manual'
                        ? 'job-logs__trigger--manual'
                        : 'job-logs__trigger--auto'
                    "
                  >
                    {{ triggerLabel(row.trigger) }}
                  </span>
                </template>
              </el-table-column>
              <el-table-column
                :label="t('scheduledJob.logFields.status')"
                :width="
                  statusColW(
                    t('scheduledJob.logFields.status'),
                    [
                      t('scheduledJob.logStatus.success'),
                      t('scheduledJob.logStatus.failed'),
                      t('scheduledJob.logStatus.running'),
                      t('scheduledJob.logStatus.skipped'),
                    ],
                    { interactive: false },
                  )
                "
                class-name="col-log-status"
                label-class-name="col-log-status"
              >
                <template #default="{ row }">
                  <span
                    class="job-logs__status"
                    :class="`job-logs__status--${row.status || 'info'}`"
                  >
                    {{ logStatusLabel(row.status) }}
                  </span>
                </template>
              </el-table-column>
              <el-table-column
                :label="t('scheduledJob.logFields.message')"
                :min-width="logsMessageColMinWidth"
                class-name="col-log-message"
                label-class-name="col-log-message"
              >
                <template #default="{ row }">
                  <template
                    v-for="chips in [logResultChips(row.message)]"
                    :key="`${row.id}-parts`"
                  >
                    <div v-if="chips.length" class="job-logs__parts">
                      <template v-for="(chip, idx) in chips" :key="`${row.id}-part-${idx}`">
                        <button
                          v-if="chip.detail"
                          type="button"
                          class="job-logs__part job-logs__part--btn"
                          :class="{ 'job-logs__part--fail': !!chip.fail }"
                          @click="openLogResultDetail(chip)"
                        >
                          {{ chip.text }}
                        </button>
                        <span
                          v-else
                          class="job-logs__part"
                          :class="{ 'job-logs__part--fail': !!chip.fail }"
                        >
                          {{ chip.text }}
                        </span>
                      </template>
                    </div>
                    <span v-else class="job-logs__empty-msg">—</span>
                  </template>
                </template>
              </el-table-column>
              <template #empty>
                <el-empty :description="t('scheduledJob.noLogs')" :image-size="72" />
              </template>
            </el-table>
          </div>
          <div class="table-pagination">
            <TablePagination
              v-model:page="logsPage"
              v-model:page-size="logsPageSize"
              :total="logsTotal"
              :page-sizes="logsPageSizes"
            />
          </div>
        </div>
      </div>
      <template #footer>
        <el-button @click="logsVisible = false">{{ t('common.close') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head-title-block {
  min-width: 0;
}

.name-edit-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.name-edit-link__text {
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.name-edit-link:hover .name-edit-link__text {
  color: var(--el-color-primary);
}

.name-edit-link__icon {
  flex-shrink: 0;
  opacity: 0.45;
  color: var(--el-color-primary);
}

.name-edit-link:hover .name-edit-link__icon {
  opacity: 1;
}

.cycle-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--el-color-primary) 8%, #fff);
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 18%, transparent);
  color: var(--el-color-primary);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
}

.cycle-chip__icon {
  flex-shrink: 0;
  opacity: 0.85;
}

.handler-cell__title {
  font-weight: 550;
  color: var(--el-text-color-primary);
  line-height: 1.35;
}

.log-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.log-link:hover {
  text-decoration: underline;
}

.scheduled-job-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 14.5px;
}

.scheduled-job-form :deep(.el-form-item__label) {
  font-size: 14.5px;
  font-weight: 650;
  line-height: 1.4;
  color: var(--el-text-color-primary);
}

.scheduled-job-form :deep(.el-input__inner),
.scheduled-job-form :deep(.el-input__wrapper) {
  font-size: 14.5px;
}

.job-form-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 4px 16px;
}

.job-form-grid__full {
  grid-column: 1 / -1;
}

.job-form-grid :deep(.el-form-item) {
  margin-bottom: 14px;
}

.job-form-grid :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

.handler-readonly {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 14px 16px;
  border: 1px solid #e3ebe7;
  border-radius: 12px;
  background: linear-gradient(180deg, #f8fbf9 0%, #f3f7f5 100%);
}

.handler-readonly__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--el-color-primary) 12%, #fff);
  color: var(--el-color-primary);
}

.handler-readonly__body {
  min-width: 0;
  flex: 1;
}

.handler-readonly__title {
  font-weight: 700;
  font-size: 15px;
  color: var(--el-text-color-primary);
  line-height: 1.35;
}

.handler-readonly__desc {
  margin-top: 6px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--el-text-color-secondary);
}

.job-time-picker {
  width: 100%;
}

.task-params-cell {
  display: inline-block;
  max-width: 100%;
  /* 与表格正文同字号／颜色，勿单独缩小成次要说明 */
  font: inherit;
  color: inherit;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
}

.task-params-card {
  border: 1px solid #e3ebe7;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 3%);
  overflow: hidden;
}

.task-param-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-height: 48px;
  padding: 10px 16px;
  border-top: 1px solid #f0f2f1;
}

.task-params-card > .task-param-row:first-of-type {
  border-top: none;
}

.task-param-row__label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 650;
  color: var(--el-text-color-primary);
  line-height: 1.4;
}

.task-param-row__control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.task-param-row__unit {
  font-size: 14.5px;
  font-weight: 650;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.task-param-row--readonly {
  background: color-mix(in srgb, var(--el-color-primary) 3%, #f7f8f7);
}

.task-param-row__readonly {
  font-size: 14.5px;
  font-weight: 650;
  color: var(--el-text-color-regular);
  line-height: 1.4;
}

.task-param-row :deep(.settings-num.el-input-number),
.task-param-row :deep(.task-param-number.el-input-number) {
  width: 140px;
  font-size: 14.5px;
}

.task-param-row :deep(.settings-num .el-input__inner),
.task-param-row :deep(.task-param-number .el-input__inner) {
  font-size: 14.5px;
  font-weight: 650;
}

.task-param-row__control--channels {
  flex: 1;
  min-width: 0;
  justify-content: flex-end;
}

.task-channel-group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  justify-content: flex-end;
  font-size: 15px;
}

.task-channel-group :deep(.el-checkbox__label) {
  font-size: 15px;
}

.task-channel-group :deep(.el-checkbox__inner) {
  width: 16px;
  height: 16px;
}

.task-channel-category {
  margin-left: 4px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--el-color-primary);
}

.task-param-row__req {
  color: var(--el-color-danger);
  margin-right: 2px;
}

.task-category-select {
  width: min(300px, 100%);
}

.task-category-select :deep(.el-select__wrapper),
.task-category-select :deep(.el-select__selected-item),
.task-category-select :deep(.el-select__placeholder),
.task-category-select :deep(.el-select__input) {
  font-size: 15px;
}

.task-category-option-label {
  font-size: 15px;
}

.task-category-option-code {
  margin-left: 8px;
  font-size: 14.5px;
  color: var(--el-text-color-secondary);
}

.task-channel-soon {
  margin-left: 2px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
  font-weight: 500;
}

.recurrence-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border: 1px solid #e3ebe7;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 3%);
}

.recurrence-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.recurrence-card__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--el-text-color-primary);
  letter-spacing: 0.01em;
}

.form-label-tip {
  color: var(--lb-muted, #666);
  cursor: help;
  vertical-align: middle;
  flex-shrink: 0;
}

.recurrence-tabs {
  display: flex;
  flex-wrap: wrap;
  width: 100%;
  gap: 0;
}

.recurrence-tabs :deep(.el-radio-button) {
  --el-radio-button-checked-bg-color: var(--el-color-primary);
  --el-radio-button-checked-text-color: #fff;
  --el-radio-button-checked-border-color: var(--el-color-primary);
}

.recurrence-tabs :deep(.el-radio-button__inner) {
  padding: 10px 14px;
  font-size: 14px;
  font-weight: 550;
  border-color: #d7e2dc !important;
  box-shadow: none !important;
}

.recurrence-tabs :deep(.el-radio-button:first-child .el-radio-button__inner) {
  border-radius: 8px 0 0 8px;
}

.recurrence-tabs :deep(.el-radio-button:last-child .el-radio-button__inner) {
  border-radius: 0 8px 8px 0;
}

.recurrence-tabs :deep(.el-radio-button__original-radio:checked + .el-radio-button__inner) {
  background: var(--el-color-primary);
  border-color: var(--el-color-primary) !important;
  color: #fff;
  font-weight: 650;
}

.recurrence-panel {
  width: 100%;
  padding: 12px 12px 10px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border: 1px solid #e8f0ec;
}

.recurrence-panel--empty {
  padding: 14px 12px;
}

.recurrence-runtime {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid #f0f2f1;
}

.recurrence-runtime__label {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
  font-size: 14.5px;
  font-weight: 650;
  color: var(--el-text-color-primary);
  line-height: 1.35;
}

.recurrence-runtime__req {
  color: var(--el-color-danger);
  font-weight: 700;
}

.recurrence-runtime__hint {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--el-text-color-secondary);
}

.recurrence-panel--row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.recurrence-panel__label {
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 550;
  color: var(--el-text-color-regular);
}

.recurrence-empty {
  font-size: 14px;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}

.recurrence-select {
  width: min(160px, 100%);
}

.weekday-checks {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  width: 100%;
}

.weekday-chip {
  margin: 0 !important;
  height: auto !important;
  flex: 1 1 0;
  min-width: 0;
  justify-content: center;
}

.weekday-chip :deep(.el-checkbox__label) {
  padding-left: 4px;
  font-weight: 550;
  font-size: 12.5px;
  line-height: 1.2;
}

.weekday-chip :deep(.el-checkbox__inner) {
  border-radius: 4px;
  width: 14px;
  height: 14px;
}

.weekday-chip :deep(.el-checkbox__inner::after) {
  width: 3px;
  height: 7px;
  left: 4px;
}

.weekday-chip.is-bordered {
  padding: 6px 4px;
  border-radius: 8px;
  border-color: #d7e2dc;
  background: #fff;
  display: inline-flex;
  justify-content: center;
}

.weekday-chip.is-bordered.is-checked {
  border-color: color-mix(in srgb, var(--el-color-primary) 45%, #d7e2dc);
  background: color-mix(in srgb, var(--el-color-primary) 8%, #fff);
}

@media (max-width: 560px) {
  .weekday-checks {
    flex-wrap: wrap;
  }

  .weekday-chip {
    flex: 1 1 calc(25% - 6px);
  }
}

.job-logs {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 220px;
  font-size: 14px;
  color: #1f2d27;
}

.job-logs__card {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: min(52vh, 480px);
}

.job-logs__scroll {
  flex: 1 1 auto;
  min-height: 0;
}

.job-logs__card :deep(td.col-log-message .cell) {
  white-space: nowrap;
  line-height: 1.4;
  overflow: visible;
}

.job-logs__card :deep(th.col-log-trigger > .cell),
.job-logs__card :deep(td.col-log-trigger > .cell),
.job-logs__card :deep(th.col-log-status > .cell),
.job-logs__card :deep(td.col-log-status > .cell) {
  padding-left: 8px;
  padding-right: 8px;
  text-align: center;
}

.job-logs__card :deep(td.col-log-trigger > .cell),
.job-logs__card :deep(td.col-log-status > .cell) {
  display: flex;
  justify-content: center;
  align-items: center;
}

.job-logs__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.job-logs__summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.job-logs__stat {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  color: #1f2d27;
  font-size: 14px;
}

.job-logs__stat strong {
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.job-logs__stat-label {
  color: #6a7a72;
  font-size: 14px;
}

.job-logs__stat--ok {
  background: color-mix(in srgb, #1fa855 10%, #fff);
  border-color: color-mix(in srgb, #1fa855 22%, #e6e6e6);
}

.job-logs__stat--ok strong {
  color: #188c46;
}

.job-logs__stat--fail {
  background: color-mix(in srgb, #c0453c 8%, #fff);
  border-color: color-mix(in srgb, #c0453c 20%, #e6e6e6);
}

.job-logs__stat--fail strong {
  color: #c0453c;
}

.job-logs__time {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: #2a3a32;
}

.job-logs__time-icon {
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 55%, #8a9a92);
  font-size: 14px;
}

.job-logs__trigger {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 650;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.job-logs__trigger--auto {
  color: #2f6b4f;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #e6e6e6);
}

.job-logs__trigger--manual {
  color: #3d6f95;
  background: color-mix(in srgb, #4f7fa3 12%, #fff);
  border: 1px solid color-mix(in srgb, #4f7fa3 24%, #e6e6e6);
}

.job-logs__status {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.job-logs__status--success {
  color: #188c46;
  background: color-mix(in srgb, #1fa855 14%, #fff);
}

.job-logs__status--failed {
  color: #b33a32;
  background: color-mix(in srgb, #c0453c 12%, #fff);
}

.job-logs__status--running {
  color: #a66b1a;
  background: color-mix(in srgb, #d9822b 14%, #fff);
}

.job-logs__status--skipped,
.job-logs__status--info {
  color: #5a6a62;
  background: color-mix(in srgb, #8a9a92 14%, #fff);
}

.job-logs__parts {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  white-space: nowrap;
}

.job-logs__part {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 4px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #f4f6f5);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
  color: #24352c;
  font-size: 14px;
  line-height: 1.4;
  white-space: nowrap;
}

.job-logs__part--fail {
  color: #b33a32;
  background: color-mix(in srgb, #c0453c 10%, #fff);
  border-color: color-mix(in srgb, #c0453c 22%, #e6e6e6);
}

button.job-logs__part--btn {
  margin: 0;
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

button.job-logs__part--btn:hover {
  filter: brightness(0.97);
}

.job-logs__empty-msg {
  color: #9aa8a0;
}

.job-logs__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 280px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, var(--lb-brand, #0f4a32) 16%, #d8d8d8);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #fafafa);
}

.action-pills {
  display: inline-flex;
  flex-wrap: nowrap;
  gap: 6px;
  justify-content: center;
  align-items: center;
  white-space: nowrap;
}

.action-pill:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>

<style>
/* 内容区全屏：日志表格吃满弹窗剩余高度 */
.el-dialog.scheduled-job-logs-dialog.lb-dialog--content-fs .el-dialog__body {
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
  min-height: 0 !important;
  max-height: none !important;
}

.el-dialog.scheduled-job-logs-dialog.lb-dialog--content-fs .job-logs {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
}

.el-dialog.scheduled-job-logs-dialog.lb-dialog--content-fs .job-logs__card {
  flex: 1 1 auto;
  height: 0 !important;
  max-height: none;
  min-height: 200px;
}

.el-dialog.scheduled-job-logs-dialog.lb-dialog--content-fs .job-logs__scroll {
  flex: 1 1 auto;
  min-height: 0;
}

.el-dialog.scheduled-job-logs-dialog.lb-dialog--content-fs .job-logs__empty {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
