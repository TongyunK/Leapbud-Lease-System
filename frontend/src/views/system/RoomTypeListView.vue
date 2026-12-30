<script setup lang="ts">
import { useResourcePermissions } from '@/composables/useResourcePermissions'
const perms = useResourcePermissions('roomTypes')
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Plus } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  createRoomTypeApi,
  deleteRoomTypeApi,
  batchDeleteRoomTypesApi,
  fetchRoomTypes,
  updateRoomTypeApi,
} from '@/api/room-types'
import type { RoomTypeOption, RoomTypeTone } from '@/types/room-type'
import { ROOM_TYPE_TONE_OPTIONS } from '@/constants/roomTypes'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useClientPagination } from '@/composables/useClientPagination'
import { useTableSortFilter } from '@/composables/useTableSortFilter'
import TablePagination from '@/components/TablePagination.vue'
import TableColumnHeader from '@/components/TableColumnHeader.vue'
import ClearTableFiltersButton from '@/components/ClearTableFiltersButton.vue'
import RefreshListButton from '@/components/RefreshListButton.vue'
import RoomTypeBadge from '@/components/RoomTypeBadge.vue'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import BatchProgressDialog from '@/components/BatchProgressDialog.vue'
import { useActionColWidth } from '@/composables/useActionColWidth'
import { useTableColWidth } from '@/composables/useTableColWidth'
import { useTableSelection, runServerBatchDelete, mapBatchDeleteFailures } from '@/composables/useTableSelection'
import { useBatchProgress } from '@/composables/useBatchProgress'

const { t } = useI18n()
const isMobile = useIsMobile()
const { actionColW } = useActionColWidth()
const listActionColWidth = computed(() =>
  actionColW([perms.update && t('common.edit'), perms.delete && t('common.delete')]),
)
const showActionCol = computed(() => perms.canEditOrDelete)
const { colW, datetimeColWidth, auditUserColWidth, tableLayoutKey } = useTableColWidth()

const loading = ref(false)
const formVisible = ref(false)
const editing = ref<RoomTypeOption | null>(null)
const list = ref<RoomTypeOption[]>([])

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
} = useTableSortFilter<RoomTypeOption>()

const columnGetters = {
  label: (o: RoomTypeOption) => o.label,
  tone: (o: RoomTypeOption) => o.tone,
  sortOrder: (o: RoomTypeOption) => o.sortOrder,
  active: (o: RoomTypeOption) => String(o.active),
  createdBy: (o: RoomTypeOption) => o.createdBy,
  updatedBy: (o: RoomTypeOption) => o.updatedBy,
  createdAt: (o: RoomTypeOption) => o.createdAt,
  updatedAt: (o: RoomTypeOption) => o.updatedAt,
}

const labelFilterOptions = computed(() => uniqueOptions(list.value, (o) => o.label))
const sortOrderFilterOptions = computed(() => uniqueOptions(list.value, (o) => o.sortOrder))
const toneFilterOptions = computed(() =>
  ROOM_TYPE_TONE_OPTIONS.map((tone) => ({ value: tone, label: t(`roomType.tones.${tone}`) })),
)
const updatedByFilterOptions = computed(() => uniqueOptions(list.value, (r) => r.updatedBy))
const createdByFilterOptions = computed(() => uniqueOptions(list.value, (r) => r.createdBy))
const activeFilterOptions = computed(() => [
  { value: 'true', label: t('user.status.active') },
  { value: 'false', label: t('user.status.disabled') },
])

const sorted = computed(() => {
  const applied = applySortFilter(list.value, columnGetters)
  if (!sortKey.value) {
    return [...applied].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
  }
  return applied
})

const { page, pageSize, pageSizes, paged, total, rowIndex, resetPage } =
  useClientPagination(sorted)

watch([filters, dateRanges, sortKey, sortOrder], () => resetPage(), { deep: true })

const {
  tableRef,
  selectedCount,
  selectedIds,
  selectedRows,
  onSelectionChange,
  clearSelection,
  selectRows,
} = useTableSelection<RoomTypeOption>()
const batchDeleting = ref(false)
const selectAllLoading = ref(false)
const {
  state: batchState,
  percentage: batchPercentage,
  begin: beginBatch,
  setProgress: setBatchProgress,
  finish: finishBatch,
  close: closeBatch,
} = useBatchProgress()

watch([filters, dateRanges, sortKey, sortOrder], () => {
  clearSelection()
}, { deep: true })

async function onSelectAll() {
  if (selectAllLoading.value || total.value === 0) return
  selectAllLoading.value = true
  try {
    await selectRows(sorted.value)
  } finally {
    selectAllLoading.value = false
  }
}

async function onBatchDelete() {
  if (!selectedIds.value.length) return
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
    const { ok, fail, failures } = await runServerBatchDelete(ids, (chunk) => batchDeleteRoomTypesApi(chunk), setBatchProgress)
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

const dialogWidth = computed(() => (isMobile.value ? '94%' : '480px'))

const form = reactive({
  label: '',
  tone: 'other' as RoomTypeTone,
  hint: '',
  sortOrder: 0,
  active: true,
})

async function loadList() {
  loading.value = true
  try {
    const { data } = await fetchRoomTypes({ activeOnly: false })
    list.value = data
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void loadList()
})

function openCreate() {
  editing.value = null
  Object.assign(form, {
    label: '',
    tone: 'office' as RoomTypeTone,
    hint: '',
    sortOrder: (sorted.value.at(-1)?.sortOrder ?? 0) + 1,
    active: true,
  })
  formVisible.value = true
}

function openEdit(row: RoomTypeOption) {
  editing.value = row
  Object.assign(form, {
    label: row.label,
    tone: (ROOM_TYPE_TONE_OPTIONS.includes(row.tone as RoomTypeTone)
      ? row.tone
      : 'other') as RoomTypeTone,
    hint: row.hint || '',
    sortOrder: row.sortOrder,
    active: row.active,
  })
  formVisible.value = true
}

async function saveForm() {
  if (!form.label.trim()) {
    ElMessage.warning(t('roomType.labelRequired'))
    return
  }
  try {
    const payload = {
      label: form.label.trim(),
      tone: form.tone,
      hint: form.hint.trim(),
      sortOrder: form.sortOrder,
      active: form.active,
    }
    if (editing.value) {
      await updateRoomTypeApi(editing.value.id, payload)
      ElMessage.success(t('roomType.updated'))
    } else {
      await createRoomTypeApi(payload)
      ElMessage.success(t('roomType.created'))
    }
    formVisible.value = false
    await loadList()
    resetPage()
  } catch {
    /* interceptor */
  }
}

async function onDelete(row: RoomTypeOption) {
  try {
    await ElMessageBox.confirm(t('roomType.deleteConfirm', { label: row.label }), t('common.deleteTitle'), {
      type: 'warning',
    })
    await deleteRoomTypeApi(row.id)
    ElMessage.success(t('roomType.deleted'))
    await loadList()
  } catch {
    /* cancel */
  }
}

async function toggleActive(row: RoomTypeOption) {
  try {
    await updateRoomTypeApi(row.id, { active: !row.active })
    await loadList()
  } catch {
    /* interceptor */
  }
}
</script>

<template>
  <div class="admin-page">
    <div class="admin-page-head">
      <RefreshListButton :loading="loading" @refresh="loadList" />
      <h2>{{ t('menu.roomTypes') }}</h2>
      <div class="head-actions">
        <ClearTableFiltersButton :count="activeConditionCount" @clear="clearAll" />
        <el-button v-if="perms.create" v-admin-glow="perms.codes.create" type="primary" :icon="Plus" class="lb-btn-primary" @click="openCreate">
          {{ t('roomType.create') }}
        </el-button>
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
          :key="`${tableLayoutKey}-${listActionColWidth}-${showActionCol}`"
          :data="paged"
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
          <el-table-column type="index" :index="rowIndex" label="#" width="52" fixed="left" align="center" header-align="center" />
          <el-table-column
            :min-width="colW(t('roomType.fields.label'), { interactive: true, contentMin: 140 })"
          >
            <template #header>
              <TableColumnHeader
                :label="t('roomType.fields.label')"
                filterable
                sortable
                :options="labelFilterOptions"
                :model-value="filters.label || []"
                :sort-order="sortOrderOf('label')"
                @update:model-value="(v) => setFilter('label', v)"
                @update:sort-order="(v) => setSort('label', v)"
              />
            </template>
            <template #default="{ row }">
              <RoomTypeBadge :value="row.label" :tone="row.tone" />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('roomType.fields.tone'), { interactive: true, contentMin: 152 })"
          >
            <template #header>
              <TableColumnHeader
                :label="t('roomType.fields.tone')"
                filterable
                sortable
                :options="toneFilterOptions"
                :model-value="filters.tone || []"
                :sort-order="sortOrderOf('tone')"
                @update:model-value="(v) => setFilter('tone', v)"
                @update:sort-order="(v) => setSort('tone', v)"
              />
            </template>
            <template #default="{ row }">{{ t(`roomType.tones.${row.tone}`, row.tone) }}</template>
          </el-table-column>
          <el-table-column
            prop="hint"
            :label="t('roomType.fields.hint')"
            :min-width="colW(t('roomType.fields.hint'), { contentMin: 160 })"
          />
          <el-table-column
            prop="sortOrder"
            :min-width="colW(t('roomType.fields.sortOrder'), { interactive: true, contentMin: 120 })"
          >
            <template #header>
              <TableColumnHeader
                :label="t('roomType.fields.sortOrder')"
                filterable
                sortable
                :options="sortOrderFilterOptions"
                :model-value="filters.sortOrder || []"
                :sort-order="sortOrderOf('sortOrder')"
                @update:model-value="(v) => setFilter('sortOrder', v)"
                @update:sort-order="(v) => setSort('sortOrder', v)"
              />
            </template>
          </el-table-column>
          <el-table-column
            :min-width="colW(t('roomType.fields.active'), { interactive: true, contentMin: 128 })"
            align="center"
            header-align="center"
            class-name="col-switch"
            label-class-name="col-switch"
          >
            <template #header>
              <TableColumnHeader
                :label="t('roomType.fields.active')"
                filterable
                :options="activeFilterOptions"
                :model-value="filters.active || []"
                @update:model-value="(v) => setFilter('active', v)"
              />
            </template>
            <template #default="{ row }">
              <el-switch :model-value="row.active" @change="() => toggleActive(row)" />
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
            prop="createdAt"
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
          </el-table-column>
          <el-table-column
            :min-width="auditUserColWidth"
            show-overflow-tooltip
          >
            <template #header>
              <TableColumnHeader
                :label="t('common.updatedBy')"
                filterable
                sortable
                :options="updatedByFilterOptions"
                :model-value="filters.updatedBy || []"
                :sort-order="sortOrderOf('updatedBy')"
                @update:model-value="(v) => setFilter('updatedBy', v)"
                @update:sort-order="(v) => setSort('updatedBy', v)"
              />
            </template>
            <template #default="{ row }">{{ row.updatedBy || '—' }}</template>
          </el-table-column>
          <el-table-column
            prop="updatedAt"
            :width="datetimeColWidth"
            class-name="col-datetime"
            label-class-name="col-datetime"
          >
            <template #header>
              <TableColumnHeader
                :label="t('common.updatedAt')"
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
          </el-table-column>
          <el-table-column
            v-if="showActionCol"
            :label="t('common.actions')"
            :width="listActionColWidth"
            fixed="right"
            class-name="col-actions"
            label-class-name="col-actions"
          >
            <template #default="{ row }">
              <div class="action-pills">
                <button v-if="perms.update" v-admin-glow="perms.codes.update" type="button" class="action-pill action-pill--edit" @click="openEdit(row)">
                  {{ t('common.edit') }}
                </button>
                <button v-if="perms.delete" v-admin-glow="perms.codes.delete" type="button" class="action-pill action-pill--danger" @click="onDelete(row)">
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
          <template v-if="perms.batchDelete" #batch>
            <button
              v-admin-glow="perms.codes.batchDelete"
              type="button"
              class="lb-pager__batch-btn"
              :disabled="batchDeleting || selectAllLoading"
              @click="onBatchDelete"
            >
              {{ t('common.batchDelete') }}
            </button>
          </template>
        </TablePagination>
      </div>
    </div>

    <el-dialog
      v-model="formVisible"
      :title="editing ? t('roomType.edit') : t('roomType.create')"
      :width="dialogWidth"
      class="lb-dialog"
      destroy-on-close
    >
      <el-form label-position="top">
        <el-form-item :label="t('roomType.fields.label')" required>
          <el-input v-model="form.label" />
        </el-form-item>
        <el-form-item :label="t('roomType.fields.tone')">
          <el-select
            v-model="form.tone"
            clearable
            value-on-clear=""
            fit-input-width
            :teleported="false"
            style="width: 100%"
            popper-class="room-type-tone-select-popper"
          >
            <el-option
              v-for="tone in ROOM_TYPE_TONE_OPTIONS"
              :key="tone"
              :label="t(`roomType.tones.${tone}`)"
              :value="tone"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('roomType.fields.hint')">
          <el-input v-model="form.hint" :placeholder="t('roomType.hintPlaceholder')" />
        </el-form-item>
        <el-form-item :label="t('roomType.fields.preview')">
          <RoomTypeBadge :value="form.label || t('roomType.previewSample')" :tone="form.tone" />
        </el-form-item>
        <el-form-item :label="t('roomType.fields.sortOrder')">
          <el-input-number v-model="form.sortOrder" :min="0" controls-position="right" style="width: 100%" />
        </el-form-item>
        <el-form-item :label="t('roomType.fields.active')">
          <el-switch v-model="form.active" />
        </el-form-item>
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
          <el-button type="primary" class="lb-btn-primary" @click="saveForm">{{ t('common.save') }}</el-button>
        </div>
      </template>
    </el-dialog>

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
  </div>
</template>

<style scoped>
.admin-page-hint {
  margin: -4px 0 8px;
  color: var(--lb-muted, #666);
  font-size: 0.9rem;
  flex-shrink: 0;
}

/* 弹窗内下拉：宽度贴齐输入框，避免 teleported 后算宽溢出 */
:deep(.room-type-tone-select-popper.el-popper),
:deep(.room-type-tone-select-popper.el-select__popper) {
  width: 100% !important;
  min-width: 100% !important;
  max-width: 100% !important;
  box-sizing: border-box;
}
</style>
