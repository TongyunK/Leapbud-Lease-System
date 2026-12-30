<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import { Connection, Plus, QuestionFilled, Rank, Search, Tickets } from '@element-plus/icons-vue'
import {
  createMailTemplateApi,
  deleteMailTemplateApi,
  fetchMailFieldCatalog,
  fetchMailTemplates,
  reorderMailTemplatesApi,
  updateMailTemplateApi,
} from '@/api/mail-templates'
import type {
  MailFieldCatalogItem,
  MailTemplateFieldDomain,
  MailTemplateLanguageCode,
  MailTemplateRecord,
} from '@/types/mail-template'

const MAIL_LANGUAGE_OPTIONS: { value: MailTemplateLanguageCode; label: string }[] = [
  { value: 'zh_HK', label: 'zh_HK' },
  { value: 'en_US', label: 'en_US' },
]
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useTableColWidth } from '@/composables/useTableColWidth'
import { useActionColWidth } from '@/composables/useActionColWidth'
import { useClientPagination } from '@/composables/useClientPagination'
import TablePagination from '@/components/TablePagination.vue'

type MailTab = 'smtp' | 'templates'

const emit = defineEmits<{
  'tab-change': [tab: MailTab]
}>()

defineSlots<{
  smtp?: () => unknown
}>()

const { t, locale } = useI18n()
const perms = useResourcePermissions('systemSettings')
const { colW, textColW, codeColW, auditUserColWidth, datetimeColWidth, tableLayoutKey } =
  useTableColWidth()
const { actionColW } = useActionColWidth()
const mailTemplateActionColW = computed(() =>
  actionColW([
    perms.update && t('common.edit'),
    perms.update && t('common.delete'),
  ]),
)
const showActionCol = computed(() => perms.update)

const activeTab = ref<MailTab>('smtp')
const keyword = ref('')
const templatesLoading = ref(false)
const templatesReordering = ref(false)
const templates = ref<MailTemplateRecord[]>([])
const fieldCatalog = ref<MailFieldCatalogItem[]>([])
const dragTemplateId = ref<string | null>(null)
const dragOverTemplateId = ref<string | null>(null)
const dragOverTemplateEdge = ref<'before' | 'after' | null>(null)

const dialogVisible = ref(false)
const dialogSaving = ref(false)
const editing = ref<MailTemplateRecord | null>(null)
const subjectInputRef = ref<{ textarea?: HTMLTextAreaElement; $el?: HTMLElement } | null>(null)
const bodyInputRef = ref<{ textarea?: HTMLTextAreaElement; $el?: HTMLElement } | null>(null)
const insertTarget = ref<'subject' | 'body'>('body')

const form = reactive({
  code: '',
  languageCode: 'zh_HK' as MailTemplateLanguageCode,
  name: '',
  subject: '',
  bodyText: '',
  fieldDomain: 'system' as MailTemplateFieldDomain,
  active: true,
})

watch(
  activeTab,
  (tab) => {
    emit('tab-change', tab)
  },
  { immediate: true },
)

const showListActions = computed(() => activeTab.value === 'templates')

const filteredTemplates = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return templates.value
  return templates.value.filter((r) => {
    const hay = [r.code, r.languageCode, r.name, r.subject, r.fieldDomain]
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
})

const {
  page,
  pageSize,
  paged: templatesPaged,
  total: templatesTotal,
  rowIndex: templatesRowIndex,
} = useClientPagination(filteredTemplates)

const activeCount = computed(() => templates.value.filter((r) => r.active).length)

function dragEdgeFromEvent(e: DragEvent): 'before' | 'after' {
  const tr =
    (e.currentTarget as HTMLElement | null)?.closest?.('tr') ||
    (e.target as HTMLElement | null)?.closest?.('tr')
  if (!tr) return 'before'
  const rect = tr.getBoundingClientRect()
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

function reorderByEdge<T>(list: T[], fromIdx: number, toIdx: number, edge: 'before' | 'after'): T[] {
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return list
  let insertIdx = edge === 'after' ? toIdx + 1 : toIdx
  const next = [...list]
  const [item] = next.splice(fromIdx, 1)
  if (fromIdx < insertIdx) insertIdx -= 1
  if (insertIdx === fromIdx) return list
  next.splice(insertIdx, 0, item)
  return next
}

function templatesRowClassName({ row }: { row: MailTemplateRecord }) {
  const classes: string[] = []
  if (dragTemplateId.value === row.id) classes.push('mail-row--dragging')
  if (dragOverTemplateId.value === row.id && dragOverTemplateEdge.value === 'before') {
    classes.push('mail-row--drag-over-before')
  }
  if (dragOverTemplateId.value === row.id && dragOverTemplateEdge.value === 'after') {
    classes.push('mail-row--drag-over-after')
  }
  return classes.join(' ')
}

function onTemplateDragStart(row: MailTemplateRecord, e: DragEvent) {
  if (!perms.update) return
  dragTemplateId.value = row.id
  e.dataTransfer?.setData('text/plain', row.id)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onTemplateDragOver(row: MailTemplateRecord, e: DragEvent) {
  if (!perms.update) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  if (!dragTemplateId.value || dragTemplateId.value === row.id) return
  dragOverTemplateId.value = row.id
  dragOverTemplateEdge.value = dragEdgeFromEvent(e)
}

function onTemplateDragLeave(row: MailTemplateRecord) {
  if (dragOverTemplateId.value === row.id) {
    dragOverTemplateId.value = null
    dragOverTemplateEdge.value = null
  }
}

function onTemplateDragEnd() {
  dragTemplateId.value = null
  dragOverTemplateId.value = null
  dragOverTemplateEdge.value = null
}

async function onTemplateDrop(target: MailTemplateRecord, e: DragEvent) {
  e.preventDefault()
  const fromId = dragTemplateId.value || e.dataTransfer?.getData('text/plain')
  const edge = dragOverTemplateEdge.value || dragEdgeFromEvent(e)
  dragTemplateId.value = null
  dragOverTemplateId.value = null
  dragOverTemplateEdge.value = null
  if (!perms.update || !fromId || fromId === target.id || templatesReordering.value) return

  const fromIdx = templates.value.findIndex((n) => n.id === fromId)
  const toIdx = templates.value.findIndex((n) => n.id === target.id)
  const list = reorderByEdge(templates.value, fromIdx, toIdx, edge)
  if (list === templates.value) return
  const items = list.map((n, i) => ({ id: n.id, sortOrder: i }))
  const prev = templates.value
  templates.value = list.map((n, i) => ({ ...n, sortOrder: i }))

  templatesReordering.value = true
  try {
    await reorderMailTemplatesApi(items)
  } catch (err) {
    templates.value = prev
    await ElMessageBox.alert(apiErrorMessage(err, t('systemSettings.mail.saveTemplateFailed')), t('common.tip'), {
      type: 'error',
      confirmButtonText: t('common.confirm'),
    })
  } finally {
    templatesReordering.value = false
  }
}

const dialogTitle = computed(() =>
  editing.value
    ? t('systemSettings.mail.editTemplate')
    : t('systemSettings.mail.addTemplate'),
)

const domainOptions = computed(() => [
  { value: 'system', label: t('systemSettings.mail.domainSystem') },
  { value: 'invoice', label: t('systemSettings.mail.domainInvoice') },
  { value: 'receipt', label: t('systemSettings.mail.domainReceipt') },
  { value: 'reminder', label: t('systemSettings.mail.domainReminder') },
])

const domainFields = computed(() => {
  const d = form.fieldDomain
  return fieldCatalog.value.filter((f) => f.domain === d)
})

function fieldLabel(item: MailFieldCatalogItem) {
  return locale.value?.startsWith('en') ? item.labelEn || item.key : item.labelZh || item.key
}

function domainLabel(domain: string) {
  if (domain === 'invoice') return t('systemSettings.mail.domainInvoice')
  if (domain === 'receipt') return t('systemSettings.mail.domainReceipt')
  if (domain === 'reminder') return t('systemSettings.mail.domainReminder')
  return t('systemSettings.mail.domainSystem')
}

function apiErrorMessage(e: unknown, fallback: string) {
  const msg =
    (e as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message
  if (Array.isArray(msg)) return msg.filter(Boolean).join('\n') || fallback
  if (typeof msg === 'string' && msg.trim()) return msg.trim()
  if (e instanceof Error && e.message.trim()) return e.message.trim()
  return fallback
}

async function loadTemplates() {
  templatesLoading.value = true
  try {
    const { data } = await fetchMailTemplates({ activeOnly: false })
    templates.value = Array.isArray(data) ? data : []
  } catch (e) {
    templates.value = []
    await ElMessageBox.alert(
      apiErrorMessage(e, t('systemSettings.mail.loadTemplatesFailed')),
      t('common.tip'),
      { type: 'error' },
    )
  } finally {
    templatesLoading.value = false
  }
}

async function loadFieldCatalog() {
  try {
    const { data } = await fetchMailFieldCatalog()
    fieldCatalog.value = Array.isArray(data) ? data : []
  } catch {
    fieldCatalog.value = []
  }
}

function resetForm() {
  form.code = ''
  form.languageCode = 'zh_HK'
  form.name = ''
  form.subject = ''
  form.bodyText = ''
  form.fieldDomain = 'system'
  form.active = true
}

function openCreate() {
  editing.value = null
  resetForm()
  insertTarget.value = 'body'
  dialogVisible.value = true
}

function openEdit(row: MailTemplateRecord) {
  editing.value = row
  form.code = row.code
  form.languageCode =
    row.languageCode === 'en_US' ? 'en_US' : 'zh_HK'
  form.name = row.name
  form.subject = row.subject
  form.bodyText = row.bodyText
  form.fieldDomain = (row.fieldDomain as MailTemplateFieldDomain) || 'system'
  form.active = !!row.active
  insertTarget.value = 'body'
  dialogVisible.value = true
}

async function onToggleActive(row: MailTemplateRecord) {
  if (!perms.update) return
  try {
    await updateMailTemplateApi(row.id, { active: !row.active })
    await loadTemplates()
  } catch (e) {
    await ElMessageBox.alert(
      apiErrorMessage(e, t('systemSettings.mail.saveTemplateFailed')),
      t('common.tip'),
      { type: 'error' },
    )
  }
}

async function onDelete(row: MailTemplateRecord) {
  if (!perms.update || row.system) return
  try {
    await ElMessageBox.confirm(
      t('systemSettings.mail.deleteTemplateConfirm', { name: row.name }),
      t('common.deleteTitle'),
      { type: 'warning' },
    )
  } catch {
    return
  }
  try {
    await deleteMailTemplateApi(row.id)
    await loadTemplates()
  } catch (e) {
    await ElMessageBox.alert(
      apiErrorMessage(e, t('systemSettings.mail.deleteTemplateFailed')),
      t('common.tip'),
      { type: 'error' },
    )
  }
}

function insertPlaceholder(key: string) {
  const token = `{${key}}`
  const target = insertTarget.value
  if (target === 'subject') {
    form.subject = `${form.subject || ''}${token}`
  } else {
    form.bodyText = `${form.bodyText || ''}${token}`
  }
}

async function saveTemplate() {
  if (!perms.update || dialogSaving.value) return
  const code = form.code.trim()
  const name = form.name.trim()
  const languageCode = form.languageCode
  if (!code || !name) {
    await ElMessageBox.alert(t('systemSettings.mail.templateRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (!languageCode) {
    await ElMessageBox.alert(t('systemSettings.mail.languageRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  dialogSaving.value = true
  try {
    const payload = {
      code,
      languageCode,
      name,
      subject: form.subject,
      bodyText: form.bodyText,
      fieldDomain: form.fieldDomain,
      active: form.active,
    }
    if (editing.value) {
      if (editing.value.system) {
        const { code: _c, languageCode: _l, ...rest } = payload
        await updateMailTemplateApi(editing.value.id, rest)
      } else {
        await updateMailTemplateApi(editing.value.id, payload)
      }
    } else {
      await createMailTemplateApi(payload)
    }
    dialogVisible.value = false
    await loadTemplates()
  } catch (e) {
    await ElMessageBox.alert(
      apiErrorMessage(e, t('systemSettings.mail.saveTemplateFailed')),
      t('common.tip'),
      { type: 'error' },
    )
  } finally {
    dialogSaving.value = false
  }
}

onMounted(async () => {
  await Promise.all([loadTemplates(), loadFieldCatalog()])
})
</script>

<template>
  <div class="mail-settings">
    <div
      class="mail-tabs-wrap"
      :class="{ 'mail-tabs-wrap--smtp': activeTab === 'smtp' }"
    >
      <div v-if="showListActions" class="mail-tabs-wrap__actions">
        <el-input
          v-model="keyword"
          clearable
          class="head-search mail-tabs-wrap__search"
          :prefix-icon="Search"
          :placeholder="t('systemSettings.mail.searchTemplatesPlaceholder')"
        />
        <el-button
          v-if="perms.update"
          v-admin-glow="perms.codes.update"
          type="primary"
          class="lb-btn-primary"
          @click="openCreate"
        >
          <el-icon class="el-icon--left"><Plus /></el-icon>
          {{ t('systemSettings.mail.addTemplate') }}
        </el-button>
      </div>

      <el-tabs v-model="activeTab" class="mail-tabs">
      <el-tab-pane name="smtp">
        <template #label>
          <span class="mail-tab-label">
            <el-icon :size="16"><Connection /></el-icon>
            <span>{{ t('systemSettings.mail.smtpTab') }}</span>
          </span>
        </template>
        <div class="mail-pane mail-pane--smtp">
          <slot name="smtp" />
        </div>
      </el-tab-pane>

      <el-tab-pane name="templates">
        <template #label>
          <span class="mail-tab-label">
            <el-icon :size="16"><Tickets /></el-icon>
            <span>{{ t('systemSettings.mail.templatesTab') }}</span>
            <span
              class="mail-tab-count"
              :title="
                t('systemSettings.mail.activeOfTotal', {
                  active: activeCount,
                  total: templates.length,
                })
              "
            >
              {{ templates.length }}
            </span>
          </span>
        </template>

        <div class="mail-pane">
          <div class="table-card mail-pane__table">
            <div
              v-loading="templatesLoading || templatesReordering"
              class="table-scroll"
              element-loading-background="rgba(247, 250, 248, 0.78)"
            >
              <el-table
                :key="`${tableLayoutKey}-mail-templates`"
                class="mail-table"
                :data="templatesPaged"
                row-key="id"
                height="100%"
                stripe
                border
                :row-class-name="templatesRowClassName"
                style="width: 100%"
              >
                <el-table-column
                  label="#"
                  :width="perms.update ? 60 : 44"
                  fixed="left"
                  align="center"
                  header-align="center"
                  class-name="col-mail-index"
                  label-class-name="col-mail-index"
                >
                  <template #default="{ row, $index }">
                    <div
                      class="mail-index-cell"
                      @dragover="onTemplateDragOver(row, $event)"
                      @drop="onTemplateDrop(row, $event)"
                      @dragleave="onTemplateDragLeave(row)"
                    >
                      <button
                        v-if="perms.update"
                        type="button"
                        class="mail-row__handle"
                        draggable="true"
                        :title="t('systemSettings.whatsapp.dragReorder')"
                        aria-label="drag"
                        @dragstart="onTemplateDragStart(row, $event)"
                        @dragend="onTemplateDragEnd"
                      >
                        <el-icon :size="14"><Rank /></el-icon>
                      </button>
                      <span class="mail-index-cell__num">{{ templatesRowIndex($index) }}</span>
                    </div>
                  </template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.mailTemplateCode')"
                  :min-width="
                    codeColW(t('systemSettings.fields.mailTemplateCode'), {
                      samples: templates.map((r) => r.code),
                    })
                  "
                  class-name="col-code"
                  label-class-name="col-code"
                >
                  <template #default="{ row }">{{ row.code }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.mailTemplateLabel')"
                  :min-width="
                    textColW(t('systemSettings.fields.mailTemplateLabel'), {
                      kind: 'name',
                    })
                  "
                >
                  <template #default="{ row }">{{ row.name }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.mailTemplateLanguage')"
                  :min-width="
                    colW(t('systemSettings.fields.mailTemplateLanguage'), { contentMin: 72 })
                  "
                >
                  <template #default="{ row }">{{ row.languageCode || 'zh_HK' }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.mailTemplateDomain')"
                  :min-width="
                    colW(t('systemSettings.fields.mailTemplateDomain'), { contentMin: 88 })
                  "
                >
                  <template #default="{ row }">{{ domainLabel(row.fieldDomain) }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.mailTemplateSubject')"
                  :min-width="
                    textColW(t('systemSettings.fields.mailTemplateSubject'), { kind: 'long' })
                  "
                  show-overflow-tooltip
                >
                  <template #default="{ row }">{{ row.subject || '—' }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('systemSettings.fields.whatsappActive')"
                  :min-width="colW(t('systemSettings.fields.whatsappActive'), { contentMin: 64 })"
                >
                  <template #default="{ row }">
                    <el-switch
                      :model-value="row.active"
                      :disabled="!perms.update"
                      @change="() => onToggleActive(row)"
                    />
                  </template>
                </el-table-column>

                <el-table-column
                  :label="t('common.updatedBy')"
                  :min-width="auditUserColWidth"
                >
                  <template #default="{ row }">{{ row.updatedBy || '—' }}</template>
                </el-table-column>

                <el-table-column
                  :label="t('common.updatedAt')"
                  :width="datetimeColWidth"
                  class-name="col-datetime"
                  label-class-name="col-datetime"
                >
                  <template #default="{ row }">{{ row.updatedAt || '—' }}</template>
                </el-table-column>

                <el-table-column
                  v-if="showActionCol"
                  :label="t('common.actions')"
                  :width="mailTemplateActionColW"
                  fixed="right"
                  class-name="col-actions"
                  label-class-name="col-actions"
                >
                  <template #default="{ row }">
                    <div class="action-pills">
                      <button
                        v-if="perms.update"
                        v-admin-glow="perms.codes.update"
                        type="button"
                        class="action-pill action-pill--edit"
                        @click="openEdit(row)"
                      >
                        {{ t('common.edit') }}
                      </button>
                      <button
                        v-if="perms.update"
                        v-admin-glow="perms.codes.update"
                        type="button"
                        class="action-pill action-pill--danger"
                        :class="{ 'is-disabled': row.system }"
                        :disabled="row.system"
                        :title="
                          row.system
                            ? t('systemSettings.mail.deleteSystemBlocked')
                            : undefined
                        "
                        @click="onDelete(row)"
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
                :total="templatesTotal"
              />
            </div>
          </div>
        </div>
      </el-tab-pane>
      </el-tabs>
    </div>

    <el-dialog
      v-model="dialogVisible"
      class="lb-dialog mail-template-dialog"
      :title="dialogTitle"
      width="720px"
      destroy-on-close
      :close-on-click-modal="!dialogSaving"
    >
      <div class="mail-template-form">
        <div class="mail-template-form__row">
          <div class="field-block">
            <label class="field-block__label">{{ t('systemSettings.fields.mailTemplateCode') }}</label>
            <el-input
              v-model="form.code"
              :disabled="!!editing?.system || !perms.update"
              maxlength="64"
            />
          </div>
          <div class="field-block">
            <label class="field-block__label">{{ t('systemSettings.fields.mailTemplateLanguage') }}</label>
            <el-select
              v-model="form.languageCode"
              :disabled="!!editing?.system || !perms.update"
              style="width: 100%"
            >
              <el-option
                v-for="opt in MAIL_LANGUAGE_OPTIONS"
                :key="opt.value"
                :label="opt.label"
                :value="opt.value"
              />
            </el-select>
          </div>
        </div>

        <div class="mail-template-form__row">
          <div class="field-block">
            <label class="field-block__label">{{ t('systemSettings.fields.mailTemplateLabel') }}</label>
            <el-input v-model="form.name" :disabled="!perms.update" maxlength="120" />
          </div>
          <div class="field-block">
            <label class="field-block__label">{{ t('systemSettings.fields.mailTemplateDomain') }}</label>
            <el-select
              v-model="form.fieldDomain"
              :disabled="!!editing?.system || !perms.update"
              style="width: 100%"
            >
              <el-option
                v-for="opt in domainOptions"
                :key="opt.value"
                :label="opt.label"
                :value="opt.value"
              />
            </el-select>
          </div>
        </div>

        <div class="mail-template-form__row">
          <div class="field-block field-block--switch">
            <label class="field-block__label">{{ t('systemSettings.fields.whatsappActive') }}</label>
            <el-switch v-model="form.active" :disabled="!perms.update" />
          </div>
        </div>

        <div class="field-block">
          <label class="field-block__label">
            <span>{{ t('systemSettings.fields.mailTemplateSubject') }}</span>
            <button
              type="button"
              class="mail-insert-target"
              :data-active="insertTarget === 'subject' ? '1' : '0'"
              @click="insertTarget = 'subject'"
            >
              {{ t('systemSettings.mail.insertIntoSubject') }}
            </button>
          </label>
          <el-input
            ref="subjectInputRef"
            v-model="form.subject"
            :disabled="!perms.update"
            maxlength="500"
            @focus="insertTarget = 'subject'"
          />
        </div>

        <div class="field-block">
          <label class="field-block__label">
            <span>{{ t('systemSettings.fields.mailTemplateBody') }}</span>
            <button
              type="button"
              class="mail-insert-target"
              :data-active="insertTarget === 'body' ? '1' : '0'"
              @click="insertTarget = 'body'"
            >
              {{ t('systemSettings.mail.insertIntoBody') }}
            </button>
          </label>
          <el-input
            ref="bodyInputRef"
            v-model="form.bodyText"
            type="textarea"
            :rows="8"
            :disabled="!perms.update"
            maxlength="20000"
            @focus="insertTarget = 'body'"
          />
        </div>

        <div class="mail-fields">
          <div class="mail-fields__title">
            <span>{{ t('systemSettings.mail.fieldChipsTitle') }}</span>
            <el-tooltip :content="t('systemSettings.mail.fieldChipsHint')" placement="top">
              <el-icon class="form-label-tip" :size="14"><QuestionFilled /></el-icon>
            </el-tooltip>
          </div>
          <div class="mail-fields__chips">
            <button
              v-for="f in domainFields"
              :key="f.key"
              type="button"
              class="mail-field-chip"
              :disabled="!perms.update"
              :title="f.note || fieldLabel(f)"
              @click="insertPlaceholder(f.key)"
            >
              <code>{{ '{' + f.key + '}' }}</code>
              <span>{{ fieldLabel(f) }}</span>
            </button>
            <span v-if="!domainFields.length" class="mail-fields__empty">
              {{ t('systemSettings.mail.noFields') }}
            </span>
          </div>
        </div>

      </div>

      <template #footer>
        <el-button :disabled="dialogSaving" @click="dialogVisible = false">
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          v-if="perms.update"
          v-admin-glow="perms.codes.update"
          type="primary"
          class="lb-btn-primary"
          :loading="dialogSaving"
          @click="saveTemplate"
        >
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.mail-settings {
  /* 与 WhatsApp 设置面板／.admin-page 列表同字号阶梯（系统设置页不在 admin-page 下） */
  --lb-table-body: 0.87rem;
  --lb-table-head: 0.82rem;
  --lb-table-action: 0.78rem;
  --lb-action-pad-right: 10px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  min-height: 0;
}

@media (max-width: 1279.98px) {
  .mail-settings {
    --lb-table-body: 0.86rem;
    --lb-table-head: 0.8rem;
    --lb-table-action: 0.75rem;
  }
}

@media (max-width: 1439.98px) {
  .mail-settings {
    --lb-action-pad-right: 6px;
  }
}

@media (min-width: 1440px) {
  .mail-settings {
    --lb-table-body: 0.93rem;
    --lb-table-head: 0.85rem;
    --lb-table-action: 0.79rem;
  }
}

@media (min-width: 1800px) {
  .mail-settings {
    --lb-table-body: 0.97rem;
    --lb-table-head: 0.89rem;
    --lb-table-action: 0.81rem;
  }
}

/* 强制表体／表头用列表页字号，避免被系统设置页 --ss-body 影响观感 */
.mail-pane__table :deep(.el-table) {
  font-size: var(--lb-table-body);
}

.mail-pane__table :deep(.el-table th.el-table__cell) {
  font-size: var(--lb-table-head);
}

.mail-tabs-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.mail-tabs-wrap__actions {
  position: absolute;
  top: 5px;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
}

.mail-tabs-wrap__actions .el-button {
  height: 32px;
}

.mail-tabs-wrap__search {
  width: 220px;
  flex: 0 1 220px;
  min-width: 140px;
  max-width: 260px;
}

.mail-tabs-wrap__search :deep(.el-input__wrapper) {
  border-radius: 999px !important;
  min-height: 32px;
  box-shadow: 0 0 0 1px var(--lb-muted-border, #d0d0d0) inset !important;
  background: var(--lb-muted-fill, #f5f5f5);
}

.mail-tabs {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.mail-tabs :deep(.el-tabs__content) {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.mail-tabs :deep(.el-tab-pane) {
  flex: 1;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.mail-tabs :deep(.el-tabs__header) {
  flex-shrink: 0;
  margin: 0 0 12px;
  padding-right: 22rem;
}

.mail-tabs-wrap--smtp .mail-tabs :deep(.el-tabs__header) {
  padding-right: 0;
}

.mail-tabs :deep(.el-tabs__nav-wrap::after) {
  height: 1px;
  background: rgba(15, 74, 50, 0.1);
}

.mail-tabs :deep(.el-tabs__item) {
  height: 42px;
  padding: 0 16px;
  font-size: 0.95rem;
  font-weight: 550;
  color: #5f7369;
}

.mail-tabs :deep(.el-tabs__item.is-active) {
  color: var(--lb-brand, #0f4a32);
  font-weight: 650;
}

.mail-tabs :deep(.el-tabs__active-bar) {
  height: 3px;
  border-radius: 3px 3px 0 0;
  background: var(--lb-brand, #0f4a32);
}

.mail-tab-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.mail-tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.35rem;
  height: 1.35rem;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 700;
  line-height: 1;
  color: #3d5c4e;
  background: rgba(15, 74, 50, 0.1);
}

.mail-tabs :deep(.el-tabs__item.is-active) .mail-tab-count {
  color: #fff;
  background: var(--lb-brand, #0f4a32);
}

.mail-pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 10px;
}

.mail-pane--smtp {
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 4px 2px 12px;
  box-sizing: border-box;
}

.mail-pane__table {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.mail-pane__table .table-scroll {
  flex: 1;
  min-height: 220px;
}

.mail-index-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-height: 22px;
}

.mail-index-cell__num {
  min-width: 1em;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 35%, #666);
}

.mail-table :deep(th.col-mail-index > .cell),
.mail-table :deep(td.col-mail-index > .cell) {
  padding-left: 4px;
  padding-right: 4px;
}

.mail-row__handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lb-muted, #666);
  cursor: grab;
  flex: 0 0 auto;
}

.mail-row__handle:hover {
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
  color: var(--lb-brand, #0f4a32);
}

.mail-row__handle:active {
  cursor: grabbing;
}

.mail-table :deep(.mail-row--dragging > td.el-table__cell) {
  opacity: 0.55;
}

.mail-table :deep(.mail-row--drag-over-before > td.el-table__cell) {
  box-shadow: inset 0 2px 0 0 var(--lb-brand, #0f4a32);
}

.mail-table :deep(.mail-row--drag-over-after > td.el-table__cell) {
  box-shadow: inset 0 -2px 0 0 var(--lb-brand, #0f4a32);
}

.action-pills {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
}

.mail-system-tag {
  margin-left: 8px;
  vertical-align: middle;
}

.mail-template-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.mail-template-form__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.field-block__label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 14px;
  font-weight: 600;
  color: #1f2d27;
}

.field-block--switch {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.mail-insert-target {
  border: none;
  background: transparent;
  color: var(--el-color-primary);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.55;
  padding: 0;
}

.mail-insert-target[data-active='1'] {
  opacity: 1;
}

.mail-fields__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 700;
  color: #1f2d27;
  margin-bottom: 8px;
}

.mail-fields__title .form-label-tip {
  color: var(--lb-muted, #666);
  cursor: help;
  flex-shrink: 0;
}

.mail-fields__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 160px;
  overflow: auto;
  padding: 2px;
}

.mail-field-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid #d5e0da;
  background: #f7faf8;
  border-radius: 8px;
  padding: 5px 10px;
  cursor: pointer;
  font-size: 12.5px;
  color: #1f2d27;
}

.mail-field-chip:hover:not(:disabled) {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 8%, #fff);
}

.mail-field-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.mail-field-chip code {
  font-size: 12px;
  color: var(--el-color-primary);
}

.mail-fields__empty {
  font-size: 13px;
  color: #8a9a92;
}

@media (max-width: 720px) {
  .mail-template-form__row {
    grid-template-columns: 1fr;
  }

  .mail-tabs :deep(.el-tabs__header) {
    padding-right: 0;
  }

  .mail-tabs :deep(.el-tabs__item) {
    padding: 0 10px;
  }

  .mail-tabs-wrap__actions {
    position: static;
    margin-bottom: 8px;
    flex-wrap: wrap;
  }
}
</style>
