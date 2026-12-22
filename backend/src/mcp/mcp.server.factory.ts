import { Injectable } from '@nestjs/common'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { PrismaService } from '../prisma/prisma.service'
import {
  SETTING_MCP_SERVER_NAME,
  normalizeMcpServerName,
} from '../system-settings/system-settings.constants'
import { McpToolsService } from './mcp-tools.service'

function textResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  }
}

function errorResult(err: unknown) {
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || 'Error')
      : String(err || 'Error')
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: message }],
  }
}

@Injectable()
export class McpServerFactory {
  constructor(
    private readonly tools: McpToolsService,
    private readonly prisma: PrismaService,
  ) {}

  /** 每个 MCP session 一台 server（tools 闭包复用本服务） */
  async create(): Promise<McpServer> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: SETTING_MCP_SERVER_NAME },
      select: { value: true },
    })
    const server = new McpServer({
      name: normalizeMcpServerName(row?.value),
      version: '0.1.0',
    })

    server.registerTool(
      'list_buildings',
      {
        description:
          '列出当前账号可访问的大厦（分页）。后续筛选房间／合约请用大厦名称 buildingName。返回不含内部 id；时间为 Asia/Hong_Kong。',
        inputSchema: {
          keyword: z.string().optional().describe('按大厦名称关键字搜索'),
          page: z.number().int().min(1).optional().describe('页码，默认 1'),
          pageSize: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe('每页条数，默认 20，最大 50'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listBuildings(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_rooms',
      {
        description:
          '列出房间及占用情况。返回含窗户配置 windowConfig、hasWindow、空调 acConfig、面积 sizeSqft。' +
          '统计「有窗户的闲置房」请传 occupancySummaries=["idle"] 且 hasWindow=true，看返回 total。',
        inputSchema: {
          keyword: z.string().optional().describe('房间编号／名称关键字'),
          buildingName: z.string().optional().describe('大厦名称（优先用名称筛选）'),
          buildingId: z.string().optional().describe('内部大厦 id（可选，一般不用）'),
          occupancySummaries: z
            .array(z.enum(['idle', 'whole', 'partial', 'full', 'short']))
            .optional()
            .describe('占用填充态：idle=闲置／whole／partial／full／short'),
          hasWindow: z
            .boolean()
            .optional()
            .describe('true=有窗；false=无窗或未配置窗户'),
          windowConfigs: z
            .array(z.string())
            .optional()
            .describe('按窗户配置标签精确筛选（与系统房间配置一致）'),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listRooms(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_room',
      {
        description:
          '按房间编号获取详情（含 occupancy、windowConfig、hasWindow、acConfig、sizeSqft）。优先用 roomCode。',
        inputSchema: {
          roomCode: z.string().optional().describe('房间编号，如 KT9B03'),
          id: z.string().optional().describe('内部房间 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getRoom(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_staff',
      {
        description:
          '列出可指派的員工（客戶經理／銷售經理）。只返回帳號與顯示名。新增客戶或需求時可用帳號填 accountManager／salesManager。',
        inputSchema: {
          keyword: z.string().optional().describe('帳號或顯示名關鍵字'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listStaff(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_room_configs',
      {
        description:
          '列出啟用中的房間配置標籤（size 面積／ac 空調／window 窗戶）。新增客戶需求時用這些 label 填 sizeConfig／acConfig／windowConfig。',
        inputSchema: {
          type: z.enum(['size', 'ac', 'window']).optional().describe('省略則返回全部類型'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listRoomConfigs(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_customers',
      {
        description:
          '列出客戶（分頁，只讀）。新增客戶或需求前請先用此工具確認是否已有客戶。返回不含內部外鍵 id。',
        inputSchema: {
          keyword: z.string().optional().describe('客戶編號／名稱／電話等關鍵字'),
          buildingName: z.string().optional().describe('大廈名稱'),
          status: z.string().optional(),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listCustomers(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_customer',
      {
        description: '按客戶編號獲取客戶詳情。優先用 customerCode。返回不含內部外鍵 id。',
        inputSchema: {
          customerCode: z.string().optional().describe('客戶編號'),
          id: z.string().optional().describe('內部 id（可選）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getCustomer(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'create_customer',
      {
        description:
          '新增客戶（寫入）。必填 name、buildingName、whatsapp、mobilePhone。' +
          '客戶編號由系統自動生成。客戶經理省略則用當前登入帳號。主要聯絡人姓名省略則用客戶名稱。' +
          '調用前請先 list_customers 確認沒有同一客戶，並向用戶複述將寫入的資料、得到確認後再調用。' +
          '同一大廈已有同名客戶時會拒絕，除非 allowDuplicateName=true。需要 customers:create 權限。',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
        inputSchema: {
          name: z.string().describe('客戶名稱（必填）'),
          buildingName: z.string().describe('所屬大廈名稱（必填，須與系統大廈名稱完全一致）'),
          whatsapp: z.string().describe('主要聯絡人 WhatsApp（必填）'),
          mobilePhone: z.string().describe('主要聯絡人手提電話（必填）'),
          occupantName: z.string().optional().describe('主要聯絡人姓名；省略則用客戶名稱'),
          contactPhone: z.string().optional(),
          email: z.string().optional(),
          accountManager: z
            .string()
            .optional()
            .describe('客戶經理帳號或顯示名；省略則用當前登入帳號'),
          companyNameZh: z.string().optional(),
          companyNameEn: z.string().optional(),
          businessRegNo: z.string().optional(),
          businessNature: z.string().optional(),
          source: z.string().optional().describe('客戶來源'),
          remark: z.string().optional(),
          status: z.string().optional().describe('省略則為 新客戶'),
          allowDuplicateName: z
            .boolean()
            .optional()
            .describe('同一大廈已有同名客戶時，確認仍要新建才傳 true'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.createCustomer(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_customer_requirements',
      {
        description: '列出客户需求／咨询单（分页，只读）。',
        inputSchema: {
          keyword: z.string().optional().describe('需求编号／客户名等关键字'),
          status: z.string().optional().describe('单一状态'),
          statuses: z.array(z.string()).optional().describe('多状态筛选'),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listCustomerRequirements(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_customer_requirement',
      {
        description:
          '按需求编号获取单条客户需求详情。返回不含内部外键 id；时间为 Asia/Hong_Kong。',
        inputSchema: {
          requirementCode: z.string().optional().describe('需求编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getCustomerRequirement(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'create_customer_requirement',
      {
        description:
          '新增客戶需求／諮詢單（寫入）。須指定已有客戶：優先 customerCode，也可用唯一的 customerName。' +
          '需求編號由系統自動生成。需求日期省略則為香港今天。銷售經理省略則用當前登入帳號。' +
          '面積／空調／窗戶請用 list_room_configs 的 label。租期文案建議如 12個月、1年。' +
          '調用前請先確認客戶，並向用戶複述將寫入的資料、得到確認後再調用。需要 customerRequirements:create 權限。',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
        inputSchema: {
          customerCode: z.string().optional().describe('客戶編號（優先）'),
          customerName: z.string().optional().describe('客戶名稱（僅當該名稱唯一時可用）'),
          salesManager: z.string().optional().describe('銷售經理帳號或顯示名；省略則用當前登入帳號'),
          requirementDate: z.string().optional().describe('需求日期 YYYY-MM-DD；省略則香港今天'),
          rentalType: z.string().optional().describe('long／short／長租／短租；省略則 long'),
          leaseDuration: z.string().optional().describe('租期，如 12個月、1年、30日'),
          budget: z.number().optional().describe('預算'),
          content: z.string().optional().describe('需求內容'),
          remark: z.string().optional(),
          sizeConfig: z.string().optional().describe('房間大小配置 label'),
          acConfig: z.string().optional().describe('空調配置 label'),
          windowConfig: z.string().optional().describe('窗戶配置 label'),
          status: z.string().optional().describe('未跟進／跟進中／已簽約／已取消；省略則未跟進'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.createCustomerRequirement(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_contracts',
      {
        description:
          '列出租约／合约摘要（分页，只读）。返回合约编号／客户名／房间号等业务字段，不含内部外键 id。',
        inputSchema: {
          keyword: z.string().optional().describe('合约编号／房间／客户关键字'),
          status: z.string().optional(),
          statuses: z.array(z.string()).optional(),
          buildingName: z.string().optional().describe('大厦名称'),
          buildingId: z.string().optional().describe('内部大厦 id（可选）'),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listContracts(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_contract',
      {
        description:
          '按合约编号获取单份合约详情。优先用 contractCode；返回不含内部外键 id；时间为 Asia/Hong_Kong。',
        inputSchema: {
          contractCode: z.string().optional().describe('合约编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getContract(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_invoices',
      {
        description:
          '列出发票（分页，只读）。可按发票日期、创建时间、状态、客户、房间、大厦、合约编号筛选。' +
          '「今天新开了哪些发票」按创建时间 createdAt，请优先用 check_invoices_issued_today；' +
          '也可用 createdAtFrom／createdAtTo。invoiceDateFrom／To 是发票上的业务日期，不是开票／建立当天。返回不含内部外键 id。',
        inputSchema: {
          keyword: z.string().optional().describe('发票编号／客户／房间等关键字'),
          status: z.string().optional().describe('待開票 / 已開票 / 已取消'),
          statuses: z.array(z.string()).optional(),
          source: z.enum(['contract', 'short_term']).optional(),
          invoiceType: z.string().optional().describe('如 Deposit、Electricity'),
          invoiceTypes: z.array(z.string()).optional(),
          buildingName: z.string().optional(),
          customerName: z.string().optional(),
          roomCode: z.string().optional(),
          contractCode: z.string().optional(),
          invoiceDateFrom: z.string().optional().describe('发票业务日期起 YYYY-MM-DD（票面日期，不是创建时间）'),
          invoiceDateTo: z.string().optional().describe('发票业务日期止 YYYY-MM-DD（票面日期，不是创建时间）'),
          createdAtFrom: z.string().optional().describe('创建日期起 YYYY-MM-DD（Asia/Hong_Kong 日历日）'),
          createdAtTo: z.string().optional().describe('创建日期止 YYYY-MM-DD（Asia/Hong_Kong 日历日）'),
          collectionStatuses: z
            .array(z.enum(['pending', 'partial', 'settled']))
            .optional()
            .describe('收款状态：pending未收／partial部分／settled收清'),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listInvoices(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_invoice',
      {
        description:
          '按发票编号获取单张发票详情。优先用 invoiceCode；返回不含内部外键 id；时间为 Asia/Hong_Kong。',
        inputSchema: {
          invoiceCode: z.string().optional().describe('发票编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getInvoice(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'check_invoices_issued_today',
      {
        description:
          '判断指定日（默认香港今天）是否有新开的发票。' +
          '「新开」= 记录创建时间 createdAt 落在该香港日历日，且状态为已開票；不要按发票日期 invoiceDate。' +
          '返回 hasNew、count、金额与发票摘要。',
        inputSchema: {
          date: z
            .string()
            .optional()
            .describe('要检查的日期 YYYY-MM-DD；省略则用 Asia/Hong_Kong 今天'),
          buildingName: z.string().optional().describe('可选：仅看某大厦'),
          pageSize: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe('返回摘要条数，默认 20，最大 50'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.checkInvoicesIssuedOn(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'list_receipts',
      {
        description:
          '列出收据（分页，只读）。可按客户、合约编号、发票编号、收款日期筛选。返回不含内部外键 id。',
        inputSchema: {
          keyword: z.string().optional().describe('收据编号／客户等关键字'),
          customerName: z.string().optional(),
          contractCode: z.string().optional(),
          invoiceCode: z.string().optional(),
          paymentDateFrom: z.string().optional().describe('收款日期起 YYYY-MM-DD'),
          paymentDateTo: z.string().optional().describe('收款日期止 YYYY-MM-DD'),
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(50).optional(),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.listReceipts(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'get_receipt',
      {
        description: '按收据编号获取单张收据详情。优先用 receiptCode。',
        inputSchema: {
          receiptCode: z.string().optional().describe('收据编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.getReceipt(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'print_invoice',
      {
        description:
          '按发票编号列印发票 PDF，返回约 15 分钟有效的 downloadUrl。请把链接发给用户打开／下载。',
        inputSchema: {
          invoiceCode: z.string().optional().describe('发票编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.printInvoice(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'print_receipt',
      {
        description:
          '按收据编号列印收据 PDF，返回约 15 分钟有效的 downloadUrl。请把链接发给用户打开／下载。',
        inputSchema: {
          receiptCode: z.string().optional().describe('收据编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.printReceipt(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    server.registerTool(
      'print_contract',
      {
        description:
          '按合约编号列印合约／协议 PDF，返回约 15 分钟有效的 downloadUrl。请把链接发给用户打开／下载。',
        inputSchema: {
          contractCode: z.string().optional().describe('合约编号'),
          id: z.string().optional().describe('内部 id（可选）'),
        },
      },
      async (args) => {
        try {
          return textResult(await this.tools.printContract(args))
        } catch (e) {
          return errorResult(e)
        }
      },
    )

    return server
  }
}
