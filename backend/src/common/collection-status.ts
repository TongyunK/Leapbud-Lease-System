/** 收款状态：待收款 / 部分收款 / 已收齐 */
export type CollectionStatus = 'pending' | 'partial' | 'settled'

const EPS = 0.009

export const COLLECTION_STATUSES: CollectionStatus[] = ['pending', 'partial', 'settled']

export const COLLECTION_STATUS_SORT_RANK: Record<CollectionStatus, number> = {
  pending: 0,
  partial: 1,
  settled: 2,
}

/** 净已收 = max(0, 已收 − 已退)；全额退后为 0，应回到「待收款」而非「部分收款」 */
export function netReceivedAmount(
  receivedAmount?: number | null,
  refundedAmount?: number | null,
): number {
  const received = Number(receivedAmount ?? 0)
  const refunded = Number(refundedAmount ?? 0)
  const recv = Number.isFinite(received) ? received : 0
  const ref = Number.isFinite(refunded) ? refunded : 0
  return Math.round(Math.max(0, recv - ref) * 100) / 100
}

/**
 * 按待收金额与净已收推导收款状态：
 * - 待收 ≤ 0 → 已收齐
 * - 待收 > 0 且净已收 ≤ 0 → 待收款（含从未收款、或已收已全额退回）
 * - 待收 > 0 且净已收 > 0 → 部分收款
 */
export function collectionStatusFromAmounts(opts: {
  receivableAmount?: number | null
  receivedAmount?: number | null
  refundedAmount?: number | null
}): CollectionStatus {
  const due = Number(opts.receivableAmount ?? 0)
  const netRecv = netReceivedAmount(opts.receivedAmount, opts.refundedAmount)
  if (!Number.isFinite(due) || due <= EPS) return 'settled'
  if (netRecv <= EPS) return 'pending'
  return 'partial'
}

/** 发票：汇总下属应收的待收／净已收后再判定 */
export function collectionStatusFromReceivableRows(
  rows: Array<{
    receivableAmount?: unknown
    receivedAmount?: unknown
    refundedAmount?: unknown
  }>,
  fallbackInvoiceAmount?: number | null,
): CollectionStatus {
  if (!rows.length) {
    const amt = Number(fallbackInvoiceAmount ?? 0)
    if (!Number.isFinite(amt) || amt <= EPS) return 'settled'
    return 'pending'
  }
  let due = 0
  let received = 0
  let refunded = 0
  for (const r of rows) {
    const d = Number(r.receivableAmount ?? 0)
    const recv = Number(r.receivedAmount ?? 0)
    const ref = Number(r.refundedAmount ?? 0)
    if (Number.isFinite(d)) due += d
    if (Number.isFinite(recv)) received += recv
    if (Number.isFinite(ref)) refunded += ref
  }
  return collectionStatusFromAmounts({
    receivableAmount: Math.round(due * 100) / 100,
    receivedAmount: Math.round(received * 100) / 100,
    refundedAmount: Math.round(refunded * 100) / 100,
  })
}

export function parseCollectionStatuses(raw?: string[]): CollectionStatus[] {
  if (!raw?.length) return []
  const set = new Set<string>(COLLECTION_STATUSES)
  return [...new Set(raw.map((v) => String(v || '').trim()).filter((v) => set.has(v)))] as CollectionStatus[]
}
