import { Type } from 'class-transformer'
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

export class CreateWhatsappTemplateDto {
  @ApiProperty({ description: '模板分类 ID' })
  @IsString()
  @MinLength(1)
  categoryId!: string

  @ApiProperty({ example: '環薈月度賬單', description: '模板名称（管理端展示用）' })
  @IsString()
  @MinLength(1)
  name!: string

  @ApiProperty({ example: 'ceo06_monthly_inv', description: '模板编码（发送用 Meta／YCloud template name）' })
  @IsString()
  @MinLength(1)
  code!: string

  @ApiPropertyOptional({ example: 'zh_HK', description: '模板语言码（YCloud language.code）' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  languageCode?: string

  @ApiPropertyOptional({
    description: '发送模式：direct=sendDirectly；enqueue=异步入队',
    enum: ['direct', 'enqueue'],
  })
  @IsOptional()
  @IsIn(['direct', 'enqueue'])
  sendMode?: 'direct' | 'enqueue'

  @ApiPropertyOptional({
    description: '参数配方 { body: string[], header?: { type, field } | null }',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  paramRecipe?: Record<string, unknown>

  @ApiPropertyOptional({ description: '说明／备注' })
  @IsOptional()
  @IsString()
  remark?: string

  @ApiPropertyOptional({ description: '示意图 uploads 相对键；空字符串清除' })
  @IsOptional()
  @IsString()
  diagramKey?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  sortOrder?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean
}

export class UpdateWhatsappTemplateDto {
  @ApiPropertyOptional({ description: '模板分类 ID' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  categoryId?: string

  @ApiPropertyOptional({ description: '模板名称（管理端展示用）' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional({ description: '模板编码（发送用 Meta／YCloud template name）' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  code?: string

  @ApiPropertyOptional({ example: 'zh_HK', description: '模板语言码（YCloud language.code）' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  languageCode?: string

  @ApiPropertyOptional({
    description: '发送模式：direct=sendDirectly；enqueue=异步入队',
    enum: ['direct', 'enqueue'],
  })
  @IsOptional()
  @IsIn(['direct', 'enqueue'])
  sendMode?: 'direct' | 'enqueue'

  @ApiPropertyOptional({
    description: '参数配方 { body: string[], header?: { type, field } | null }',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  paramRecipe?: Record<string, unknown>

  @ApiPropertyOptional({ description: '说明／备注' })
  @IsOptional()
  @IsString()
  remark?: string

  @ApiPropertyOptional({ description: '示意图 uploads 相对键；空字符串清除' })
  @IsOptional()
  @IsString()
  diagramKey?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  sortOrder?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean
}

/** 拖拽排序单项 */
export class ReorderWhatsappTemplateItemDto {
  @ApiProperty({ description: '模板 ID' })
  @IsString()
  id!: string

  @ApiProperty({ description: '排序权重（越小越靠前）' })
  @Type(() => Number)
  @IsInt()
  sortOrder!: number
}

/** 批量更新发送模板排序 */
export class ReorderWhatsappTemplatesDto {
  @ApiProperty({ type: [ReorderWhatsappTemplateItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReorderWhatsappTemplateItemDto)
  items!: ReorderWhatsappTemplateItemDto[]
}
