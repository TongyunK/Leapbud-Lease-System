import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator'

/** 发送时写入流水的业务关联／快照（可选） */
export class WhatsappSendMetaDto {
  @ApiPropertyOptional({ description: '所属客户 ID' })
  @IsOptional()
  @IsString()
  customerId?: string

  @ApiPropertyOptional({ description: '所属合约 ID' })
  @IsOptional()
  @IsString()
  contractId?: string

  @ApiPropertyOptional({ description: '所属房间 ID' })
  @IsOptional()
  @IsString()
  roomId?: string

  @ApiPropertyOptional({ description: '所属发票 ID' })
  @IsOptional()
  @IsString()
  invoiceId?: string

  @ApiPropertyOptional({ description: '所属收据 ID' })
  @IsOptional()
  @IsString()
  receiptId?: string

  @ApiPropertyOptional({ description: '客户名称快照' })
  @IsOptional()
  @IsString()
  customerName?: string

  @ApiPropertyOptional({ description: '发送类型文案（默认用分类标签）' })
  @IsOptional()
  @IsString()
  sendType?: string
}

export class SendWhatsappTemplateDto {
  @ApiProperty({ description: '大厦 ID（解析发送号码与绑定模板）' })
  @IsString()
  @MinLength(1)
  buildingId!: string

  @ApiProperty({ description: '模板分类编码（如收据确认分类 code）' })
  @IsString()
  @MinLength(1)
  categoryCode!: string

  @ApiProperty({ description: '接收方手机号（建议 E.164，如 +85265500398）' })
  @IsString()
  @MinLength(5)
  to!: string

  @ApiProperty({
    description: '业务上下文字段（键须为白名单字段）',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsObject()
  context!: Record<string, string>

  @ApiPropertyOptional({ description: '业务外部单号（对账／幂等）' })
  @IsOptional()
  @IsString()
  externalId?: string

  @ApiPropertyOptional({
    description: '界面／请求语言（选型：优先匹配语言的发送模板；无则回退 zh_HK）',
  })
  @IsOptional()
  @IsString()
  locale?: string

  @ApiPropertyOptional({ description: '发送流水业务关联／快照', type: WhatsappSendMetaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => WhatsappSendMetaDto)
  meta?: WhatsappSendMetaDto
}

/** 批量按 YCloud 发送 ID 检索状态（单请求最多 100 条；服务端并发限流） */
export class RefreshWhatsappSendLogStatusBatchDto {
  @ApiProperty({ type: [String], description: '发送记录 ID 列表' })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Type(() => String)
  ids!: string[]
}

/** 导入单条发送记录（按发送编号更新；无编号则新建） */
export class ImportWhatsappSendLogItemDto {
  @ApiPropertyOptional({ description: '发送编号；已存在则更新快照字段' })
  @IsOptional()
  @IsString()
  sendCode?: string

  @ApiProperty({ description: '接收方号码（E.164）' })
  @IsString()
  @MinLength(5)
  toNumber!: string

  @ApiPropertyOptional({ description: '发送方号码' })
  @IsOptional()
  @IsString()
  fromNumber?: string

  @ApiPropertyOptional({ description: 'YCloud 发送 ID' })
  @IsOptional()
  @IsString()
  providerMessageId?: string

  @ApiPropertyOptional({ description: '状态 accepted/sent/delivered/read/failed' })
  @IsOptional()
  @IsString()
  status?: string

  @ApiPropertyOptional({ description: '模板编码' })
  @IsOptional()
  @IsString()
  templateCode?: string

  @ApiPropertyOptional({ description: '分类编码' })
  @IsOptional()
  @IsString()
  categoryCode?: string

  @ApiPropertyOptional({ description: '发送类型' })
  @IsOptional()
  @IsString()
  sendType?: string

  @ApiPropertyOptional({ description: '发送模式 direct/enqueue' })
  @IsOptional()
  @IsString()
  sendMode?: string

  @ApiPropertyOptional({ description: '客户名称快照' })
  @IsOptional()
  @IsString()
  customerName?: string

  @ApiPropertyOptional({ description: '客户编号（解析客户 ID）' })
  @IsOptional()
  @IsString()
  customerCode?: string

  @ApiPropertyOptional({ description: '合约编号' })
  @IsOptional()
  @IsString()
  contractCode?: string

  @ApiPropertyOptional({ description: '房间编号' })
  @IsOptional()
  @IsString()
  roomCode?: string

  @ApiPropertyOptional({ description: '发票编号' })
  @IsOptional()
  @IsString()
  invoiceCode?: string

  @ApiPropertyOptional({ description: '收据编号' })
  @IsOptional()
  @IsString()
  receiptCode?: string

  @ApiPropertyOptional({ description: '发送内容摘要' })
  @IsOptional()
  @IsString()
  content?: string

  @ApiPropertyOptional({ description: '附件 URL' })
  @IsOptional()
  @IsString()
  attachment?: string
}

export class ImportWhatsappSendLogsDto {
  @ApiProperty({ type: [ImportWhatsappSendLogItemDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ImportWhatsappSendLogItemDto)
  items!: ImportWhatsappSendLogItemDto[]
}
