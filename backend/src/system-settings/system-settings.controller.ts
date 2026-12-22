import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'
import { Roles } from '../auth/roles.decorator'
import { SuperAdminGuard } from '../auth/super-admin.guard'
import { PermissionsGuard } from '../permissions/permissions.guard'
import { RequirePermissions } from '../permissions/require-permissions.decorator'
import { CurrentUser, actorUserId } from '../auth/current-user.decorator'
import type { JwtPayload } from '../auth/jwt-auth.guard'
import { SystemSettingsService } from './system-settings.service'
import {
  UpdateBrandingDto,
  UpdateContractExpiringSoonDto,
  UpdateMailSmtpDto,
  UpdateMcpDto,
  UpdateOpenNotifyChannelsDto,
  UpdateSystemSettingsDto,
  UpdateWhatsappApiDto,
  UpdateWhatsappAutoNotifyDto,
} from './dto/system-setting.dto'

@ApiTags('system-settings')
@Controller('system-settings')
export class SystemSettingsController {
  constructor(private readonly service: SystemSettingsService) {}

  /** 公开：登录页／侧栏品牌（无鉴权） */
  @Get('branding')
  @ApiOkResponse({ description: 'Public branding (logo / theme / titles)' })
  getBranding() {
    return this.service.getBranding()
  }

  /**
   * 轻量：已开放的通知发送方式（登录即可；联络人／定时任务表单筛选用）
   * 不含 SMTP 等敏感字段。
   */
  @Get('open-notify-channels')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.admin, UserRole.user)
  @ApiOkResponse({ description: 'Open notify channels (email / sms / whatsapp)' })
  async getOpenNotifyChannels() {
    const channels = await this.service.getOpenNotifyChannels()
    return { channels }
  }

  /**
   * 轻量：发票开立用的收款期限偏移天数（登录即可）。
   * 完整 GET /system-settings 含 SMTP 等敏感字段，仅系统设置权限可取。
   */
  @Get('billing-defaults')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.admin, UserRole.user)
  @ApiOkResponse({ description: 'Invoice billing defaults (payment due offset days)' })
  async getBillingDefaults() {
    const rentPaymentDueOffsetDays = await this.service.getRentPaymentDueOffsetDays()
    return { rentPaymentDueOffsetDays }
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({
    description: 'System settings（含 SMTP 明文密码，仅系统设置保存权限可取）',
  })
  get() {
    return this.service.getView()
  }

  @Put()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update billing system settings' })
  update(@Body() dto: UpdateSystemSettingsDto, @CurrentUser() user: JwtPayload) {
    return this.service.update(dto, actorUserId(user))
  }

  /** 合約「即將到期」條件：僅 SuperAdmin 可改 */
  @Put('contract-expiring-soon')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, SuperAdminGuard)
  @Roles(UserRole.admin, UserRole.user)
  @ApiOkResponse({ description: 'Update contract expiring-soon filter config (SuperAdmin)' })
  updateExpiringSoon(
    @Body() dto: UpdateContractExpiringSoonDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateContractExpiringSoon(dto, actorUserId(user))
  }

  /** MCP 公网服务地址与名称：仅 SuperAdmin 可改 */
  @Put('mcp')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, SuperAdminGuard)
  @Roles(UserRole.admin, UserRole.user)
  @ApiOkResponse({ description: 'Update MCP public URL and server name (SuperAdmin)' })
  updateMcp(@Body() dto: UpdateMcpDto, @CurrentUser() user: JwtPayload) {
    return this.service.updateMcpPublicUrl(dto, actorUserId(user))
  }

  /** 邮件 SMTP（忘记密码发信等） */
  @Put('mail-smtp')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update mail SMTP settings' })
  updateMailSmtp(@Body() dto: UpdateMailSmtpDto, @CurrentUser() user: JwtPayload) {
    return this.service.updateMailSmtp(dto, actorUserId(user))
  }

  /** 品牌外观：Logo / 主题色 / 公司名称 */
  @Put('branding')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update branding settings' })
  updateBranding(@Body() dto: UpdateBrandingDto, @CurrentUser() user: JwtPayload) {
    return this.service.updateBranding(dto, actorUserId(user))
  }

  /** WhatsApp 接入：API 密钥 + Webhook（Verify Token／App Secret） */
  @Put('whatsapp-api')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update WhatsApp API token and webhook credentials' })
  updateWhatsappApi(@Body() dto: UpdateWhatsappApiDto, @CurrentUser() user: JwtPayload) {
    return this.service.updateWhatsappApi(dto, actorUserId(user))
  }

  /** WhatsApp 自动通知：场景开关 + 提醒／手续费参数 */
  @Put('whatsapp-auto-notify')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update WhatsApp auto-notify switches and parameters' })
  updateWhatsappAutoNotify(
    @Body() dto: UpdateWhatsappAutoNotifyDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateWhatsappAutoNotify(dto, actorUserId(user))
  }

  /** 系统层开放的通知发送方式 */
  @Put('open-notify-channels')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles(UserRole.admin, UserRole.user)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Update which notify channels are open system-wide' })
  updateOpenNotifyChannels(
    @Body() dto: UpdateOpenNotifyChannelsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateOpenNotifyChannels(dto, actorUserId(user))
  }
}
