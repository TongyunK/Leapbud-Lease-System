import type { Prisma, PrismaClient } from '@prisma/client'

type Db = Prisma.TransactionClient | PrismaClient

/**
 * 合约状态 → 客户状态（与客户表枚举对齐）。
 * 已取消单独映射为「已查詢」；无合约时不调用本函数（保留新客戶／已查詢等手填值）。
 */
export function customerStatusFromContractStatus(
  status?: string | null,
): '簽約中' | '租賃中' | '退租中' | '已退租' | '已查詢' | null {
  const raw = String(status || '').trim()
  if (!raw) return null
  const map: Record<string, '簽約中' | '租賃中' | '退租中' | '已退租' | '已查詢'> = {
    草稿: '簽約中',
    draft: '簽約中',
    簽約中: '簽約中',
    签约中: '簽約中',
    signing: '簽約中',
    已簽約: '簽約中',
    已签约: '簽約中',
    signed: '簽約中',
    交吉中: '簽約中',
    租賃中: '租賃中',
    租赁中: '租賃中',
    leased: '租賃中',
    已續約: '租賃中',
    已续约: '租賃中',
    renewed: '租賃中',
    退租中: '退租中',
    terminating: '退租中',
    已退租: '已退租',
    terminated: '已退租',
    已完成: '已退租',
    completed: '已退租',
    已取消: '已查詢',
    cancelled: '已查詢',
    canceled: '已查詢',
  }
  return map[raw] || map[raw.toLowerCase()] || null
}

/**
 * 按该客户「创建时间最新」的一份合约重算客户 status 并写回。
 * 无合约时不改（保留新客戶／已查詢等）。
 */
export async function recomputeCustomerStatusFromLatestContract(
  db: Db,
  customerId: string | null | undefined,
  actorId?: string | null,
): Promise<void> {
  const id = String(customerId || '').trim()
  if (!id) return

  const latest = await db.contract.findFirst({
    where: { customerId: id },
    orderBy: [{ createdAt: 'desc' }, { startDate: 'desc' }, { id: 'desc' }],
    select: { status: true },
  })
  if (!latest) return

  const next = customerStatusFromContractStatus(latest.status)
  if (!next) return

  const existing = await db.customer.findUnique({
    where: { id },
    select: { status: true },
  })
  if (!existing || existing.status === next) return

  await db.customer.update({
    where: { id },
    data: {
      status: next,
      ...(actorId ? { updatedById: actorId } : {}),
    },
  })
}

/**
 * 批量：按每位客户最新合约校正 status（列表懒同步／历史数据纠偏）。
 * 返回 id → 新 status（仅实际变更的项）。
 */
export async function syncCustomerStatusesFromLatestContracts(
  db: Db,
  customerIds: string[],
  actorId?: string | null,
): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds.map((x) => String(x || '').trim()).filter(Boolean))]
  const changed = new Map<string, string>()
  if (!ids.length) return changed

  const customers = await db.customer.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true },
  })
  if (!customers.length) return changed

  const contracts = await db.contract.findMany({
    where: { customerId: { in: ids } },
    orderBy: [{ createdAt: 'desc' }, { startDate: 'desc' }, { id: 'desc' }],
    select: { customerId: true, status: true },
  })

  const latestByCustomer = new Map<string, string>()
  for (const row of contracts) {
    if (latestByCustomer.has(row.customerId)) continue
    latestByCustomer.set(row.customerId, row.status)
  }

  for (const cust of customers) {
    const contractStatus = latestByCustomer.get(cust.id)
    if (contractStatus == null) continue
    const next = customerStatusFromContractStatus(contractStatus)
    if (!next || next === cust.status) continue
    await db.customer.update({
      where: { id: cust.id },
      data: {
        status: next,
        ...(actorId ? { updatedById: actorId } : {}),
      },
    })
    changed.set(cust.id, next)
  }
  return changed
}
