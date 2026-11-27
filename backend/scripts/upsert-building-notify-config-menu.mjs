/**
 * 迁移「其他設置」权限到 buildings:otherSettings（出现在大廈同组芯片）。
 * 用法：node scripts/upsert-building-notify-config-menu.mjs
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

const NEW_CODE = 'buildings:otherSettings'
const OLD_MODULE = 'buildingNotifyConfig'

async function main() {
  const MENU_ID = 'menu_building_notify_config'
  await prisma.roleMenu.deleteMany({ where: { menuId: MENU_ID } })
  const menuDeleted = await prisma.menu.deleteMany({ where: { id: MENU_ID } })
  if (menuDeleted.count) console.log(`legacy menu ${MENU_ID} deleted`)

  let perm = await prisma.permission.findUnique({ where: { code: NEW_CODE } })
  if (!perm) {
    perm = await prisma.permission.create({
      data: {
        code: NEW_CODE,
        module: 'buildings',
        action: 'otherSettings',
        name: '其他設置大廈',
        sortOrder: 105,
      },
    })
    console.log(`created ${NEW_CODE}`)
  } else {
    await prisma.permission.update({
      where: { id: perm.id },
      data: {
        module: 'buildings',
        action: 'otherSettings',
        name: '其他設置大廈',
        sortOrder: 105,
      },
    })
    console.log(`${NEW_CODE} already exists`)
  }

  const oldPerms = await prisma.permission.findMany({
    where: { module: OLD_MODULE },
    select: { id: true, code: true },
  })
  if (oldPerms.length) {
    const oldIds = oldPerms.map((p) => p.id)
    const links = await prisma.rolePermission.findMany({
      where: { permissionId: { in: oldIds } },
      select: { roleId: true },
    })
    const roleIds = [...new Set(links.map((l) => l.roleId))]
    for (const roleId of roleIds) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: { roleId, permissionId: perm.id },
        },
        create: { roleId, permissionId: perm.id },
        update: {},
      })
    }
    await prisma.rolePermission.deleteMany({ where: { permissionId: { in: oldIds } } })
    await prisma.permission.deleteMany({ where: { id: { in: oldIds } } })
    console.log(
      `migrated roles from ${oldPerms.map((p) => p.code).join(', ')} → ${NEW_CODE} (${roleIds.length} roles)`,
    )
  }

  const admin = await prisma.role.findUnique({
    where: { code: 'admin' },
    select: { id: true },
  })
  if (admin) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: admin.id, permissionId: perm.id },
      },
      create: { roleId: admin.id, permissionId: perm.id },
      update: {},
    })
    console.log(`linked ${NEW_CODE} → admin`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
