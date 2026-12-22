import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString, MinLength } from 'class-validator'

export class SendApiKeyViewCodeDto {
  @ApiPropertyOptional({ description: '邮件语言 zh-TW / en' })
  @IsOptional()
  @IsString()
  locale?: string
}

export class RevealApiKeyDto {
  @ApiProperty({ description: '邮箱验证码' })
  @IsString()
  @MinLength(4)
  code!: string

  @ApiPropertyOptional({ description: '界面／错误提示语言 zh-TW / en' })
  @IsOptional()
  @IsString()
  locale?: string
}
