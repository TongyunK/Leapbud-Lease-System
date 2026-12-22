<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import {
  Message,
  Brush,
  Lock,
  Key,
  DocumentCopy,
  QuestionFilled,
  RefreshRight,
  Plus,
  Promotion,
  Iphone,
  InfoFilled,
} from '@element-plus/icons-vue'
import WhatsappIcon from '@/components/icons/WhatsappIcon.vue'
import type { Component } from 'vue'
import { useResourcePermissions } from '@/composables/useResourcePermissions'
import { useUserStore } from '@/stores/user'
import {
  fetchSystemSettings,
  updateMcpPublicUrlApi,
  updateOpenNotifyChannelsApi,
  updateSystemSettingsApi,
  updateWhatsappApiApi,
} from '@/api/system-settings'
import {
  DEFAULT_OPEN_NOTIFY_CHANNELS,
  SYSTEM_OPEN_NOTIFY_CHANNEL_OPTIONS,
  parseOccupantNotifyChannels,
  type OccupantNotifyChannel,
} from '@/constants/notifyChannels'
import { uploadAttachmentApi } from '@/api/uploads'
import AttachmentImageViewer from '@/components/AttachmentImageViewer.vue'
import WhatsappSettingsPanel from '@/components/WhatsappSettingsPanel.vue'
import MailSettingsPanel from '@/components/MailSettingsPanel.vue'
import { useBrandingStore, DEFAULT_BRANDING } from '@/stores/branding'
import { isHexColor } from '@/utils/brandTheme'
import { probeImageHasTransparency } from '@/utils/logoFrame'
import { formatDateTime } from '@/utils/format'
import type { BrandingConfig, MailSmtpConfig, WhatsappApiConfig } from '@/types/system-setting'

type SettingsSectionId = 'branding' | 'mail' | 'login' | 'notifyChannels' | 'whatsapp' | 'mcp'
type WhatsappMainTab = 'connect' | 'numbers' | 'categories' | 'templates'
type MailMainTab = 'smtp' | 'templates'

const PASSWORD_MASK = '********'
const DEFAULT_LOGO = '/leapbud_logo.png'
const DEFAULT_WA_CALLBACK_PATH = '/api/whatsapp/webhook'

const { t } = useI18n()
const perms = useResourcePermissions('systemSettings')
const userStore = useUserStore()
const brandingStore = useBrandingStore()
const canEditMcp = computed(() => userStore.isSuperAdmin)

const loading = ref(false)
const saving = ref(false)
const savingWhatsappConnect = ref(false)
const savingOpenChannels = ref(false)
const savingMcp = ref(false)
const uploadingLogo = ref(false)
const dirty = ref(false)
const whatsappConnectDirty = ref(false)
const openChannelsDirty = ref(false)
const mcpDirty = ref(false)
const whatsappMainTab = ref<WhatsappMainTab>('connect')
const mailMainTab = ref<MailMainTab>('smtp')
const activeSection = ref<SettingsSectionId>('branding')
const logoInputRef = ref<HTMLInputElement | null>(null)
const logoPreviewVisible = ref(false)

const meta = reactive({
  updatedAt: null as string | null,
  updatedBy: null as string | null,
})

const defaultMail = (): MailSmtpConfig => ({
  host: 'mail.wisesystemtech.com',
  port: 587,
  secure: false,
  email: 'rentalsystem@wisesystemtech.com',
  password: '',
  fromName: 'Leapbud 租賃系統',
  fromNameEn: 'Leapbud Lease System',
  hasPassword: false,
})

const defaultBranding = (): BrandingConfig => ({ ...DEFAULT_BRANDING })

const DEFAULT_YCLOUD_API_URL = 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly'

const defaultWhatsappApi = (): WhatsappApiConfig => ({
  ycloudApiUrl: DEFAULT_YCLOUD_API_URL,
  apiToken: '',
  hasApiToken: false,
  webhookCallbackUrl: DEFAULT_WA_CALLBACK_PATH,
  webhookVerifyToken: '',
  hasWebhookVerifyToken: false,
  webhookAppSecret: '',
  hasWebhookAppSecret: false,
  publicFileBaseUrl: '',
})

const form = reactive({
  rentInvoiceLeadDays: 7,
  loginMaxFailedAttempts: 5,
  loginLockoutMinutes: 15,
  loginCaptchaEnabled: false,
  loginIdleLogoutEnabled: false,
  loginIdleLogoutMinutes: 30,
  mailSmtp: defaultMail(),
  branding: defaultBranding(),
  whatsappApi: defaultWhatsappApi(),
  openNotifyChannels: [...DEFAULT_OPEN_NOTIFY_CHANNELS] as OccupantNotifyChannel[],
  mcpPublicUrl: '',
  mcpServerName: 'leapbud',
})

const snapshot = reactive({
  rentInvoiceLeadDays: 7,
  loginMaxFailedAttempts: 5,
  loginLockoutMinutes: 15,
  loginCaptchaEnabled: false,
  loginIdleLogoutEnabled: false,
  loginIdleLogoutMinutes: 30,
  mailSmtp: defaultMail(),
  branding: defaultBranding(),
  whatsappApi: defaultWhatsappApi(),
  openNotifyChannels: [...DEFAULT_OPEN_NOTIFY_CHANNELS] as OccupantNotifyChannel[],
  mcpPublicUrl: '',
  mcpServerName: 'leapbud',
})

const openChannelManageOptions = SYSTEM_OPEN_NOTIFY_CHANNEL_OPTIONS

const openChannelMeta: Record<
  OccupantNotifyChannel,
  { icon: Component; tone: 'email' | 'whatsapp' | 'sms'; soon?: boolean }
> = {
  email: { icon: Message, tone: 'email' },
  whatsapp: { icon: WhatsappIcon, tone: 'whatsapp' },
  sms: { icon: Iphone, tone: 'sms', soon: true },
}

function isOpenChannelOn(ch: OccupantNotifyChannel) {
  return form.openNotifyChannels.includes(ch)
}

function setOpenChannelOn(ch: OccupantNotifyChannel, on: boolean) {
  if (!perms.update) return
  const next = new Set(form.openNotifyChannels)
  if (on) next.add(ch)
  else next.delete(ch)
  form.openNotifyChannels = SYSTEM_OPEN_NOTIFY_CHANNEL_OPTIONS.filter((x) => next.has(x))
  markOpenChannelsDirty()
}

const sections = computed(() => [
  {
    id: 'branding' as const,
    icon: Brush,
    title: t('systemSettings.sections.branding'),
  },
  {
    id: 'mail' as const,
    icon: Message,
    title: t('systemSettings.sections.mail'),
  },
  {
    id: 'login' as const,
    icon: Lock,
    title: t('systemSettings.sections.login'),
  },
  {
    id: 'notifyChannels' as const,
    icon: Promotion,
    title: t('systemSettings.sections.notifyChannels'),
  },
  {
    id: 'whatsapp' as const,
    icon: WhatsappIcon,
    title: t('systemSettings.sections.whatsapp'),
  },
  {
    id: 'mcp' as const,
    icon: Key,
    title: t('systemSettings.sections.mcp'),
  },
])

const whatsappConnectTabActive = computed(
  () => activeSection.value === 'whatsapp' && whatsappMainTab.value === 'connect',
)
const mailSmtpTabActive = computed(
  () => activeSection.value === 'mail' && mailMainTab.value === 'smtp',
)
const notifyChannelsSectionActive = computed(() => activeSection.value === 'notifyChannels')
const mcpSectionActive = computed(() => activeSection.value === 'mcp')
const showSettingsFooter = computed(() => {
  if (activeSection.value === 'whatsapp') return whatsappConnectTabActive.value
  if (activeSection.value === 'mail') return mailSmtpTabActive.value
  return true
})
const footerDirty = computed(() => {
  if (whatsappConnectTabActive.value) return whatsappConnectDirty.value
  if (notifyChannelsSectionActive.value) return openChannelsDirty.value
  if (mcpSectionActive.value) return mcpDirty.value
  return dirty.value
})
const footerSaving = computed(() => {
  if (whatsappConnectTabActive.value) return savingWhatsappConnect.value
  if (notifyChannelsSectionActive.value) return savingOpenChannels.value
  if (mcpSectionActive.value) return savingMcp.value
  return saving.value
})
const showFooterActions = computed(() => {
  if (mcpSectionActive.value) return canEditMcp.value
  return perms.update
})

function onWhatsappTabChange(tab: WhatsappMainTab) {
  whatsappMainTab.value = tab
}

function onMailTabChange(tab: MailMainTab) {
  mailMainTab.value = tab
}

const logoPreviewUrl = computed(
  () => form.branding.logoUrl || DEFAULT_LOGO,
)
/** 设置页预览用：跟表单当前 Logo 走，未保存也可去掉透明 PNG 方框 */
const logoPreviewFrameless = ref(false)
let logoPreviewProbeSeq = 0

watch(
  logoPreviewUrl,
  (url) => {
    const seq = ++logoPreviewProbeSeq
    void probeImageHasTransparency(url).then((hasAlpha) => {
      if (seq !== logoPreviewProbeSeq) return
      logoPreviewFrameless.value = hasAlpha
    })
  },
  { immediate: true },
)

function openLogoPreview() {
  if (!logoPreviewUrl.value) return
  logoPreviewVisible.value = true
}

function mailEqual(a: MailSmtpConfig, b: MailSmtpConfig) {
  return (
    a.host === b.host &&
    a.port === b.port &&
    a.secure === b.secure &&
    a.email === b.email &&
    a.fromName === b.fromName &&
    (a.fromNameEn || '') === (b.fromNameEn || '') &&
    a.password === b.password
  )
}

function brandingEqual(a: BrandingConfig, b: BrandingConfig) {
  return (
    (a.logoKey || '') === (b.logoKey || '') &&
    (a.themeColor || '').toLowerCase() === (b.themeColor || '').toLowerCase() &&
    (a.title || '') === (b.title || '') &&
    (a.subtitle || '') === (b.subtitle || '') &&
    (a.subtitleEn || '') === (b.subtitleEn || '')
  )
}

function markDirty() {
  dirty.value =
    Math.trunc(Number(form.rentInvoiceLeadDays)) !== snapshot.rentInvoiceLeadDays ||
    Math.trunc(Number(form.loginMaxFailedAttempts)) !== snapshot.loginMaxFailedAttempts ||
    Math.trunc(Number(form.loginLockoutMinutes)) !== snapshot.loginLockoutMinutes ||
    !!form.loginCaptchaEnabled !== !!snapshot.loginCaptchaEnabled ||
    !!form.loginIdleLogoutEnabled !== !!snapshot.loginIdleLogoutEnabled ||
    Math.trunc(Number(form.loginIdleLogoutMinutes)) !== snapshot.loginIdleLogoutMinutes ||
    !mailEqual(form.mailSmtp, snapshot.mailSmtp) ||
    !brandingEqual(form.branding, snapshot.branding)
}

function applyMail(src: MailSmtpConfig): MailSmtpConfig {
  return {
    host: src.host || '',
    port: Number(src.port) || 587,
    secure: !!src.secure,
    email: src.email || '',
    // 管理端回传明文，便于管理员点小眼睛核对
    password: String(src.password || ''),
    fromName: src.fromName || '',
    fromNameEn: src.fromNameEn || '',
    hasPassword: !!src.hasPassword,
  }
}

function applyBranding(src: BrandingConfig | null | undefined): BrandingConfig {
  const base = src || defaultBranding()
  return {
    logoKey: String(base.logoKey || ''),
    logoUrl: String(base.logoUrl || DEFAULT_LOGO) || DEFAULT_LOGO,
    themeColor: String(base.themeColor || DEFAULT_BRANDING.themeColor),
    title: String(base.title || DEFAULT_BRANDING.title),
    subtitle: String(base.subtitle || DEFAULT_BRANDING.subtitle),
    subtitleEn: String(base.subtitleEn || DEFAULT_BRANDING.subtitleEn),
  }
}

function applyWhatsappApi(src: WhatsappApiConfig | null | undefined): WhatsappApiConfig {
  const base = src || defaultWhatsappApi()
  return {
    ycloudApiUrl:
      String(base.ycloudApiUrl || '').trim().replace(/\/+$/, '') || DEFAULT_YCLOUD_API_URL,
    apiToken: String(base.apiToken || ''),
    hasApiToken: !!base.hasApiToken,
    webhookCallbackUrl: String(base.webhookCallbackUrl || DEFAULT_WA_CALLBACK_PATH),
    webhookVerifyToken: String(base.webhookVerifyToken || ''),
    hasWebhookVerifyToken: !!base.hasWebhookVerifyToken,
    webhookAppSecret: String(base.webhookAppSecret || ''),
    hasWebhookAppSecret: !!base.hasWebhookAppSecret,
    publicFileBaseUrl: String(base.publicFileBaseUrl || '').trim().replace(/\/+$/, ''),
  }
}

function whatsappConnectEqual(a: WhatsappApiConfig, b: WhatsappApiConfig) {
  return (
    String(a.ycloudApiUrl || '') === String(b.ycloudApiUrl || '') &&
    String(a.apiToken || '') === String(b.apiToken || '') &&
    String(a.webhookCallbackUrl || '') === String(b.webhookCallbackUrl || '') &&
    String(a.webhookVerifyToken || '') === String(b.webhookVerifyToken || '') &&
    String(a.webhookAppSecret || '') === String(b.webhookAppSecret || '') &&
    String(a.publicFileBaseUrl || '') === String(b.publicFileBaseUrl || '')
  )
}

function channelsEqual(a: OccupantNotifyChannel[], b: OccupantNotifyChannel[]) {
  if (a.length !== b.length) return false
  const sa = [...a].sort().join(',')
  const sb = [...b].sort().join(',')
  return sa === sb
}

function applySnapshot() {
  snapshot.rentInvoiceLeadDays = Math.trunc(Number(form.rentInvoiceLeadDays)) || 7
  snapshot.loginMaxFailedAttempts = Math.trunc(Number(form.loginMaxFailedAttempts)) || 5
  snapshot.loginLockoutMinutes = Math.trunc(Number(form.loginLockoutMinutes)) || 15
  snapshot.loginCaptchaEnabled = !!form.loginCaptchaEnabled
  snapshot.loginIdleLogoutEnabled = !!form.loginIdleLogoutEnabled
  snapshot.loginIdleLogoutMinutes = Math.trunc(Number(form.loginIdleLogoutMinutes)) || 30
  snapshot.mailSmtp = { ...form.mailSmtp }
  snapshot.branding = { ...form.branding }
  snapshot.whatsappApi = { ...form.whatsappApi }
  snapshot.openNotifyChannels = [...form.openNotifyChannels]
  snapshot.mcpPublicUrl = String(form.mcpPublicUrl || '').trim()
  snapshot.mcpServerName = String(form.mcpServerName || '').trim() || 'leapbud'
  dirty.value = false
  whatsappConnectDirty.value = false
  openChannelsDirty.value = false
  mcpDirty.value = false
}

function markMcpDirty() {
  mcpDirty.value =
    String(form.mcpPublicUrl || '').trim() !== String(snapshot.mcpPublicUrl || '').trim() ||
    String(form.mcpServerName || '').trim() !== String(snapshot.mcpServerName || '').trim()
}

function markWhatsappConnectDirty() {
  whatsappConnectDirty.value = !whatsappConnectEqual(form.whatsappApi, snapshot.whatsappApi)
}

function markOpenChannelsDirty() {
  openChannelsDirty.value = !channelsEqual(form.openNotifyChannels, snapshot.openNotifyChannels)
}

function secretPayload(value: string | undefined): string | undefined {
  const token = String(value || '')
  if (!token.trim() || token === PASSWORD_MASK) return undefined
  return token
}

function selectSection(id: SettingsSectionId) {
  activeSection.value = id
}

function apiErrorMessage(e: unknown, fallback: string) {
  const err = e as { response?: { data?: { message?: string | string[] } }; message?: string }
  const msg = err?.response?.data?.message
  if (Array.isArray(msg) && msg[0]) return String(msg[0])
  if (typeof msg === 'string' && msg.trim()) return msg
  if (err?.message?.trim()) return err.message
  return fallback
}

async function load() {
  loading.value = true
  try {
    const { data } = await fetchSystemSettings()
    form.rentInvoiceLeadDays = data.rentInvoiceLeadDays
    form.loginMaxFailedAttempts = data.loginMaxFailedAttempts ?? 5
    form.loginLockoutMinutes = data.loginLockoutMinutes ?? 15
    form.loginCaptchaEnabled = !!data.loginCaptchaEnabled
    form.loginIdleLogoutEnabled = !!data.loginIdleLogoutEnabled
    form.loginIdleLogoutMinutes = data.loginIdleLogoutMinutes ?? 30
    form.mailSmtp = applyMail(data.mailSmtp || defaultMail())
    form.branding = applyBranding(data.branding)
    form.whatsappApi = applyWhatsappApi(data.whatsappApi)
    form.openNotifyChannels = Array.isArray(data.openNotifyChannels)
      ? parseOccupantNotifyChannels(data.openNotifyChannels)
      : [...DEFAULT_OPEN_NOTIFY_CHANNELS]
    form.mcpPublicUrl = String(data.mcpPublicUrl || '').trim()
    form.mcpServerName = String(data.mcpServerName || '').trim() || 'leapbud'
    meta.updatedAt = data.updatedAt
    meta.updatedBy = data.updatedBy
    brandingStore.patchFromSettings(form.branding)
    applySnapshot()
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.loadFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    loading.value = false
  }
}

function resetForm() {
  form.rentInvoiceLeadDays = snapshot.rentInvoiceLeadDays
  form.loginMaxFailedAttempts = snapshot.loginMaxFailedAttempts
  form.loginLockoutMinutes = snapshot.loginLockoutMinutes
  form.loginCaptchaEnabled = snapshot.loginCaptchaEnabled
  form.loginIdleLogoutEnabled = snapshot.loginIdleLogoutEnabled
  form.loginIdleLogoutMinutes = snapshot.loginIdleLogoutMinutes
  form.mailSmtp = { ...snapshot.mailSmtp }
  form.branding = { ...snapshot.branding }
  dirty.value = false
}

function resetWhatsappConnectForm() {
  form.whatsappApi = { ...snapshot.whatsappApi }
  whatsappConnectDirty.value = false
}

function resetOpenChannelsForm() {
  form.openNotifyChannels = [...snapshot.openNotifyChannels]
  openChannelsDirty.value = false
}

function resetMcpForm() {
  form.mcpPublicUrl = snapshot.mcpPublicUrl
  form.mcpServerName = snapshot.mcpServerName
  mcpDirty.value = false
}

function resetFooterForm() {
  if (whatsappConnectTabActive.value) {
    resetWhatsappConnectForm()
    return
  }
  if (notifyChannelsSectionActive.value) {
    resetOpenChannelsForm()
    return
  }
  if (mcpSectionActive.value) {
    resetMcpForm()
    return
  }
  resetForm()
}

async function saveMcp() {
  if (!canEditMcp.value) return
  savingMcp.value = true
  try {
    const mcpServerName = String(form.mcpServerName || '').trim() || 'leapbud'
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(mcpServerName)) {
      await ElMessageBox.alert(t('systemSettings.mcpServerNameInvalid'), t('common.tip'), {
        type: 'warning',
      })
      return
    }
    const { data } = await updateMcpPublicUrlApi({
      mcpPublicUrl: String(form.mcpPublicUrl || '').trim().replace(/\/+$/, ''),
      mcpServerName,
    })
    form.mcpPublicUrl = String(data.mcpPublicUrl || '').trim()
    form.mcpServerName = String(data.mcpServerName || '').trim() || 'leapbud'
    meta.updatedAt = data.updatedAt
    meta.updatedBy = data.updatedBy
    snapshot.mcpPublicUrl = form.mcpPublicUrl
    snapshot.mcpServerName = form.mcpServerName
    mcpDirty.value = false
    await ElMessageBox.alert(t('systemSettings.saved'), t('common.tip'), { type: 'success' })
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.saveFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    savingMcp.value = false
  }
}

async function saveOpenNotifyChannels() {
  if (!perms.update) return
  savingOpenChannels.value = true
  try {
    const { data } = await updateOpenNotifyChannelsApi({
      channels: [...form.openNotifyChannels],
    })
    form.openNotifyChannels = Array.isArray(data.openNotifyChannels)
      ? parseOccupantNotifyChannels(data.openNotifyChannels)
      : [...form.openNotifyChannels]
    meta.updatedAt = data.updatedAt
    meta.updatedBy = data.updatedBy
    applySnapshot()
    await ElMessageBox.alert(t('systemSettings.saved'), t('common.tip'), { type: 'success' })
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.saveFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    savingOpenChannels.value = false
  }
}

async function saveWhatsappConnect() {
  if (!perms.update) return
  savingWhatsappConnect.value = true
  try {
    const { data } = await updateWhatsappApiApi({
      ycloudApiUrl:
        String(form.whatsappApi.ycloudApiUrl || '').trim().replace(/\/+$/, '') ||
        DEFAULT_YCLOUD_API_URL,
      apiToken: secretPayload(form.whatsappApi.apiToken),
      webhookCallbackUrl: String(form.whatsappApi.webhookCallbackUrl || '').trim(),
      webhookVerifyToken: secretPayload(form.whatsappApi.webhookVerifyToken),
      webhookAppSecret: secretPayload(form.whatsappApi.webhookAppSecret),
      publicFileBaseUrl: String(form.whatsappApi.publicFileBaseUrl || '').trim().replace(/\/+$/, ''),
    })
    form.whatsappApi = applyWhatsappApi(data.whatsappApi)
    meta.updatedAt = data.updatedAt
    meta.updatedBy = data.updatedBy
    snapshot.whatsappApi = { ...form.whatsappApi }
    whatsappConnectDirty.value = false
    await ElMessageBox.alert(t('systemSettings.saved'), t('common.tip'), { type: 'success' })
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.saveFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    savingWhatsappConnect.value = false
  }
}

function generateWebhookVerifyToken() {
  if (!perms.update) return
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  form.whatsappApi.webhookVerifyToken = Array.from(bytes, (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  markWhatsappConnectDirty()
}

async function copyWebhookCallbackUrl() {
  const url = String(form.whatsappApi.webhookCallbackUrl || '').trim() || DEFAULT_WA_CALLBACK_PATH
  try {
    await navigator.clipboard.writeText(url)
    await ElMessageBox.alert(t('systemSettings.whatsappCallbackCopied'), t('common.tip'), {
      type: 'success',
    })
  } catch {
    await ElMessageBox.alert(t('systemSettings.whatsappCallbackCopyFailed'), t('common.tip'), {
      type: 'error',
    })
  }
}

async function saveFooter() {
  if (whatsappConnectTabActive.value) {
    await saveWhatsappConnect()
    return
  }
  if (notifyChannelsSectionActive.value) {
    await saveOpenNotifyChannels()
    return
  }
  if (mcpSectionActive.value) {
    await saveMcp()
    return
  }
  await save()
}

function openLogoPicker() {
  if (!perms.update || uploadingLogo.value) return
  logoInputRef.value?.click()
}

async function onLogoFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !perms.update) return
  if (!file.type.startsWith('image/')) {
    await ElMessageBox.alert(t('systemSettings.logoInvalidType'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (file.size > 2 * 1024 * 1024) {
    await ElMessageBox.alert(t('systemSettings.logoTooLarge'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  uploadingLogo.value = true
  try {
    const { data } = await uploadAttachmentApi(file)
    form.branding.logoKey = data.storageKey
    form.branding.logoUrl = data.publicUrl || DEFAULT_LOGO
    markDirty()
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.logoUploadFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    uploadingLogo.value = false
  }
}

function onThemeColorPick(value: string | null) {
  form.branding.themeColor = value || DEFAULT_BRANDING.themeColor
  markDirty()
}

async function save() {
  if (!perms.update) return
  const days = Math.trunc(Number(form.rentInvoiceLeadDays))
  if (!Number.isFinite(days) || days < 1 || days > 90) {
    await ElMessageBox.alert(t('systemSettings.leadDaysInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const maxFailed = Math.trunc(Number(form.loginMaxFailedAttempts))
  if (!Number.isFinite(maxFailed) || maxFailed < 1 || maxFailed > 30) {
    await ElMessageBox.alert(t('systemSettings.loginMaxFailedInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const lockMinutes = Math.trunc(Number(form.loginLockoutMinutes))
  if (!Number.isFinite(lockMinutes) || lockMinutes < 1 || lockMinutes > 1440) {
    await ElMessageBox.alert(t('systemSettings.loginLockoutMinutesInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const idleMinutes = Math.trunc(Number(form.loginIdleLogoutMinutes))
  if (!Number.isFinite(idleMinutes) || idleMinutes < 1 || idleMinutes > 1440) {
    await ElMessageBox.alert(t('systemSettings.loginIdleLogoutMinutesInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  const host = form.mailSmtp.host.trim()
  const email = form.mailSmtp.email.trim()
  if (!host || !email) {
    await ElMessageBox.alert(t('systemSettings.mailRequired'), t('common.tip'), { type: 'warning' })
    return
  }
  const themeColor = String(form.branding.themeColor || '').trim()
  const title = String(form.branding.title || '').trim()
  const subtitle = String(form.branding.subtitle || '').trim()
  const subtitleEn = String(form.branding.subtitleEn || '').trim()
  if (!isHexColor(themeColor)) {
    await ElMessageBox.alert(t('systemSettings.themeColorInvalid'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  if (!title || !subtitle) {
    await ElMessageBox.alert(t('systemSettings.brandNameRequired'), t('common.tip'), {
      type: 'warning',
    })
    return
  }
  saving.value = true
  try {
    const pwd = form.mailSmtp.password
    const { data } = await updateSystemSettingsApi({
      rentInvoiceLeadDays: days,
      loginMaxFailedAttempts: maxFailed,
      loginLockoutMinutes: lockMinutes,
      loginCaptchaEnabled: !!form.loginCaptchaEnabled,
      loginIdleLogoutEnabled: !!form.loginIdleLogoutEnabled,
      loginIdleLogoutMinutes: idleMinutes,
      mailSmtp: {
        host,
        port: Math.trunc(Number(form.mailSmtp.port)) || 587,
        secure: !!form.mailSmtp.secure,
        email,
        // 空 / 掩码 → 不改库内密码；仅提交用户新输入的明文
        password: !pwd.trim() || pwd === PASSWORD_MASK ? undefined : pwd,
        fromName: form.mailSmtp.fromName.trim(),
        fromNameEn: form.mailSmtp.fromNameEn.trim(),
      },
      branding: {
        logoKey: form.branding.logoKey || '',
        themeColor: themeColor.toLowerCase(),
        title,
        subtitle,
        subtitleEn,
      },
    })
    form.rentInvoiceLeadDays = data.rentInvoiceLeadDays
    form.loginMaxFailedAttempts = data.loginMaxFailedAttempts ?? maxFailed
    form.loginLockoutMinutes = data.loginLockoutMinutes ?? lockMinutes
    form.loginCaptchaEnabled = !!data.loginCaptchaEnabled
    form.loginIdleLogoutEnabled = !!data.loginIdleLogoutEnabled
    form.loginIdleLogoutMinutes = data.loginIdleLogoutMinutes ?? idleMinutes
    form.mailSmtp = applyMail(data.mailSmtp || defaultMail())
    form.branding = applyBranding(data.branding)
    form.whatsappApi = applyWhatsappApi(data.whatsappApi)
    brandingStore.patchFromSettings(form.branding)
    meta.updatedAt = data.updatedAt
    meta.updatedBy = data.updatedBy
    applySnapshot()
    window.dispatchEvent(new CustomEvent('lb-login-options-changed'))
    await ElMessageBox.alert(t('systemSettings.saved'), t('common.tip'), { type: 'success' })
  } catch (e: unknown) {
    await ElMessageBox.alert(apiErrorMessage(e, t('systemSettings.saveFailed')), t('common.tip'), {
      type: 'error',
    })
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div v-loading="loading" class="system-settings">
    <aside class="system-settings__nav" :aria-label="t('menu.systemSettings')">
      <div class="system-settings__nav-title">{{ t('systemSettings.navTitle') }}</div>
      <button
        v-for="sec in sections"
        :key="sec.id"
        type="button"
        class="system-settings__nav-item"
        :class="{ 'is-active': activeSection === sec.id }"
        @click="selectSection(sec.id)"
      >
        <span class="system-settings__nav-icon" aria-hidden="true">
          <el-icon :size="19"><component :is="sec.icon" /></el-icon>
        </span>
        <span class="system-settings__nav-text">
          <span class="system-settings__nav-label">{{ sec.title }}</span>
        </span>
      </button>
    </aside>

    <div class="system-settings__main">
      <div
        class="system-settings__canvas"
        :class="{
          'system-settings__canvas--fill':
            activeSection === 'whatsapp' || activeSection === 'mail',
        }"
      >
        <el-form label-position="top" class="system-settings__form" @submit.prevent>
          <section v-if="activeSection === 'branding'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><Brush /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.branding') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.brandingDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>

            <div class="settings-card__body">
              <div class="field-grid">
                <div class="field-block field-block--logo">
                  <label class="field-block__label">
                    <span>{{ t('systemSettings.fields.brandLogo') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.brandLogo')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                  <div class="logo-row">
                    <button
                      type="button"
                      class="logo-preview"
                      :class="{ 'is-frameless': logoPreviewFrameless }"
                      :title="t('common.preview')"
                      :aria-label="t('common.preview')"
                      @click="openLogoPreview"
                    >
                      <img :src="logoPreviewUrl" alt="" />
                    </button>
                    <div class="logo-actions">
                      <input
                        ref="logoInputRef"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                        class="logo-file-input"
                        @change="onLogoFileChange"
                      />
                      <el-button
                        v-if="perms.update"
                        v-admin-glow="perms.codes.update"
                        type="primary"
                        plain
                        :loading="uploadingLogo"
                        @click="openLogoPicker"
                      >
                        <el-icon class="el-icon--left"><Plus /></el-icon>
                        {{ t('systemSettings.uploadLogo') }}
                      </el-button>
                      <p class="logo-hint">{{ t('systemSettings.logoHint') }}</p>
                    </div>
                  </div>
                </div>

                <div class="field-block">
                  <label class="field-block__label" for="ss-brand-theme">
                    <span>{{ t('systemSettings.fields.brandThemeColor') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.brandThemeColor')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                  <div class="theme-color-row">
                    <el-color-picker
                      id="ss-brand-theme"
                      v-model="form.branding.themeColor"
                      :disabled="!perms.update"
                      color-format="hex"
                      @change="onThemeColorPick"
                    />
                    <el-input
                      v-model="form.branding.themeColor"
                      class="theme-color-input"
                      :disabled="!perms.update"
                      maxlength="7"
                      placeholder="#0f4a32"
                      @input="markDirty"
                    />
                  </div>
                </div>

                <div class="field-block">
                  <label class="field-block__label" for="ss-brand-title">
                    <span>{{ t('systemSettings.fields.brandTitle') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.brandTitle')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                  <el-input
                    id="ss-brand-title"
                    v-model="form.branding.title"
                    :disabled="!perms.update"
                    maxlength="80"
                    @input="markDirty"
                  />
                </div>

                <div class="field-block">
                  <label class="field-block__label" for="ss-brand-subtitle">
                    <span>{{ t('systemSettings.fields.brandSubtitle') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.brandSubtitle')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                  <el-input
                    id="ss-brand-subtitle"
                    v-model="form.branding.subtitle"
                    :disabled="!perms.update"
                    maxlength="120"
                    @input="markDirty"
                  />
                </div>

                <div class="field-block">
                  <label class="field-block__label" for="ss-brand-subtitle-en">
                    <span>{{ t('systemSettings.fields.brandSubtitleEn') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.brandSubtitleEn')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                  <el-input
                    id="ss-brand-subtitle-en"
                    v-model="form.branding.subtitleEn"
                    :disabled="!perms.update"
                    maxlength="120"
                    @input="markDirty"
                  />
                </div>
              </div>
            </div>
          </section>

          <section v-else-if="activeSection === 'login'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><Lock /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.login') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.loginDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>

            <div class="settings-card__body">
              <div class="field-block field-block--inline">
                <div class="field-block__copy">
                  <label class="field-block__label" for="ss-login-max-failed">
                    <span>{{ t('systemSettings.fields.loginMaxFailedAttempts') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.loginMaxFailedAttempts')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                </div>
                <div class="field-block__control field-block__control--compact">
                  <el-input-number
                    id="ss-login-max-failed"
                    v-model="form.loginMaxFailedAttempts"
                    class="settings-num"
                    size="large"
                    :min="1"
                    :max="30"
                    :step="1"
                    :disabled="!perms.update"
                    controls-position="right"
                    @change="markDirty"
                  />
                  <span class="field-block__unit">{{ t('systemSettings.unit.times') }}</span>
                </div>
              </div>

              <div class="field-block field-block--inline">
                <div class="field-block__copy">
                  <label class="field-block__label" for="ss-login-lockout-minutes">
                    <span>{{ t('systemSettings.fields.loginLockoutMinutes') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.loginLockoutMinutes')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                </div>
                <div class="field-block__control field-block__control--compact">
                  <el-input-number
                    id="ss-login-lockout-minutes"
                    v-model="form.loginLockoutMinutes"
                    class="settings-num"
                    size="large"
                    :min="1"
                    :max="1440"
                    :step="1"
                    :disabled="!perms.update"
                    controls-position="right"
                    @change="markDirty"
                  />
                  <span class="field-block__unit">{{ t('systemSettings.unit.minutes') }}</span>
                </div>
              </div>

              <div class="field-block field-block--inline">
                <div class="field-block__copy">
                  <label class="field-block__label" for="ss-login-captcha">
                    <span>{{ t('systemSettings.fields.loginCaptchaEnabled') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.loginCaptchaEnabled')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                </div>
                <div class="field-block__control field-block__control--compact">
                  <el-switch
                    id="ss-login-captcha"
                    v-model="form.loginCaptchaEnabled"
                    :disabled="!perms.update"
                    @change="markDirty"
                  />
                </div>
              </div>

              <div class="field-block field-block--inline">
                <div class="field-block__copy">
                  <label class="field-block__label" for="ss-login-idle-logout">
                    <span>{{ t('systemSettings.fields.loginIdleLogoutEnabled') }}</span>
                    <el-tooltip
                      :content="t('systemSettings.hints.loginIdleLogoutEnabled')"
                      placement="top"
                      :fallback-placements="['top', 'left', 'right']"
                    >
                      <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                    </el-tooltip>
                  </label>
                </div>
                <div class="field-block__control field-block__control--compact">
                  <el-input-number
                    id="ss-login-idle-logout-minutes"
                    v-model="form.loginIdleLogoutMinutes"
                    class="settings-num"
                    size="large"
                    :min="1"
                    :max="1440"
                    :step="1"
                    :disabled="!perms.update || !form.loginIdleLogoutEnabled"
                    :aria-label="t('systemSettings.fields.loginIdleLogoutMinutes')"
                    controls-position="right"
                    @change="markDirty"
                  />
                  <span class="field-block__unit">{{ t('systemSettings.unit.minutes') }}</span>
                  <el-switch
                    id="ss-login-idle-logout"
                    v-model="form.loginIdleLogoutEnabled"
                    :disabled="!perms.update"
                    @change="markDirty"
                  />
                </div>
              </div>
            </div>
          </section>

          <section v-else-if="activeSection === 'notifyChannels'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><Promotion /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.notifyChannels') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.notifyChannelsDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>

            <div class="settings-card__body">
              <div class="open-channels-banner" role="note">
                <el-icon class="open-channels-banner__icon" :size="16"><InfoFilled /></el-icon>
                <p class="open-channels-banner__text">{{ t('systemSettings.openChannelsHint') }}</p>
              </div>

              <div class="open-channels-list" role="list">
                <div
                  v-for="ch in openChannelManageOptions"
                  :key="ch"
                  class="open-channel-row"
                  :class="[
                    `open-channel-row--${openChannelMeta[ch].tone}`,
                    {
                      'is-on': isOpenChannelOn(ch),
                      'is-soon': openChannelMeta[ch].soon,
                      'is-disabled': !perms.update,
                    },
                  ]"
                  role="listitem"
                >
                  <div class="open-channel-row__main">
                    <span class="open-channel-row__icon" aria-hidden="true">
                      <el-icon :size="18"><component :is="openChannelMeta[ch].icon" /></el-icon>
                    </span>
                    <div class="open-channel-row__copy">
                      <div class="open-channel-row__title-line">
                        <span class="open-channel-row__title">
                          {{ t(`occupant.notifyChannel.${ch}`) }}
                        </span>
                        <span v-if="openChannelMeta[ch].soon" class="open-channel-row__badge">
                          {{ t('systemSettings.openChannelSoon') }}
                        </span>
                      </div>
                      <p class="open-channel-row__desc">
                        {{ t(`systemSettings.openChannelDesc.${ch}`) }}
                      </p>
                    </div>
                  </div>
                  <el-switch
                    :model-value="isOpenChannelOn(ch)"
                    :disabled="!perms.update"
                    @change="(v: string | number | boolean) => setOpenChannelOn(ch, !!v)"
                  />
                </div>
              </div>
            </div>
          </section>

          <section v-else-if="activeSection === 'mail'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><Message /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.mail') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.mailDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>

            <div class="settings-card__body settings-card__body--fill">
              <MailSettingsPanel @tab-change="onMailTabChange">
                <template #smtp>
                  <div class="field-grid">
                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-host">
                        <span>{{ t('systemSettings.fields.mailHost') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailHost')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <el-input
                        id="ss-mail-host"
                        v-model="form.mailSmtp.host"
                        :disabled="!perms.update"
                        maxlength="200"
                        @input="markDirty"
                      />
                    </div>

                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-port">
                        <span>{{ t('systemSettings.fields.mailPort') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailPort')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <div class="field-block__control field-block__control--port">
                        <el-input-number
                          id="ss-mail-port"
                          v-model="form.mailSmtp.port"
                          class="settings-num settings-num--port"
                          size="large"
                          :min="1"
                          :max="65535"
                          :step="1"
                          :disabled="!perms.update"
                          controls-position="right"
                          @change="markDirty"
                        />
                        <div class="ssl-toggle">
                          <el-switch
                            v-model="form.mailSmtp.secure"
                            :disabled="!perms.update"
                            @change="markDirty"
                          />
                          <span class="ssl-toggle__text">{{ t('systemSettings.fields.mailSecure') }}</span>
                        </div>
                      </div>
                    </div>

                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-from-name">
                        <span>{{ t('systemSettings.fields.mailFromName') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailFromName')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <el-input
                        id="ss-mail-from-name"
                        v-model="form.mailSmtp.fromName"
                        :disabled="!perms.update"
                        maxlength="120"
                        @input="markDirty"
                      />
                    </div>

                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-from-name-en">
                        <span>{{ t('systemSettings.fields.mailFromNameEn') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailFromNameEn')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <el-input
                        id="ss-mail-from-name-en"
                        v-model="form.mailSmtp.fromNameEn"
                        :disabled="!perms.update"
                        maxlength="120"
                        @input="markDirty"
                      />
                    </div>

                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-email">
                        <span>{{ t('systemSettings.fields.mailEmail') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailEmail')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <el-input
                        id="ss-mail-email"
                        v-model="form.mailSmtp.email"
                        :disabled="!perms.update"
                        maxlength="200"
                        @input="markDirty"
                      />
                    </div>

                    <div class="field-block">
                      <label class="field-block__label" for="ss-mail-password">
                        <span>{{ t('systemSettings.fields.mailPassword') }}</span>
                        <el-tooltip
                          :content="t('systemSettings.hints.mailPassword')"
                          placement="top"
                          :fallback-placements="['top', 'left', 'right']"
                        >
                          <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                        </el-tooltip>
                      </label>
                      <el-input
                        id="ss-mail-password"
                        v-model="form.mailSmtp.password"
                        type="password"
                        show-password
                        :disabled="!perms.update"
                        maxlength="200"
                        :placeholder="
                          form.mailSmtp.hasPassword
                            ? t('systemSettings.mailPasswordKeep')
                            : t('systemSettings.mailPasswordPlaceholder')
                        "
                        @input="markDirty"
                      />
                    </div>
                  </div>
                </template>
              </MailSettingsPanel>
            </div>
          </section>

          <section v-else-if="activeSection === 'whatsapp'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><WhatsappIcon /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.whatsapp') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.whatsappDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>
            <div class="settings-card__body settings-card__body--fill">
              <WhatsappSettingsPanel @tab-change="onWhatsappTabChange">
                <template #connect>
                  <div class="wa-connect-block">
                    <h4 class="wa-connect-block__title">{{ t('systemSettings.whatsappConnect.apiGroup') }}</h4>
                    <div class="field-grid field-grid--single">
                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-ycloud-api-url">
                          <span>{{ t('systemSettings.fields.whatsappYcloudApiUrl') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappYcloudApiUrl')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <el-input
                          id="ss-wa-ycloud-api-url"
                          v-model="form.whatsappApi.ycloudApiUrl"
                          :disabled="!perms.update"
                          maxlength="500"
                          clearable
                          :placeholder="t('systemSettings.whatsappYcloudApiUrlPlaceholder')"
                          @input="markWhatsappConnectDirty"
                        />
                      </div>
                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-api-token">
                          <span>{{ t('systemSettings.fields.whatsappApiToken') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappApiToken')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <el-input
                          id="ss-wa-api-token"
                          v-model="form.whatsappApi.apiToken"
                          type="password"
                          show-password
                          :disabled="!perms.update"
                          maxlength="2000"
                          :placeholder="
                            form.whatsappApi.hasApiToken
                              ? t('systemSettings.whatsappApiTokenKeep')
                              : t('systemSettings.whatsappApiTokenPlaceholder')
                          "
                          @input="markWhatsappConnectDirty"
                        />
                      </div>
                    </div>
                  </div>

                  <div class="wa-connect-block">
                    <h4 class="wa-connect-block__title">{{ t('systemSettings.whatsappConnect.webhookGroup') }}</h4>
                    <div class="field-grid field-grid--single">
                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-webhook-callback">
                          <span>{{ t('systemSettings.fields.whatsappWebhookCallback') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappWebhookCallback')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <div class="wa-callback-row">
                          <el-input
                            id="ss-wa-webhook-callback"
                            v-model="form.whatsappApi.webhookCallbackUrl"
                            :disabled="!perms.update"
                            maxlength="500"
                            :placeholder="t('systemSettings.whatsappWebhookCallbackPlaceholder')"
                            @input="markWhatsappConnectDirty"
                          />
                          <el-button @click="copyWebhookCallbackUrl">
                            <el-icon class="el-icon--left"><DocumentCopy /></el-icon>
                            {{ t('common.copy') }}
                          </el-button>
                        </div>
                      </div>

                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-public-file-base">
                          <span>{{ t('systemSettings.fields.whatsappPublicFileBaseUrl') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappPublicFileBaseUrl')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <el-input
                          id="ss-wa-public-file-base"
                          v-model="form.whatsappApi.publicFileBaseUrl"
                          :disabled="!perms.update"
                          maxlength="500"
                          clearable
                          :placeholder="t('systemSettings.whatsappPublicFileBaseUrlPlaceholder')"
                          @input="markWhatsappConnectDirty"
                        />
                      </div>

                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-webhook-verify">
                          <span>{{ t('systemSettings.fields.whatsappWebhookVerifyToken') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappWebhookVerifyToken')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <div class="wa-callback-row">
                          <el-input
                            id="ss-wa-webhook-verify"
                            v-model="form.whatsappApi.webhookVerifyToken"
                            type="password"
                            show-password
                            :disabled="!perms.update"
                            maxlength="500"
                            :placeholder="
                              form.whatsappApi.hasWebhookVerifyToken
                                ? t('systemSettings.whatsappSecretKeep')
                                : t('systemSettings.whatsappWebhookVerifyTokenPlaceholder')
                            "
                            @input="markWhatsappConnectDirty"
                          />
                          <el-button
                            v-if="perms.update"
                            :disabled="!perms.update"
                            @click="generateWebhookVerifyToken"
                          >
                            {{ t('systemSettings.whatsappConnect.generateVerifyToken') }}
                          </el-button>
                        </div>
                      </div>

                      <div class="field-block">
                        <label class="field-block__label" for="ss-wa-webhook-secret">
                          <span>{{ t('systemSettings.fields.whatsappWebhookAppSecret') }}</span>
                          <el-tooltip
                            :content="t('systemSettings.hints.whatsappWebhookAppSecret')"
                            placement="top"
                            :fallback-placements="['top', 'left', 'right']"
                          >
                            <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                          </el-tooltip>
                        </label>
                        <el-input
                          id="ss-wa-webhook-secret"
                          v-model="form.whatsappApi.webhookAppSecret"
                          type="password"
                          show-password
                          :disabled="!perms.update"
                          maxlength="500"
                          :placeholder="
                            form.whatsappApi.hasWebhookAppSecret
                              ? t('systemSettings.whatsappSecretKeep')
                              : t('systemSettings.whatsappWebhookAppSecretPlaceholder')
                          "
                          @input="markWhatsappConnectDirty"
                        />
                      </div>
                    </div>
                  </div>
                </template>
              </WhatsappSettingsPanel>
            </div>
          </section>

          <section v-else-if="activeSection === 'mcp'" class="settings-card">
            <header class="settings-card__head">
              <div class="settings-card__icon" aria-hidden="true">
                <el-icon :size="19"><Key /></el-icon>
              </div>
              <div class="settings-card__head-text">
                <h3 class="settings-card__title">
                  <span>{{ t('systemSettings.sections.mcp') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.sections.mcpDesc')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="15"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </h3>
              </div>
            </header>

            <div class="settings-card__body">
              <p v-if="!canEditMcp" class="settings-inline-hint">
                {{ t('systemSettings.mcpSuperAdminOnly') }}
              </p>
              <div class="field-block">
                <label class="field-block__label" for="ss-mcp-public-url">
                  <span>{{ t('systemSettings.fields.mcpPublicUrl') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.hints.mcpPublicUrl')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </label>
                <el-input
                  id="ss-mcp-public-url"
                  v-model="form.mcpPublicUrl"
                  :disabled="!canEditMcp"
                  maxlength="500"
                  clearable
                  :placeholder="t('systemSettings.mcpPublicUrlPlaceholder')"
                  @input="markMcpDirty"
                />
              </div>
              <div class="field-block">
                <label class="field-block__label" for="ss-mcp-server-name">
                  <span>{{ t('systemSettings.fields.mcpServerName') }}</span>
                  <el-tooltip
                    :content="t('systemSettings.hints.mcpServerName')"
                    placement="top"
                    :fallback-placements="['top', 'left', 'right']"
                  >
                    <el-icon class="settings-tip" :size="16"><QuestionFilled /></el-icon>
                  </el-tooltip>
                </label>
                <el-input
                  id="ss-mcp-server-name"
                  v-model="form.mcpServerName"
                  :disabled="!canEditMcp"
                  maxlength="64"
                  clearable
                  :placeholder="t('systemSettings.mcpServerNamePlaceholder')"
                  @input="markMcpDirty"
                />
              </div>
            </div>
          </section>
        </el-form>
      </div>

      <footer v-if="showSettingsFooter" class="system-settings__footer">
        <div class="system-settings__meta">
          <template v-if="meta.updatedAt">
            {{
              t('systemSettings.lastUpdated', {
                by: meta.updatedBy || '—',
                at: formatDateTime(meta.updatedAt),
              })
            }}
          </template>
          <span v-if="footerDirty" class="system-settings__dirty">{{ t('systemSettings.unsaved') }}</span>
        </div>
        <div v-if="showFooterActions" class="system-settings__actions">
          <el-button :disabled="!footerDirty || footerSaving" @click="resetFooterForm">
            <el-icon class="el-icon--left"><RefreshRight /></el-icon>
            {{ t('systemSettings.reset') }}
          </el-button>
          <el-button
            v-if="!mcpSectionActive"
            v-admin-glow="perms.codes.update"
            type="primary"
            class="lb-btn-primary"
            :loading="footerSaving"
            :disabled="!footerDirty"
            @click="saveFooter"
          >
            {{ t('common.save') }}
          </el-button>
          <el-button
            v-else
            type="primary"
            class="lb-btn-primary"
            :loading="footerSaving"
            :disabled="!footerDirty"
            @click="saveFooter"
          >
            {{ t('common.save') }}
          </el-button>
        </div>
      </footer>
    </div>

    <Teleport to="body">
      <AttachmentImageViewer
        v-if="logoPreviewVisible && logoPreviewUrl"
        :url-list="[logoPreviewUrl]"
        @close="logoPreviewVisible = false"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.system-settings {
  --ss-body: 0.92rem;
  --ss-label: 0.95rem;
  --ss-muted: 0.88rem;
  display: grid;
  grid-template-columns: 196px minmax(0, 1fr);
  gap: 18px;
  align-items: stretch;
  width: 100%;
  height: 100%;
  min-height: 0;
  font-size: var(--ss-body);
}

/* 小屏（约 14 寸笔记本）：设置分类侧栏略收窄，给右侧表格更多横向空间 */
@media (max-width: 1439.98px) {
  .system-settings {
    grid-template-columns: 168px minmax(0, 1fr);
    gap: 12px;
  }

  .system-settings__nav {
    padding: 8px;
  }

  .system-settings__nav-item {
    gap: 8px;
    padding: 8px;
  }

  .system-settings__nav-icon {
    width: 30px;
    height: 30px;
  }

  .system-settings__nav-desc {
    display: none;
  }
}

.system-settings__nav {
  align-self: stretch;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 10px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
  background:
    linear-gradient(165deg, color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #f7f7f7) 0%, #ffffff 55%),
    #fff;
  box-shadow: 0 8px 24px color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, transparent);
}

.system-settings__nav-title {
  margin: 2px 8px 12px;
  font-size: var(--ss-label);
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--lb-muted, #666);
}

.system-settings__nav-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  margin: 0 0 4px;
  padding: 10px 10px;
  border: 0;
  border-radius: 11px;
  background: transparent;
  color: var(--lb-ink, #1a1a1a);
  text-align: left;
  cursor: pointer;
  transition:
    background 0.16s ease,
    box-shadow 0.16s ease,
    color 0.16s ease;
}

.system-settings__nav-item:hover {
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, transparent);
}

.system-settings__nav-item.is-active {
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
  box-shadow: inset 3px 0 0 var(--lb-brand, #0f4a32);
  color: var(--lb-brand, #0f4a32);
}

.system-settings__nav-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 9px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
  color: var(--lb-brand, #0f4a32);
}

.system-settings__nav-item.is-active .system-settings__nav-icon {
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 16%, #fff);
  color: var(--lb-brand, #0f4a32);
}

.system-settings__nav-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-top: 2px;
}

.system-settings__nav-label {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
}

.system-settings__nav-desc {
  font-size: 13px;
  line-height: 1.4;
  color: #888;
}

.system-settings__nav-item.is-active .system-settings__nav-desc {
  color: color-mix(in srgb, var(--lb-brand, #0f4a32) 45%, #888);
}

.system-settings__main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.system-settings__canvas {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  overflow: auto;
  padding-right: 2px;
}

.system-settings__canvas--fill {
  overflow: hidden;
}

.system-settings__canvas--fill .system-settings__form,
.system-settings__canvas--fill .settings-card {
  min-height: 0;
  height: 100%;
}

.system-settings__form {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: 14px;
  min-height: 100%;
}

.settings-card {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 100%;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
  background: #fff;
  box-shadow:
    0 1px 0 rgb(255 255 255 / 80%) inset,
    0 10px 28px color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, transparent);
  overflow: hidden;
  scroll-margin-top: 14px;
}

.settings-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 8%, #ebebeb);
  /* 勿再叠旧橙色 radial（accent #d9822b）；仅中性浅灰 + 主题淡染 */
  background: linear-gradient(
    180deg,
    #fafafa 0%,
    color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f5f5f5) 100%
  );
}

.settings-card__icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  flex-shrink: 0;
  color: var(--lb-brand, #0f4a32);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #fff);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, transparent);
}

.settings-card__icon--accent {
  color: var(--lb-accent, #d9822b);
  background: color-mix(in srgb, var(--lb-accent, #d9822b) 14%, #fff);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-accent, #d9822b) 18%, transparent);
}

.settings-card__head-text {
  min-width: 0;
  display: flex;
  align-items: center;
}

.settings-card__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 1.08rem;
  font-weight: 750;
  line-height: 1.2;
  color: var(--lb-ink, #1a1a1a);
  letter-spacing: 0.01em;
}

.settings-tip {
  color: #8a8a8a;
  cursor: help;
  flex-shrink: 0;
  vertical-align: middle;
}

.settings-tip:hover {
  color: var(--lb-brand, #0f4a32);
}

.settings-card__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 16px 18px 18px;
}

.settings-inline-hint {
  margin: 0 0 12px;
  font-size: 0.82rem;
  line-height: 1.45;
  color: var(--lb-muted, #666);
}

.settings-card__body--fill {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* WhatsApp 等满高面板：收紧标题栏与内容（Tab）间距；用完整 padding 避免被媒体查询简写冲掉 */
  padding: 8px 18px 18px;
}

.settings-card__body--fill > * {
  flex: 1;
  min-height: 0;
}

.wa-connect-block + .wa-connect-block {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e8e8e8);
}

.wa-connect-block__title {
  margin: 0 0 12px;
  font-size: var(--ss-label);
  font-weight: 700;
  color: var(--lb-ink, #1a1a1a);
}

.wa-callback-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.wa-callback-row > :deep(.el-input) {
  flex: 1 1 auto;
  min-width: 0;
}

.wa-callback-row > .el-button {
  flex: 0 0 auto;
}

.field-hint {
  margin: 8px 0 0;
  font-size: var(--ss-muted);
  line-height: 1.45;
  color: var(--lb-muted, #666);
}

/* 小屏（笔记本宽度）：一行两列；大屏（≥1440）：单列通栏 */
.field-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px 14px;
}

.field-grid--single {
  grid-template-columns: 1fr;
}

@media (min-width: 1440px) {
  .field-grid {
    grid-template-columns: 1fr;
  }
}

.field-block {
  min-width: 0;
}

.field-block--logo {
  grid-column: 1 / -1;
}

.logo-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.logo-preview {
  width: 72px;
  height: 72px;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  border-radius: 14px;
  overflow: hidden;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  box-shadow: 0 8px 20px color-mix(in srgb, var(--lb-brand, #0f4a32) 8%, transparent);
  cursor: zoom-in;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.logo-preview:hover {
  border-color: color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #e0e0e0);
  box-shadow: 0 10px 24px color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, transparent);
}

.logo-preview:focus-visible {
  outline: 2px solid var(--lb-brand, #0f4a32);
  outline-offset: 2px;
}

.logo-preview.is-frameless {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.logo-preview.is-frameless:hover {
  border-color: color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #e0e0e0);
  box-shadow: none;
}

.logo-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  pointer-events: none;
}

.logo-preview.is-frameless img {
  object-fit: contain;
  filter: drop-shadow(0 4px 10px color-mix(in srgb, var(--lb-brand, #0f4a32) 16%, transparent));
}

.logo-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.logo-file-input {
  display: none;
}

.logo-hint {
  margin: 4px 0 0;
  width: 100%;
  font-size: var(--ss-muted);
  color: var(--lb-muted, #666);
  line-height: 1.45;
}

.theme-color-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.theme-color-input {
  width: 140px;
}

.field-block--inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
}

.settings-card__body > .field-block--inline + .field-block--inline {
  margin-top: 12px;
}

.settings-card__body > .field-block + .field-block {
  margin-top: 14px;
}

.field-block__copy {
  min-width: 0;
  flex: 1;
}

.field-block__label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0 0 8px;
  font-size: var(--ss-label);
  font-weight: 700;
  color: var(--lb-ink, #1a1a1a);
  line-height: 1.35;
}

.field-block--inline .field-block__label {
  margin-bottom: 0;
}

.field-block__control {
  display: flex;
  align-items: center;
  gap: 10px;
}

.field-block__control--compact {
  flex-shrink: 0;
}

.field-block__control--compact :deep(.el-switch) {
  margin-left: 4px;
}

.field-block__control--port {
  flex-wrap: wrap;
  align-items: center;
}

.field-block__unit {
  font-size: var(--ss-body);
  font-weight: 650;
  color: var(--lb-muted, #666);
  white-space: nowrap;
  line-height: 40px;
}

.open-channels-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, #f7faf8);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e8eee9);
}

.open-channels-banner__icon {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--lb-brand, #0f4a32);
}

.open-channels-banner__text {
  margin: 0;
  font-size: var(--ss-muted);
  color: var(--lb-muted, #555);
  line-height: 1.5;
}

.open-channels-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.open-channel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.open-channel-row.is-on {
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 7%, #fff);
  border-color: color-mix(in srgb, var(--lb-brand, #0f4a32) 22%, #e0e0e0);
  box-shadow: 0 1px 0 color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, transparent);
}

.open-channel-row.is-disabled {
  opacity: 0.72;
}

.open-channel-row__main {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.open-channel-row__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 10px;
  color: var(--lb-brand, #0f4a32);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e8e8e8);
}

.open-channel-row--whatsapp .open-channel-row__icon {
  color: #1faa59;
  background: color-mix(in srgb, #25d366 14%, #fff);
  border-color: color-mix(in srgb, #25d366 22%, #e8e8e8);
}

.open-channel-row--sms .open-channel-row__icon {
  color: #5b6b7a;
  background: color-mix(in srgb, #5b6b7a 10%, #fff);
  border-color: color-mix(in srgb, #5b6b7a 16%, #e8e8e8);
}

.open-channel-row--sms:not(.is-on) {
  opacity: 0.92;
}

.open-channel-row__copy {
  min-width: 0;
}

.open-channel-row__title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.open-channel-row__title {
  font-size: var(--ss-label);
  font-weight: 700;
  color: #1f2a24;
  line-height: 1.3;
}

.open-channel-row__badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 650;
  letter-spacing: 0.02em;
  color: #6b7280;
  background: color-mix(in srgb, #6b7280 10%, #fff);
  border: 1px solid color-mix(in srgb, #6b7280 16%, #e5e7eb);
}

.open-channel-row__desc {
  margin: 4px 0 0;
  font-size: var(--ss-muted);
  color: var(--lb-muted, #666);
  line-height: 1.45;
}

.ssl-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f5f5f5);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  box-sizing: border-box;
}

.ssl-toggle__text {
  font-size: var(--ss-body);
  font-weight: 650;
  color: var(--lb-muted, #666);
}

.field-block > :deep(.el-input) {
  width: 100%;
  font-size: var(--ss-body);
}

.field-block :deep(.el-input__inner) {
  font-size: var(--ss-body);
}

.field-block :deep(.el-input__wrapper) {
  border-radius: 10px;
  min-height: 40px;
  height: 40px;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #d8d8d8) inset;
  background: #fff;
}

.field-block :deep(.el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #b8b8b8) inset;
}

.field-block :deep(.el-input__wrapper.is-focus) {
  box-shadow:
    0 0 0 1px var(--lb-brand, #0f4a32) inset,
    0 0 0 3px color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, transparent);
}

/* 数字框与普通输入框同高 40px */
.field-block :deep(.settings-num.el-input-number) {
  --el-input-height: 40px;
  --el-component-size: 40px;
  --el-input-number-controls-height: 19px;
  width: 148px;
  height: 40px;
  line-height: 40px;
}

.field-block :deep(.settings-num .el-input) {
  height: 40px;
  line-height: 40px;
}

.field-block :deep(.settings-num .el-input__wrapper) {
  height: 40px !important;
  min-height: 40px !important;
  padding-left: 12px;
  padding-right: 34px;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #d8d8d8) inset !important;
}

.field-block :deep(.settings-num .el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--lb-brand, #0f4a32) 28%, #b8b8b8) inset !important;
}

.field-block :deep(.settings-num .el-input__wrapper.is-focus) {
  box-shadow:
    0 0 0 1px var(--lb-brand, #0f4a32) inset,
    0 0 0 3px color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, transparent) !important;
}

.field-block :deep(.settings-num .el-input__inner) {
  height: 38px;
  line-height: 38px;
  text-align: left;
  font-size: var(--ss-body);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  color: var(--lb-ink, #1a1a1a);
}

.field-block :deep(.settings-num .el-input-number__increase),
.field-block :deep(.settings-num .el-input-number__decrease) {
  width: 28px;
  height: var(--el-input-number-controls-height);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 4%, #f5f5f5);
  border-left: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  color: var(--lb-muted, #666);
}

.field-block :deep(.settings-num .el-input-number__increase) {
  border-top-right-radius: 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  top: 1px;
}

.field-block :deep(.settings-num .el-input-number__decrease) {
  border-bottom-right-radius: 10px;
  bottom: 1px;
  top: auto;
}

.field-block :deep(.settings-num .el-input-number__increase:hover),
.field-block :deep(.settings-num .el-input-number__decrease:hover) {
  color: var(--lb-brand, #0f4a32);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #fff);
}

.field-block :deep(.settings-num.is-controls-right .el-input__wrapper) {
  padding-right: 34px;
}

.system-settings__footer {
  flex: 0 0 auto;
  z-index: 2;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e6e6e6);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #f7f7f7);
  box-shadow: 0 -6px 20px color-mix(in srgb, var(--lb-brand, #0f4a32) 6%, transparent);
}

.system-settings__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  font-size: var(--ss-muted);
  font-weight: 500;
  color: var(--lb-muted, #666);
}

.system-settings__dirty {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  color: #8a5a12;
  background: #f8ecd6;
}

.system-settings__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.system-settings__actions :deep(.el-button) {
  font-size: var(--ss-body);
}

.system-settings__actions :deep(.lb-btn-primary) {
  --el-button-bg-color: var(--lb-accent);
  --el-button-border-color: var(--lb-accent);
  --el-button-hover-bg-color: var(--lb-accent-hover);
  --el-button-hover-border-color: var(--lb-accent-hover);
  --el-button-active-bg-color: var(--lb-accent-hover);
  --el-button-active-border-color: var(--lb-accent-hover);
  font-weight: 650;
  min-width: 96px;
}

.logo-actions :deep(.el-button) {
  font-size: var(--ss-body);
}

@media (max-width: 900px) {
  .system-settings {
    grid-template-columns: 1fr;
    height: 100%;
    min-height: 0;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .system-settings__nav {
    align-self: stretch;
    height: auto;
    max-height: none;
    overflow: visible;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 10px;
  }

  .system-settings__nav-title {
    width: 100%;
    margin: 0 4px 4px;
  }

  .system-settings__nav-item {
    flex: 1 1 150px;
    margin: 0;
  }

  .system-settings__nav-desc {
    display: none;
  }

  .field-block--inline {
    flex-direction: column;
    align-items: stretch;
  }

  .field-block__control--compact {
    justify-content: flex-start;
  }
}

@media (max-height: 900px) {
  .system-settings {
    --ss-body: 0.88rem;
    --ss-label: 0.9rem;
    --ss-muted: 0.84rem;
  }

  .system-settings__nav-label {
    font-size: 14px;
  }

  .system-settings__nav-desc {
    font-size: 12.5px;
  }

  .settings-card__title {
    font-size: 1rem;
  }

  .settings-card__body {
    padding: 14px 16px 16px;
  }

  .settings-card__body--fill {
    padding: 6px 16px 16px;
  }

  .field-grid {
    gap: 14px 12px;
  }
}
</style>
