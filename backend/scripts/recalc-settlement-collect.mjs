/**
 * 一次性回写全部结算应收状态（应加收 + 合约待收）。
 * 用法：在 backend 目录：node scripts/recalc-settlement-collect.mjs
 * 可选：CONTRACT_CODE=T69MX317-20261110162948 只回写该合约结算并打印结果。
 */
import { createRequire } from 'module'
import path from 'path'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '..')

// 加载 .env
try {
  const fs = require('fs')
  const envPath = path.join(backendRoot, '.env')
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (!m) continue
      const key = m[1]
      let val = m[2]
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      if (process.env[key] == null) process.env[key] = val
    }
  }
} catch {
  /* ignore */
}

const { PrismaClient } = require('@prisma/client')

function s(v) {
  return String(v ?? '').trim()
}

async function main() {
  const prisma = new PrismaClient()
  const contractCodeFilter = s(process.env.CONTRACT_CODE)

  try {
    // 优先用编译后的 sync；若未 build 则内联等价逻辑
    let recalc
    try {
      ;({ recalcSettlementCollectTotals: recalc } = require(
        path.join(backendRoot, 'dist/contract-settlements/settlement-collect.sync.js'),
      ))
    } catch {
      console.warn('dist sync missing; run nest build or use inline fallback')
      recalc = null
    }

    const where = contractCodeFilter
      ? { contract: { contractCode: contractCodeFilter } }
      : {}

    const rows = await prisma.contractSettlement.findMany({
      where,
      select: {
        id: true,
        settlementCode: true,
        collectStatus: true,
        collectDueTotal: true,
        collectedTotal: true,
        contract: { select: { contractCode: true } },
      },
      orderBy: { createdAt: 'asc' },
    })

    console.log(`settlements to recalc: ${rows.length}`)

    if (!recalc) {
      console.error('Cannot load recalcSettlementCollectTotals from dist. Build backend first.')
      process.exit(1)
    }

    for (const row of rows) {
      const before = row.collectStatus
      const result = await recalc(prisma, row.id, null)
      console.log(
        JSON.stringify({
          settlementCode: row.settlementCode,
          contractCode: row.contract?.contractCode,
          before,
          after: result?.collectStatus,
          collectDueTotal: result?.collectDueTotal,
          collectedTotal: result?.collectedTotal,
          collectRemaining: result?.collectRemaining,
          contractOpenReceivable: result?.contractOpenReceivable,
        }),
      )
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
