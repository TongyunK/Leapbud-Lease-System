import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'
import { Roles } from '../auth/roles.decorator'
import { PermissionsGuard } from '../permissions/permissions.guard'
import { RequirePermissions } from '../permissions/require-permissions.decorator'
import { CurrentUser, actorUserId } from '../auth/current-user.decorator'
import type { JwtPayload } from '../auth/jwt-auth.guard'
import { splitCsv } from '../common/pagination'
import {
  ImportWhatsappSendLogsDto,
  RefreshWhatsappSendLogStatusBatchDto,
  SendWhatsappTemplateDto,
} from './dto/whatsapp-send.dto'
import { WhatsappSendService } from './whatsapp-send.service'
import type { WhatsappFieldDomain } from './whatsapp-field-catalog'

@ApiTags('whatsapp-send')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.admin, UserRole.user)
@Controller('whatsapp-send')
export class WhatsappSendController {
  constructor(private readonly service: WhatsappSendService) {}

  @Get('field-catalog')
  @RequirePermissions('systemSettings:update')
  @ApiQuery({ name: 'domain', required: false, description: 'common|receipt|invoice|reminder' })
  @ApiOkResponse({ description: '可绑定字段白名单（模板参数配方用）' })
  fieldCatalog(@Query('domain') domain?: string) {
    const d = String(domain || '').trim() as WhatsappFieldDomain
    const allowed: WhatsappFieldDomain[] = ['common', 'receipt', 'invoice', 'reminder']
    return this.service.fieldCatalog(allowed.includes(d) ? d : undefined)
  }

  @Get('logs')
  @ApiQuery({ name: 'keyword', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'statuses', required: false, description: 'Comma-separated statuses' })
  @ApiQuery({ name: 'categoryCode', required: false })
  @ApiQuery({ name: 'categoryCodes', required: false, description: 'Comma-separated category codes' })
  @ApiQuery({
    name: 'channels',
    required: false,
    description: 'Comma-separated: whatsapp | email（发送渠道；Email 记在 sendType=Email）',
  })
  @ApiQuery({ name: 'sendCodes', required: false })
  @ApiQuery({ name: 'toNumbers', required: false })
  @ApiQuery({ name: 'customerNames', required: false })
  @ApiQuery({ name: 'contractCodes', required: false })
  @ApiQuery({ name: 'templateCodes', required: false })
  @ApiQuery({ name: 'invoiceCodes', required: false })
  @ApiQuery({ name: 'receiptCodes', required: false })
  @ApiQuery({ name: 'createdAtFrom', required: false })
  @ApiQuery({ name: 'createdAtTo', required: false })
  @ApiQuery({ name: 'updatedAtFrom', required: false })
  @ApiQuery({ name: 'updatedAtTo', required: false })
  @ApiQuery({ name: 'sortBy', required: false })
  @ApiQuery({ name: 'sortDir', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ description: '发送记录列表（WhatsApp／Email）' })
  logs(
    @Query('keyword') keyword?: string,
    @Query('status') status?: string,
    @Query('statuses') statuses?: string,
    @Query('categoryCode') categoryCode?: string,
    @Query('categoryCodes') categoryCodes?: string,
    @Query('channels') channels?: string,
    @Query('sendCodes') sendCodes?: string,
    @Query('toNumbers') toNumbers?: string,
    @Query('customerNames') customerNames?: string,
    @Query('contractCodes') contractCodes?: string,
    @Query('templateCodes') templateCodes?: string,
    @Query('invoiceCodes') invoiceCodes?: string,
    @Query('receiptCodes') receiptCodes?: string,
    @Query('createdAtFrom') createdAtFrom?: string,
    @Query('createdAtTo') createdAtTo?: string,
    @Query('updatedAtFrom') updatedAtFrom?: string,
    @Query('updatedAtTo') updatedAtTo?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.findLogs({
      keyword,
      status,
      statuses: splitCsv(statuses),
      categoryCode,
      categoryCodes: splitCsv(categoryCodes),
      channels: splitCsv(channels),
      sendCodes: splitCsv(sendCodes),
      toNumbers: splitCsv(toNumbers),
      customerNames: splitCsv(customerNames),
      contractCodes: splitCsv(contractCodes),
      templateCodes: splitCsv(templateCodes),
      invoiceCodes: splitCsv(invoiceCodes),
      receiptCodes: splitCsv(receiptCodes),
      createdAtFrom,
      createdAtTo,
      updatedAtFrom,
      updatedAtTo,
      sortBy,
      sortDir,
      page,
      pageSize,
    })
  }

  @Post('logs/refresh-status-batch')
  @RequirePermissions('whatsappSendLogs:update')
  @ApiOkResponse({
    description: '批量按 YCloud 发送 ID 检索状态（服务端并发限流，单批最多 100 条）',
  })
  refreshLogStatusBatch(@Body() dto: RefreshWhatsappSendLogStatusBatchDto) {
    return this.service.refreshLogStatusBatch(dto.ids)
  }

  @Post('logs/import-batch')
  @RequirePermissions('whatsappSendLogs:import')
  @ApiOkResponse({ description: '批量导入 WhatsApp 发送记录' })
  importLogsBatch(
    @Body() dto: ImportWhatsappSendLogsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.importLogsBatch(dto, actorUserId(user))
  }

  @Post('logs/:id/refresh-status')
  @RequirePermissions('whatsappSendLogs:update')
  @ApiOkResponse({ description: '按 YCloud 发送 ID 检索并更新送达／阅读状态' })
  refreshLogStatus(@Param('id') id: string) {
    return this.service.refreshLogStatus(id)
  }

  @Get('logs/:id')
  @ApiOkResponse({ description: 'WhatsApp 发送记录详情' })
  logDetail(@Param('id') id: string) {
    return this.service.findLog(id)
  }

  @Post('template')
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: '按大厦+分类发送 WhatsApp 模板消息' })
  sendTemplate(@Body() dto: SendWhatsappTemplateDto, @CurrentUser() user: JwtPayload) {
    return this.service.sendByBuildingCategory(dto, actorUserId(user))
  }
}
