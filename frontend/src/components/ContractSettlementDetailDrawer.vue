<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ContractSettlementRecord } from '@/types/contract-settlement'
import { normalizeCollectStatus } from '@/types/contract-settlement'
import { useIsMobile } from '@/composables/useMediaQuery'
import AttachmentLink from '@/components/AttachmentLink.vue'
import AuditDetailSection from '@/components/AuditDetailSection.vue'
import ContractSettlementItemsDialog from '@/components/ContractSettlementItemsDialog.vue'
import DrawerDetailHeader from '@/components/DrawerDetailHeader.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import {
  contractSettlementCollectStatusTone,
  contractSettlementRefundStatusTone,
  contractSettlementTypeTone,
} from '@/constants/statusBadges'
import { formatMoney } from '@/utils/format'
import { formatAutoRemarkMultiline } from '@/utils/autoRemark'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    record: ContractSettlementRecord | null
    desktopDirection?: 'ltr' | 'rtl'

    /** 叠在其它弹窗／抽屉之上时传入更高 z-index */
    zIndex?: number
  }>(),
  {
    desktopDirection: 'rtl',
    zIndex: undefined,
  },
)

const emit = defineEmits<{
  openContract: [contractId: string]
  openCustomer: [customerId: string]
  openRoom: [roomId: string]
  openReceivable: [receivableId: string]
  openInvoice: [invoiceId: string]
  openReceipt: [receiptId: string]
  openRefundOrders: [settlement: ContractSettlementRecord]
  openRefundOrder: [refundOrderId: string]
}>()

const { t } = useI18n()
const isMobile = useIsMobile()

const direction = computed(() => (isMobile.value ? 'btt' : props.desktopDirection))
/** 内嵌終止結算明細表格较宽，抽屉略加宽 */
const drawerSize = computed(() => (isMobile.value ? '100%' : '710px'))

const refundStatus = computed(
  () => props.record?.refundStatus || props.record?.status || '',
)

const showPendingBanner = computed(() => {
  const s = refundStatus.value
  return s === 'pending_refund' || s === 'partial'
})

const pendingBannerText = computed(() =>
  refundStatus.value === 'partial'
    ? t('contractSettlement.partialRefundBanner')
    : t('contractSettlement.pendingRefundBanner'),
)

const terminationDateLabel = computed(() =>
  props.record?.type === 'CANCEL'
    ? t('contractSettlement.fields.cancelDate')
    : t('contractSettlement.fields.terminationDate'),
)

/** 备注与终止原因相同时不重复展示 */
const showRemark = computed(() => {
  const remark = (props.record?.remark || '').trim()
  if (!remark) return false
  const reason = (props.record?.reason || '').trim()
  return remark !== reason
})

function dash(v?: string | null) {
  return v?.trim() ? v : '—'
}

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

function refundStatusLabel(status: string | null | undefined) {
  const key = String(status || 'pending_refund').trim() || 'pending_refund'
  return t(`contractSettlement.refundStatus.${key}`)
}

function collectStatusLabel(status: string | null | undefined) {
  return t(`contractSettlement.collectStatus.${normalizeCollectStatus(status)}`)
}

const refundOrderList = computed(() => props.record?.refundOrders || [])

function onOpenRefundOrder(id: string) {
  const rid = (id || '').trim()
  if (!rid) return
  emit('openRefundOrder', rid)
}
</script>

<template>
  <el-drawer
    v-model="visible"
    :size="drawerSize"
    :direction="direction"
    class="responsive-drawer"
    append-to-body
    :z-index="zIndex"
  >
    <template #header="{ titleId, titleClass }">
      <DrawerDetailHeader
        :title-id="titleId"
        :title-class="titleClass"
        :title="t('contractSettlement.detailTitle')"
        :code="record?.settlementCode"
      />
    </template>
    <template v-if="record">
      <div
        v-if="showPendingBanner"
        class="settlement-detail__banner is-warn"
        role="status"
      >
        <div class="settlement-detail__banner-dot" />
        <p class="settlement-detail__banner-title">{{ pendingBannerText }}</p>
      </div>

      <section class="detail-section">
        <h3>{{ t('contractSettlement.sections.basic') }}</h3>
        <dl class="detail-grid three">
          <div>
            <dt>{{ t('contractSettlement.fields.settlementCode') }}</dt>
            <dd>{{ record.settlementCode }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.type') }}</dt>
            <dd>
              <StatusBadge
                :tone="contractSettlementTypeTone(record.type)"
                :label="t(`contractSettlement.type.${record.type}`, record.type)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ terminationDateLabel }}</dt>
            <dd>{{ dash(record.terminationDate || record.settlementDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.contractCode') }}</dt>
            <dd>
              <button
                v-if="record.contractId"
                type="button"
                class="fk-link"
                @click="emit('openContract', record.contractId)"
              >
                {{ record.contractCode || '—' }}
              </button>
              <template v-else>{{ dash(record.contractCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.customerName') }}</dt>
            <dd>
              <button
                v-if="record.customerId"
                type="button"
                class="fk-link"
                @click="emit('openCustomer', record.customerId)"
              >
                {{ record.customerName || record.customerCode || '—' }}
              </button>
              <template v-else>{{ dash(record.customerName) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.roomCode') }}</dt>
            <dd>
              <button
                v-if="record.roomId"
                type="button"
                class="fk-link"
                @click="emit('openRoom', record.roomId)"
              >
                {{ record.roomCode || '—' }}
              </button>
              <template v-else>{{ dash(record.roomCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.refundStatus') }}</dt>
            <dd>
              <StatusBadge
                :tone="contractSettlementRefundStatusTone(record.refundStatus || record.status)"
                :label="refundStatusLabel(record.refundStatus || record.status)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.collectStatus') }}</dt>
            <dd>
              <StatusBadge
                :tone="contractSettlementCollectStatusTone(record.collectStatus)"
                :label="collectStatusLabel(record.collectStatus)"
              />
            </dd>
          </div>
          <div class="settlement-detail__refunds">
            <dt>{{ t('contractSettlement.fields.refundOrderCount') }}</dt>
            <dd>
              <template v-if="refundOrderList.length">
                <ul class="settlement-detail__refund-list">
                  <li v-for="o in refundOrderList" :key="o.id">
                    <button
                      type="button"
                      class="fk-link"
                      @click="onOpenRefundOrder(o.id)"
                    >
                      {{ o.refundCode || '—' }}
                    </button>
                  </li>
                </ul>
              </template>
              <template v-else>—</template>
            </dd>
          </div>
          <template v-if="record.type === 'VACATE'">
            <div>
              <dt>{{ t('contractSettlement.fields.siteCondition') }}</dt>
              <dd>{{ dash(record.siteCondition) }}</dd>
            </div>
            <div>
              <dt>{{ t('contractSettlement.fields.doorKeyReturnedQty') }}</dt>
              <dd>{{ record.doorKeyReturnedQty ?? 0 }}</dd>
            </div>
            <div>
              <dt>{{ t('contractSettlement.fields.smartCardReturnedQty') }}</dt>
              <dd>{{ record.smartCardReturnedQty ?? 0 }}</dd>
            </div>
          </template>
          <div>
            <dt>{{ t('contractSettlement.fields.reason') }}</dt>
            <dd>{{ record.type === 'VACATE' ? dash(record.reason) : '—' }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.noticeAttachment') }}</dt>
            <dd>
              <AttachmentLink
                :value="record.type === 'VACATE' ? record.noticeAttachment : null"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('common.remark') }}</dt>
            <dd>{{ showRemark ? dash(formatAutoRemarkMultiline(record.remark)) : '—' }}</dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('contractSettlement.sections.amounts') }}</h3>
        <dl class="detail-grid three">
          <div>
            <dt>{{ t('contractSettlement.fields.refundDueTotal') }}</dt>
            <dd>{{ money(record.refundDueTotal) }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.refundedTotal') }}</dt>
            <dd>{{ money(record.refundedTotal) }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.refundRemaining') }}</dt>
            <dd>
              {{
                money(
                  record.refundRemaining != null
                    ? record.refundRemaining
                    : Math.max(
                        0,
                        Math.round(
                          (Number(record.refundDueTotal) - Number(record.refundedTotal)) * 100,
                        ) / 100,
                      ),
                )
              }}
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.collectDueTotal') }}</dt>
            <dd>{{ money(record.collectDueTotal) }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.collectedTotal') }}</dt>
            <dd>{{ money(record.collectedTotal) }}</dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.collectRemaining') }}</dt>
            <dd>
              {{
                money(
                  record.collectRemaining != null
                    ? record.collectRemaining
                    : Math.max(
                        0,
                        Math.round(
                          (Number(record.collectDueTotal) - Number(record.collectedTotal)) * 100,
                        ) / 100,
                      ),
                )
              }}
            </dd>
          </div>
          <div>
            <dt>{{ t('contractSettlement.fields.contractOpenReceivable') }}</dt>
            <dd>{{ money(record.contractOpenReceivable ?? 0) }}</dd>
          </div>
        </dl>
      </section>

      <section class="detail-section">
        <h3>{{ t('contractSettlement.sections.items') }}</h3>
        <ContractSettlementItemsDialog
          embedded
          :record="record"
          @open-receivable="emit('openReceivable', $event)"
          @open-invoice="emit('openInvoice', $event)"
          @open-receipt="emit('openReceipt', $event)"
        />
      </section>

      <AuditDetailSection
        :created-by="record.createdBy"
        :updated-by="record.updatedBy"
        :created-at="record.createdAt"
        :updated-at="record.updatedAt"
      />
    </template>
  </el-drawer>
</template>

<style scoped>
.settlement-detail__banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 8px;
}

.settlement-detail__banner.is-warn {
  background: #fdf6e8;
  border: 1px solid #f0d9a8;
}

.settlement-detail__banner-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 999px;
  background: #c47d0a;
}

.settlement-detail__banner-title {
  margin: 0;
  font-size: 0.88rem;
  font-weight: 600;
  color: #8a5a10;
  line-height: 1.45;
}

/* 金额汇总与基本信息略加大，与明细一致 */
:deep(.detail-grid dt) {
  font-size: 0.82rem;
}

:deep(.detail-grid dd) {
  font-size: 0.95rem;
}

.settlement-detail__refund-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.settlement-detail__refund-list li {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}

/* 退款单编号完整显示，不走全局 fk-link 省略 */
.settlement-detail__refund-list .fk-link {
  max-width: none;
  overflow: visible;
  text-overflow: clip;
  white-space: normal;
  word-break: break-all;
}

</style>
