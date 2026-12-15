<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'

const props = defineProps<{
  /** 内容变化时重测（如 chips 数量／文案） */
  watchKey?: string | number | boolean | null
}>()

const { t } = useI18n()

const railRef = ref<HTMLElement | null>(null)
const overflow = ref(false)
const canPrev = ref(false)
const canNext = ref(false)
const thumbLeft = ref(0)
const thumbWidth = ref(0)

let chipsEl: HTMLElement | null = null
let ro: ResizeObserver | null = null
let mo: MutationObserver | null = null

const thumbStyle = computed(() => ({
  left: `${thumbLeft.value}px`,
  width: `${Math.max(thumbWidth.value, 12)}px`,
}))

function resolveChipsEl(): HTMLElement | null {
  const rail = railRef.value
  if (!rail) return null
  return rail.querySelector('.building-chips') as HTMLElement | null
}

function updateScrollState() {
  const el = chipsEl
  if (!el) {
    overflow.value = false
    canPrev.value = false
    canNext.value = false
    return
  }
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
  const overflowing = maxScroll > 2
  overflow.value = overflowing
  if (!overflowing) {
    canPrev.value = false
    canNext.value = false
    thumbLeft.value = 0
    thumbWidth.value = 0
    return
  }
  const left = el.scrollLeft
  canPrev.value = left > 1
  canNext.value = left < maxScroll - 1
  const track = Math.max((railRef.value?.clientWidth ?? el.clientWidth) - 44, 1)
  const ratio = el.clientWidth / Math.max(el.scrollWidth, 1)
  thumbWidth.value = Math.max(12, track * ratio)
  thumbLeft.value = maxScroll > 0 ? (left / maxScroll) * (track - thumbWidth.value) : 0
}

function bindChips() {
  const next = resolveChipsEl()
  if (chipsEl === next) {
    updateScrollState()
    return
  }
  if (chipsEl) {
    chipsEl.removeEventListener('scroll', updateScrollState)
    ro?.unobserve(chipsEl)
  }
  chipsEl = next
  if (!chipsEl) {
    updateScrollState()
    return
  }
  chipsEl.addEventListener('scroll', updateScrollState, { passive: true })
  ro?.observe(chipsEl)
  updateScrollState()
}

function scrollByDir(dir: -1 | 1) {
  if (!chipsEl) return
  const step = Math.max(120, Math.floor(chipsEl.clientWidth * 0.7))
  chipsEl.scrollBy({ left: dir * step, behavior: 'smooth' })
}

function remountObservers() {
  ro?.disconnect()
  mo?.disconnect()
  ro = new ResizeObserver(() => updateScrollState())
  if (railRef.value) ro.observe(railRef.value)
  bindChips()
  mo = new MutationObserver(() => {
    bindChips()
    void nextTick(() => updateScrollState())
  })
  if (railRef.value) {
    mo.observe(railRef.value, { childList: true, subtree: true, characterData: true })
  }
}

onMounted(() => {
  remountObservers()
  window.addEventListener('resize', updateScrollState, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateScrollState)
  chipsEl?.removeEventListener('scroll', updateScrollState)
  ro?.disconnect()
  mo?.disconnect()
  ro = null
  mo = null
  chipsEl = null
})

watch(
  () => props.watchKey,
  () => {
    void nextTick(() => {
      bindChips()
      updateScrollState()
    })
  },
)
</script>

<template>
  <div
    ref="railRef"
    class="building-chips-rail"
    :class="{ 'is-overflow': overflow }"
  >
    <button
      v-show="overflow"
      type="button"
      class="building-chips-nav is-prev"
      :disabled="!canPrev"
      :title="t('common.scrollChipsLeft')"
      :aria-label="t('common.scrollChipsLeft')"
      @click="scrollByDir(-1)"
    >
      <el-icon :size="14"><ArrowLeft /></el-icon>
    </button>

    <slot />

    <button
      v-show="overflow"
      type="button"
      class="building-chips-nav is-next"
      :disabled="!canNext"
      :title="t('common.scrollChipsRight')"
      :aria-label="t('common.scrollChipsRight')"
      @click="scrollByDir(1)"
    >
      <el-icon :size="14"><ArrowRight /></el-icon>
    </button>

    <div v-show="overflow" class="building-chips-hscroll" aria-hidden="true">
      <div class="building-chips-hscroll__thumb" :style="thumbStyle" />
    </div>
  </div>
</template>
