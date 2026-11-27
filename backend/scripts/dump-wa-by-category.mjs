import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  for (const code of ['monthly_invoice', 'payment_reminder', 'overdue_handling_fee', 'receipt_confirm']) {
    const rows = await prisma.whatsappSendLog.findMany({
      where: {
        OR: [{ categoryCode: code }, { sendType: { contains: code } }],
        requestJson: { not: '' },
      },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: {
        categoryCode: true,
        templateName: true,
        status: true,
        requestJson: true,
        content: true,
        createdAt: true,
      },
    })
    console.log('\n====', code, 'count=', rows.length)
    for (const r of rows) {
      let comps = null
      let ctx = null
      try {
        const j = JSON.parse(r.requestJson || '{}')
        comps = j.template?.components
      } catch {}
      try {
        const c = JSON.parse(r.content || '{}')
        ctx = c.context
        if (!comps) comps = c.components
      } catch {}
      console.log(r.createdAt.toISOString(), r.templateName, r.status)
      console.log('components', JSON.stringify(comps))
      if (ctx) console.log('contextKeys', Object.keys(ctx))
    }
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
