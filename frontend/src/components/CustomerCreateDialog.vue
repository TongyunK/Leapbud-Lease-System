<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import {
  createCustomerApi,
  previewCustomerCodeApi,
} from '@/api/customers'
import type { CustomerWritePayload } from '@/api/customers'
import { fetchBuildings } from '@/api/buildings'
import { fetchUsers } from '@/api/users'
import { fetchCustomerSources } from '@/api/customer-sources'
import { fetchOccupants } from '@/api/occupants'
import type { BuildingRecord } from '@/types/building'
import type { CustomerRecord, OccupantRecord } from '@/types/customer'
import { CUSTOMER_STATUSES } from '@/types/customer'
import type { UserRecord } from '@/types/user'
import type { CustomerSourceOption } from '@/types/customer-source'
import { useIsMobile } from '@/composables/useMediaQuery'
import { useUserStore } from '@/stores/user'
import { useBuildingScopeStore } from '@/stores/buildingScope'
import AttachmentField from '@/components/AttachmentField.vue'
import SelectWithViewAction from '@/components/SelectWithViewAction.vue'

const visible = defineModel<boolean>({ default: false })

const props = defineProps<{
  zIndex?: number
  defaultBuildingId?: string
}>()

const emit = defineEmits<{
  saved: [customer: CustomerRecord]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()
const userStore = useUserStore()
const buildingScope = useBuildingScopeStore()

const dialogWidth = computed(() => (isMobile.value ? '94%' : '760px'))
const fieldPopperStyle = computed(() =>
  props.zIndex != null ? { zIndex: (props.zIndex || 2000) + 20 } : undefined,
)

const saving = ref(false)
const buildings = ref<BuildingRecord[]>([])
const users = ref<UserRecord[]>([])
const sourceOptions = ref<CustomerSourceOption[]>([])

const useExistingOccupant = ref(false)
const linkOccupantId = ref('')
const occupantSelectOptions = ref<OccupantRecord[]>([])
const occupantSelectLoading = ref(false)

const emptyForm = () => ({
  customerCode: '',
  name: '',
  status: '新客戶',
  accountManagerId: '' as string,
  companyNameZh: '',
  companyNameEn: '',
  businessRegNo: '',
  businessNature: '',
  businessRegCopy: '',
  remark: '',
  source: '',
  buildingId: '' as string,
  agreementTemplateId: '' as string,
})

const emptyOccupantForm = () => ({
  name: '',
  whatsapp: '',
  mobilePhone: '',
  contactPhone: '',
  email: '',
  fax: '',
  address: '',
  idCardNo: '',
  idCardImage: '',
  addressProofCopy: '',
  remark: '',
})

const form = reactive(emptyForm())
const occupantForm = reactive(emptyOccupantForm())

const sourceSelectOptions = computed(() => {
  const labels = sourceOptions.value.map((o) => o.label)
  const current = form.source.trim()
  if (current && !labels.includes(current)) return [current, ...labels]
  return labels
})

function userOptionLabel(u: UserRecord) {
  const name = u.displayName?.trim()
  return name || u.account
}

function statusLabel(status: string) {
  return t(`customer.status.${status}`, status)
}

function occupantOptionLabel(o: OccupantRecord) {
  const phone = o.mobilePhone || o.whatsapp || ''
  const cust = o.customerName ? ` · ${o.customerName}` : ''
  return phone ? `${o.name}（${phone}）${cust}` : `${o.name}${cust}`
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

function applyOccupantToForm(
  o: Partial<{
    name: string
    whatsapp: string
    mobilePhone: string
    contactPhone: string
    email: string
    fax: string
    address: string
    idCardNo: string
    idCardImage: string
    addressProofCopy: string
    remark: string
  }> | null | undefined,
) {
  if (!o) {
    Object.assign(occupantForm, emptyOccupantForm())
    return
  }
  Object.assign(occupantForm, {
    name: o.name || '',
    whatsapp: o.whatsapp || '',
    mobilePhone: o.mobilePhone || '',
    contactPhone: o.contactPhone || '',
    email: o.email || '',
    fax: o.fax || '',
    address: o.address || '',
    idCardNo: o.idCardNo || '',
    idCardImage: o.idCardImage || '',
    addressProofCopy: o.addressProofCopy || '',
    remark: o.remark || '',
  })
}

async function loadOptions() {
  const [buildingsRes, usersRes, sourcesRes] = await Promise.all([
    fetchBuildings({ activeOnly: false }),
    fetchUsers(),
    fetchCustomerSources({ activeOnly: true }),
  ])
  buildings.value = buildingsRes.data.items
  users.value = usersRes.data
  sourceOptions.value = sourcesRes.data
}

function resetForm() {
  Object.assign(form, emptyForm())
  const buildingId = resolveDefaultBuildingId()
  form.buildingId = buildingId
  form.accountManagerId = userStore.user?.id?.trim() || ''
  Object.assign(occupantForm, emptyOccupantForm())
  useExistingOccupant.value = false
  linkOccupantId.value = ''
  occupantSelectOptions.value = []
}

async function loadPreviewCode() {
  try {
    const { data } = await previewCustomerCodeApi()
    if (visible.value) {
      form.customerCode = data?.code?.trim() || ''
    }
  } catch {
    /* 预览失败时保留占位 */
  }
}

async function searchOccupantsRemote(query: string) {
  occupantSelectLoading.value = true
  try {
    const { data } = await fetchOccupants({
      keyword: query.trim() || undefined,
      pageSize: 40,
      lite: true,
    })
    occupantSelectOptions.value = data.items
  } catch {
    occupantSelectOptions.value = []
  } finally {
    occupantSelectLoading.value = false
  }
}

function buildOccupantPayload() {
  return {
    name: occupantForm.name.trim(),
    whatsapp: occupantForm.whatsapp.trim(),
    mobilePhone: occupantForm.mobilePhone.trim(),
    contactPhone: occupantForm.contactPhone.trim(),
    email: occupantForm.email.trim(),
    fax: occupantForm.fax.trim(),
    address: occupantForm.address.trim(),
    idCardNo: occupantForm.idCardNo.trim(),
    idCardImage: occupantForm.idCardImage.trim(),
    addressProofCopy: occupantForm.addressProofCopy.trim(),
    remark: occupantForm.remark.trim(),
  }
}

function payloadFromForm(): CustomerWritePayload {
  return {
    name: form.name.trim(),
    status: form.status.trim(),
    accountManagerId: form.accountManagerId.trim() || null,
    companyNameZh: form.companyNameZh.trim(),
    companyNameEn: form.companyNameEn.trim(),
    businessRegNo: form.businessRegNo.trim(),
    businessNature: form.businessNature.trim(),
    businessRegCopy: form.businessRegCopy.trim(),
    remark: form.remark.trim(),
    source: form.source.trim(),
    buildingId: form.buildingId.trim() || null,
    agreementTemplateId: form.agreementTemplateId.trim() || null,
    occupant: buildOccupantPayload(),
    linkOccupantId:
      useExistingOccupant.value && linkOccupantId.value ? linkOccupantId.value : undefined,
  }
}

async function alertValidation(msg: string) {
  try {
    await ElMessageBox.alert(msg, t('customer.create'), {
      type: 'warning',
      confirmButtonText: t('common.confirm'),
    })
  } catch {
    /* dismiss */
  }
}

async function saveForm() {
  if (saving.value) return
  if (!form.name.trim()) {
    await alertValidation(t('customer.nameRequired'))
    return
  }
  if (!form.accountManagerId.trim()) {
    await alertValidation(t('customer.managerRequired'))
    return
  }
  if (!form.buildingId.trim()) {
    await alertValidation(t('customer.buildingRequired'))
    return
  }
  if (useExistingOccupant.value && !linkOccupantId.value) {
    await alertValidation(t('customer.occupantSelectRequired'))
    return
  }
  if (!occupantForm.name.trim()) {
    await alertValidation(t('customer.occupantNameRequired'))
    return
  }
  if (!occupantForm.whatsapp.trim()) {
    await alertValidation(t('customer.occupantWhatsappRequired'))
    return
  }
  if (!occupantForm.mobilePhone.trim()) {
    await alertValidation(t('customer.occupantMobilePhoneRequired'))
    return
  }

  saving.value = true
  try {
    const { data } = await createCustomerApi(payloadFromForm())
    emit('saved', data)
    visible.value = false
  } catch {
    /* interceptor */
  } finally {
    saving.value = false
  }
}

watch(linkOccupantId, (id) => {
  if (!id) return
  const hit = occupantSelectOptions.value.find((o) => o.id === id)
  applyOccupantToForm(hit)
})

watch(useExistingOccupant, (yes) => {
  linkOccupantId.value = ''
  if (!yes) applyOccupantToForm(null)
  else void searchOccupantsRemote('')
})

watch(visible, (open) => {
  if (!open) return
  resetForm()
  void loadOptions().then(() => {
    if (!visible.value) return
    const bid = resolveDefaultBuildingId()
    if (bid) form.buildingId = bid
  })
  void loadPreviewCode()
})
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="t('customer.create')"
    :width="dialogWidth"
    :fullscreen="isMobile"
    :z-index="zIndex"
    destroy-on-close
    align-center
    append-to-body
    class="lb-dialog"
  >
    <el-form label-position="top" class="customer-form">
      <section class="form-section">
        <h3>{{ t('customer.sections.info') }}</h3>
        <div class="form-grid">
          <el-form-item :label="t('customer.fields.customerCode')">
            <el-input
              v-model="form.customerCode"
              disabled
              :placeholder="t('customer.codeAutoHint')"
            />
          </el-form-item>
          <el-form-item :label="t('customer.fields.name')" required>
            <el-input v-model="form.name" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.status')">
            <el-select
              v-model="form.status"
              clearable
              value-on-clear=""
              fit-input-width
              style="width: 100%"
              :popper-style="fieldPopperStyle"
            >
              <el-option
                v-for="s in CUSTOMER_STATUSES"
                :key="s"
                :label="statusLabel(s)"
                :value="s"
              />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('customer.fields.accountManager')" required>
            <el-select
              v-model="form.accountManagerId"
              clearable
              value-on-clear=""
              fit-input-width
              filterable
              style="width: 100%"
              :placeholder="t('customer.fields.accountManager')"
              :popper-style="fieldPopperStyle"
            >
              <el-option
                v-for="u in users"
                :key="u.id"
                :label="userOptionLabel(u)"
                :value="u.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('customer.fields.source')">
            <el-select
              v-model="form.source"
              fit-input-width
              clearable
              value-on-clear=""
              filterable
              style="width: 100%"
              :placeholder="t('common.pleaseSelect')"
              :popper-style="fieldPopperStyle"
            >
              <el-option v-for="o in sourceSelectOptions" :key="o" :label="o" :value="o" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('customer.fields.buildingName')" required>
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
                popper-class="customer-building-select-popper"
                :placeholder="t('customer.fields.buildingName')"
                :popper-style="fieldPopperStyle"
              >
                <el-option
                  v-for="b in buildings"
                  :key="b.id"
                  :label="b.name"
                  :value="b.id"
                  :title="b.name"
                >
                  <span class="select-option-ellipsis" :title="b.name">{{ b.name }}</span>
                </el-option>
              </el-select>
            </SelectWithViewAction>
          </el-form-item>
        </div>
      </section>

      <section class="form-section">
        <h3>{{ t('customer.sections.company') }}</h3>
        <div class="form-grid">
          <el-form-item :label="t('customer.fields.companyNameZh')">
            <el-input v-model="form.companyNameZh" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.companyNameEn')">
            <el-input v-model="form.companyNameEn" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.businessRegNo')">
            <el-input v-model="form.businessRegNo" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.businessNature')">
            <el-input v-model="form.businessNature" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.businessRegCopy')" class="span-2">
            <AttachmentField v-model="form.businessRegCopy" />
          </el-form-item>
          <el-form-item :label="t('customer.fields.remark')" class="span-2">
            <el-input v-model="form.remark" type="textarea" :rows="2" />
          </el-form-item>
        </div>
      </section>

      <section class="form-section">
        <h3>{{ t('customer.sections.occupant') }}</h3>
        <div class="form-grid">
          <el-form-item :label="t('customer.useExistingOccupant')" class="span-2">
            <el-radio-group v-model="useExistingOccupant" class="lb-yesno-seg">
              <el-radio-button :value="true">{{ t('common.yes') }}</el-radio-button>
              <el-radio-button :value="false">{{ t('common.no') }}</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item
            v-if="useExistingOccupant"
            :label="t('customer.selectOccupant')"
            class="span-2"
            required
          >
            <el-select
              v-model="linkOccupantId"
              filterable
              remote
              clearable
              value-on-clear=""
              reserve-keyword
              fit-input-width
              style="width: 100%"
              popper-class="customer-occupant-select-popper"
              :placeholder="t('customer.selectOccupantPlaceholder')"
              :remote-method="searchOccupantsRemote"
              :loading="occupantSelectLoading"
              :popper-style="fieldPopperStyle"
              @visible-change="(open: boolean) => open && searchOccupantsRemote('')"
            >
              <el-option
                v-for="o in occupantSelectOptions"
                :key="o.id"
                :label="occupantOptionLabel(o)"
                :value="o.id"
                :title="occupantOptionLabel(o)"
              >
                <span class="select-option-ellipsis" :title="occupantOptionLabel(o)">
                  {{ occupantOptionLabel(o) }}
                </span>
              </el-option>
            </el-select>
          </el-form-item>
          <el-form-item :label="t('occupant.fields.name')" required>
            <el-input v-model="occupantForm.name" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.mobilePhone')" required>
            <el-input v-model="occupantForm.mobilePhone" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.whatsapp')" required>
            <el-input v-model="occupantForm.whatsapp" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.contactPhone')">
            <el-input v-model="occupantForm.contactPhone" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.email')">
            <el-input v-model="occupantForm.email" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.fax')">
            <el-input v-model="occupantForm.fax" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.idCardNo')">
            <el-input v-model="occupantForm.idCardNo" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.address')" class="span-2">
            <el-input v-model="occupantForm.address" type="textarea" :rows="2" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.idCardImage')" class="span-2">
            <AttachmentField v-model="occupantForm.idCardImage" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.addressProofCopy')" class="span-2">
            <AttachmentField v-model="occupantForm.addressProofCopy" />
          </el-form-item>
          <el-form-item :label="t('occupant.fields.remark')" class="span-2">
            <el-input v-model="occupantForm.remark" type="textarea" :rows="2" />
          </el-form-item>
        </div>
      </section>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button :disabled="saving" @click="visible = false">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" class="lb-btn-primary" :loading="saving" @click="saveForm">
          {{ t('common.save') }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>