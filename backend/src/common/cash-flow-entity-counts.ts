import type { Prisma, PrismaClient } from '@prisma/client'

type Db = PrismaClient | Prisma.TransactionClient

function leadingCode(description?: string | null): string {
  const raw = (description || '').trim()
  if (!raw || raw === '需退') return ''
  const noDue = raw.replace(/\s*需退\s*$/u, '').trim()
  return (noDue.split(/\s+/)[0] || '').trim()
}

/** 定金动账：抵扣中 apply，或发票退款冲抵扣后留下的 refund（均挂 invoice／应收） */
const DEPOSIT_LINK_TYPES = ['apply', 'refund'] as const

/**
 * 发票关联：收据入账 ∪ 定金抵扣入账 ∪ 退款单出账。
 * 入账：合并收款收据可按分摊挂到多张发票（同一入账流水共享，符合实收）；
 * 若收款用了定金余额抵扣，亦挂上定金收据（及历史 offset 收据）的入账流水。
 * 定金抵扣退回后 apply 已冲、改记 refund，仍须靠 refund 动账挂回定金入账流水。
 * 出账：只按退款明细的应收／收据头 invoiceId 归属；勿用「收据分摊含本发票」
 * ——否则一张合并收据上、只退 A 票的出账会被 B 票误挂。
 */
export function cashFlowWhereForInvoice(invoiceId: string): Prisma.CashFlowWhereInput {
  const id = (invoiceId || '').trim()
  if (!id) return { id: '__none__' }
  return {
    OR: [
      { receipt: { invoiceId: id } },
      { receipt: { allocations: { some: { invoiceId: id } } } },
      {
        receipt: {
          bookingDepositMovements: {
            some: { type: { in: [...DEPOSIT_LINK_TYPES] }, invoiceId: id },
          },
        },
      },
      {
        receipt: {
          bookingDepositOffsetOf: {
            some: { type: { in: [...DEPOSIT_LINK_TYPES] }, invoiceId: id },
          },
        },
      },
      {
        refundOrder: {
          items: {
            some: {
              OR: [
                { receivable: { invoiceId: id } },
                { receipt: { invoiceId: id } },
              ],
            },
          },
        },
      },
    ],
  }
}

/**
 * 应收关联：收据入账 ∪ 定金抵扣入账 ∪ 退款单出账。
 * 出账只认明细 receivableId／收据头 receivableId，勿用合并收据分摊误挂其它应收的退款。
 */
export function cashFlowWhereForReceivable(
  receivableId: string,
): Prisma.CashFlowWhereInput {
  const id = (receivableId || '').trim()
  if (!id) return { id: '__none__' }
  return {
    OR: [
      { receipt: { receivableId: id } },
      { receipt: { allocations: { some: { receivableId: id } } } },
      {
        receipt: {
          bookingDepositMovements: {
            some: { type: { in: [...DEPOSIT_LINK_TYPES] }, receivableId: id },
          },
        },
      },
      {
        receipt: {
          bookingDepositOffsetOf: {
            some: { type: { in: [...DEPOSIT_LINK_TYPES] }, receivableId: id },
          },
        },
      },
      {
        refundOrder: {
          items: {
            some: {
              OR: [{ receivableId: id }, { receipt: { receivableId: id } }],
            },
          },
        },
      },
    ],
  }
}

function bump(map: Map<string, Set<string>>, entityId: string, flowId: string) {
  const set = map.get(entityId)
  if (!set) return
  set.add(flowId)
}

/** 按收据 ID 批量统计关联资金流水（本收据入账 ∪ 退款明细挂本收据的出账） */
export async function cashFlowCountsForReceipts(
  prisma: Db,
  receiptIds: string[],
): Promise<Map<string, number>> {
  const flowIds = new Map<string, Set<string>>()
  for (const id of receiptIds) flowIds.set(id, new Set())
  if (!receiptIds.length) return toCounts(flowIds)

  const inFlows = await prisma.cashFlow.findMany({
    where: { receiptId: { in: receiptIds } },
    select: { id: true, receiptId: true },
  })
  for (const flow of inFlows) {
    if (flow.receiptId) bump(flowIds, flow.receiptId, flow.id)
  }

  const outFlows = await prisma.cashFlow.findMany({
    where: {
      refundOrderId: { not: null },
      refundOrder: {
        items: { some: { receiptId: { in: receiptIds } } },
      },
    },
    select: {
      id: true,
      refundOrder: {
        select: {
          items: { select: { receiptId: true } },
        },
      },
    },
  })
  for (const flow of outFlows) {
    const targets = new Set<string>()
    for (const it of flow.refundOrder?.items ?? []) {
      if (it.receiptId) targets.add(it.receiptId)
    }
    for (const id of targets) bump(flowIds, id, flow.id)
  }

  return toCounts(flowIds)
}

function toCounts(flowIds: Map<string, Set<string>>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [id, set] of flowIds) counts.set(id, set.size)
  return counts
}

/** 按发票 ID 批量统计关联资金流水（入账＋出账，按流水 id 去重） */
export async function cashFlowCountsForInvoices(
  prisma: Db,
  invoiceIds: string[],
): Promise<Map<string, number>> {
  const flowIds = new Map<string, Set<string>>()
  for (const id of invoiceIds) flowIds.set(id, new Set())
  if (!invoiceIds.length) return toCounts(flowIds)

  const invoices = await prisma.invoice.findMany({
    where: { id: { in: invoiceIds } },
    select: { id: true, invoiceCode: true, contractId: true },
  })
  const codeToId = new Map<string, string>()
  const contractIds = new Set<string>()
  for (const inv of invoices) {
    const code = (inv.invoiceCode || '').trim()
    if (code) codeToId.set(code, inv.id)
    if (inv.contractId) contractIds.add(inv.contractId)
  }

  const inFlows = await prisma.cashFlow.findMany({
    where: {
      receiptId: { not: null },
      OR: [
        { receipt: { invoiceId: { in: invoiceIds } } },
        { receipt: { allocations: { some: { invoiceId: { in: invoiceIds } } } } },
        {
          receipt: {
            bookingDepositMovements: {
              some: {
                type: { in: [...DEPOSIT_LINK_TYPES] },
                invoiceId: { in: invoiceIds },
              },
            },
          },
        },
        {
          receipt: {
            bookingDepositOffsetOf: {
              some: {
                type: { in: [...DEPOSIT_LINK_TYPES] },
                invoiceId: { in: invoiceIds },
              },
            },
          },
        },
      ],
    },
    select: {
      id: true,
      receipt: {
        select: {
          invoiceId: true,
          allocations: { select: { invoiceId: true } },
          bookingDepositMovements: {
            where: {
              type: { in: [...DEPOSIT_LINK_TYPES] },
              invoiceId: { in: invoiceIds },
            },
            select: { invoiceId: true },
          },
          bookingDepositOffsetOf: {
            where: {
              type: { in: [...DEPOSIT_LINK_TYPES] },
              invoiceId: { in: invoiceIds },
            },
            select: { invoiceId: true },
          },
        },
      },
    },
  })
  for (const flow of inFlows) {
    if (flow.receipt?.invoiceId) bump(flowIds, flow.receipt.invoiceId, flow.id)
    for (const a of flow.receipt?.allocations ?? []) {
      if (a.invoiceId) bump(flowIds, a.invoiceId, flow.id)
    }
    for (const m of flow.receipt?.bookingDepositMovements ?? []) {
      if (m.invoiceId) bump(flowIds, m.invoiceId, flow.id)
    }
    for (const m of flow.receipt?.bookingDepositOffsetOf ?? []) {
      if (m.invoiceId) bump(flowIds, m.invoiceId, flow.id)
    }
  }

  const outFlows = await prisma.cashFlow.findMany({
    where: {
      refundOrderId: { not: null },
      OR: [
        {
          refundOrder: {
            items: {
              some: {
                OR: [
                  { receivable: { invoiceId: { in: invoiceIds } } },
                  { receipt: { invoiceId: { in: invoiceIds } } },
                ],
              },
            },
          },
        },
        // 取消稍后需退明细常无 receivableId：同合约退款单按描述发票号兜底
        ...(contractIds.size
          ? [
              {
                refundOrder: {
                  contractId: { in: [...contractIds] },
                  items: { some: {} },
                },
              } as Prisma.CashFlowWhereInput,
            ]
          : []),
      ],
    },
    select: {
      id: true,
      refundOrder: {
        select: {
          contractId: true,
          items: {
            select: {
              description: true,
              receivable: { select: { invoiceId: true } },
              receipt: { select: { invoiceId: true } },
            },
          },
        },
      },
    },
  })
  for (const flow of outFlows) {
    const targets = new Set<string>()
    for (const it of flow.refundOrder?.items ?? []) {
      if (it.receivable?.invoiceId) targets.add(it.receivable.invoiceId)
      else if (it.receipt?.invoiceId) targets.add(it.receipt.invoiceId)
      const code = leadingCode(it.description)
      const byCode = code ? codeToId.get(code) : undefined
      if (byCode) targets.add(byCode)
    }
    for (const id of targets) bump(flowIds, id, flow.id)
  }

  return toCounts(flowIds)
}

/** 按应收 ID 批量统计关联资金流水（入账＋出账，按流水 id 去重） */
export async function cashFlowCountsForReceivables(
  prisma: Db,
  receivableIds: string[],
): Promise<Map<string, number>> {
  const flowIds = new Map<string, Set<string>>()
  for (const id of receivableIds) flowIds.set(id, new Set())
  if (!receivableIds.length) return toCounts(flowIds)

  const receivables = await prisma.receivable.findMany({
    where: { id: { in: receivableIds } },
    select: {
      id: true,
      contractId: true,
      invoice: { select: { id: true, invoiceCode: true } },
    },
  })
  /** 发票号 → 本批应收 id（一张发票多应收时都挂上） */
  const codeToRecvIds = new Map<string, string[]>()
  const contractIds = new Set<string>()
  for (const r of receivables) {
    if (r.contractId) contractIds.add(r.contractId)
    const code = (r.invoice?.invoiceCode || '').trim()
    if (!code) continue
    const list = codeToRecvIds.get(code) || []
    list.push(r.id)
    codeToRecvIds.set(code, list)
  }

  const inFlows = await prisma.cashFlow.findMany({
    where: {
      receiptId: { not: null },
      OR: [
        { receipt: { receivableId: { in: receivableIds } } },
        {
          receipt: {
            allocations: { some: { receivableId: { in: receivableIds } } },
          },
        },
        {
          receipt: {
            bookingDepositMovements: {
              some: {
                type: { in: [...DEPOSIT_LINK_TYPES] },
                receivableId: { in: receivableIds },
              },
            },
          },
        },
        {
          receipt: {
            bookingDepositOffsetOf: {
              some: {
                type: { in: [...DEPOSIT_LINK_TYPES] },
                receivableId: { in: receivableIds },
              },
            },
          },
        },
      ],
    },
    select: {
      id: true,
      receipt: {
        select: {
          receivableId: true,
          allocations: { select: { receivableId: true } },
          bookingDepositMovements: {
            where: {
              type: { in: [...DEPOSIT_LINK_TYPES] },
              receivableId: { in: receivableIds },
            },
            select: { receivableId: true },
          },
          bookingDepositOffsetOf: {
            where: {
              type: { in: [...DEPOSIT_LINK_TYPES] },
              receivableId: { in: receivableIds },
            },
            select: { receivableId: true },
          },
        },
      },
    },
  })
  for (const flow of inFlows) {
    if (flow.receipt?.receivableId) {
      bump(flowIds, flow.receipt.receivableId, flow.id)
    }
    for (const a of flow.receipt?.allocations ?? []) {
      if (a.receivableId) bump(flowIds, a.receivableId, flow.id)
    }
    for (const m of flow.receipt?.bookingDepositMovements ?? []) {
      if (m.receivableId) bump(flowIds, m.receivableId, flow.id)
    }
    for (const m of flow.receipt?.bookingDepositOffsetOf ?? []) {
      if (m.receivableId) bump(flowIds, m.receivableId, flow.id)
    }
  }

  const outFlows = await prisma.cashFlow.findMany({
    where: {
      refundOrderId: { not: null },
      OR: [
        {
          refundOrder: {
            items: {
              some: {
                OR: [
                  { receivableId: { in: receivableIds } },
                  { receipt: { receivableId: { in: receivableIds } } },
                ],
              },
            },
          },
        },
        ...(contractIds.size
          ? [
              {
                refundOrder: {
                  contractId: { in: [...contractIds] },
                  items: { some: {} },
                },
              } as Prisma.CashFlowWhereInput,
            ]
          : []),
      ],
    },
    select: {
      id: true,
      refundOrder: {
        select: {
          items: {
            select: {
              description: true,
              receivableId: true,
              receipt: { select: { receivableId: true } },
            },
          },
        },
      },
    },
  })
  for (const flow of outFlows) {
    const targets = new Set<string>()
    for (const it of flow.refundOrder?.items ?? []) {
      if (it.receivableId) targets.add(it.receivableId)
      else if (it.receipt?.receivableId) targets.add(it.receipt.receivableId)
      const code = leadingCode(it.description)
      for (const rid of codeToRecvIds.get(code) || []) targets.add(rid)
    }
    for (const id of targets) bump(flowIds, id, flow.id)
  }

  return toCounts(flowIds)
}
