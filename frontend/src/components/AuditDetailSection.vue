<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { formatDateTime } from '@/utils/format'

withDefaults(
  defineProps<{
    createdBy?: string | null
    createdAt?: string | null
    updatedBy?: string | null
    updatedAt?: string | null
    /** 隐藏更新人／更新时间（只读流水等） */
    hideUpdated?: boolean
    /** 仅隐藏更新人（仍显示更新时间） */
    hideUpdatedBy?: boolean
    /** 覆盖「创建时间」文案（如发送时间） */
    createdAtLabel?: string
    /** 覆盖「更新时间」文案 */
    updatedAtLabel?: string
  }>(),
  {
    hideUpdated: false,
    hideUpdatedBy: false,
  },
)

const { t } = useI18n()
</script>

<template>
  <section class="detail-section">
    <h3>{{ t('common.sections.audit') }}</h3>
    <dl class="detail-grid two">
      <div>
        <dt>{{ t('common.createdBy') }}</dt>
        <dd>{{ createdBy || '—' }}</dd>
      </div>
      <div>
        <dt>{{ createdAtLabel || t('common.createdAt') }}</dt>
        <dd>{{ formatDateTime(createdAt) }}</dd>
      </div>
      <template v-if="!hideUpdated">
        <div v-if="!hideUpdatedBy">
          <dt>{{ t('common.updatedBy') }}</dt>
          <dd>{{ updatedBy || '—' }}</dd>
        </div>
        <div>
          <dt>{{ updatedAtLabel || t('common.updatedAt') }}</dt>
          <dd>{{ formatDateTime(updatedAt) }}</dd>
        </div>
      </template>
    </dl>
  </section>
</template>
