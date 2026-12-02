import { Prisma, type PrismaClient } from '@prisma/client'

type DbClient = Prisma.TransactionClient | PrismaClient

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function dec(n: number) {
  return new Prisma.Decimal(round2(n))
}

export function isRoomDepositInvoiceType(raw?: string | null) {
  const t = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (!t) return false
  if (t === 'deposit' || t === 'room_deposit' || t === 'security_deposit') return true
  if (t.includes('按金') || t.includes('押金')) return true
  return t.includes('deposit')
}

/** 合约下未取消按金发票应收的已收合计（不含迁移台账） */
export async function sumContractDepositReceived(db: DbClient, contractId: string) {
  const cid = String(contractId || '').trim()
  if (!cid) return 0

  const receivables = await db.receivable.findMany({
    where: { contractId: cid },
    select: {
      receivedAmount: true,
      invoice: { select: { invoiceType: true, status: true } },
    },
  })
  let paid = 0
  for (const r of receivables) {
    if (!isRoomDepositInvoiceType(r.invoice?.invoiceType)) continue
    if (String(r.invoice?.status || '').trim() === '已取消') continue
    paid = round2(paid + Number(r.receivedAmount?.toString() ?? 0))
  }
  return paid
}

/**
 * 合约「可支配已收按金」净额：
 * 本约按金应收已收 + 迁入 − 迁出。
 */
export async function calcRoomDepositPaidNet(db: DbClient, contractId: string) {
  const cid = String(contractId || '').trim()
  if (!cid) return 0

  const paid = await sumContractDepositReceived(db, cid)
  const [outAgg, inAgg] = await Promise.all([
    db.contractDepositTransfer.aggregate({
      where: { fromContractId: cid },
      _sum: { roomDepositTransferred: true },
    }),
    db.contractDepositTransfer.aggregate({
      where: { toContractId: cid },
      _sum: { roomDepositTransferred: true },
    }),
  ])
  return round2(
    Math.max(
      0,
      paid +
        Number(inAgg._sum.roomDepositTransferred?.toString() ?? 0) -
        Number(outAgg._sum.roomDepositTransferred?.toString() ?? 0),
    ),
  )
}

/**
 * 旧约续约后补收按金：把迁出台账 `roomDepositTransferred` 调到
 * 「本约按金已收 + 迁入 − 其它迁出」，使新约退租口径跟上。
 * 无迁出记录时 no-op。
 */
export async function syncRoomDepositTransferAfterSourceCollection(
  db: DbClient,
  sourceContractId: string,
  opts?: { actorId?: string | null },
): Promise<{ updated: boolean; transferred: number }> {
  const fromId = String(sourceContractId || '').trim()
  if (!fromId) return { updated: false, transferred: 0 }

  const transfers = await db.contractDepositTransfer.findMany({
    where: { fromContractId: fromId },
    select: {
      id: true,
      roomDepositTransferred: true,
      remark: true,
    },
    orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }],
  })
  if (!transfers.length) return { updated: false, transferred: 0 }

  const grossOwn = await sumContractDepositReceived(db, fromId)
  const inAgg = await db.contractDepositTransfer.aggregate({
    where: { toContractId: fromId },
    _sum: { roomDepositTransferred: true },
  })
  const transferIn = round2(Number(inAgg._sum.roomDepositTransferred?.toString() ?? 0))

  /** 全部迁出应等于本约可支配按金总额（不含迁出）；多笔迁出时优先补最后一笔 */
  const targetTotal = round2(Math.max(0, grossOwn + transferIn))
  const othersSum = round2(
    transfers.slice(0, -1).reduce(
      (sum, t) => sum + Number(t.roomDepositTransferred?.toString() ?? 0),
      0,
    ),
  )
  const primary = transfers[transfers.length - 1]!
  const nextPrimary = round2(Math.max(0, targetTotal - othersSum))
  const prevPrimary = round2(Number(primary.roomDepositTransferred?.toString() ?? 0))
  if (Math.abs(nextPrimary - prevPrimary) < 0.009) {
    return { updated: false, transferred: prevPrimary }
  }

  const actor = opts?.actorId || null
  const remarkBase = String(primary.remark || '').trim()
  const bumpNote = `補遷按金至 ${nextPrimary.toFixed(2)}`
  const remark = remarkBase.includes(bumpNote)
    ? remarkBase
    : remarkBase
      ? `${remarkBase}；${bumpNote}`
      : bumpNote

  await db.contractDepositTransfer.update({
    where: { id: primary.id },
    data: {
      roomDepositTransferred: dec(nextPrimary),
      remark,
      updatedById: actor,
    },
  })
  return { updated: true, transferred: nextPrimary }
}
