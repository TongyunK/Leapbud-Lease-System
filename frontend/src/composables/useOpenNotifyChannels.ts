import { computed, onMounted, ref } from 'vue'
import { fetchOpenNotifyChannelsApi } from '@/api/system-settings'
import {
  DEFAULT_OPEN_NOTIFY_CHANNELS,
  defaultOccupantNotifyChannelsForOpen,
  occupantNotifyChannelOptionsForOpen,
  parseOccupantNotifyChannels,
  type OccupantNotifyChannel,
} from '@/constants/notifyChannels'

/**
 * 加载系统已开放的通知渠道（轻量接口，登录即可）。
 * 联络人／定时任务表单筛选用。
 */
export function useOpenNotifyChannels(opts?: { immediate?: boolean }) {
  const openNotifyChannels = ref<OccupantNotifyChannel[]>([...DEFAULT_OPEN_NOTIFY_CHANNELS])
  const openNotifyChannelsLoading = ref(false)
  const openNotifyChannelsLoaded = ref(false)

  const occupantChannelOptions = computed(() =>
    occupantNotifyChannelOptionsForOpen(openNotifyChannels.value),
  )

  const defaultOccupantChannels = computed(() =>
    defaultOccupantNotifyChannelsForOpen(openNotifyChannels.value),
  )

  function isChannelOpen(ch: OccupantNotifyChannel) {
    return openNotifyChannels.value.includes(ch)
  }

  async function loadOpenNotifyChannels() {
    openNotifyChannelsLoading.value = true
    try {
      const { data } = await fetchOpenNotifyChannelsApi()
      if (Array.isArray(data?.channels)) {
        openNotifyChannels.value = parseOccupantNotifyChannels(data.channels)
      } else {
        openNotifyChannels.value = [...DEFAULT_OPEN_NOTIFY_CHANNELS]
      }
      openNotifyChannelsLoaded.value = true
    } catch {
      openNotifyChannels.value = [...DEFAULT_OPEN_NOTIFY_CHANNELS]
      openNotifyChannelsLoaded.value = true
    } finally {
      openNotifyChannelsLoading.value = false
    }
  }

  if (opts?.immediate !== false) {
    onMounted(() => {
      void loadOpenNotifyChannels()
    })
  }

  return {
    openNotifyChannels,
    openNotifyChannelsLoading,
    openNotifyChannelsLoaded,
    occupantChannelOptions,
    defaultOccupantChannels,
    isChannelOpen,
    loadOpenNotifyChannels,
  }
}
