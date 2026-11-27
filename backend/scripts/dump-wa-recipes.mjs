import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const cats = await prisma.whatsappTemplateCategory.findMany({
    select: { code: true, label: true, paramRecipe: true, languageCode: true },
    orderBy: { sortOrder: 'asc' },
  })
  const tpls = await prisma.whatsappTemplate.findMany({
    select: {
      label: true,
      templateName: true,
      active: true,
      category: { select: { code: true } },
      buildingBindings: {
        select: { building: { select: { name: true } }, category: { select: { code: true } } },
      },
    },
    orderBy: { sortOrder: 'asc' },
  })
  console.log('=== categories ===')
  console.log(JSON.stringify(cats, null, 2))
  console.log('=== templates ===')
  console.log(JSON.stringify(tpls, null, 2))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
