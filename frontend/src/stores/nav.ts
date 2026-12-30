import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchNavMenus } from '@/api/menus'
import type { MenuRecord } from '@/types/menu'

function collectRouteNames(nodes: MenuRecord[], out = new Set<string>()) {
  for (const n of nodes) {
    if (n.type === 'menu' && n.routeName) out.add(n.routeName)
    if (n.children?.length) collectRouteNames(n.children, out)
  }
  return out
}

function findOpenIds(nodes: MenuRecord[], routeName: string, trail: string[] = []): string[] | null {
  for (const n of nodes) {
    const next = [...trail, n.id]
    if (n.type === 'menu' && n.routeName === routeName) return trail
    if (n.children?.length) {
      const hit = findOpenIds(n.children, routeName, next)
      if (hit) return hit
    }
  }
  return null
}

function navSignature(nodes: MenuRecord[]): string {
  const walk = (list: MenuRecord[]): unknown[] =>
    list.map((n) => [
      n.id,
      n.parentId,
      n.type,
      n.name,
      n.nameEn,
      n.nameKey,
      n.routeName,
      n.path,
      n.icon,
      n.sortOrder,
      n.active,
      walk(n.children || []),
    ])
  return JSON.stringify(walk(nodes))
}

export const useNavStore = defineStore('nav', () => {
  const tree = ref<MenuRecord[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const revision = ref(0)

  const routeNames = computed(() => collectRouteNames(tree.value))

  let inflight: Promise<void> | null = null
  let loadSeq = 0

  async function loadNav() {
    if (inflight) return inflight
    const seq = ++loadSeq
    loading.value = true
    inflight = (async () => {
      try {
        const { data } = await fetchNavMenus()
        if (seq !== loadSeq) return
        const next = Array.isArray(data) ? data : []
        const changed = navSignature(next) !== navSignature(tree.value)
        tree.value = next
        loaded.value = true
        // 仅在菜单树实际变化时递增，避免每次切页重挂侧栏造成闪烁
        if (changed) revision.value += 1
      } catch {
        if (seq !== loadSeq) return
        // 刷新失败时保留已展示菜单，避免侧栏被清空后路由误判无权限
        if (!loaded.value) tree.value = []
      } finally {
        if (seq === loadSeq) {
          loading.value = false
          inflight = null
        }
      }
    })()
    return inflight
  }

  function clear() {
    loadSeq += 1
    inflight = null
    tree.value = []
    loaded.value = false
    loading.value = false
    revision.value += 1
  }

  function openIdsForRoute(routeName: string): string[] {
    return findOpenIds(tree.value, routeName) || []
  }

  function hasRoute(routeName: string) {
    return routeNames.value.has(routeName)
  }

  return {
    tree,
    loading,
    loaded,
    revision,
    routeNames,
    loadNav,
    clear,
    openIdsForRoute,
    hasRoute,
  }
})
