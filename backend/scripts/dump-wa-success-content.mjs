import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const rows = await prisma.whatsappSendLog.findMany({
    where: { status: { not: 'failed' }, requestJson: { not: '' } },
    orderBy: { createdAt: 'desc' },
    take: 8,
    select: {
      categoryCode: true,
      templateName: true,
      sendType: true,
      status: true,
      requestJson: true,
      createdAt: true,
    },
  })
  for (const r of rows) {
    let components = null
    try {
      const j = JSON.parse(r.requestJson || '{}')
      components = j.template?.components ?? j.components ?? null
    } catch {
      components = 'parse_error'
    }
    console.log('---', r.createdAt.toISOString(), r.categoryCode, r.templateName, r.status)
    console.log(JSON.stringify(components, null, 2))
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
