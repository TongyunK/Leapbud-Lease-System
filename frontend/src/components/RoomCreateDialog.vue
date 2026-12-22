<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import { fetchBuildings } from '@/api/buildings'
import { createRoomApi, uploadRoomImagesApi } from '@/api/rooms'
import type { RoomWritePayload } from '@/api/rooms'
import { fetchRoomConfigs, matchSizeOption } from '@/api/room-configs'
import { fetchRoomTypes } from '@/api/room-types'
import type { BuildingRecord } from '@/types/building'
import type { RoomLeaseCapability, RoomRecord, RoomStatus } from '@/types/room'
import type { RoomConfigOption } from '@/types/room-config'
import type { RoomTypeOption } from '@/types/room-type'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useUserStore } from '@/stores/user'
import { useBuildingScopeStore } from '@/stores/buildingScope'
import SelectWithViewAction from '@/components/SelectWithViewAction.vue'
import RoomTypeBadge from '@/components/RoomTypeBadge.vue'

const visible = defineModel<boolean>({ default: false })

const props = defineProps<{
  zIndex?: number
  defaultBuildingId?: string
  /** 短租发票快捷新增：默认开启允许短租，否则新建房间无法入选下拉 */
  defaultAllowShortTerm?: boolean
}>()

const emit = defineEmits<{
  saved: [room: RoomRecord]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const userStore = useUserStore()
const buildingScope = useBuildingScopeStore()

const dialogWidth = computed(() => (isMobile.value ? '94%' : '860px'))
const fieldPopperStyle = computed(() =>
  props.zIndex != null ? { zIndex: (props.zIndex || 2000) + 20 } : undefined,
)

const saving = ref(false)
const buildings = ref<BuildingRecord[]>([])
const sizeOptions = ref<RoomConfigOption[]>([])
const windowOptions = ref<RoomConfigOption[]>([])
const acOptions = ref<RoomConfigOption[]>([])
const roomTypeOptions = ref<RoomTypeOption[]>([])

const formPendingImages = ref<Array<{ key: string; file: File; previewUrl: string }>>([])
const formImagesExpanded = ref(false)
const imageFileInput = ref<HTMLInputElement | null>(null)
const formImageCollapseAt = 6

const form = reactive({
  roomCode: '',
  name: '',
  roomType: '',
  buildingId: '',
  status: 'idle' as RoomStatus,
  serialNo: '',
  monthlyRent: 0,
  dailyRent: 0,
  hourlyRent: 0,
  sizeSqft: 0,
  description: '',
  remark: '',
  windowConfig: '',
  acConfig: '',
  subleaseMark: '',
  leaseCapability: 'flexible' as RoomLeaseCapability,
  splitCount: 2,
  allowShortTerm: false,
})

const previewSplitLabels = computed(() => {
  const n = Math.min(26, Math.max(2, Math.floor(Number(form.splitCount) || 2)))
  return Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i))
})

const formNeedsSplitParts = computed(
  () => form.leaseCapability === 'flexible' || form.leaseCapability === 'part_only',
)

const matchedSizeOption = computed(() => {
  const n = Number(form.sizeSqft)
  if (!Number.isFinite(n) || n <= 0) return undefined
  return matchSizeOption(sizeOptions.value, n)
})

const formBuildingOptions = computed(() => {
  const currentId = form.buildingId
  const allowed = buildingScope.options
  const list = allowed.filter((b) => b.active || b.id === currentId)
  if (currentId && !list.some((b) => b.id === currentId)) {
    const orphan = buildings.value.find((b) => b.id === currentId)
    if (orphan) return [orphan, ...list]
  }
  return list
})

const showRoomBuildingField = computed(() => {
  if (buildingScope.locked || formBuildingOptions.value.length <= 1) return false
  // 顶栏已锁定某大厦：与列表新增一致，隐藏归属字段
  if (buildingScope.selectedId) return false
  return true
})

const formPreviewList = computed(() => formPendingImages.value.map((p) => p.previewUrl))

const formTotalImageCount = computed(() => formPendingImages.value.length)

const formVisiblePending = computed(() => {
  if (formImagesExpanded.value || formTotalImageCount.value <= formImageCollapseAt) {
    return formPendingImages.value
  }
  return formPendingImages.value.slice(0, formImageCollapseAt)
})

const formHiddenImageCount = computed(() =>
  Math.max(0, formTotalImageCount.value - formImageCollapseAt),
)

function resetFormImages() {
  for (const p of formPendingImages.value) URL.revokeObjectURL(p.previewUrl)
  formPendingImages.value = []
  formImagesExpanded.value = false
}

function resetForm() {
  resetFormImages()
  const buildingId = resolveDefaultBuildingId()
  Object.assign(form, {
    roomCode: '',
    name: '',
    roomType: '',
    buildingId,
    status: 'idle',
    serialNo: '',
    monthlyRent: 0,
    dailyRent: 0,
    hourlyRent: 0,
    sizeSqft: 0,
    description: '',
    remark: '',
    windowConfig: '',
    acConfig: '',
    subleaseMark: '',
    leaseCapability: 'flexible',
    splitCount: 2,
    allowShortTerm: props.defaultAllowShortTerm === true,
  })
}

function resolveDefaultBuildingId(): string {
  const fromProp = props.defaultBuildingId?.trim()
  if (fromProp && buildings.value.some((b) => b.id === fromProp && b.active)) return fromProp
  const selectedBuildingId = buildingScope.selectedId
  if (
    selectedBuildingId &&
    buildings.value.some((b) => b.id === selectedBuildingId && b.active)
  ) {
    return selectedBuildingId
  }
  const sole = buildingScope.options.filter((b) => b.active)
  if (sole.length === 1) return sole[0].id
  return ''
}

async function loadOptions() {
  const [buildingsRes, configsRes, typesRes] = await Promise.all([
    fetchBuildings(),
    fetchRoomConfigs({ activeOnly: true }),
    fetchRoomTypes({ activeOnly: true }),
  ])
  buildings.value = buildingsRes.data.items
  const configs = configsRes.data
  sizeOptions.value = configs.filter((c) => c.type === 'size')
  windowOptions.value = configs.filter((c) => c.type === 'window')
  acOptions.value = configs.filter((c) => c.type === 'ac')
  roomTypeOptions.value = typesRes.data
}

function onPickRoomImages(ev: Event) {
  const input = ev.target as HTMLInputElement
  const files = Array.from(input.files || []).filter((f) => f.type.startsWith('image/'))
  input.value = ''
  for (const file of files) {
    formPendingImages.value.push({
      key: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    })
  }
}

function removePendingImage(key: string) {
  const idx = formPendingImages.value.findIndex((p) => p.key === key)
  if (idx < 0) return
  URL.revokeObjectURL(formPendingImages.value[idx].previewUrl)
  formPendingImages.value.splice(idx, 1)
}

function formPreviewIndex(url?: string) {
  if (!url) return 0
  const idx = formPreviewList.value.indexOf(url)
  return idx >= 0 ? idx : 0
}

function acOptionLabel(opt: RoomConfigOption) {
  const extra = [opt.brand, opt.model].filter(Boolean).join(' ')
  return extra ? `${opt.label}（${extra}）` : opt.label
}

async function alertValidation(msg: string) {
  try {
    await ElMessageBox.alert(msg, t('room.create'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
  } catch {
    /* dismiss */
  }
}

async function saveForm() {
  if (saving.value) return
  if (!form.roomCode.trim()) {
    await alertValidation(`${t('room.fields.roomCode')}`)
    return
  }
  if (!form.name.trim()) {
    await alertValidation(`${t('room.fields.name')}`)
    return
  }
  if (!form.roomType.trim()) {
    await alertValidation(t('room.roomTypeRequired'))
    return
  }
  if (!form.buildingId) {
    await alertValidation(t('room.buildingRequired'))
    return
  }
  const allowedBuildingIds = new Set(buildingScope.options.map((b) => b.id))
  if (!userStore.isAdmin && !allowedBuildingIds.has(form.buildingId)) {
    await alertValidation(t('room.buildingNoPermission'))
    return
  }
  if (!(Number(form.monthlyRent) > 0)) {
    await alertValidation(t('room.monthlyRentRequired'))
    return
  }
  if (!(Number(form.sizeSqft) > 0)) {
    await alertValidation(t('room.sizeSqftRequired'))
    return
  }

  const payload: RoomWritePayload = {
    roomCode: form.roomCode.trim(),
    name: form.name.trim(),
    roomType: form.roomType,
    buildingId: form.buildingId,
    status: form.status,
    serialNo: form.serialNo,
    monthlyRent: form.monthlyRent,
    dailyRent: form.dailyRent,
    hourlyRent: form.hourlyRent,
    sizeSqft: form.sizeSqft,
    description: form.description,
    remark: form.remark,
    windowConfig: form.windowConfig,
    acConfig: form.acConfig,
    subleaseMark: form.subleaseMark,
    leaseCapability: form.leaseCapability,
    splitCount: formNeedsSplitParts.value ? form.splitCount : undefined,
    splitLabels: formNeedsSplitParts.value ? previewSplitLabels.value : [],
    allowShortTerm: form.allowShortTerm === true,
  }

  saving.value = true
  try {
    const { data: created } = await createRoomApi(payload)
    const pendingFiles = formPendingImages.value.map((p) => p.file)
    if (pendingFiles.length) {
      await uploadRoomImagesApi(created.id, pendingFiles)
    }
    emit('saved', created)
    visible.value = false
    resetFormImages()
  } catch {
    /* interceptor */
  } finally {
    saving.value = false
  }
}

watch(visible, (open) => {
  if (!open) {
    resetFormImages()
    return
  }
  resetForm()
  void loadOptions().then(() => {
    if (!visible.value) return
    const bid = resolveDefaultBuildingId()
    if (bid) form.buildingId = bid
  })
})
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="t('room.create')"
    :width="dialogWidth"
    :fullscreen="isMobile"
    :z-index="zIndex"
    destroy-on-close
    align-center
    append-to-body
    class="lb-dialog"
  >
    <el-form label-position="top">
      <div class="form-grid form-grid--3">
        <div class="form-section">
          <h3>{{ t('room.sections.basic') }}</h3>
        </div>
        <el-form-item :label="t('room.fields.roomCode')" required>
          <el-input v-model="form.roomCode" />
        </el-form-item>
        <el-form-item :label="t('room.fields.name')" required>
          <el-input v-model="form.name" />
        </el-form-item>
        <el-form-item :label="t('room.fields.roomType')" required>
          <el-select
            v-model="form.roomType"
            clearable
            value-on-clear=""
            fit-input-width
            style="width: 100%"
            :placeholder="t('common.pleaseSelect')"
            :popper-style="fieldPopperStyle"
          >
            <el-option
              v-for="opt in roomTypeOptions"
              :key="opt.id"
              :label="opt.label"
              :value="opt.label"
            >
              <RoomTypeBadge :value="opt.label" :tone="opt.tone" />
            </el-option>
          </el-select>
        </el-form-item>
        <el-form-item
          v-if="showRoomBuildingField"
          :label="t('room.fields.building')"
          required
        >
          <SelectWithViewAction
            clearable
            :disabled="!form.buildingId"
            @view="() => {}"
          >
            <el-select
              v-model="form.buildingId"
              clearable
              value-on-clear=""
              filterable
              fit-input-width
              style="width: 100%"
              popper-class="room-building-select-popper"
              :placeholder="t('common.pleaseSelect')"
              :popper-style="fieldPopperStyle"
            >
              <el-option
                v-for="b in formBuildingOptions"
                :key="b.id"
                :label="b.name"
                :value="b.id"
                :title="b.name"
                :disabled="!b.active && b.id !== form.buildingId"
              >
                <span class="select-option-ellipsis" :title="b.name">{{ b.name }}</span>
              </el-option>
            </el-select>
          </SelectWithViewAction>
        </el-form-item>
        <el-form-item :label="t('room.fields.allowShortTerm')">
          <el-switch v-model="form.allowShortTerm" />
        </el-form-item>

        <div
          class="room-lease-panel span-3"
          :class="{
            'room-lease-panel--whole': form.leaseCapability === 'whole_only',
          }"
        >
          <div class="room-lease-panel__grid">
            <el-form-item :label="t('room.fields.leaseCapability')" class="room-lease-panel__cap">
              <el-radio-group v-model="form.leaseCapability" class="lb-yesno-seg room-lease-seg">
                <el-radio-button value="flexible">
                  {{ t('room.leaseCapability.flexibleShort') }}
                </el-radio-button>
                <el-radio-button value="whole_only">
                  {{ t('room.leaseCapability.wholeOnlyShort') }}
                </el-radio-button>
                <el-radio-button value="part_only">
                  {{ t('room.leaseCapability.partOnlyShort') }}
                </el-radio-button>
              </el-radio-group>
            </el-form-item>
            <el-form-item
              v-if="formNeedsSplitParts"
              :label="t('room.fields.splitCount')"
              class="room-lease-panel__count"
            >
              <el-input-number
                v-model="form.splitCount"
                :min="2"
                :max="12"
                controls-position="right"
                style="width: 100%"
              />
            </el-form-item>
            <el-form-item
              v-if="formNeedsSplitParts"
              :label="t('room.fields.splitLabels')"
              class="room-lease-panel__labels"
            >
              <div class="split-label-chips" :title="previewSplitLabels.join(' / ')">
                <span v-for="lab in previewSplitLabels" :key="lab" class="split-label-chip">{{
                  lab
                }}</span>
              </div>
            </el-form-item>
          </div>
        </div>

        <div class="form-section">
          <h3>{{ t('room.sections.pricing') }}</h3>
        </div>
        <el-form-item :label="t('room.fields.monthlyRent')" required>
          <el-input-number
            v-model="form.monthlyRent"
            :min="0"
            :precision="2"
            :step="10"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item :label="t('room.fields.dailyRent')">
          <el-input-number
            v-model="form.dailyRent"
            :min="0"
            :precision="2"
            :step="10"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item :label="t('room.fields.hourlyRent')">
          <el-input-number
            v-model="form.hourlyRent"
            :min="0"
            :precision="2"
            :step="10"
            style="width: 100%"
          />
        </el-form-item>

        <div class="form-section">
          <h3>{{ t('room.sections.config') }}</h3>
        </div>
        <el-form-item :label="t('room.fields.sizeSqft')" required>
          <el-input-number
            v-model="form.sizeSqft"
            :min="0"
            :precision="2"
            :step="10"
            style="width: 100%"
          />
          <p v-if="matchedSizeOption" class="form-section-hint room-size-match-hint">
            {{ t('room.sizeRangeMatched', { label: matchedSizeOption.label }) }}
          </p>
          <p v-else-if="form.sizeSqft > 0" class="form-section-hint room-size-match-hint">
            {{ t('room.sizeRangeUnmatched') }}
          </p>
        </el-form-item>
        <el-form-item :label="t('room.fields.windowConfig')">
          <el-select
            v-model="form.windowConfig"
            fit-input-width
            clearable
            value-on-clear=""
            filterable
            style="width: 100%"
            :popper-style="fieldPopperStyle"
          >
            <el-option v-for="o in windowOptions" :key="o.id" :label="o.label" :value="o.label" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('room.fields.acConfig')">
          <el-select
            v-model="form.acConfig"
            fit-input-width
            clearable
            value-on-clear=""
            filterable
            style="width: 100%"
            :popper-style="fieldPopperStyle"
          >
            <el-option
              v-for="o in acOptions"
              :key="o.id"
              :label="acOptionLabel(o)"
              :value="o.label"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('room.fields.description')" class="span-3">
          <el-input v-model="form.description" type="textarea" :rows="2" />
        </el-form-item>
        <el-form-item :label="t('room.fields.remark')" class="span-3">
          <el-input v-model="form.remark" type="textarea" :rows="2" />
        </el-form-item>

        <div class="form-section">
          <h3>{{ t('room.sections.media') }}</h3>
        </div>
        <div class="span-3 room-image-editor">
          <div class="room-image-grid">
            <div v-for="p in formVisiblePending" :key="p.key" class="room-image-tile">
              <el-image
                class="room-image-tile__img"
                :src="p.previewUrl"
                :alt="p.file.name"
                fit="cover"
                :preview-src-list="formPreviewList"
                :initial-index="formPreviewIndex(p.previewUrl)"
                preview-teleported
                hide-on-click-modal
              />
              <button
                type="button"
                class="room-image-tile__remove"
                :aria-label="t('common.delete')"
                @click.stop="removePendingImage(p.key)"
              >
                ×
              </button>
            </div>
            <button type="button" class="room-image-add" @click="imageFileInput?.click()">
              <span>+</span>
              <em>{{ t('room.addImages') }}</em>
            </button>
            <input
              ref="imageFileInput"
              type="file"
              class="room-io-file"
              accept="image/*"
              multiple
              @change="onPickRoomImages"
            />
          </div>
          <button
            v-if="formHiddenImageCount > 0"
            type="button"
            class="room-image-fold"
            @click="formImagesExpanded = !formImagesExpanded"
          >
            {{
              formImagesExpanded
                ? t('room.imagesCollapse')
                : t('room.imagesExpand', { n: formHiddenImageCount })
            }}
          </button>
        </div>
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" @click="saveForm">{{ t('common.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.room-io-file {
  display: none;
}

.room-size-match-hint {
  margin: 6px 0 0;
}

.room-lease-panel {
  grid-column: 1 / -1;
  margin: 2px 0 4px;
  padding: 12px 14px 10px;
  border-radius: 12px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f7f7f7) 0%,
    color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #fff) 100%
  );
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.7);
}

.room-lease-panel__grid {
  display: grid;
  grid-template-columns: minmax(280px, 1.5fr) minmax(112px, 0.7fr) minmax(140px, 1fr);
  gap: 4px 16px;
  align-items: start;
}

.room-lease-panel--whole .room-lease-panel__grid {
  grid-template-columns: 1fr;
}

.room-lease-panel__cap {
  min-width: 0;
}

.room-lease-panel :deep(.el-form-item) {
  margin-bottom: 0;
}

.room-lease-seg.lb-yesno-seg {
  width: 100%;
  display: flex;
}

.room-lease-seg :deep(.el-radio-button) {
  flex: 1;
}

.room-lease-seg :deep(.el-radio-button__inner) {
  width: 100%;
  min-width: 0;
  padding: 0 10px;
  font-size: 0.84rem;
}

.split-label-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 8px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid var(--lb-border, #e6e6e6);
}

.split-label-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 0.82rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--lb-brand, #0f4a32);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #fff);
}

@media (max-width: 720px) {
  .room-lease-panel__grid,
  .room-lease-panel--whole .room-lease-panel__grid {
    grid-template-columns: 1fr;
  }
}

.room-image-editor {
  margin-bottom: 8px;
}

.room-image-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 10px;
}

.room-image-tile {
  position: relative;
}

.room-image-tile__img {
  width: 100%;
  aspect-ratio: 4 / 3;
  border-radius: 10px;
  border: 1px solid var(--lb-border);
  display: block;
  overflow: hidden;
  cursor: zoom-in;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f5f5f5);
}

.room-image-tile__img :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.room-image-tile__remove {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 1;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.room-image-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 90px;
  border: 1px dashed var(--lb-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  color: var(--lb-muted);
  cursor: pointer;
}

.room-image-add span {
  font-size: 1.4rem;
  line-height: 1;
  color: var(--lb-brand);
}

.room-image-add em {
  font-style: normal;
  font-size: 0.75rem;
}

.room-image-fold {
  margin-top: 10px;
  padding: 0;
  border: none;
  background: none;
  color: var(--lb-brand);
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
}

.room-image-fold:hover {
  text-decoration: underline;
}
</style>