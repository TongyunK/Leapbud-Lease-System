import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator'

export class CreateMailTemplateDto {
  @ApiProperty({ description: '模板编码（存库带 _zh／_en；可传基名由语言自动补后缀）' })
  @IsString()
  @MaxLength(64)
  code!: string

  @ApiPropertyOptional({ description: '模板语言码 zh_HK／en_US', default: 'zh_HK' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  languageCode?: string

  @ApiProperty({ description: '模板名称' })
  @IsString()
  @MaxLength(120)
  name!: string

  @ApiPropertyOptional({ description: '邮件主题' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subject?: string

  @ApiPropertyOptional({ description: '邮件正文' })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  bodyText?: string

  @ApiPropertyOptional({ description: '字段域 system／invoice／receipt／reminder' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  fieldDomain?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean
}

export class UpdateMailTemplateDto {
  @ApiPropertyOptional({ description: '模板编码（系统预置不可改；可传基名由语言自动补后缀）' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string

  @ApiPropertyOptional({ description: '模板语言码 zh_HK／en_US（系统预置不可改）' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  languageCode?: string

  @ApiPropertyOptional({ description: '模板名称' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subject?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  bodyText?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  fieldDomain?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean
}

export class ReorderMailTemplatesDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  items!: Array<{ id: string; sortOrder: number }>
}
