import {
  IsArray,
  ArrayMaxSize,
  ArrayNotEmpty,
  IsBoolean,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

/** 大厦按分类选择 WhatsApp 发送模板 */
export class BuildingWhatsappCategoryTemplateDto {
  @ApiProperty({ description: '模板分类 ID' })
  @IsString()
  @MinLength(1)
  categoryId!: string;

  @ApiPropertyOptional({ description: '发送模板 ID；空字符串／null 表示清除该分类选择' })
  @IsOptional()
  @IsString()
  templateId?: string | null;
}

export class CreateBuildingDto {
  @ApiProperty({ example: '環薈中心' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  manager?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managerPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workingHours?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fpsId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccountHolder?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional({ description: 'WhatsApp 商业号码 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  whatsappBusinessNumberId?: string | null;

  @ApiPropertyOptional({ description: '是否启用本大厦通知（总开关：关则仍可自动开票／计费，但不发 WhatsApp）' })
  @IsOptional()
  @IsBoolean()
  whatsappAutoSendEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：收据确认 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappReceiptConfirmEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：月度账单 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappMonthlyInvoiceEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：缴费提醒 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappPaymentReminderEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：超时手续费（开手续费票）' })
  @IsOptional()
  @IsBoolean()
  whatsappLateFeeEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  chequePaymentBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentAdvice?: string;

  @ApiPropertyOptional({ description: '协议模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  agreementTemplateId?: string | null;

  @ApiPropertyOptional({ description: '发票模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  invoiceTemplateId?: string | null;

  @ApiPropertyOptional({ description: '收据模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  receiptTemplateId?: string | null;

  @ApiPropertyOptional({
    description: '按分类选择的 WhatsApp 发送模板',
    type: [BuildingWhatsappCategoryTemplateDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BuildingWhatsappCategoryTemplateDto)
  whatsappCategoryTemplates?: BuildingWhatsappCategoryTemplateDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateBuildingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  manager?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managerPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workingHours?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fpsId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccountHolder?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional({ description: 'WhatsApp 商业号码 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  whatsappBusinessNumberId?: string | null;

  @ApiPropertyOptional({ description: '是否启用本大厦通知（总开关：关则仍可自动开票／计费，但不发 WhatsApp）' })
  @IsOptional()
  @IsBoolean()
  whatsappAutoSendEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：收据确认 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappReceiptConfirmEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：月度账单 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappMonthlyInvoiceEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：缴费提醒 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappPaymentReminderEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：超时手续费（开手续费票）' })
  @IsOptional()
  @IsBoolean()
  whatsappLateFeeEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  chequePaymentBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentAdvice?: string;

  @ApiPropertyOptional({ description: '协议模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  agreementTemplateId?: string | null;

  @ApiPropertyOptional({ description: '发票模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  invoiceTemplateId?: string | null;

  @ApiPropertyOptional({ description: '收据模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  receiptTemplateId?: string | null;

  @ApiPropertyOptional({
    description: '按分类选择的 WhatsApp 发送模板',
    type: [BuildingWhatsappCategoryTemplateDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BuildingWhatsappCategoryTemplateDto)
  whatsappCategoryTemplates?: BuildingWhatsappCategoryTemplateDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/** 大厦列印模板 + WhatsApp 发送配置（buildings:otherSettings） */
export class UpdateBuildingNotifyConfigDto {
  @ApiPropertyOptional({ description: '协议模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  agreementTemplateId?: string | null;

  @ApiPropertyOptional({ description: '发票模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  invoiceTemplateId?: string | null;

  @ApiPropertyOptional({ description: '收据模板 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  receiptTemplateId?: string | null;

  @ApiPropertyOptional({ description: 'WhatsApp 商业号码 ID；空字符串清除' })
  @IsOptional()
  @IsString()
  whatsappBusinessNumberId?: string | null;

  @ApiPropertyOptional({ description: '是否启用本大厦通知（总开关：关则仍可自动开票／计费，但不发 WhatsApp）' })
  @IsOptional()
  @IsBoolean()
  whatsappAutoSendEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：收据确认 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappReceiptConfirmEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：月度账单 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappMonthlyInvoiceEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：缴费提醒 WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappPaymentReminderEnabled?: boolean;

  @ApiPropertyOptional({ description: '大厦：超时手续费（开手续费票）' })
  @IsOptional()
  @IsBoolean()
  whatsappLateFeeEnabled?: boolean;

  @ApiPropertyOptional({
    description: '按分类选择的 WhatsApp 发送模板',
    type: [BuildingWhatsappCategoryTemplateDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BuildingWhatsappCategoryTemplateDto)
  whatsappCategoryTemplates?: BuildingWhatsappCategoryTemplateDto[];
}

export class ImportBuildingsDto {
  @ApiProperty({ type: [CreateBuildingDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateBuildingDto)
  items!: CreateBuildingDto[];
}

/** 批量修改大厦字段（仅 SuperAdmin；仅提交的字段会被更新） */
export class BatchUpdateBuildingsDto {
  @ApiProperty({ type: [String], description: '要修改的大厦 ID 列表' })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @Type(() => String)
  ids!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  manager?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managerPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workingHours?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fpsId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccountHolder?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  chequePaymentBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentAdvice?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
