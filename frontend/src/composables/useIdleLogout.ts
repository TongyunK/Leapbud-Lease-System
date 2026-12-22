import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useUserStore } from '@/stores/user'
import { fetchLoginOptionsApi } from '@/api/auth'

const LAST_ACTIVITY_KEY = 'lb_last_activity'
const TOKEN_KEY = 'lb_token'
const OPTIONS_EVENT = 'lb-login-options-changed'
const ACTIVITY_THROTTLE_MS = 1000
const CHECK_INTERVAL_MS = 5000
const OPTIONS_POLL_MS = 30000
const DEFAULT_IDLE_MINUTES = 30

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'pointerdown',
  'pointermove',
  'keydown',
  'wheel',
  'scroll',
  'touchstart',
]

function readLastActivity(): number {
  const n = Number(localStorage.getItem(LAST_ACTIVITY_KEY))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function writeLastActivity(ts: number) {
  localStorage.setItem(LAST_ACTIVITY_KEY, String(ts))
}

/** 登入成功後從現在起算無操作時長 */
export function markIdleActivityNow() {
  writeLastActivity(Date.now())
}

export function useIdleLogout(opts: {
  onIdle: () => void | Promise<void>
  onSessionLost?: () => void | Promise<void>
}) {
  const userStore = useUserStore()
  let enabled = false
  let minutes = DEFAULT_IDLE_MINUTES
  let lastWriteAt = 0
  let checking = false
  let loggingOut = false
  let checkTimer: number | null = null
  let pollTimer: number | null = null

  function timeoutMs() {
    return Math.max(1, minutes) * 60 * 1000
  }

  function touchActivity(force = false) {
    if (!userStore.isLoggedIn || loggingOut) return
    const now = Date.now()
    if (!force && now - lastWriteAt < ACTIVITY_THROTTLE_MS) return
    lastWriteAt = now
    writeLastActivity(now)
  }

  async function loadOptions() {
    try {
      const { data } = await fetchLoginOptionsApi()
      enabled = !!data.idleLogoutEnabled
      const n = Math.trunc(Number(data.idleLogoutMinutes))
      minutes = Number.isFinite(n) && n >= 1 ? Math.min(1440, n) : DEFAULT_IDLE_MINUTES
    } catch {
      /* 保持上次配置；拉取失敗不改變現有開關 */
    }
    void checkIdle()
  }

  async function triggerIdleLogout() {
    if (loggingOut || !userStore.isLoggedIn) return
    loggingOut = true
    try {
      await opts.onIdle()
    } finally {
      loggingOut = false
    }
  }

  async function checkIdle() {
    if (checking || loggingOut || !userStore.isLoggedIn) return
    if (!enabled) return
    checking = true
    try {
      let last = readLastActivity()
      if (!last) {
        writeLastActivity(Date.now())
        return
      }
      if (Date.now() - last >= timeoutMs()) {
        await triggerIdleLogout()
      }
    } finally {
      checking = false
    }
  }

  function onActivity() {
    touchActivity()
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') void checkIdle()
  }

  function onStorage(ev: StorageEvent) {
    if (ev.key === TOKEN_KEY && !ev.newValue && userStore.isLoggedIn) {
      void (opts.onSessionLost ?? opts.onIdle)()
      return
    }
    if (ev.key === LAST_ACTIVITY_KEY) void checkIdle()
  }

  function startWatchers() {
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { capture: true, passive: true })
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('storage', onStorage)
    window.addEventListener(OPTIONS_EVENT, loadOptions)
    if (checkTimer == null) {
      checkTimer = window.setInterval(() => void checkIdle(), CHECK_INTERVAL_MS)
    }
    if (pollTimer == null) {
      pollTimer = window.setInterval(() => void loadOptions(), OPTIONS_POLL_MS)
    }
  }

  function stopWatchers() {
    for (const name of ACTIVITY_EVENTS) {
      window.removeEventListener(name, onActivity, true)
    }
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(OPTIONS_EVENT, loadOptions)
    if (checkTimer != null) {
      window.clearInterval(checkTimer)
      checkTimer = null
    }
    if (pollTimer != null) {
      window.clearInterval(pollTimer)
      pollTimer = null
    }
  }

  onMounted(() => {
    startWatchers()
    if (userStore.isLoggedIn) void loadOptions()
  })

  onBeforeUnmount(() => {
    stopWatchers()
  })

  watch(
    () => userStore.isLoggedIn,
    (loggedIn) => {
      if (loggedIn) {
        if (!readLastActivity()) markIdleActivityNow()
        void loadOptions()
      } else {
        enabled = false
      }
    },
  )
}
