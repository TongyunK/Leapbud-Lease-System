import { ApiProperty } from '@nestjs/swagger'
import { IsString, MaxLength, MinLength } from 'class-validator'

export class ChangePaymentCycleDto {
  @ApiProperty({ description: '新缴费周期（如 季繳-3）' })
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  paymentCycle!: string

  @ApiProperty({ description: '变更原因（写入取消记录，必填）' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string
}
