import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  await prisma.menu.upsert({
    where: { id: 'menu_whatsapp_send_logs' },
    create: {
      id: 'menu_whatsapp_send_logs',
      parentId: 'menu_system',
      type: 'menu',
      name: 'WhatsApp 發送記錄',
      nameKey: 'menu.whatsappSendLogs',
      routeName: 'whatsappSendLogs',
      path: 'system/whatsapp-send-logs',
      icon: 'ChatDotRound',
      sortOrder: 46,
      active: true,
    },
    update: {
      parentId: 'menu_system',
      type: 'menu',
      name: 'WhatsApp 發送記錄',
      nameKey: 'menu.whatsappSendLogs',
      routeName: 'whatsappSendLogs',
      path: 'system/whatsapp-send-logs',
      icon: 'ChatDotRound',
      sortOrder: 46,
      active: true,
    },
  })
  console.log('menu_whatsapp_send_logs upserted')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
