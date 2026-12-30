/**
 * API 路径 → 可访问该接口的菜单 routeName（满足其一即可）。
 * 关联下拉／详情抽屉会跨页读取，因此业务读接口允许「本菜单 + 会用到该数据的页面菜单」。
 * 未列入的路径（登录、导航、公开品牌、预览票据等）不按菜单拦截。
 */

export type MenuApiRule = {
  prefix: string;
  /** 任一菜单即可；anyAuthenticated 表示登录即可（如顶栏大厦范围） */
  menus?: readonly string[];
  anyAuthenticated?: boolean;
};

/** 无需菜单、甚至可能无登录的路径前缀 */
export const MENU_ACCESS_SKIP_PREFIXES: readonly string[] = [
  '/auth',
  '/health',
  '/permissions',
  '/menus/nav',
  '/system-settings/branding',
  '/system-settings/billing-defaults',
  '/system-settings/open-notify-channels',
  '/whatsapp/webhook',
  '/mcp',
];

const BUSINESS_CUSTOMER_READ = [
  'customers',
  'occupants',
  'customerRequirements',
  'contracts',
  'invoices',
  'invoiceServiceDetails',
  'receivables',
  'receipts',
  'depositDeductions',
  'depositRefunds',
  'contractSettlements',
  'refundOrders',
  'cashFlows',
] as const;

const BUSINESS_CONTRACT_READ = [
  'contracts',
  'rooms',
  'customerRequirements',
  'contractPeriods',
  'contractLoanItems',
  'invoices',
  'receivables',
  'receipts',
  'contractSettlements',
  'refundOrders',
  'cashFlows',
  'depositRefunds',
] as const;

const BUSINESS_INVOICE_READ = [
  'invoices',
  'contracts',
  'invoiceServiceDetails',
  'receivables',
  'receipts',
  'contractSettlements',
  'refundOrders',
  'cashFlows',
] as const;

const BUSINESS_RECEIPT_READ = [
  'receipts',
  'contracts',
  'invoices',
  'receivables',
  'contractSettlements',
  'refundOrders',
  'cashFlows',
] as const;

const BUSINESS_RECEIVABLE_READ = [
  'receivables',
  'contracts',
  'invoices',
  'receipts',
  'contractSettlements',
  'cashFlows',
] as const;

/** 较长前缀优先匹配 */
export const MENU_API_RULES: readonly MenuApiRule[] = [
  { prefix: '/document-templates/prints/agreement', menus: ['contracts'] },
  {
    prefix: '/document-templates/prints/invoice',
    menus: ['invoices', 'contracts'],
  },
  {
    prefix: '/document-templates/prints/receipt',
    menus: ['receipts', 'contracts', 'invoices', 'receivables'],
  },
  {
    prefix: '/document-templates',
    menus: ['documentTemplates', 'buildings'],
  },
  { prefix: '/buildings', anyAuthenticated: true },
  {
    prefix: '/users',
    menus: [
      'users',
      'customers',
      'customerRequirements',
      'contracts',
      'invoices',
      'depositRefunds',
    ],
  },
  { prefix: '/roles', menus: ['roles', 'users'] },
  { prefix: '/menus', menus: ['menus', 'roles'] },
  {
    prefix: '/rooms',
    menus: [
      'rooms',
      'buildings',
      'customers',
      'occupants',
      'customerRequirements',
      'contracts',
      'invoices',
      'contractSettlements',
    ],
  },
  { prefix: '/customers', menus: BUSINESS_CUSTOMER_READ },
  {
    prefix: '/occupants',
    menus: ['occupants', 'customers', 'contracts', 'customerRequirements'],
  },
  {
    prefix: '/customer-requirements',
    menus: ['customerRequirements', 'customers', 'contracts'],
  },
  { prefix: '/contracts', menus: BUSINESS_CONTRACT_READ },
  {
    prefix: '/contract-periods',
    menus: ['contractPeriods', 'contracts'],
  },
  {
    prefix: '/contract-loan-items',
    menus: ['contractLoanItems', 'contracts', 'contractSettlements'],
  },
  {
    prefix: '/contract-configs',
    menus: ['contractConfigs', 'contracts', 'contractPeriods'],
  },
  {
    prefix: '/room-configs',
    menus: ['roomConfigs', 'rooms', 'invoices', 'customerRequirements'],
  },
  { prefix: '/room-types', menus: ['roomTypes', 'rooms'] },
  { prefix: '/customer-sources', menus: ['customerSources', 'customers'] },
  { prefix: '/invoices', menus: BUSINESS_INVOICE_READ },
  {
    prefix: '/invoice-service-details',
    menus: ['invoiceServiceDetails', 'invoices'],
  },
  { prefix: '/receivables', menus: BUSINESS_RECEIVABLE_READ },
  { prefix: '/receipts', menus: BUSINESS_RECEIPT_READ },
  {
    prefix: '/deposit-deductions',
    menus: ['depositDeductions', 'contractSettlements', 'contracts'],
  },
  {
    prefix: '/deposit-refunds',
    menus: ['depositRefunds', 'contractSettlements', 'refundOrders', 'contracts'],
  },
  {
    prefix: '/contract-settlements',
    menus: ['contractSettlements', 'contracts'],
  },
  {
    prefix: '/refund-orders',
    menus: ['refundOrders', 'invoices', 'contractSettlements', 'contracts'],
  },
  {
    prefix: '/cash-flows',
    menus: [
      'cashFlows',
      'receipts',
      'refundOrders',
      'invoices',
      'receivables',
      'contracts',
      'contractSettlements',
    ],
  },
  { prefix: '/numbering-rules', menus: ['autoNumbering'] },
  { prefix: '/scheduled-jobs', menus: ['scheduledJobs'] },
  {
    prefix: '/whatsapp-send',
    menus: ['whatsappSendLogs', 'systemSettings'],
  },
  { prefix: '/whatsapp-templates', menus: ['systemSettings'] },
  { prefix: '/whatsapp-template-categories', menus: ['systemSettings'] },
  { prefix: '/whatsapp-business-numbers', menus: ['systemSettings'] },
  { prefix: '/mail-templates', menus: ['systemSettings'] },
  { prefix: '/system-settings', menus: ['systemSettings'] },
];

export function normalizeApiPath(rawPath: string): string {
  const path = (rawPath || '').split('?')[0] || '';
  const stripped = path.replace(/^\/api(?=\/|$)/, '') || '/';
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

export function isMenuAccessSkipped(path: string): boolean {
  if (
    path.includes('/document-templates/prints/') &&
    path.includes('/view/')
  ) {
    return true;
  }
  return MENU_ACCESS_SKIP_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function matchMenuApiRule(path: string): MenuApiRule | null {
  let best: MenuApiRule | null = null;
  for (const rule of MENU_API_RULES) {
    if (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) {
      if (!best || rule.prefix.length > best.prefix.length) best = rule;
    }
  }
  return best;
}
