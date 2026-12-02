<script setup lang="ts">
/**
 * 大廈通知配置彈窗：列印模板 + WhatsApp 發送（僅超級管理員從大廈列表打開）。
 */
import { updateBuildingNotifyConfigApi } from '@/api/buildings'
import type { BuildingNotifyConfigPayload } from '@/api/buildings'
import {
  fetchDocumentTemplates,
  previewDocumentTemplateApi,
} from '@/api/document-templates'
import { fetchWhatsappBusinessNumbers } from '@/api/whatsapp-business-numbers'
import { fetchWhatsappTemplateCategories } from '@/api/whatsapp-template-categories'
import { fetchWhatsappTemplates } from '@/api/whatsapp-templates'
import type { DocumentTemplateRecord, DocumentTemplateType } from '@/types/document-template'
import type { BuildingRecord } from '@/types/building'
import type { WhatsappBusinessNumber, WhatsappTemplate, WhatsappTemplateCategory } from '@/types/whatsapp'
import { formatWhatsappPhoneDisplay } from '@/utils/whatsappPhone'
import { attachmentPublicUrl } from '@/utils/attachmentUrl'
import { useIsMobile } from '@/composables/useMediaQuery'
import AttachmentImageViewer from '@/components/AttachmentImageViewer.vue'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { QuestionFilled } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'

const props = defineProps<{
  modelValue: boolean
  building: BuildingRecord | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const { t } = useI18n()
const isMobile = useIsMobile()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const saving = ref(false)
const dialogWidth = computed(() => (isMobile.value ? '94%' : '760px'))
const dialogTitle = computed(() => {
  const base = t('buildingNotifyConfig.edit')
  const name = props.building?.name?.trim()
  return name ? `${base} · ${name}` : base
})

const form = reactive({
  whatsappBusinessNumberId: '' as string,
  whatsappCategoryTemplateById: {} as Record<string, string>,
  whatsappAutoSendEnabled: false,
  agreementTemplateId: '' as string,
  invoiceTemplateId: '' as string,
  receiptTemplateId: '' as string,
})

const TEMPLATE_SLOTS: {
  type: DocumentTemplateType
  label: string
  formKey: 'agreementTemplateId' | 'invoiceTemplateId' | 'receiptTemplateId'
}[] = [
  { type: 'agreement', label: 'building.fields.agreementTemplate', formKey: 'agreementTemplateId' },
  { type: 'invoice', label: 'building.fields.invoiceTemplate', formKey: 'invoiceTemplateId' },
  { type: 'receipt', label: 'building.fields.receiptTemplate', formKey: 'receiptTemplateId' },
]

const templateOptions = ref<DocumentTemplateRecord[]>([])
const whatsappNumberOptions = ref<WhatsappBusinessNumber[]>([])
const waCategories = ref<WhatsappTemplateCategory[]>([])
const waTemplates = ref<WhatsappTemplate[]>([])

const waDiagramViewerVisible = ref(false)
const waDiagramViewerUrl = ref('')
const waDiagramViewerTitle = ref('')

async function loadTemplateOptions() {
  try {
    const res = await fetchDocumentTemplates({ enabledOnly: true })
    templateOptions.value = res.data
  } catch {
    templateOptions.value = []
  }
}

async function loadWhatsappOptions() {
  try {
    const { data } = await fetchWhatsappBusinessNumbers({ activeOnly: true })
    whatsappNumberOptions.value = data
  } catch {
    /* interceptor / silent */
  }
}

async function ensureWaTemplateOptions() {
  if (waCategories.value.length && waTemplates.value.length) return
  const [cats, tpls] = await Promise.all([
    fetchWhatsappTemplateCategories({ activeOnly: true }),
    fetchWhatsappTemplates({ activeOnly: false }),
  ])
  waCategories.value = Array.isArray(cats.data) ? cats.data : []
  waTemplates.value = Array.isArray(tpls.data) ? tpls.data : []
}

function printTemplateOptionLabel(opt: { name: string; fileName: string }) {
  return `${opt.name}（${opt.fileName}）`
}

function waTemplateOptionLabel(opt: { name: string; code: string; languageCode?: string }) {
  const lang = String(opt.languageCode || '').trim()
  const base =
    opt.code && opt.code !== opt.name ? `${opt.name}（${opt.code}）` : opt.name
  return lang ? `${base} · ${lang}` : base
}

function waNumberOptionLabel(opt: { label: string; phoneNumber: string }) {
  return `${opt.label}（${formatWhatsappPhoneDisplay(opt.phoneNumber)}）`
}

function templatesOf(type: DocumentTemplateType) {
  return templateOptions.value.filter((row) => row.type === type)
}

function selectedTemplateId(type: DocumentTemplateType) {
  const slot = TEMPLATE_SLOTS.find((s) => s.type === type)
  return slot ? form[slot.formKey] : ''
}

async function onPreviewSelectedTemplate(type: DocumentTemplateType) {
  const id = selectedTemplateId(type)
  if (!id) {
    await ElMessageBox.alert(t('building.templatePreviewUnavailable'), t('common.tip'), {
      type: 'info',
    })
    return
  }
  try {
    await previewDocumentTemplateApi(id)
  } catch (e) {
    const msg =
      e instanceof Error && e.message ? e.message : t('building.templatePreviewFailed')
    await ElMessageBox.alert(msg, t('common.tip'), { type: 'error' })
  }
}

function findWaTemplateById(templateId: string) {
  const id = String(templateId || '').trim()
  if (!id) return null
  return waTemplates.value.find((row) => row.id === id) || null
}

function waTemplateDiagramUrl(templateId: string) {
  const tpl = findWaTemplateById(templateId)
  if (!tpl) return ''
  return tpl.diagramUrl || attachmentPublicUrl(tpl.diagramKey) || ''
}

function canPreviewWaTemplate(categoryId: string) {
  const tid = form.whatsappCategoryTemplateById[categoryId]
  return Boolean(tid && waTemplateDiagramUrl(tid))
}

function openWaTemplateDiagram(categoryId: string) {
  const tid = form.whatsappCategoryTemplateById[categoryId]
  const tpl = findWaTemplateById(tid)
  const src = waTemplateDiagramUrl(tid)
  if (!tpl || !src || waDiagramViewerVisible.value) return
  waDiagramViewerUrl.value = src
  waDiagramViewerTitle.value = tpl.name || tpl.code || ''
  void nextTick(() => {
    window.setTimeout(() => {
      if (waDiagramViewerUrl.value) waDiagramViewerVisible.value = true
    }, 0)
  })
}

function closeWaTemplateDiagram() {
  waDiagramViewerVisible.value = false
  waDiagramViewerUrl.value = ''
  waDiagramViewerTitle.value = ''
}

function waTemplatesOfCategory(categoryId: string) {
  const id = String(categoryId || '').trim()
  if (!id) return [] as WhatsappTemplate[]
  const selectedId = form.whatsappCategoryTemplateById[id]
  const list = waTemplates.value.filter(
    (row) => row.categoryId === id && (row.active || row.id === selectedId),
  )
  if (selectedId && !list.some((row) => row.id === selectedId)) {
    const sticky = (props.building?.whatsappTemplates || []).find((row) => row.id === selectedId)
    if (sticky) {
      list.unshift({
        id: sticky.id,
        name: sticky.name,
        code: sticky.code,
        categoryId: sticky.categoryId,
        categoryCode: sticky.categoryCode,
        categoryLabel: sticky.categoryLabel,
        categoryBadgeTone: sticky.categoryBadgeTone || 'neutral',
        languageCode: 'zh_HK',
        sendMode: 'direct',
        paramRecipe: { body: [] },
        remark: '',
        diagramKey: '',
        diagramUrl: '',
        sortOrder: 0,
        active: sticky.active !== false,
        createdBy: '',
        createdAt: '',
        updatedBy: '',
        updatedAt: '',
      })
    }
  }
  return list
}

function resetWhatsappCategoryTemplateMap(bindings?: BuildingRecord['whatsappTemplates']) {
  const next: Record<string, string> = {}
  for (const cat of waCategories.value) {
    next[cat.id] = ''
  }
  for (const b of bindings || []) {
    if (b.categoryId) next[b.categoryId] = b.id
  }
  form.whatsappCategoryTemplateById = next
}

const whatsappNumberSelectOptions = computed(() => {
  const options = [...whatsappNumberOptions.value]
  const id = form.whatsappBusinessNumberId
  const building = props.building
  if (id && !options.some((n) => n.id === id) && building?.whatsappBusinessNumberId === id) {
    options.unshift({
      id,
      label: building.whatsappBusinessNumberLabel || building.whatsappBusinessPhoneNumber || id,
      phoneNumber: building.whatsappBusinessPhoneNumber || '',
      sortOrder: 0,
      active: false,
      createdBy: '',
      createdAt: '',
      updatedBy: '',
      updatedAt: '',
    })
  }
  return options
})

async function hydrateFromBuilding(row: BuildingRecord) {
  void loadTemplateOptions()
  void loadWhatsappOptions()
  await ensureWaTemplateOptions()
  Object.assign(form, {
    whatsappBusinessNumberId: row.whatsappBusinessNumberId || '',
    whatsappAutoSendEnabled: !!row.whatsappAutoSendEnabled,
    agreementTemplateId: row.agreementTemplateId || '',
    invoiceTemplateId: row.invoiceTemplateId || '',
    receiptTemplateId: row.receiptTemplateId || '',
  })
  resetWhatsappCategoryTemplateMap(row.whatsappTemplates)
}

watch(
  () => [props.modelValue, props.building?.id] as const,
  ([open, id]) => {
    if (open && id && props.building) {
      void hydrateFromBuilding(props.building)
    }
  },
)

async function saveForm() {
  if (!props.building || saving.value) return
  saving.value = true
  try {
    const payload: BuildingNotifyConfigPayload = {
      agreementTemplateId: form.agreementTemplateId || null,
      invoiceTemplateId: form.invoiceTemplateId || null,
      receiptTemplateId: form.receiptTemplateId || null,
      whatsappBusinessNumberId: form.whatsappBusinessNumberId || null,
      whatsappAutoSendEnabled: !!form.whatsappAutoSendEnabled,
      whatsappCategoryTemplates: waCategories.value.map((cat) => ({
        categoryId: cat.id,
        templateId: form.whatsappCategoryTemplateById[cat.id] || null,
      })),
    }
    await updateBuildingNotifyConfigApi(props.building.id, payload)
    visible.value = false
    emit('saved')
    await ElMessageBox.alert(t('buildingNotifyConfig.saved'), t('common.tip'), {
      type: 'success',
    })
  } catch {
    /* interceptor */
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="dialogTitle"
    :width="dialogWidth"
    :fullscreen="isMobile"
    destroy-on-close
    class="lb-dialog"
  >
    <el-form label-position="top" class="building-notify-form" :disabled="saving">
      <div class="form-grid">
        <div class="form-section">
          <h3 class="form-section-title-with-tip">
            {{ t('building.sections.templates') }}
            <el-tooltip :content="t('building.templateBindHint')" placement="top">
              <el-icon class="form-label-tip" :size="14"><QuestionFilled /></el-icon>
            </el-tooltip>
          </h3>
        </div>
        <el-form-item
          v-for="slot in TEMPLATE_SLOTS"
          :key="slot.type"
          :label="t(slot.label)"
          class="span-2"
        >
          <div class="template-bind-row">
            <el-select
              v-model="form[slot.formKey]"
              clearable
              value-on-clear=""
              filterable
              fit-input-width
              class="template-bind-select"
              style="width: 100%"
              popper-class="building-notify-form-select-popper"
              :placeholder="t('building.chooseTemplate')"
            >
              <el-option
                v-for="opt in templatesOf(slot.type)"
                :key="opt.id"
                :label="printTemplateOptionLabel(opt)"
                :value="opt.id"
                :title="printTemplateOptionLabel(opt)"
              >
                <span class="select-option-ellipsis" :title="printTemplateOptionLabel(opt)">
                  {{ printTemplateOptionLabel(opt) }}
                </span>
              </el-option>
            </el-select>
            <el-button
              :disabled="!form[slot.formKey]"
              @click="onPreviewSelectedTemplate(slot.type)"
            >
              {{ t('building.templatePreviewHint') }}
            </el-button>
          </div>
        </el-form-item>

          <div class="form-section">
            <h3>{{ t('building.whatsappNotifySection') }}</h3>
          </div>

          <div class="wa-building-master span-2">
            <div class="wa-building-master__copy">
              <span class="wa-building-master__label">{{
                t('building.fields.whatsappAutoSendEnabled')
              }}</span>
            </div>
            <el-switch v-model="form.whatsappAutoSendEnabled" />
          </div>

          <div class="form-section">
            <h3 class="form-section-title-with-tip">
              {{ t('building.sections.whatsapp') }}
              <el-tooltip :content="t('building.whatsappTemplateBindHint')" placement="top">
                <el-icon class="form-label-tip" :size="14"><QuestionFilled /></el-icon>
              </el-tooltip>
            </h3>
          </div>
          <el-form-item :label="t('building.fields.whatsappBusinessNumber')" class="span-2">
            <el-select
              v-model="form.whatsappBusinessNumberId"
              clearable
              value-on-clear=""
              filterable
              fit-input-width
              class="building-wa-number-select"
              style="width: 100%"
              popper-class="building-notify-form-select-popper"
              :placeholder="t('common.pleaseSelect')"
            >
              <el-option
                v-for="opt in whatsappNumberSelectOptions"
                :key="opt.id"
                :label="waNumberOptionLabel(opt)"
                :value="opt.id"
                :title="waNumberOptionLabel(opt)"
              >
                <span class="select-option-ellipsis" :title="waNumberOptionLabel(opt)">
                  {{ waNumberOptionLabel(opt) }}
                </span>
              </el-option>
            </el-select>
          </el-form-item>

        <el-form-item
          v-for="cat in waCategories"
          :key="cat.id"
          :label="cat.label"
          class="span-2"
        >
          <div class="template-bind-row">
            <el-select
              v-model="form.whatsappCategoryTemplateById[cat.id]"
              clearable
              value-on-clear=""
              filterable
              fit-input-width
              class="template-bind-select"
              style="width: 100%"
              popper-class="building-notify-form-select-popper"
              :placeholder="t('building.chooseWhatsappTemplate')"
            >
              <el-option
                v-for="opt in waTemplatesOfCategory(cat.id)"
                :key="opt.id"
                :label="waTemplateOptionLabel(opt)"
                :value="opt.id"
                :title="waTemplateOptionLabel(opt)"
              >
                <span class="select-option-ellipsis" :title="waTemplateOptionLabel(opt)">
                  {{ waTemplateOptionLabel(opt) }}
                </span>
              </el-option>
            </el-select>
            <el-button
              :disabled="!canPreviewWaTemplate(cat.id)"
              @click="openWaTemplateDiagram(cat.id)"
            >
              {{ t('building.templatePreviewHint') }}
            </el-button>
          </div>
        </el-form-item>
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" @click="saveForm">
        {{ t('common.save') }}
      </el-button>
    </template>
  </el-dialog>

  <Teleport to="body">
    <AttachmentImageViewer
      v-if="waDiagramViewerVisible && waDiagramViewerUrl"
      :url-list="[waDiagramViewerUrl]"
      :title="waDiagramViewerTitle"
      @close="closeWaTemplateDiagram"
    />
  </Teleport>
</template>

<style scoped>
.building-notify-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.building-notify-form :deep(.el-form-item__label) {
  margin-bottom: 4px !important;
  line-height: 1.2;
}

.form-section-title-with-tip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.form-label-tip {
  color: var(--lb-muted, #666);
  cursor: help;
  vertical-align: middle;
  flex-shrink: 0;
}

.template-bind-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.template-bind-select {
  flex: 1;
  min-width: 0;
  width: 100%;
}

.template-bind-select :deep(.el-select__wrapper),
.building-wa-number-select :deep(.el-select__wrapper) {
  width: 100%;
}

.building-wa-number-select {
  width: 100%;
}

.building-notify-form :deep(.el-form-item.span-2 > .el-form-item__content) {
  display: block;
  width: 100%;
}

.wa-building-master {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 4px 0 8px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6ebe8);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  box-sizing: border-box;
}

.wa-building-master__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.wa-building-master__label {
  font-size: 0.92rem;
  font-weight: 700;
  color: #24352d;
}
</style>
