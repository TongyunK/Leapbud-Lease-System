import { Type } from 'class-transformer'
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

const RECURRENCES = ['daily', 'weekly', 'monthly_days', 'monthly_weekday', 'yearly'] as const
const CHANNELS = ['whatsapp', 'email', 'sms'] as const

/** 定时任务业务参数（落库 scheduled_jobs.task_params） */
export class ScheduledJobTaskParamsDto {
  /** 租金开票提前天数 1–90 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  rentInvoiceLeadDays?: number

  /** 收款期限相对缴费期起日偏移天数 0–90 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  paymentDueOffsetDays?: number

  /** 收款期限前催缴天数（不含收款日）1–30 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  reminderDaysBeforeDue?: number

  /** 逾期手续费间隔天数 1–90 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  lateFeeIntervalDays?: number

  /** 逾期手续费基数（金额 = 迟交天数 × 基数） */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  lateFeeBaseAmount?: number

  /** @deprecated 请用 sendEnabled；兼容旧客户端 */
  @IsOptional()
  @IsBoolean()
  lateFeeNotifyEnabled?: boolean

  /** 是否发送（关则只跑开票／扫描，不走渠道） */
  @IsOptional()
  @IsBoolean()
  sendEnabled?: boolean

  /** 发送方式：whatsapp / email / sms（本阶段仅 whatsapp 接通） */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(CHANNELS, { each: true })
  channels?: Array<(typeof CHANNELS)[number]>

  /** WhatsApp 模板分类编码（可改；须为已启用分类） */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z][a-z0-9_]*$/)
  whatsappCategoryCode?: string
}

export class UpdateScheduledJobDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string

  @IsOptional()
  @IsBoolean()
  enabled?: boolean

  @IsOptional()
  @IsIn(RECURRENCES)
  recurrence?: (typeof RECURRENCES)[number]

  /** HH:mm */
  @IsOptional()
  @Matches(/^\d{1,2}:\d{2}$/)
  runTime?: string

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  recurrenceConfig?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string

  /** 业务参数（提前天数／催缴／逾期／渠道） */
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduledJobTaskParamsDto)
  taskParams?: ScheduledJobTaskParamsDto
}
