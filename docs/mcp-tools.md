# Leapbud MCP Tools 清单

更新日期：2026-12-22  
共 **22** 个 tools。注册：`backend/src/mcp/mcp.server.factory.ts`；实现：`backend/src/mcp/mcp-tools.service.ts`。

接入：`POST /mcp`，`Authorization: Bearer lbk_…`。数据范围与登录账号的权限、大厦范围一致。  
列表默认分页：`page=1`，`pageSize=20`，最大 `50`。时间按 `Asia/Hong_Kong`。对外结果不含内部外键 id。  
写入类 tool 会按当前账号校验对应功能权限；调用前应向用户复述将写入的资料并得到确认。

## 总览

| Tool | 类型 | 一句话 |
|---|---|---|
| `list_buildings` | 查询 | 列出可访问大厦 |
| `list_staff` | 查询 | 列出可指派员工（账号／显示名） |
| `list_room_configs` | 查询 | 列出面积／空调／窗户配置标签 |
| `list_rooms` | 查询 | 列出房间与占用；可筛窗户 |
| `get_room` | 查询 | 按房间编号查详情 |
| `list_customers` | 查询 | 列出客户 |
| `get_customer` | 查询 | 按客户编号查详情 |
| `create_customer` | 写入 | 新增客户（需 `customers:create`） |
| `list_customer_requirements` | 查询 | 列出客户需求 |
| `get_customer_requirement` | 查询 | 按需求编号查详情 |
| `create_customer_requirement` | 写入 | 新增客户需求（需 `customerRequirements:create`） |
| `list_contracts` | 查询 | 列出合约 |
| `get_contract` | 查询 | 按合约编号查详情 |
| `list_invoices` | 查询 | 列出发票 |
| `get_invoice` | 查询 | 按发票编号查详情 |
| `check_invoices_issued_today` | 查询 | 判断某日是否有新开发票 |
| `list_receipts` | 查询 | 列出收据 |
| `get_receipt` | 查询 | 按收据编号查详情 |
| `print_invoice` | 列印 | 发票 PDF 下载链接（约 15 分钟） |
| `print_receipt` | 列印 | 收据 PDF 下载链接（约 15 分钟） |
| `print_contract` | 列印 | 合约／协议 PDF 下载链接（约 15 分钟） |

## 大厦

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_buildings` | `keyword`, `page`, `pageSize` | 后续筛选请用大厦名称 `buildingName` |

## 员工与房间配置

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_staff` | `keyword` | 只返回启用中员工的 `account`／`displayName`，供指派客户经理／销售经理 |
| `list_room_configs` | `type`（`size`／`ac`／`window`，可省略） | 返回启用中配置的 `type`／`label` |

## 房间

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_rooms` | `keyword`, `buildingName`, `occupancySummaries`, `hasWindow`, `windowConfigs`, `page`, `pageSize` | `occupancySummaries`：`idle`／`whole`／`partial`／`full`／`short`。统计有窗闲置房：`occupancySummaries=["idle"]` 且 `hasWindow=true`，看 `total` |
| `get_room` | `roomCode`（优先） | 含 occupancy、窗户、空调、面积 |

## 客户

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_customers` | `keyword`, `buildingName`, `status`, `page`, `pageSize` | 新增前先查是否已有客户 |
| `get_customer` | `customerCode`（优先） | 含主要联络人、大厦、客户经理 |
| `create_customer` | `name`, `buildingName`, `whatsapp`, `mobilePhone`（必填）；`occupantName`, `accountManager`, 公司资料, `source`, `remark`, `allowDuplicateName` | 编号自动生成。经理省略则用当前账号。同一大厦同名客户默认拒绝。需 `customers:create` |

## 客户需求

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_customer_requirements` | `keyword`, `status`, `statuses`, `page`, `pageSize` | 只读 |
| `get_customer_requirement` | `requirementCode`（优先） | 只读 |
| `create_customer_requirement` | `customerCode`（优先）或唯一 `customerName`；`rentalType`, `leaseDuration`, `budget`, `content`, `sizeConfig`, `acConfig`, `windowConfig`, `salesManager`, `requirementDate` | 编号自动生成。日期省略为香港今天。需 `customerRequirements:create` |

## 合约

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_contracts` | `keyword`, `status`, `statuses`, `buildingName`, `page`, `pageSize` | 只读 |
| `get_contract` | `contractCode`（优先） | 只读 |
| `print_contract` | `contractCode`（优先） | 返回 `downloadUrl`，约 15 分钟有效 |

## 发票

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_invoices` | `keyword`, `status`／`statuses`, `source`, `invoiceType`, `buildingName`, `customerName`, `roomCode`, `contractCode`, `invoiceDateFrom`／`To`, `createdAtFrom`／`To`, `collectionStatuses`, `page`, `pageSize` | `status`：待開票／已開票／已取消。`collectionStatuses`：`pending`／`partial`／`settled`。问「今天新开」用 `createdAtFrom`／`To`（香港日历日），不要用 `invoiceDate` |
| `get_invoice` | `invoiceCode`（优先） | 只读 |
| `check_invoices_issued_today` | `date`（可选，默认香港今天）, `buildingName`, `pageSize` | 「新开」= 创建时间 `createdAt` 落在该香港日历日，且状态为已開票。返回 `hasNew`、`count`、`dateBasis=createdAt` |
| `print_invoice` | `invoiceCode`（优先） | 返回 `downloadUrl`，约 15 分钟有效 |

## 收据

| Tool | 主要参数 | 说明 |
|---|---|---|
| `list_receipts` | `keyword`, `customerName`, `contractCode`, `invoiceCode`, `paymentDateFrom`／`To`, `page`, `pageSize` | 只读 |
| `get_receipt` | `receiptCode`（优先） | 只读 |
| `print_receipt` | `receiptCode`（优先） | 返回 `downloadUrl`，约 15 分钟有效 |

## 列印说明

- 服务器需能把 Word 模板转成 PDF（LibreOffice）。
- `downloadUrl` 与当前 MCP 公网地址同源；本地 Cloudflare 隧道请打到前端，并保证系统设置中的 MCP 地址是当前隧道 `/mcp`。
- Agent 应把 `downloadUrl` 发给用户打开或下载，不要把 PDF 二进制塞进对话。

新增或改名 tool 时，请同步更新本文件与 `mcp.server.factory.ts`。
