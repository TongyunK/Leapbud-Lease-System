import { PrismaClient, RoomStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const whatsappBusinessNumbers = [
  {
    id: 'wbn_85265500398',
    label: '85265500398',
    phoneNumber: '85265500398',
    sortOrder: 1,
    active: true,
  },
];

/**
 * 分类参数配方：与 Meta 模板变量顺序一致（由成功发送日志还原）。
 * - monthly_invoice：客户名、房间编号、到期日 + PDF 页眉
 * - payment_reminder：客户名、房间编号、daynum（今／数字）+ PDF 页眉
 * - overdue_handling_fee：客户名、房间编号、逾期天数、手续费金额 + PDF 页眉
 * - receipt_confirm：客户名、收据日期、收据编号 + PDF 页眉
 */
const whatsappTemplateCategories = [
  {
    id: 'wa_cat_receipt_confirm',
    code: 'receipt_confirm',
    label: '收據確認模板',
    badgeTone: 'leased',
    languageCode: 'zh_HK',
    paramRecipe: {
      body: ['customerName', 'receiptDate', 'receiptCode'],
      header: { type: 'document', field: 'documentUrl' },
    },
    remark: '收據確認模板（客戶名／收據日／收據號 + PDF）',
    sortOrder: 0,
    active: true,
  },
  {
    id: 'wa_cat_monthly_invoice',
    code: 'monthly_invoice',
    label: '周期繳費發票模板',
    badgeTone: 'leased',
    languageCode: 'zh_HK',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'dueDate'],
      header: { type: 'document', field: 'documentUrl' },
    },
    remark: '周期繳費發票模板（客戶名／房間編號／到期日 + PDF）',
    sortOrder: 1,
    active: true,
  },
  {
    id: 'wa_cat_payment_reminder',
    code: 'payment_reminder',
    label: '最後繳費日模板',
    badgeTone: 'signing',
    languageCode: 'zh_HK',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'daynum'],
      header: { type: 'document', field: 'documentUrl' },
    },
    remark: '最後繳費日模板（客戶名／房間編號／剩餘天數文案 + PDF）',
    sortOrder: 2,
    active: true,
  },
  {
    id: 'wa_cat_overdue_handling_fee',
    code: 'overdue_handling_fee',
    label: '逾期手續費提醒模板',
    badgeTone: 'terminating',
    languageCode: 'zh_HK',
    paramRecipe: {
      body: ['customerName', 'roomCode', 'daysLate', 'lateFeeAmount'],
      header: { type: 'document', field: 'documentUrl' },
    },
    remark: '逾期手續費提醒模板（客戶名／房間編號／逾期天數／手續費金額 + PDF）',
    sortOrder: 3,
    active: true,
  },
];

/** 演示：月度賬單类发送模板（由大厦侧按分类选用） */
const whatsappTemplates = [
  {
    id: 'wt_ceo06',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'ceo06',
    code: 'ceo06',
    languageCode: 'zh_HK',
    sortOrder: 1,
    active: true,
  },
  {
    id: 'wt_6sp',
    categoryId: 'wa_cat_monthly_invoice',
    name: '6sp',
    code: '6sp',
    languageCode: 'zh_HK',
    sortOrder: 2,
    active: true,
  },
  {
    id: 'wt_tl5',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'tl5',
    code: 'tl5',
    languageCode: 'zh_HK',
    sortOrder: 3,
    active: true,
  },
  {
    id: 'wt_sp03',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'sp03',
    code: 'sp03',
    languageCode: 'zh_HK',
    sortOrder: 4,
    active: true,
  },
  {
    id: 'wt_sp',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'sp',
    code: 'sp',
    languageCode: 'zh_HK',
    sortOrder: 5,
    active: true,
  },
  {
    id: 'wt_kt9',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'kt9',
    code: 'kt9',
    languageCode: 'zh_HK',
    sortOrder: 6,
    active: true,
  },
  {
    id: 'wt_kt9_legacy',
    categoryId: 'wa_cat_monthly_invoice',
    name: 'kt9_legacy',
    code: 'kt9_legacy',
    languageCode: 'zh_HK',
    sortOrder: 7,
    active: false,
  },
];

/** 演示：大厦按分类选用发送模板（对齐列印模板） */
const buildingWhatsappCategoryTemplates = [
  { buildingId: 'b1', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_ceo06' },
  { buildingId: 'b2', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_6sp' },
  { buildingId: 'b3', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_tl5' },
  { buildingId: 'b4', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_sp03' },
  { buildingId: 'b5', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_sp' },
  { buildingId: 'b6', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_kt9' },
  { buildingId: 'b7', categoryId: 'wa_cat_monthly_invoice', templateId: 'wt_kt9_legacy' },
];

const buildings = [
  {
    id: 'b1',
    name: '環薈中心',
    address: '香港九龍荔枝角永康街77號環薈中心',
    addressEn: '77 Wing Hong Street, lai Chi Kok, Kowloon, Hong Kong',
    workingHours: 'Mon-Fri 9am-6pm',
    bankAccountHolder: 'Leapxen Company Limited',
    bankAccount: '012-58621488812',
    whatsappBusinessNumberId: 'wbn_85265500398',
    whatsappAutoSendEnabled: false,
    email: '',
    manager: '',
    managerPhone: '',
  },
  {
    id: 'b2',
    name: '紗廠工業大廈6期3樓',
    address: '九龍青山道481號香港紗廠工業大廈六期3樓',
    addressEn: '3/F., PHS 6 HK SPINNERS IND BLDG.NO. 481 CASTLE PEAK ROAD, KLN., H.K.',
    manager: '黃小姐',
    managerPhone: '84988116',
    whatsappAutoSendEnabled: false,
    fpsId: '117456723',
    bankAccountHolder: 'BOC:01 SQUARE LIMITED',
    bankAccount: '012-898-2-050261-1',
    email: '',
    workingHours: '',
  },
  {
    id: 'b3',
    name: '時來工業大廈',
    address: '荔枝角青山道 497 號時來工業大廈 5 樓',
    addressEn: '5/F, New Timely Factory Building, 497 Castle Peak Road, Lai Chi Kok, Kowloon. H.K.',
    manager: '黃小姐',
    managerPhone: '84898116',
    whatsappAutoSendEnabled: false,
    fpsId: '116275025',
    bankAccountHolder: 'Leapbud Management Ltd',
    bankAccount: 'HSBC : 129-496485-001',
    chequePaymentBy:
      'The crossed cheque should make payable to " Leapbud Management Limited " and send to Rm.SP57 Flat D, 2/F., HONG KONG SPINNERS INDUSTRIAL BUILDING PHASE 5, 760-762 CHEUNG SHA WAN ROAD, LAI CHI KOK, KLN.',
    paymentAdvice:
      'Leapbud Management Limited\n5/F NEW TIMELY FACTORY BUILDING\nNO.497 CASTLE PEAK ROAD KOWLOON',
    email: '',
    workingHours: '',
  },
  {
    id: 'b4',
    name: '紗廠工業大廈3樓',
    address: '長沙灣道香港紗廠工業大廈 5 期 3 樓 C2 室',
    addressEn:
      'Flat C2 ., 3/F, Hong Kong Spinners Industrial Building Phase 5, 760-762 Cheung Sha Wan Road , Lai Chi Kok, Kowloon. H.K.',
    manager: '黃小姐',
    managerPhone: '84898116',
    whatsappAutoSendEnabled: false,
    fpsId: '116831603',
    bankAccountHolder: 'Leapbud Management Ltd',
    bankAccount: 'HSBC:129-496493-001',
    chequePaymentBy:
      'The crossed cheque should make payable to " Leapbud Management Limited " and send to Rm.SP57 Flat D, 2/F., HONG KONG SPINNERS INDUSTRIAL BUILDING PHASE 5, 760-762 CHEUNG SHA WAN ROAD, LAI CHI KOK, KLN.',
    paymentAdvice:
      'Leapbud Management Limited\nUnit D 2/F Hong Kong Spinners Industrial \nBuilding Phase V\n760-762 Cheung Sha Wan Road\nKOWLOON\nHONG KONG',
    email: '',
    workingHours: '',
  },
  {
    id: 'b5',
    name: '紗廠工業大廈2樓',
    address: '長沙灣道760至762號紗廠工業大廈5期 2 樓 D 室',
    addressEn:
      'Flat D ., 2/F, Hong Kong Spinners Industrial Building Phase 5, 760-762 Cheung Sha Wan Road , Lai Chi Kok, Kowloon. H.K.',
    manager: '黃小姐',
    managerPhone: '84898116',
    whatsappAutoSendEnabled: false,
    fpsId: '116313404',
    bankAccountHolder: 'Leapbud Management Ltd',
    bankAccount: 'HSBC : 129-496519-001',
    chequePaymentBy:
      'The crossed cheque should make payable to " Leapbud Management Limited " and send to Flat D, 2/F., HONG KONG SPINNERS INDUSTRIAL BUILDING PHASE 5, 760-762 CHEUNG SHA WAN ROAD, LAI CHI KOK, KLN.,',
    paymentAdvice:
      'Leapbud Management Limited\nUnit D, 2/F., Hong Kong Spinners Industrial \nBuilding Phase 5,\n760-762 Cheung Sha Wan Road\nLAI CHI KOK, KLN\nHONG KONG',
    email: '',
    workingHours: '',
  },
  {
    id: 'b6',
    name: '嘉圖工廠大廈',
    address: '荔枝角長裕街 2 號嘉圖工廠大廈 9 樓',
    addressEn: '9/F, Ka To Factory Building, 2 Cheung Yue Street, Lai Chi Kok, Kowloon. H.K.',
    manager: '黃小姐',
    managerPhone: '84898116',
    whatsappAutoSendEnabled: false,
    fpsId: '116394875',
    bankAccountHolder: 'Leapbud Management Ltd',
    bankAccount: 'HSBC : 129-496501-001',
    chequePaymentBy:
      'The crossed cheque should make payable to " Leapbud Management Limited " and send to Rm.SP57 Flat D, 2/F., HONG KONG SPINNERS INDUSTRIAL BUILDING PHASE 5, 760-762 CHEUNG SHA WAN ROAD, LAI CHI KOK, KLN.',
    paymentAdvice:
      'LEAPSING COMPANY LIMITED\n9/F, Ka To Factory Building,\n2 CHEUNG YUE STREET, LAI CHI KOK,\nKOWLOON.',
    email: '',
    workingHours: '',
  },
  {
    id: 'b7',
    name: '嘉圖工廠大廈_舊賬戶',
    address: '荔枝角長裕街 2 號嘉圖工廠大廈 9 樓',
    addressEn: '9/F, Ka To Factory Building, 2 Cheung Yue Street, Lai Chi Kok, Kowloon. H.K.',
    manager: '黃小姐',
    managerPhone: '84898116',
    whatsappAutoSendEnabled: false,
    fpsId: '105582373',
    bankAccountHolder: 'LEAPSING COMPANY LIMITED',
    bankAccount: 'HSBC : 521-168179-001',
    chequePaymentBy:
      'The crossed cheque should make payable to " LEAPSING COMPANY LIMITED " and send to Rm.SP57 Flat D, 2/F., HONG KONG SPINNERS INDUSTRIAL BUILDING PHASE 5, 760-762 CHEUNG SHA WAN ROAD, LAI CHI KOK, KLN.',
    paymentAdvice:
      'LEAPSING COMPANY LIMITED\n9/F, Ka To Factory Building,\n2 CHEUNG YUE STREET, LAI CHI KOK,\nKOWLOON.',
    email: '',
    workingHours: '',
    active: false,
  },
];

const rooms: Array<{
  id: string;
  roomCode: string;
  name: string;
  roomType: string;
  buildingId: string;
  status: RoomStatus;
  serialNo: string;
  monthlyRent: number;
  dailyRent: number;
  hourlyRent: number;
  sizeSqft: number;
  createdAt: Date;
}> = [
  {
    id: 'r1',
    roomCode: 'HH-0901',
    name: '環薈會議室 A',
    roomType: '會議室',
    buildingId: 'b1',
    status: RoomStatus.idle,
    serialNo: 'RM-1001',
    monthlyRent: 28000,
    dailyRent: 1800,
    hourlyRent: 280,
    sizeSqft: 420,
    createdAt: new Date('2026-01-15T10:00:00+08:00'),
  },
  {
    id: 'r2',
    roomCode: 'HH-0908',
    name: '環薈辦公室 B',
    roomType: '辦公室',
    buildingId: 'b1',
    status: RoomStatus.leased,
    serialNo: 'RM-1002',
    monthlyRent: 18500,
    dailyRent: 900,
    hourlyRent: 150,
    sizeSqft: 180,
    createdAt: new Date('2026-02-15T10:00:00+08:00'),
  },
  {
    id: 'r3',
    roomCode: 'SP6-0301',
    name: '紗廠6期工位區',
    roomType: '共享工位',
    buildingId: 'b2',
    status: RoomStatus.idle,
    serialNo: 'RM-2001',
    monthlyRent: 3200,
    dailyRent: 220,
    hourlyRent: 45,
    sizeSqft: 45,
    createdAt: new Date('2026-03-15T10:00:00+08:00'),
  },
  {
    id: 'r4',
    roomCode: 'TL-0502',
    name: '時來工作室',
    roomType: '工作室',
    buildingId: 'b3',
    status: RoomStatus.signing,
    serialNo: 'RM-3001',
    monthlyRent: 22000,
    dailyRent: 1400,
    hourlyRent: 220,
    sizeSqft: 260,
    createdAt: new Date('2026-04-15T10:00:00+08:00'),
  },
  {
    id: 'r5',
    roomCode: 'SP3-C2',
    name: '紗廠3樓辦公室',
    roomType: '辦公室',
    buildingId: 'b4',
    status: RoomStatus.terminating,
    serialNo: 'RM-4001',
    monthlyRent: 16800,
    dailyRent: 850,
    hourlyRent: 140,
    sizeSqft: 160,
    createdAt: new Date('2026-05-15T10:00:00+08:00'),
  },
  {
    id: 'r6',
    roomCode: 'SP2-D01',
    name: '紗廠2樓會議室',
    roomType: '會議室',
    buildingId: 'b5',
    status: RoomStatus.idle,
    serialNo: 'RM-5001',
    monthlyRent: 35000,
    dailyRent: 2400,
    hourlyRent: 360,
    sizeSqft: 520,
    createdAt: new Date('2026-06-15T10:00:00+08:00'),
  },
  {
    id: 'r7',
    roomCode: 'KT-0901',
    name: '嘉圖辦公室 A',
    roomType: '辦公室',
    buildingId: 'b6',
    status: RoomStatus.idle,
    serialNo: 'RM-6001',
    monthlyRent: 15000,
    dailyRent: 800,
    hourlyRent: 120,
    sizeSqft: 140,
    createdAt: new Date('2026-07-15T10:00:00+08:00'),
  },
];

async function main() {
  const adminHash = await bcrypt.hash('admin123', 10);
  const admin = await prisma.user.upsert({
    where: { account: 'admin' },
    create: {
      account: 'admin',
      passwordHash: adminHash,
      displayName: 'Admin',
      role: 'admin',
      status: 'active',
      email: 'admin@leapbud.local',
    },
    update: {
      passwordHash: adminHash,
      displayName: 'Admin',
      role: 'admin',
      status: 'active',
    },
  });

  // 须在角色表有 superAdmin 之后写入；此处先占位，seedRolesAndMenus 后可再 upsert
  // 账号 superadmin / admin123，角色 superAdmin（行内编辑专用）

  const userHash = await bcrypt.hash('user123', 10);
  await prisma.user.upsert({
    where: { account: 'user' },
    create: {
      account: 'user',
      passwordHash: userHash,
      displayName: 'Demo User',
      role: 'user',
      status: 'active',
      phone: '91234567',
      createdById: admin.id,
      updatedById: admin.id,
    },
    update: {
      passwordHash: userHash,
      displayName: 'Demo User',
      role: 'user',
      status: 'active',
    },
  });

  // 迁移旧演示账号 staff → user（若仍存在）
  await prisma.user.deleteMany({ where: { account: 'staff' } });

  for (const n of whatsappBusinessNumbers) {
    await prisma.whatsappBusinessNumber.upsert({
      where: { id: n.id },
      create: { ...n, createdById: admin.id, updatedById: admin.id },
      update: n,
    });
  }

  for (const c of whatsappTemplateCategories) {
    await prisma.whatsappTemplateCategory.upsert({
      where: { id: c.id },
      create: { ...c, createdById: admin.id, updatedById: admin.id },
      update: c,
    });
  }

  for (const b of buildings) {
    await prisma.building.upsert({
      where: { id: b.id },
      create: { ...b, createdById: admin.id, updatedById: admin.id },
      update: b,
    });
  }

  for (const t of whatsappTemplates) {
    await prisma.whatsappTemplate.upsert({
      where: { id: t.id },
      create: { ...t, createdById: admin.id, updatedById: admin.id },
      update: t,
    });
  }

  for (const link of buildingWhatsappCategoryTemplates) {
    await prisma.buildingWhatsappCategoryTemplate.upsert({
      where: {
        buildingId_categoryId: {
          buildingId: link.buildingId,
          categoryId: link.categoryId,
        },
      },
      create: link,
      update: { templateId: link.templateId },
    });
  }

  for (const r of rooms) {
    await prisma.room.upsert({
      where: { id: r.id },
      create: { ...r, createdById: admin.id, updatedById: admin.id },
      update: r,
    });
    const imageCount = await prisma.roomImage.count({ where: { roomId: r.id } });
    if (imageCount === 0) {
      await prisma.roomImage.create({
        data: {
          roomId: r.id,
          fileName: 'leapbud_logo.png',
          storageKey: '/leapbud_logo.png',
          sortOrder: 0,
          createdById: admin.id,
          updatedById: admin.id,
        },
      });
    }
  }

  const configCount = await prisma.roomConfigOption.count();
  if (configCount === 0) {
    await prisma.roomConfigOption.createMany({
      data: [
        { type: 'size', label: '300呎以上', minSqft: 300, maxSqft: null, sortOrder: 1 },
        { type: 'size', label: '250-300呎', minSqft: 250, maxSqft: 300, sortOrder: 2 },
        { type: 'size', label: '200-250呎', minSqft: 200, maxSqft: 250, sortOrder: 3 },
        { type: 'size', label: '150-200呎', minSqft: 150, maxSqft: 200, sortOrder: 4 },
        { type: 'size', label: '150呎以下', minSqft: null, maxSqft: 150, sortOrder: 5 },
        { type: 'window', label: '無窗', sortOrder: 1 },
        { type: 'window', label: '1扇窗', sortOrder: 2 },
        { type: 'window', label: '2扇窗', sortOrder: 3 },
        { type: 'window', label: '3扇窗', sortOrder: 4 },
        { type: 'window', label: '4扇窗', sortOrder: 5 },
        { type: 'ac', label: '獨立免費冷氣', sortOrder: 1 },
        { type: 'ac', label: '半中央冷氣', sortOrder: 2 },
        {
          type: 'ac',
          label: '獨立收費冷氣',
          brand: '美的',
          model: 'X1',
          sortOrder: 3,
        },
      ],
    });
  }

  const roomTypeCount = await prisma.roomTypeOption.count();
  if (roomTypeCount === 0) {
    await prisma.roomTypeOption.createMany({
      data: [
        { label: '辦公室', tone: 'office', hint: '日常辦公空間', sortOrder: 1 },
        { label: '會議室', tone: 'meeting', hint: '會議 / 洽談空間', sortOrder: 2 },
      ],
    });
  }

  const customerSourceCount = await prisma.customerSourceOption.count();
  if (customerSourceCount === 0) {
    await prisma.customerSourceOption.createMany({
      data: [
        { label: '其他租客介紹', sortOrder: 1 },
        { label: '同一客戶多賬號', sortOrder: 2 },
        { label: 'Whatsapp', sortOrder: 3 },
        { label: 'Outlook', sortOrder: 4 },
        { label: 'Call in', sortOrder: 5 },
        { label: 'Agent', sortOrder: 6 },
      ],
    });
  }

  await seedRolesAndMenus(admin.id);

  const superAdminHash = await bcrypt.hash('admin123', 10);
  const superAdminUser = await prisma.user.upsert({
    where: { account: 'superadmin' },
    create: {
      account: 'superadmin',
      passwordHash: superAdminHash,
      displayName: 'superAdmin',
      role: 'superAdmin',
      status: 'active',
      email: 'superadmin@leapbud.local',
      createdById: admin.id,
      updatedById: admin.id,
    },
    update: {
      passwordHash: superAdminHash,
      displayName: 'superAdmin',
      role: 'superAdmin',
      status: 'active',
      updatedById: admin.id,
    },
  });
  // superAdmin 默认可访问全部大厦：不绑定 userBuilding
  await prisma.userBuilding.deleteMany({ where: { userId: superAdminUser.id } });

  const configs = await prisma.roomConfigOption.count();
  const roomTypes = await prisma.roomTypeOption.count();
  const customerSources = await prisma.customerSourceOption.count();
  const roles = await prisma.role.count();
  const menus = await prisma.menu.count();
  console.log(
    `Seeded ${buildings.length} buildings, ${rooms.length} rooms, 2 users, ${configs} room configs, ${roomTypes} room types, ${customerSources} customer sources, ${roles} roles, ${menus} menus`,
  );
}

/** 角色 / 菜单 / 角色菜单权限（与当前侧栏结构对齐） */
async function seedRolesAndMenus(actorId: string) {
  const roleAdmin = await prisma.role.upsert({
    where: { code: 'admin' },
    create: {
      id: 'role_admin',
      code: 'admin',
      name: '管理員',
      description: '系統管理員，擁有全部菜單',
      sortOrder: 1,
      active: true,
      isSystem: true,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '管理員',
      description: '系統管理員，擁有全部菜單',
      active: true,
      isSystem: true,
      updatedById: actorId,
    },
  });

  const roleUser = await prisma.role.upsert({
    where: { code: 'user' },
    create: {
      id: 'role_user',
      code: 'user',
      name: '普通用戶',
      description: '業務用戶，可見房間與客戶菜單',
      sortOrder: 2,
      active: true,
      isSystem: true,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '普通用戶',
      description: '業務用戶，可見房間與客戶菜單',
      active: true,
      isSystem: true,
      updatedById: actorId,
    },
  });

  /** 超级管理员：与 admin 同级菜单/权限，默认可访问全部大厦；额外可做列表行内改字段（admin 不可） */
  const roleSuperAdmin = await prisma.role.upsert({
    where: { code: 'superAdmin' },
    create: {
      id: 'role_super_admin',
      code: 'superAdmin',
      name: '超級管理員',
      description: '超級管理員：全部菜單與全部大廈，並可在列表行內修改白名單字段',
      sortOrder: 0,
      active: true,
      isSystem: true,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '超級管理員',
      description: '超級管理員：全部菜單與全部大廈，並可在列表行內修改白名單字段',
      active: true,
      isSystem: true,
      updatedById: actorId,
    },
  });

  type MenuSeed = {
    id: string;
    parentId?: string | null;
    type: 'directory' | 'menu';
    name: string;
    nameKey: string;
    routeName?: string;
    path?: string;
    icon?: string;
    sortOrder: number;
    /** 默认 true；false 时侧栏不展示（路由可仍保留） */
    active?: boolean;
  };

  const menuSeeds: MenuSeed[] = [
    {
      id: 'menu_room_mgmt',
      type: 'directory',
      name: '房間管理',
      nameKey: 'menu.roomMgmt',
      icon: 'Grid',
      sortOrder: 10,
    },
    {
      id: 'menu_rooms',
      parentId: 'menu_room_mgmt',
      type: 'menu',
      name: '房間信息',
      nameKey: 'menu.rooms',
      routeName: 'rooms',
      path: 'room-mgmt/rooms',
      icon: 'Door',
      sortOrder: 11,
    },
    {
      id: 'menu_buildings',
      parentId: 'menu_room_mgmt',
      type: 'menu',
      name: '大廈信息',
      nameKey: 'menu.buildings',
      routeName: 'buildings',
      path: 'room-mgmt/buildings',
      icon: 'OfficeBuilding',
      sortOrder: 12,
    },
    {
      id: 'menu_customer_mgmt',
      type: 'directory',
      name: '客戶管理',
      nameKey: 'menu.customerMgmt',
      icon: 'UserFilled',
      sortOrder: 20,
    },
    {
      id: 'menu_customers',
      parentId: 'menu_customer_mgmt',
      type: 'menu',
      name: '客戶信息',
      nameKey: 'menu.customers',
      routeName: 'customers',
      path: 'customer-mgmt/customers',
      icon: 'User',
      sortOrder: 21,
    },
    {
      id: 'menu_occupants',
      parentId: 'menu_customer_mgmt',
      type: 'menu',
      name: '使用者',
      nameKey: 'menu.occupants',
      routeName: 'occupants',
      path: 'customer-mgmt/occupants',
      icon: 'UserFilled',
      sortOrder: 22,
    },
    {
      id: 'menu_customer_requirements',
      parentId: 'menu_customer_mgmt',
      type: 'menu',
      name: '客戶需求',
      nameKey: 'menu.customerRequirements',
      routeName: 'customerRequirements',
      path: 'customer-mgmt/requirements',
      icon: 'Document',
      sortOrder: 23,
    },
    {
      id: 'menu_room_configs',
      parentId: 'menu_room_mgmt',
      type: 'menu',
      name: '房間配置',
      nameKey: 'menu.roomConfigs',
      routeName: 'roomConfigs',
      path: 'room-mgmt/room-configs',
      icon: 'SetUp',
      sortOrder: 13,
    },
    {
      id: 'menu_room_types',
      parentId: 'menu_room_mgmt',
      type: 'menu',
      name: '房間類型',
      nameKey: 'menu.roomTypes',
      routeName: 'roomTypes',
      path: 'room-mgmt/room-types',
      icon: 'CollectionTag',
      sortOrder: 14,
    },
    {
      id: 'menu_customer_sources',
      parentId: 'menu_customer_mgmt',
      type: 'menu',
      name: '客戶來源',
      nameKey: 'menu.customerSources',
      routeName: 'customerSources',
      path: 'customer-mgmt/customer-sources',
      icon: 'Promotion',
      sortOrder: 24,
    },
    {
      id: 'menu_contract_mgmt',
      type: 'directory',
      name: '合約管理',
      nameKey: 'menu.contractMgmt',
      icon: 'Notebook',
      sortOrder: 25,
    },
    {
      id: 'menu_contracts',
      parentId: 'menu_contract_mgmt',
      type: 'menu',
      name: '合約信息',
      nameKey: 'menu.contracts',
      routeName: 'contracts',
      path: 'contract-mgmt/contracts',
      icon: 'Document',
      sortOrder: 26,
    },
    {
      id: 'menu_contract_configs',
      parentId: 'menu_contract_mgmt',
      type: 'menu',
      name: '合約配置',
      nameKey: 'menu.contractConfigs',
      routeName: 'contractConfigs',
      path: 'contract-mgmt/contract-configs',
      icon: 'Setting',
      sortOrder: 27,
    },
    {
      id: 'menu_contract_periods',
      parentId: 'menu_contract_mgmt',
      type: 'menu',
      name: '合約期',
      nameKey: 'menu.contractPeriods',
      routeName: 'contractPeriods',
      path: 'contract-mgmt/contract-periods',
      icon: 'Calendar',
      sortOrder: 28,
    },
    {
      id: 'menu_contract_other_fees',
      parentId: 'menu_contract_mgmt',
      type: 'menu',
      name: '借出物品',
      nameKey: 'menu.contractLoanItems',
      routeName: 'contractLoanItems',
      path: 'contract-mgmt/contract-loan-items',
      icon: 'Ticket',
      sortOrder: 30,
    },
    {
      id: 'menu_finance_mgmt',
      type: 'directory',
      name: '財務管理',
      nameKey: 'menu.financeMgmt',
      icon: 'Wallet',
      sortOrder: 35,
    },
    {
      id: 'menu_deposit_deductions',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '按金扣除事項',
      nameKey: 'menu.depositDeductions',
      routeName: 'depositDeductions',
      path: 'finance-mgmt/deposit-deductions',
      icon: 'Coin',
      sortOrder: 36,
      /** 已由合约结算单承接；侧栏隐藏，路由／权限保留兼容 */
      active: false,
    },
    {
      id: 'menu_deposit_refunds',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '按金退還記錄',
      nameKey: 'menu.depositRefunds',
      routeName: 'depositRefunds',
      path: 'finance-mgmt/deposit-refunds',
      icon: 'Money',
      sortOrder: 37,
      /** 已由退款单承接；侧栏隐藏，路由／权限保留兼容 */
      active: false,
    },
    {
      id: 'menu_invoices',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '發票',
      nameKey: 'menu.invoices',
      routeName: 'invoices',
      path: 'finance-mgmt/invoices',
      icon: 'Document',
      sortOrder: 38,
    },
    {
      id: 'menu_invoice_service_details',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '服務細節',
      nameKey: 'menu.invoiceServiceDetails',
      routeName: 'invoiceServiceDetails',
      path: 'finance-mgmt/invoice-service-details',
      icon: 'Tickets',
      sortOrder: 39,
      active: true,
    },
    {
      id: 'menu_receivables',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '應收帳',
      nameKey: 'menu.receivables',
      routeName: 'receivables',
      path: 'finance-mgmt/receivables',
      icon: 'Wallet',
      sortOrder: 40,
    },
    {
      id: 'menu_receipts',
      parentId: 'menu_finance_mgmt',
      type: 'menu',
      name: '收據',
      nameKey: 'menu.receipts',
      routeName: 'receipts',
      path: 'finance-mgmt/receipts',
      icon: 'Ticket',
      sortOrder: 41,
    },
    {
      id: 'menu_system',
      type: 'directory',
      name: '系統管理',
      nameKey: 'menu.system',
      icon: 'Setting',
      sortOrder: 45,
    },
    {
      id: 'menu_users',
      parentId: 'menu_system',
      type: 'menu',
      name: '用戶管理',
      nameKey: 'menu.users',
      routeName: 'users',
      path: 'system/users',
      icon: 'User',
      sortOrder: 41,
    },
    {
      id: 'menu_roles',
      parentId: 'menu_system',
      type: 'menu',
      name: '角色管理',
      nameKey: 'menu.roles',
      routeName: 'roles',
      path: 'system/roles',
      icon: 'Avatar',
      sortOrder: 42,
    },
    {
      id: 'menu_menus',
      parentId: 'menu_system',
      type: 'menu',
      name: '菜單管理',
      nameKey: 'menu.menus',
      routeName: 'menus',
      path: 'system/menus',
      icon: 'Menu',
      sortOrder: 43,
    },
    {
      id: 'menu_system_settings',
      parentId: 'menu_system',
      type: 'menu',
      name: '系統設置',
      nameKey: 'menu.systemSettings',
      routeName: 'systemSettings',
      path: 'system/settings',
      icon: 'SetUp',
      sortOrder: 40,
    },
    {
      id: 'menu_scheduled_jobs',
      parentId: 'menu_system',
      type: 'menu',
      name: '自動任務',
      nameKey: 'menu.scheduledJobs',
      routeName: 'scheduledJobs',
      path: 'system/scheduled-jobs',
      icon: 'Timer',
      sortOrder: 45,
    },
    {
      id: 'menu_whatsapp_send_logs',
      parentId: 'menu_system',
      type: 'menu',
      name: '發送記錄',
      nameKey: 'menu.whatsappSendLogs',
      routeName: 'whatsappSendLogs',
      path: 'system/whatsapp-send-logs',
      icon: 'Whatsapp',
      sortOrder: 46,
    },
    {
      id: 'menu_document_templates',
      parentId: 'menu_system',
      type: 'menu',
      name: '列印模板',
      nameKey: 'menu.documentTemplates',
      routeName: 'documentTemplates',
      path: 'system/document-templates',
      icon: 'Document',
      sortOrder: 95,
    },
    {
      id: 'menu_auto_numbering',
      parentId: 'menu_system',
      type: 'menu',
      name: '自動編號',
      nameKey: 'menu.autoNumbering',
      routeName: 'autoNumbering',
      path: 'system/auto-numbering',
      icon: 'Number',
      sortOrder: 96,
    },
  ];

  for (const m of menuSeeds) {
    const active = m.active !== false
    await prisma.menu.upsert({
      where: { id: m.id },
      create: {
        id: m.id,
        parentId: m.parentId ?? null,
        type: m.type,
        name: m.name,
        nameKey: m.nameKey,
        routeName: m.routeName ?? '',
        path: m.path ?? '',
        icon: m.icon ?? '',
        sortOrder: m.sortOrder,
        active,
        createdById: actorId,
        updatedById: actorId,
      },
      update: {
        parentId: m.parentId ?? null,
        type: m.type,
        name: m.name,
        nameKey: m.nameKey,
        routeName: m.routeName ?? '',
        path: m.path ?? '',
        icon: m.icon ?? '',
        sortOrder: m.sortOrder,
        active,
        updatedById: actorId,
      },
    });
  }

  const numberingSeeds: Array<{
    id: string;
    bizKey:
      | 'customer'
      | 'customerRequirement'
      | 'invoice'
      | 'receipt'
      | 'receivable'
      | 'depositRefund'
      | 'contractSettlement'
      | 'refundOrder'
      | 'cashFlow'
      | 'receivableWriteoff'
      | 'whatsappSend';
    name: string;
    format: string;
    resetCycle: 'none' | 'daily' | 'monthly' | 'yearly';
    sortOrder: number;
  }> = [
    {
      id: 'nr_customer',
      bizKey: 'customer',
      name: '客戶編號',
      format: 'CSM%YY%04d',
      resetCycle: 'yearly',
      sortOrder: 1,
    },
    {
      id: 'nr_customer_requirement',
      bizKey: 'customerRequirement',
      name: '客戶需求編號',
      format: 'REQ%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 2,
    },
    {
      id: 'nr_invoice',
      bizKey: 'invoice',
      name: '發票編號',
      format: 'INV%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 3,
    },
    {
      id: 'nr_receipt',
      bizKey: 'receipt',
      name: '收據編號',
      format: 'RCP%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 4,
    },
    {
      id: 'nr_receivable',
      bizKey: 'receivable',
      name: '應收編號',
      format: 'AR%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 5,
    },
    {
      id: 'nr_deposit_refund',
      bizKey: 'depositRefund',
      name: '按金退還編號',
      format: 'DRF%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 6,
    },
    {
      id: 'nr_contract_settlement',
      bizKey: 'contractSettlement',
      name: '合約終止結算單編號',
      format: 'CST%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 7,
    },
    {
      id: 'nr_refund_order',
      bizKey: 'refundOrder',
      name: '退款單編號',
      format: 'RFO%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 8,
    },
    {
      id: 'nr_cash_flow',
      bizKey: 'cashFlow',
      name: '資金流水編號',
      format: 'CFL%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 9,
    },
    {
      id: 'nr_receivable_writeoff',
      bizKey: 'receivableWriteoff',
      name: '應收核銷編號',
      format: 'WOF%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 10,
    },
    {
      id: 'nr_whatsapp_send',
      bizKey: 'whatsappSend',
      name: 'WhatsApp 發送編號',
      format: 'WAS%YY%MM%DD%04d',
      resetCycle: 'daily',
      sortOrder: 11,
    },
  ];

  for (const r of numberingSeeds) {
    await prisma.numberingRule.upsert({
      where: { id: r.id },
      create: {
        id: r.id,
        bizKey: r.bizKey,
        name: r.name,
        format: r.format,
        startValue: 1,
        resetCycle: r.resetCycle,
        currentSeq: 0,
        periodKey: '',
        active: true,
        sortOrder: r.sortOrder,
        createdById: actorId,
        updatedById: actorId,
      },
      update: {
        bizKey: r.bizKey,
        name: r.name,
        format: r.format,
        resetCycle: r.resetCycle,
        sortOrder: r.sortOrder,
        active: true,
        updatedById: actorId,
      },
    });
  }

  await prisma.systemSetting.upsert({
    where: { key: 'rent_invoice_lead_days' },
    create: {
      id: 'sysset_rent_invoice_lead_days',
      key: 'rent_invoice_lead_days',
      value: '7',
      label: '租金自動開票提前天數',
      remark: '距下一繳費週期開始日還有多少天時，自動開立該期租金發票（含當天）。預設 7。',
      sortOrder: 10,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      label: '租金自動開票提前天數',
      remark: '距下一繳費週期開始日還有多少天時，自動開立該期租金發票（含當天）。預設 7。',
      sortOrder: 10,
      updatedById: actorId,
    },
  });

  await prisma.systemSetting.upsert({
    where: { key: 'rent_payment_due_offset_days' },
    create: {
      id: 'sysset_rent_payment_due_offset_days',
      key: 'rent_payment_due_offset_days',
      value: '3',
      label: '租金發票收款期限偏移天數',
      remark: '相對繳費期起日（發票日期）向後延遲多少天作為收款期限。預設 3。',
      sortOrder: 11,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      label: '租金發票收款期限偏移天數',
      remark: '相對繳費期起日（發票日期）向後延遲多少天作為收款期限。預設 3。',
      sortOrder: 11,
      updatedById: actorId,
    },
  });

  await prisma.systemSetting.upsert({
    where: { key: 'contract_expiring_soon' },
    create: {
      id: 'sysset_contract_expiring_soon',
      key: 'contract_expiring_soon',
      value: JSON.stringify({
        amount: 30,
        unit: 'day',
        statusMode: 'include',
        statuses: ['租賃中', '退租中'],
      }),
      label: '合約即將到期篩選條件',
      remark:
        '合約列表「即將到期」：到期日前多久 + 狀態含/排；僅 SuperAdmin 可改。預設 30 天、含租賃中/退租中。',
      sortOrder: 20,
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      label: '合約即將到期篩選條件',
      remark:
        '合約列表「即將到期」：到期日前多久 + 狀態含/排；僅 SuperAdmin 可改。預設 30 天、含租賃中/退租中。',
      sortOrder: 20,
      updatedById: actorId,
    },
  });

  await prisma.systemSetting.deleteMany({ where: { key: 'mail_smtp' } });

  const mailFlatSettings: Array<{
    key: string
    value: string
    label: string
    remark: string
    sortOrder: number
  }> = [
    {
      key: 'mail_sending_email_host',
      value: 'mail.wisesystemtech.com',
      label: '系统发信 SMTP 主机',
      remark: '忘记密码等系统邮件 SMTP 主机，如 mail.wisesystemtech.com',
      sortOrder: 30,
    },
    {
      key: 'mail_sending_email',
      value: 'rentalsystem@wisesystemtech.com',
      label: '系统发信邮箱',
      remark: 'SMTP 登录账号与发件地址，如 rentalsystem@wisesystemtech.com',
      sortOrder: 31,
    },
    {
      key: 'mail_sending_email_password',
      value: '',
      label: '系统发送邮箱密码',
      remark: 'SMTP 密码；入库加密（enc:v1）；仅在系统设置中维护，接口回传脱敏',
      sortOrder: 32,
    },
    {
      key: 'mail_sending_email_port',
      value: '587',
      label: '系统发信 SMTP 端口',
      remark: '常见 587（STARTTLS）或 465（SSL）',
      sortOrder: 33,
    },
    {
      key: 'mail_sending_email_secure',
      value: 'false',
      label: '系统发信 SMTP 使用 SSL',
      remark: 'true=SSL（多为 465）；false=STARTTLS（多为 587）',
      sortOrder: 34,
    },
    {
      key: 'mail_sending_from_name',
      value: 'Leapbud 租賃系統',
      label: '系统发信显示名',
      remark: '收件箱中显示的发件人名称（中文／默认）',
      sortOrder: 35,
    },
    {
      key: 'mail_sending_from_name_en',
      value: 'Leapbud Lease System',
      label: '系统发信显示名（英文）',
      remark: '邮件模板为英文时收件箱显示的发件人名称；空则回退中文显示名',
      sortOrder: 36,
    },
  ];

  for (const s of mailFlatSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      create: {
        id: `sysset_${s.key}`,
        key: s.key,
        value: s.value,
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        createdById: actorId,
        updatedById: actorId,
      },
      update: {
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        updatedById: actorId,
        ...(s.key === 'mail_sending_email_password' ? {} : { value: s.value }),
      },
    });
  }

  const whatsappFlatSettings: Array<{
    key: string
    value: string
    label: string
    remark: string
    sortOrder: number
  }> = [
    {
      key: 'whatsapp_ycloud_api_url',
      value: 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly',
      label: 'YCloud API URL',
      remark:
        'YCloud／WhatsApp 发送接口完整 URL（按所填原样请求，不自动补路径），默认 https://api.ycloud.com/v2/whatsapp/messages/sendDirectly。留空恢复默认；未配置时可回退环境变量 YCLOUD_API_URL（或旧 YCLOUD_API_BASE）',
      sortOrder: 59,
    },
    {
      key: 'whatsapp_api_token',
      value: '',
      label: 'WhatsApp API 密钥',
      remark: 'WhatsApp Cloud API Access Token／网关 API Key；入库加密（enc:v1）；仅在系统设置中维护',
      sortOrder: 60,
    },
    {
      key: 'whatsapp_webhook_callback_url',
      value: '/api/whatsapp/webhook',
      label: 'WhatsApp Webhook 回调 URL',
      remark: 'Webhook 回调完整 HTTPS 网址或路径；可从 Meta／网关后台复制；明文存储',
      sortOrder: 61,
    },
    {
      key: 'whatsapp_webhook_verify_token',
      value: '',
      label: 'WhatsApp Webhook Verify Token',
      remark: 'Meta 开发者后台 Webhook 校验令牌（hub.verify_token）；入库加密（enc:v1）',
      sortOrder: 62,
    },
    {
      key: 'whatsapp_webhook_app_secret',
      value: '',
      label: 'WhatsApp Webhook App Secret',
      remark: 'Meta App Secret，用于校验 Webhook 请求签名（X-Hub-Signature-256）；入库加密（enc:v1）',
      sortOrder: 63,
    },
    {
      key: 'whatsapp_public_file_base_url',
      value: '',
      label: 'WhatsApp 公网文件根',
      remark:
        '对外可访问的站点根（无尾斜杠），如 https://erp.example.com；发送附件归档为 {根}/files/whatsapp-send/... 供渠道拉取。未填时可回退环境变量 PUBLIC_FILE_BASE_URL',
      sortOrder: 64,
    },
  ]

  for (const s of whatsappFlatSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      create: {
        id: `sysset_${s.key}`,
        key: s.key,
        value: s.value,
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        createdById: actorId,
        updatedById: actorId,
      },
      update: {
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        updatedById: actorId,
      },
    })
  }

  const brandFlatSettings: Array<{
    key: string
    value: string
    label: string
    remark: string
    sortOrder: number
  }> = [
    {
      key: 'brand_logo',
      value: '',
      label: '系统 Logo',
      remark: '登录页与侧栏 Logo；存 uploads 相对键，空则用默认 /leapbud_logo.png',
      sortOrder: 40,
    },
    {
      key: 'brand_theme_color',
      value: '#0f4a32',
      label: '系统主题色',
      remark: '侧栏与登录品牌区主色；影响 --lb-brand / Element Plus 主色',
      sortOrder: 41,
    },
    {
      key: 'brand_title',
      value: 'leapbud',
      label: '公司名称',
      remark: '登录页小字（kicker）与侧栏主名',
      sortOrder: 42,
    },
    {
      key: 'brand_subtitle',
      value: '租賃管理系統',
      label: '系统名称',
      remark: '侧栏副标（中文）；登录大标题自动拼接为「公司名称 + 空格 + 系统名称」',
      sortOrder: 43,
    },
    {
      key: 'brand_subtitle_en',
      value: 'Lease Management System',
      label: '系统名称（英文）',
      remark: '侧栏副标与登录大标题在界面语言为英文时使用；空则回退中文系统名称',
      sortOrder: 44,
    },
  ];

  for (const s of brandFlatSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      create: {
        id: `sysset_${s.key}`,
        key: s.key,
        value: s.value,
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        createdById: actorId,
        updatedById: actorId,
      },
      update: {
        label: s.label,
        remark: s.remark,
        sortOrder: s.sortOrder,
        updatedById: actorId,
      },
    });
  }

  await prisma.scheduledJob.upsert({
    where: { code: 'rent_invoice_due' },
    create: {
      id: 'sjob_rent_invoice_due',
      code: 'rent_invoice_due',
      name: '租金自動開票',
      handlerKey: 'rent_invoice_due',
      enabled: true,
      scheduleKind: 'recurring',
      recurrence: 'daily',
      runTime: '01:00',
      recurrenceConfig: '{}',
      taskParams: {
        rentInvoiceLeadDays: 7,
        paymentDueOffsetDays: 3,
        sendEnabled: true,
        channels: ['whatsapp'],
      },
      sortOrder: 10,
      remark: '按本任務提前天數為租賃中合約開立到期租金發票；發送方式見任務參數',
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      handlerKey: 'rent_invoice_due',
      remark: '按本任務提前天數為租賃中合約開立到期租金發票；發送方式見任務參數',
      sortOrder: 10,
      updatedById: actorId,
    },
  });

  await prisma.scheduledJob.upsert({
    where: { code: 'whatsapp_receipt_confirm' },
    create: {
      id: 'sjob_whatsapp_receipt_confirm',
      code: 'whatsapp_receipt_confirm',
      name: '收據確認（收款後）',
      handlerKey: 'whatsapp_receipt_confirm',
      enabled: true,
      scheduleKind: 'event',
      recurrence: 'daily',
      runTime: '00:00',
      recurrenceConfig: '{}',
      nextRunAt: null,
      taskParams: { sendEnabled: true, channels: ['whatsapp'] },
      sortOrder: 5,
      remark: '收款生成收據後由事件觸發；無執行時刻；發送方式見任務參數',
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '收據確認（收款後）',
      handlerKey: 'whatsapp_receipt_confirm',
      scheduleKind: 'event',
      nextRunAt: null,
      remark: '收款生成收據後由事件觸發；無執行時刻；發送方式見任務參數',
      sortOrder: 5,
      updatedById: actorId,
    },
  });

  await prisma.scheduledJob.upsert({
    where: { code: 'whatsapp_payment_reminder' },
    create: {
      id: 'sjob_whatsapp_payment_reminder',
      code: 'whatsapp_payment_reminder',
      name: '繳費提醒（期限前）',
      handlerKey: 'whatsapp_payment_reminder',
      enabled: true,
      scheduleKind: 'recurring',
      recurrence: 'daily',
      runTime: '09:00',
      recurrenceConfig: '{}',
      taskParams: { reminderDaysBeforeDue: 2, sendEnabled: true, channels: ['whatsapp'] },
      sortOrder: 20,
      remark: '收款期限前 N 天（不含收款日）每日催繳；模板「周期繳費發票」；僅對已啟用通知的大廈發送',
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '繳費提醒（期限前）',
      handlerKey: 'whatsapp_payment_reminder',
      remark: '收款期限前 N 天（不含收款日）每日催繳；模板「周期繳費發票」；僅對已啟用通知的大廈發送',
      sortOrder: 20,
      updatedById: actorId,
    },
  });

  await prisma.scheduledJob.upsert({
    where: { code: 'whatsapp_final_due' },
    create: {
      id: 'sjob_whatsapp_final_due',
      code: 'whatsapp_final_due',
      name: '最後繳費日',
      handlerKey: 'whatsapp_final_due',
      enabled: true,
      scheduleKind: 'recurring',
      recurrence: 'daily',
      runTime: '09:00',
      recurrenceConfig: '{}',
      taskParams: { sendEnabled: true, channels: ['whatsapp'] },
      sortOrder: 22,
      remark: '收款期限當天仍未繳時發送「最後繳費日」；僅對已啟用通知的大廈發送',
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '最後繳費日',
      handlerKey: 'whatsapp_final_due',
      remark: '收款期限當天仍未繳時發送「最後繳費日」；僅對已啟用通知的大廈發送',
      sortOrder: 22,
      updatedById: actorId,
    },
  });

  await prisma.scheduledJob.upsert({
    where: { code: 'whatsapp_late_fee' },
    create: {
      id: 'sjob_whatsapp_late_fee',
      code: 'whatsapp_late_fee',
      name: '逾期手續費',
      handlerKey: 'whatsapp_late_fee',
      enabled: true,
      scheduleKind: 'recurring',
      recurrence: 'daily',
      runTime: '09:00',
      recurrenceConfig: '{}',
      taskParams: {
        lateFeeIntervalDays: 3,
        lateFeeBaseAmount: 100,
        lateFeeNotifyEnabled: true,
        sendEnabled: true,
        channels: ['whatsapp'],
      },
      sortOrder: 25,
      remark: '按本任務間隔／基數開票並可通知；發送僅限已啟用通知的大廈',
      createdById: actorId,
      updatedById: actorId,
    },
    update: {
      name: '逾期手續費',
      handlerKey: 'whatsapp_late_fee',
      remark: '按本任務間隔／基數開票並可通知；發送僅限已啟用通知的大廈',
      sortOrder: 25,
      updatedById: actorId,
    },
  });

  const allMenuIds = menuSeeds.map((m) => m.id);
  const adminOnlyMenus = new Set([
    'menu_system',
    'menu_system_settings',
    'menu_scheduled_jobs',
    'menu_users',
    'menu_roles',
    'menu_menus',
    'menu_document_templates',
    'menu_auto_numbering',
    'menu_room_configs',
    'menu_room_types',
    'menu_customer_sources',
    'menu_contract_configs',
  ]);
  const userMenuIds = menuSeeds.filter((m) => !adminOnlyMenus.has(m.id)).map((m) => m.id);

  await prisma.roleMenu.deleteMany({ where: { roleId: roleAdmin.id } });
  await prisma.roleMenu.createMany({
    data: allMenuIds.map((menuId) => ({ roleId: roleAdmin.id, menuId })),
  });

  await prisma.roleMenu.deleteMany({ where: { roleId: roleSuperAdmin.id } });
  await prisma.roleMenu.createMany({
    data: allMenuIds.map((menuId) => ({ roleId: roleSuperAdmin.id, menuId })),
  });

  await prisma.roleMenu.deleteMany({ where: { roleId: roleUser.id } });
  await prisma.roleMenu.createMany({
    data: userMenuIds.map((menuId) => ({ roleId: roleUser.id, menuId })),
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
