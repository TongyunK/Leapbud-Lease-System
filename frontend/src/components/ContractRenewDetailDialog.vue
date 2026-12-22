<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessageBox } from 'element-plus'
import type { ContractRecord } from '@/types/contract'
import type { InvoiceRecord } from '@/types/invoice'
import {
  fetchContract,
  fetchContractDepositTransfersApi,
  type ContractDepositTransferRecord,
} from '@/api/contracts'
import { fetchInvoices } from '@/api/invoices'
import { formatMoney } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiErrorMessage'
import StatusBadge from '@/components/StatusBadge.vue'
import { contractStatusTone } from '@/constants/statusBadges'

const visible = defineModel<boolean>({ default: false })

const props = withDefaults(
  defineProps<{
    contract: ContractRecord | null
    zIndex?: number
  }>(),
  { zIndex: undefined },
)

const emit = defineEmits<{
  openContract: [contractId: string]
  openInvoice: [invoiceId: string]
}>()

const { t, te } = useI18n()
const loading = ref(false)
const source = ref<ContractRecord | null>(null)
const nextContract = ref<ContractRecord | null>(null)
const transfers = ref<ContractDepositTransferRecord[]>([])
const sourceDepositInvoices = ref<InvoiceRecord[]>([])
const nextDepositInvoices = ref<InvoiceRecord[]>([])

const displaySource = computed(() => source.value || props.contract)
/** 续约新约通常不重开按金发票，无票时沿用原约按金发票 */
const displayNextDepositInvoices = computed(() =>
  nextDepositInvoices.value.length ? nextDepositInvoices.value : sourceDepositInvoices.value,
)

function dash(v?: string | null) {
  return v?.trim() ? v : '—'
}

function money(v: number | null | undefined) {
  return v == null ? '—' : formatMoney(v)
}

function statusLabel(status?: string | null) {
  const s = (status || '').trim()
  if (!s) return '—'
  const key = `contract.status.${s}`
  return te(key) ? t(key) : s
}

function isCancelledInvoice(row: InvoiceRecord) {
  return (row.status || '').trim() === '已取消'
}

function pickDepositInvoices(rows: InvoiceRecord[]) {
  const active = rows.filter((row) => !isCancelledInvoice(row))
  return active.length ? active : rows
}

async function fetchDepositInvoices(contractId?: string | null) {
  const id = (contractId || '').trim()
  if (!id) return []
  try {
    const { data } = await fetchInvoices(
      { contractId: id, depositOnly: true, page: 1, pageSize: 20 },
      { silentError: true },
    )
    return pickDepositInvoices(data.items ?? [])
  } catch {
    return []
  }
}

async function loadDetail() {
  const id = props.contract?.id?.trim()
  if (!id) {
    source.value = null
    nextContract.value = null
    transfers.value = []
    sourceDepositInvoices.value = []
    nextDepositInvoices.value = []
    return
  }
  loading.value = true
  try {
    const { data } = await fetchContract(id, { silentError: true })
    source.value = data
    const nextId = (data.renewedToId || props.contract?.renewedToId || '').trim()
    const [nextRes, transferRes, sourceInvoices, nextInvoices] = await Promise.all([
      nextId
        ? fetchContract(nextId, { silentError: true }).catch(() => null)
        : Promise.resolve(null),
      fetchContractDepositTransfersApi(id, { silentError: true }),
      fetchDepositInvoices(id),
      nextId ? fetchDepositInvoices(nextId) : Promise.resolve([]),
    ])
    nextContract.value = nextRes?.data ?? null
    transfers.value = transferRes.data ?? []
    sourceDepositInvoices.value = sourceInvoices
    nextDepositInvoices.value = nextInvoices
  } catch (e) {
    source.value = props.contract
    nextContract.value = null
    transfers.value = []
    sourceDepositInvoices.value = []
    nextDepositInvoices.value = []
    await ElMessageBox.alert(
      extractApiErrorMessage(e, t('contract.renewDetailLoadFailed')),
      t('contract.renewDetailTitle'),
      { type: 'error', confirmButtonText: t('common.confirm') },
    )
  } finally {
    loading.value = false
  }
}

watch(
  () => [visible.value, props.contract?.id] as const,
  ([open]) => {
    if (!open) return
    void loadDetail()
  },
)
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="t('contract.renewDetailTitle')"
    width="720px"
    class="lb-dialog"
    destroy-on-close
    append-to-body
    :z-index="zIndex"
  >
    <div v-loading="loading" class="renew-detail">
      <header class="renew-detail__hero">
        <div class="renew-detail__hero-code">
          <strong>{{ displaySource?.contractCode || '—' }}</strong>
          <StatusBadge
            :tone="contractStatusTone(displaySource?.status || '已續約')"
            :label="statusLabel(displaySource?.status || '已續約')"
          />
        </div>
        <div class="renew-detail__hero-meta">
          <span>
            <em>{{ t('contract.fields.roomCode') }}</em>
            {{ dash(displaySource?.roomCode) }}
          </span>
          <span>
            <em>{{ t('contract.fields.customerName') }}</em>
            {{ dash(displaySource?.customerName) }}
          </span>
        </div>
      </header>

      <section class="renew-detail__section">
        <div class="renew-detail__section-head">
          <h4>{{ t('contract.renewSectionSource') }}</h4>
        </div>
        <dl class="renew-detail__grid">
          <div>
            <dt>{{ t('contract.fields.contractCode') }}</dt>
            <dd>
              <button
                v-if="displaySource?.id"
                type="button"
                class="renew-detail__link"
                @click="emit('openContract', displaySource.id)"
              >
                {{ displaySource.contractCode || '—' }}
              </button>
              <template v-else>{{ dash(displaySource?.contractCode) }}</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.status') }}</dt>
            <dd>
              <StatusBadge
                :tone="contractStatusTone(displaySource?.status || '已續約')"
                :label="statusLabel(displaySource?.status || '已續約')"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.startDate') }}</dt>
            <dd>{{ dash(displaySource?.startDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.endDate') }}</dt>
            <dd>{{ dash(displaySource?.endDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.monthlyRent') }}</dt>
            <dd>{{ money(displaySource?.monthlyRent) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.depositInvoiceCode') }}</dt>
            <dd>
              <span v-if="sourceDepositInvoices.length" class="renew-detail__invoice-links">
                <button
                  v-for="inv in sourceDepositInvoices"
                  :key="inv.id"
                  type="button"
                  class="renew-detail__link"
                  @click="emit('openInvoice', inv.id)"
                >
                  {{ inv.invoiceCode }}
                </button>
              </span>
              <template v-else>—</template>
            </dd>
          </div>
        </dl>
      </section>

      <section class="renew-detail__section">
        <h4>{{ t('contract.renewSectionTransfer') }}</h4>
        <p v-if="!transfers.length" class="renew-detail__empty">
          {{ t('contract.renewDetailNoTransfer') }}
        </p>
        <ul v-else class="renew-detail__transfers">
          <li v-for="tr in transfers" :key="tr.id">
            <strong>
              {{
                tr.direction === 'in'
                  ? t('contract.fields.transferDirectionIn')
                  : t('contract.fields.transferDirectionOut')
              }}
            </strong>
            <span>{{ tr.transferDate || '—' }}</span>
            <span>
              <button
                v-if="tr.fromContractId !== displaySource?.id"
                type="button"
                class="renew-detail__link"
                @click="emit('openContract', tr.fromContractId)"
              >
                {{ tr.fromContractCode }}
              </button>
              <template v-else>{{ tr.fromContractCode }}</template>
              →
              <button
                v-if="tr.toContractId !== displaySource?.id"
                type="button"
                class="renew-detail__link"
                @click="emit('openContract', tr.toContractId)"
              >
                {{ tr.toContractCode }}
              </button>
              <template v-else>{{ tr.toContractCode }}</template>
            </span>
            <span>
              {{ t('contract.fields.transferRoomDeposit') }}
              {{ money(tr.roomDepositTransferred) }}
            </span>
            <span>
              {{ t('contract.fields.transferBookingDeposit') }}
              {{ money(tr.bookingDepositTransferred) }}
            </span>
          </li>
        </ul>
      </section>

      <section class="renew-detail__section">
        <div class="renew-detail__section-head">
          <h4>{{ t('contract.renewSectionNew') }}</h4>
        </div>
        <p v-if="!nextContract" class="renew-detail__empty">
          {{ t('contract.renewDetailNotFound') }}
        </p>
        <dl v-else class="renew-detail__grid">
          <div>
            <dt>{{ t('contract.fields.contractCode') }}</dt>
            <dd>
              <button
                type="button"
                class="renew-detail__link"
                @click="emit('openContract', nextContract.id)"
              >
                {{ nextContract.contractCode }}
              </button>
            </dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.status') }}</dt>
            <dd>
              <StatusBadge
                :tone="contractStatusTone(nextContract.status)"
                :label="statusLabel(nextContract.status)"
              />
            </dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.startDate') }}</dt>
            <dd>{{ dash(nextContract.startDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.endDate') }}</dt>
            <dd>{{ dash(nextContract.endDate) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.monthlyRent') }}</dt>
            <dd>{{ money(nextContract.monthlyRent) }}</dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.depositInvoiceCode') }}</dt>
            <dd>
              <span v-if="displayNextDepositInvoices.length" class="renew-detail__invoice-links">
                <button
                  v-for="inv in displayNextDepositInvoices"
                  :key="inv.id"
                  type="button"
                  class="renew-detail__link"
                  @click="emit('openInvoice', inv.id)"
                >
                  {{ inv.invoiceCode }}
                </button>
              </span>
              <template v-else>—</template>
            </dd>
          </div>
          <div>
            <dt>{{ t('contract.fields.bookingDeposit') }}</dt>
            <dd>{{ money(nextContract.bookingDeposit) }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <template #footer>
      <el-button @click="visible = false">{{ t('common.close') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.renew-detail {
  min-height: 160px;
}

.renew-detail__hero {
  margin-bottom: 16px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  background: #f8faf8;
}

.renew-detail__hero-code {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.renew-detail__hero-code strong {
  font-size: 1.05rem;
  color: #1a2a22;
}

.renew-detail__hero-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  color: #3a4a42;
  font-size: 0.86rem;
}

.renew-detail__hero-meta em {
  font-style: normal;
  margin-right: 6px;
  color: var(--lb-muted, #666);
}

.renew-detail__section {
  margin-bottom: 16px;
}

.renew-detail__section h4 {
  margin: 0 0 10px;
  font-size: 0.92rem;
  color: #1a2a22;
}

.renew-detail__section-head {
  display: flex;
  align-items: center;
  margin: 0 0 10px;
  padding: 0 0 0 10px;
  border-left: 3px solid var(--lb-brand, #0f4a32);
}

.renew-detail__section-head h4 {
  margin: 0;
  font-size: 14px;
  font-weight: 750;
  color: #0d3a28;
}

.renew-detail__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 0;
}

.renew-detail__grid dt {
  margin: 0 0 2px;
  font-size: 0.78rem;
  color: var(--lb-muted, #666);
}

.renew-detail__grid dd {
  margin: 0;
  font-size: 0.9rem;
  color: #1a2a22;
}

.renew-detail__empty {
  margin: 0;
  padding: 12px 14px;
  text-align: center;
  color: var(--lb-muted, #666);
  font-size: 0.84rem;
  background: color-mix(in srgb, var(--lb-brand, #0f4a32) 5%, #fff);
  border-radius: 8px;
  border: 1px dashed #d5e0d9;
}

.renew-detail__transfers {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.renew-detail__transfers li {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--lb-brand, #0f4a32) 14%, #e6e6e6);
  background: #fbfcfb;
  font-size: 0.86rem;
}

.renew-detail__invoice-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.renew-detail__link {
  appearance: none;
  border: 0;
  padding: 0;
  background: none;
  color: var(--lb-brand, #0f4a32);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (max-width: 640px) {
  .renew-detail__grid {
    grid-template-columns: 1fr;
  }
}
</style>
