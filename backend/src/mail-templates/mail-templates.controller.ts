import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'
import { MailTemplatesService } from './mail-templates.service'
import {
  CreateMailTemplateDto,
  ReorderMailTemplatesDto,
  UpdateMailTemplateDto,
} from './dto/mail-template.dto'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'
import { Roles } from '../auth/roles.decorator'
import { PermissionsGuard } from '../permissions/permissions.guard'
import { RequirePermissions } from '../permissions/require-permissions.decorator'
import { CurrentUser, actorUserId } from '../auth/current-user.decorator'
import type { JwtPayload } from '../auth/jwt-auth.guard'
import { BatchDeleteDto } from '../common/batch-delete'

@ApiTags('mail-templates')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.admin, UserRole.user)
@Controller('mail-templates')
export class MailTemplatesController {
  constructor(private readonly service: MailTemplatesService) {}

  @Get('field-catalog')
  @ApiQuery({ name: 'domain', required: false, description: 'system／invoice／receipt' })
  @ApiOkResponse({ description: 'Mail template field catalog' })
  fieldCatalog(@Query('domain') domain?: string) {
    return this.service.fieldCatalog(domain)
  }

  @Get()
  @ApiQuery({ name: 'activeOnly', required: false })
  @ApiQuery({ name: 'fieldDomain', required: false })
  @ApiQuery({ name: 'languageCode', required: false, description: 'zh_HK／en_US' })
  @ApiOkResponse({ description: 'Mail templates' })
  findAll(
    @Query('activeOnly') activeOnly?: string,
    @Query('fieldDomain') fieldDomain?: string,
    @Query('languageCode') languageCode?: string,
  ) {
    const onlyActive = activeOnly === undefined ? false : activeOnly !== 'false'
    return this.service.findAll({
      activeOnly: onlyActive,
      fieldDomain: fieldDomain?.trim() || undefined,
      languageCode: languageCode?.trim() || undefined,
    })
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id)
  }

  @Post('batch-delete')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Batch delete mail templates' })
  removeMany(@Body() dto: BatchDeleteDto) {
    return this.service.removeMany(dto.ids)
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @RequirePermissions('systemSettings:update')
  create(@Body() dto: CreateMailTemplateDto, @CurrentUser() user?: JwtPayload) {
    return this.service.create(dto, actorUserId(user))
  }

  @Patch('reorder')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('systemSettings:update')
  @ApiOkResponse({ description: 'Batch update mail template sortOrder' })
  reorder(@Body() dto: ReorderMailTemplatesDto, @CurrentUser() user?: JwtPayload) {
    return this.service.reorder(dto, actorUserId(user))
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('systemSettings:update')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateMailTemplateDto,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.service.update(id, dto, actorUserId(user))
  }

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @RequirePermissions('systemSettings:update')
  remove(@Param('id') id: string) {
    return this.service.remove(id)
  }
}
