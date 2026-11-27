import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const roles = await prisma.role.findMany({ select: { id: true, code: true } })
  console.log(
    'roles',
    roles.map((r) => r.code),
  )
  for (const r of roles) {
    await prisma.roleMenu.upsert({
      where: { roleId_menuId: { roleId: r.id, menuId: 'menu_whatsapp_send_logs' } },
      create: { roleId: r.id, menuId: 'menu_whatsapp_send_logs' },
      update: {},
    })
  }
  console.log('role menus linked')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
