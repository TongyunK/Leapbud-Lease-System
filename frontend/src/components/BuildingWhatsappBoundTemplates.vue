<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import StatusBadge from '@/components/StatusBadge.vue'
import { whatsappTemplateCategoryTone } from '@/constants/statusBadges'

export type BoundWhatsappTemplate = {
  id: string
  label: string
  templateName: string
  categoryLabel: string
  categoryCode?: string
  categoryBadgeTone?: string | null
  active?: boolean
}

defineProps<{
  templates: BoundWhatsappTemplate[]
  emptyText?: string
}>()

const { t } = useI18n()

function categoryTone(tpl: BoundWhatsappTemplate) {
  return whatsappTemplateCategoryTone(tpl.categoryBadgeTone || tpl.categoryCode)
}

function showTemplateCode(tpl: BoundWhatsappTemplate) {
  const name = String(tpl.templateName || '').trim()
  const label = String(tpl.label || '').trim()
  return Boolean(name && name !== label)
}
</script>

<template>
  <div v-if="templates.length" class="wa-bound-list">
    <div
      v-for="tpl in templates"
      :key="tpl.id"
      class="wa-bound-row"
      :class="{ 'is-inactive': tpl.active === false }"
    >
      <StatusBadge :tone="categoryTone(tpl)" :label="tpl.categoryLabel" />
      <span class="wa-bound-row__label" :title="tpl.label">{{ tpl.label }}</span>
      <code
        v-if="showTemplateCode(tpl)"
        class="wa-bound-row__code"
        :title="tpl.templateName"
      >{{ tpl.templateName }}</code>
      <span v-if="tpl.active === false" class="wa-bound-row__off">
        {{ t('user.status.disabled') }}
      </span>
    </div>
  </div>
  <p v-else-if="emptyText" class="wa-bound-list__empty">{{ emptyText }}</p>
  <span v-else class="wa-bound-list__empty">—</span>
</template>

<style scoped>
.wa-bound-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  max-height: min(280px, 38vh);
  overflow: auto;
  padding: 1px;
  box-sizing: border-box;
}

.wa-bound-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 12%, #e6e6e6);
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 3%, #fff);
}

.wa-bound-row.is-inactive {
  opacity: 0.62;
  background: #f7f8f7;
}

.wa-bound-row__label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.9rem;
  font-weight: 650;
  color: var(--lb-ink, #1a1a1a);
  line-height: 1.35;
  word-break: break-word;
}

.wa-bound-row__code {
  flex: 0 1 auto;
  max-width: 100%;
  margin: 0;
  padding: 1px 7px;
  border-radius: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.76rem;
  font-weight: 550;
  line-height: 1.4;
  color: #4d6358;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 7%, #f3f5f4);
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 10%, #e4e8e6);
  word-break: break-all;
}

.wa-bound-row__off {
  flex: 0 0 auto;
  font-size: 12px;
  font-weight: 600;
  color: #8a9690;
}

.wa-bound-list__empty {
  margin: 0;
  font-size: 0.88rem;
  color: #7a8a82;
  line-height: 1.4;
}
</style>
