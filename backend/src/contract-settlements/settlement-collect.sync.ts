import {
  ContractSettlementCollectStatus,
  ContractSettlementItemType,
  Prisma,
  type PrismaClient,
} from '@prisma/client'
import { isRoomDepositInvoiceType } from '../contracts/contract-room-deposit'

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function dec(n: number) {
  return new Prisma.Decimal(round2(n))
}

type DbClient = Prisma.TransactionClient | PrismaClient

function s(v?: string | null) {
  return (v ?? '').trim()
}

/** 结算侧已单独记账／作废的应收，不再计入「合约待收」 */
function excludedReceivableIdsFromItems(
  items: Array<{ itemType: string; receivableId?: string | null }>,
) {
  const exclude = new Set<string>()
  for (const it of items || []) {
    const ty = s(it.itemType)
    const rid = s(it.receivableId)
    if (!rid) continue
    if (
      ty === ContractSettlementItemType.VOID_RECEIVABLE ||
      ty === ContractSettlementItemType.ADDITIONAL_CHARGE
    ) {
      exclude.add(rid)
    }
  }
  return exclude
}

export type ContractOpenReceivableSummary = {
  /** 合约待收合计（排除按金／已取消／本结算作废与应加收关联应收） */
  openTotal: number
  /** 计入待收的应收中，是否已有部分收款 */
  anyPartialReceived: boolean
}

/**
 * 汇总合约上仍未收的非按金应收（供结算应收状态／详情「合约待收」）。
 */
export async function sumContractOpenReceivable(
  db: DbClient,
  contractId: string,
  excludeReceivableIds?: Iterable<string>,
): Promise<ContractOpenReceivableSummary> {
  const cid = s(contractId)
  if (!cid) return { openTotal: 0, anyPartialReceived: false }

  const exclude = new Set(
    [...(excludeReceivableIds || [])].map((id) => s(id)).filter(Boolean),
  )

  const receivables = await db.receivable.findMany({
    where: { contractId: cid },
    select: {
      id: true,
      receivableAmount: true,
      receivedAmount: true,
      invoice: { select: { invoiceType: true, status: true, description: true } },
    },
  })

  let openTotal = 0
  let anyPartialReceived = false
  for (const r of receivables) {
    const rid = s(r.id)
    if (!rid || exclude.has(rid)) continue
    if (s(r.invoice?.status) === '已取消') continue
    if (
      isRoomDepositInvoiceType(r.invoice?.invoiceType) ||
      isRoomDepositInvoiceType(r.invoice?.description)
    ) {
      continue
    }
    const open = round2(Number(r.receivableAmount?.toString() ?? 0) || 0)
    if (open <= 0.009) continue
    openTotal = round2(openTotal + open)
    const got = round2(Number(r.receivedAmount?.toString() ?? 0) || 0)
    if (got > 0.009) anyPartialReceived = true
  }

  return { openTotal, anyPartialReceived }
}

/** 批量：settlementId → 合约待收摘要（按 contractId 去重查应收） */
export async function sumContractOpenReceivableBySettlements(
  db: DbClient,
  settlements: Array<{
    id: string
    contractId: string
    items?: Array<{ itemType: string; receivableId?: string | null }>
  }>,
): Promise<Map<string, ContractOpenReceivableSummary>> {
  const out = new Map<string, ContractOpenReceivableSummary>()
  if (!settlements.length) return out

  const contractIds = [
    ...new Set(settlements.map((x) => s(x.contractId)).filter(Boolean)),
  ]
  const receivables = contractIds.length
    ? await db.receivable.findMany({
        where: { contractId: { in: contractIds } },
        select: {
          id: true,
          contractId: true,
          receivableAmount: true,
          receivedAmount: true,
          invoice: { select: { invoiceType: true, status: true, description: true } },
        },
      })
    : []

  const byContract = new Map<string, typeof receivables>()
  for (const r of receivables) {
    const cid = s(r.contractId)
    if (!cid) continue
    const list = byContract.get(cid) || []
    list.push(r)
    byContract.set(cid, list)
  }

  for (const st of settlements) {
    const cid = s(st.contractId)
    const exclude = excludedReceivableIdsFromItems(st.items || [])
    let openTotal = 0
    let anyPartialReceived = false
    for (const r of byContract.get(cid) || []) {
      const rid = s(r.id)
      if (!rid || exclude.has(rid)) continue
      if (s(r.invoice?.status) === '已取消') continue
      if (
        isRoomDepositInvoiceType(r.invoice?.invoiceType) ||
        isRoomDepositInvoiceType(r.invoice?.description)
      ) {
        continue
      }
      const open = round2(Number(r.receivableAmount?.toString() ?? 0) || 0)
      if (open <= 0.009) continue
      openTotal = round2(openTotal + open)
      const got = round2(Number(r.receivedAmount?.toString() ?? 0) || 0)
      if (got > 0.009) anyPartialReceived = true
    }
    out.set(st.id, { openTotal, anyPartialReceived })
  }
  return out
}

function deriveCollectStatus(opts: {
  collectDue: number
  collectedTotal: number
  contractOpen: number
  contractAnyPartialReceived: boolean
}): ContractSettlementCollectStatus {
  const additionalRemaining = round2(Math.max(0, opts.collectDue - opts.collectedTotal))
  const remaining = round2(additionalRemaining + opts.contractOpen)
  if (remaining <= 0.009) return ContractSettlementCollectStatus.settled
  if (opts.collectedTotal <= 0.009 && !opts.contractAnyPartialReceived) {
    return ContractSettlementCollectStatus.pending_collect
  }
  return ContractSettlementCollectStatus.partial
}

/**
 * 按 ADDITIONAL_CHARGE 关联应收回写结算已收；
 * 应收状态同时纳入合约待收（租金／电费等非按金未收）。
 */
export async function recalcSettlementCollectTotals(
  db: DbClient,
  settlementId: string,
  actorId?: string | null,
) {
  const id = (settlementId || '').trim()
  if (!id) return null

  const row = await db.contractSettlement.findUnique({
    where: { id },
    select: {
      id: true,
      contractId: true,
      collectDueTotal: true,
      items: {
        select: {
          itemType: true,
          amount: true,
          receivableId: true,
          receivable: {
            select: {
              receivedAmount: true,
              refundedAmount: true,
              receivableAmount: true,
              invoiceAmount: true,
            },
          },
        },
      },
    },
  })
  if (!row) return null

  let collectedTotal = 0
  let linkedDue = 0
  for (const it of row.items || []) {
    if (s(it.itemType) !== ContractSettlementItemType.ADDITIONAL_CHARGE) continue
    if (!it.receivable) continue
    const inv = round2(
      Number(it.receivable.invoiceAmount?.toString?.() ?? it.amount.toString()) || 0,
    )
    const openStored = round2(
      Number(it.receivable.receivableAmount?.toString?.() ?? 0) || 0,
    )
    const received = round2(Number(it.receivable.receivedAmount.toString()) || 0)
    const refunded = round2(
      Number(it.receivable.refundedAmount?.toString?.() ?? 0) || 0,
    )
    const openDerived = round2(Math.max(0, inv - received + refunded))
    // 未收以推算与库值较大者为准，避免误把部分收款当成已结清
    const open = round2(Math.max(openStored, openDerived))
    const collected = round2(Math.max(0, Math.min(inv, inv - open)))
    collectedTotal = round2(collectedTotal + collected)
    linkedDue = round2(linkedDue + inv)
  }

  let collectDue = round2(Number(row.collectDueTotal.toString()))
  const patchDue = collectDue <= 0.009 && linkedDue > 0.009
  if (patchDue) collectDue = linkedDue

  const contractOpen = await sumContractOpenReceivable(
    db,
    row.contractId,
    excludedReceivableIdsFromItems(row.items || []),
  )

  const collectStatus = deriveCollectStatus({
    collectDue,
    collectedTotal,
    contractOpen: contractOpen.openTotal,
    contractAnyPartialReceived: contractOpen.anyPartialReceived,
  })

  const updated = await db.contractSettlement.update({
    where: { id },
    data: {
      ...(patchDue ? { collectDueTotal: dec(collectDue) } : {}),
      collectedTotal: dec(collectedTotal),
      collectStatus,
      updatedById: actorId || null,
    },
  })

  return {
    settlementId: updated.id,
    collectStatus: updated.collectStatus,
    collectDueTotal: round2(Number(updated.collectDueTotal.toString())),
    collectedTotal,
    collectRemaining: round2(Math.max(0, collectDue - collectedTotal)),
    contractOpenReceivable: contractOpen.openTotal,
  }
}

/**
 * 应收变动后：回写该应收所属合约下全部结算的应收进度／状态
 * （含租金／电费收款，不限于 ADDITIONAL_CHARGE）。
 */
export async function recalcSettlementCollectForReceivable(
  db: DbClient,
  receivableId: string,
  actorId?: string | null,
) {
  const id = (receivableId || '').trim()
  if (!id) return null

  const recv = await db.receivable.findUnique({
    where: { id },
    select: { contractId: true },
  })
  const contractId = s(recv?.contractId)
  if (!contractId) {
    // 兼容：无合约时仍尝试 ADDITIONAL_CHARGE 挂靠
    const item = await db.contractSettlementItem.findFirst({
      where: {
        receivableId: id,
        itemType: ContractSettlementItemType.ADDITIONAL_CHARGE,
      },
      select: { settlementId: true },
    })
    if (!item?.settlementId) return null
    return recalcSettlementCollectTotals(db, item.settlementId, actorId)
  }

  return recalcSettlementCollectForContract(db, contractId, actorId)
}

/** 按合约回写其下全部终止结算的应收状态 */
export async function recalcSettlementCollectForContract(
  db: DbClient,
  contractId: string,
  actorId?: string | null,
) {
  const cid = s(contractId)
  if (!cid) return null
  const settlements = await db.contractSettlement.findMany({
    where: { contractId: cid },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
  })
  if (!settlements.length) return null
  let last: Awaited<ReturnType<typeof recalcSettlementCollectTotals>> = null
  for (const st of settlements) {
    last = await recalcSettlementCollectTotals(db, st.id, actorId)
  }
  return last
}
