/** 功能按钮权限目录（启动时同步到 permissions 表） */

export type PermissionAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'import'
  | 'batchDelete'
  /** 物理删除（客户需求等：与软取消 delete 区分） */
  | 'purge'
  | 'batchPurge'
  /** 手动解除登录锁定（用户管理） */
  | 'unlock'
  /** 大廈列表「其他設置」（列印模板 + WhatsApp） */
  | 'otherSettings'
  /** 发票页头「WhatsApp 測發」 */
  | 'whatsappTest'
  /** 发票行内「發送」（正式发送） */
  | 'send'
  /** 合约「變更繳費周期」 */
  | 'changePaymentCycle'
  /** 合约「複製合約」 */
  | 'copy'
  /** 合约「批量刪除合約」（级联删除关联财务资料） */
  | 'cascadeDelete';

export type PermissionModuleDef = {
  module: string;
  /** 繁中模块名 */
  moduleName: string;
  sortOrder: number;
  /** 是否默认授权给普通 user 角色（系统管理类为 false） */
  defaultGrant?: boolean;
};

export type PermissionDef = {
  code: string;
  module: string;
  action: PermissionAction;
  name: string;
  sortOrder: number;
};

export const PERMISSION_MODULES: PermissionModuleDef[] = [
  // —— 业务 ——
  { module: 'buildings', moduleName: '大廈', sortOrder: 10, defaultGrant: true },
  { module: 'rooms', moduleName: '房間', sortOrder: 20, defaultGrant: true },
  { module: 'customers', moduleName: '客戶', sortOrder: 30, defaultGrant: true },
  { module: 'customerRequirements', moduleName: '客戶需求', sortOrder: 40, defaultGrant: true },
  { module: 'occupants', moduleName: '使用者', sortOrder: 50, defaultGrant: true },
  { module: 'contracts', moduleName: '合約', sortOrder: 60, defaultGrant: true },
  { module: 'contractPeriods', moduleName: '合約期', sortOrder: 70, defaultGrant: true },
  { module: 'contractLoanItems', moduleName: '借出物品', sortOrder: 90, defaultGrant: true },
  { module: 'depositDeductions', moduleName: '按金扣除事項', sortOrder: 95, defaultGrant: true },
  { module: 'depositRefunds', moduleName: '按金退還', sortOrder: 100, defaultGrant: true },
  { module: 'contractSettlements', moduleName: '合約終止結算', sortOrder: 102, defaultGrant: true },
  { module: 'refundOrders', moduleName: '退款單', sortOrder: 104, defaultGrant: true },
  { module: 'cashFlows', moduleName: '資金流水', sortOrder: 106, defaultGrant: true },
  { module: 'invoices', moduleName: '發票', sortOrder: 110, defaultGrant: true },
  { module: 'invoiceServiceDetails', moduleName: '發票服務明細', sortOrder: 120, defaultGrant: true },
  { module: 'receivables', moduleName: '應收', sortOrder: 130, defaultGrant: true },
  { module: 'receipts', moduleName: '收據', sortOrder: 140, defaultGrant: true },
  // —— 配置 / 系统 ——
  { module: 'contractConfigs', moduleName: '合約配置', sortOrder: 200, defaultGrant: false },
  { module: 'roomConfigs', moduleName: '房間配置', sortOrder: 210, defaultGrant: false },
  { module: 'roomTypes', moduleName: '房間類型', sortOrder: 220, defaultGrant: false },
  { module: 'customerSources', moduleName: '客戶來源', sortOrder: 230, defaultGrant: false },
  { module: 'documentTemplates', moduleName: '列印模板', sortOrder: 240, defaultGrant: false },
  { module: 'numberingRules', moduleName: '自動編號', sortOrder: 250, defaultGrant: false },
  { module: 'systemSettings', moduleName: '系統設置', sortOrder: 255, defaultGrant: false },
  { module: 'scheduledJobs', moduleName: '自動任務', sortOrder: 256, defaultGrant: false },
  { module: 'whatsappSendLogs', moduleName: '發送記錄', sortOrder: 257, defaultGrant: false },
  { module: 'users', moduleName: '用戶', sortOrder: 260, defaultGrant: false },
  { module: 'roles', moduleName: '角色', sortOrder: 270, defaultGrant: false },
  { module: 'menus', moduleName: '菜單', sortOrder: 280, defaultGrant: false },
];

const ACTION_LABEL: Record<PermissionAction, string> = {
  create: '新增',
  update: '編輯',
  delete: '刪除',
  import: '導入',
  batchDelete: '批量刪除',
  purge: '刪除',
  batchPurge: '批量刪除',
  unlock: '解鎖',
  otherSettings: '其他設置',
  whatsappTest: 'WhatsApp 測發',
  send: '發送',
  changePaymentCycle: '變更繳費周期',
  copy: '複製',
  cascadeDelete: '批量刪除合約',
};

/** 个别模块动作文案（权限码不变；客户需求：跟进/取消；物理删除用 purge） */
const ACTION_LABEL_BY_MODULE: Partial<Record<string, Partial<Record<PermissionAction, string>>>> = {
  customerRequirements: {
    update: '跟進',
    delete: '取消',
    batchDelete: '批量取消',
    purge: '刪除',
    batchPurge: '批量刪除',
  },
  refundOrders: {
    update: '打款',
  },
  systemSettings: {
    update: '保存',
  },
  scheduledJobs: {
    update: '編輯/運行',
  },
  whatsappSendLogs: {
    update: '檢索',
  },
  buildings: {
    otherSettings: '其他設置',
  },
  invoices: {
    whatsappTest: 'WhatsApp 測發',
    send: '發送',
  },
  contracts: {
    changePaymentCycle: '變更繳費周期',
    copy: '複製',
    cascadeDelete: '批量刪除（含關聯）',
  },
};

/** 全模块标准动作（不含仅个别模块需要的 purge） */
const ACTIONS: PermissionAction[] = [
  'create',
  'update',
  'delete',
  'import',
  'batchDelete',
];

/** 仅挂在指定模块上的额外动作（默认不授予普通 user；超管运行时全权限） */
const EXTRA_MODULE_ACTIONS: Partial<Record<string, PermissionAction[]>> = {
  customerRequirements: ['purge', 'batchPurge'],
  users: ['unlock'],
  buildings: ['otherSettings'],
  invoices: ['whatsappTest', 'send'],
  contracts: ['changePaymentCycle', 'copy', 'cascadeDelete'],
};

function actionLabel(module: string, action: PermissionAction): string {
  return ACTION_LABEL_BY_MODULE[module]?.[action] || ACTION_LABEL[action];
}

function buildModulePermissions(m: PermissionModuleDef): PermissionDef[] {
  const actions = [...ACTIONS, ...(EXTRA_MODULE_ACTIONS[m.module] || [])];
  return actions.map((action, idx) => ({
    code: `${m.module}:${action}`,
    module: m.module,
    action,
    name: `${actionLabel(m.module, action)}${m.moduleName}`,
    sortOrder: m.sortOrder * 10 + idx,
  }));
}

export const PERMISSION_CATALOG: PermissionDef[] = PERMISSION_MODULES.flatMap(buildModulePermissions);

/** 普通角色默认授予：业务模块的新增 + 编辑（不含系统管理） */
export const DEFAULT_USER_PERMISSION_CODES: string[] = PERMISSION_MODULES.filter(
  (m) => m.defaultGrant !== false,
).flatMap((m) => [`${m.module}:create`, `${m.module}:update`]);

/**
 * 菜单 routeName → 功能权限 module 覆盖（默认 routeName 即 module）。
 * 例：自动编号菜单 routeName=autoNumbering，权限模块为 numberingRules。
 */
export const MENU_ROUTE_PERMISSION_MODULE_OVERRIDES: Record<string, string> = {
  autoNumbering: 'numberingRules',
};

/**
 * 无独立菜单的功能模块：插在指定菜单模块之后（顺序与侧栏业务入口一致）。
 */
export const ORPHAN_PERMISSION_MODULES_AFTER: Record<string, string[]> = {
  contracts: ['contractSettlements', 'refundOrders', 'cashFlows'],
};

const PERMISSION_MODULE_SET = new Set(PERMISSION_MODULES.map((m) => m.module));

/** 由菜单 routeName 解析对应功能权限模块；无对应模块时返回 null */
export function permissionModuleForMenuRoute(routeName: string): string | null {
  const key = (routeName || '').trim();
  if (!key) return null;
  const mapped = MENU_ROUTE_PERMISSION_MODULE_OVERRIDES[key] ?? key;
  return PERMISSION_MODULE_SET.has(mapped) ? mapped : null;
}
