import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString, MaxLength } from 'class-validator'

export class CreateApiKeyDto {
  @ApiPropertyOptional({ example: 'Manus', description: '备注名称' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  name?: string
}
