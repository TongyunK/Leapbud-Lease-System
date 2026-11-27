/**
 * 按种子默认配方写回 WhatsApp 分类参数（不跑全量 seed）。
 * 用法：node scripts/restore-wa-param-recipes.mjs
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const RECIPES = [
  {
    code: 'receipt_confirm',
    paramRecipe: {
      body: ['customerName', 'receiptDate', 'receiptCode'],
      header: { type: 'document', field: 'documentUrl' },
    },
  },
  {
    code: 'monthly_invoice',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'dueDate'],
      header: { type: 'document', field: 'documentUrl' },
    },
  },
  {
    code: 'payment_reminder',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'daynum'],
      header: { type: 'document', field: 'documentUrl' },
    },
  },
  {
    code: 'overdue_handling_fee',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'daysLate', 'lateFeeAmount'],
      header: { type: 'document', field: 'documentUrl' },
    },
  },
]

async function main() {
  for (const row of RECIPES) {
    const r = await prisma.whatsappTemplateCategory.updateMany({
      where: { code: row.code },
      data: { paramRecipe: row.paramRecipe },
    })
    console.log(row.code, 'updated', r.count, JSON.stringify(row.paramRecipe))
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
