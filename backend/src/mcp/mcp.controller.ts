import {
  Controller,
  Delete,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { JwtAuthGuard, type JwtPayload } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../auth/current-user.decorator'
import { McpSessionService } from './mcp.session.service'

/**
 * MCP Streamable HTTP 端点（挂在 /mcp，不走 /api 前缀）。
 * 鉴权：Authorization: Bearer lbk_…（个人 API Key）或 JWT。
 */
@ApiTags('mcp')
@ApiBearerAuth()
@Controller('mcp')
@UseGuards(JwtAuthGuard)
export class McpController {
  constructor(private readonly sessions: McpSessionService) {}

  @Post()
  async post(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user?: JwtPayload,
  ) {
    await this.sessions.handlePost(req, res, user!)
  }

  @Get()
  async get(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user?: JwtPayload,
  ) {
    await this.sessions.handleGet(req, res, user!)
  }

  @Delete()
  async delete(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user?: JwtPayload,
  ) {
    await this.sessions.handleDelete(req, res, user!)
  }
}
