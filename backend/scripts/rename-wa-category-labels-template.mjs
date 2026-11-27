/**
 * 四大 WhatsApp 模板分類 label 末尾補「模板」（已有則跳過）
 * 用法：node scripts/rename-wa-category-labels-template.mjs
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const CODES = [
  'receipt_confirm',
  'monthly_invoice',
  'payment_reminder',
  'overdue_handling_fee',
]

async function main() {
  const rows = await prisma.whatsappTemplateCategory.findMany({
    where: { code: { in: CODES } },
    select: { id: true, code: true, label: true },
  })
  for (const row of rows) {
    const label = String(row.label || '').trim()
    if (!label || label.endsWith('模板')) {
      console.log(`skip ${row.code}: ${label || '(empty)'}`)
      continue
    }
    const next = `${label}模板`
    await prisma.whatsappTemplateCategory.update({
      where: { id: row.id },
      data: { label: next },
    })
    console.log(`${row.code}: ${label} → ${next}`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
