import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { JwtService } from '@nestjs/jwt'
import { AuthService } from './auth.service'
import { LoginDto } from './dto/login.dto'
import { ChangePasswordDto } from './dto/change-password.dto'
import { ChangeEmailDto } from './dto/change-email.dto'
import {
  ForgotPasswordResetDto,
  ForgotPasswordSendCodeDto,
} from './dto/forgot-password.dto'
import { CreateApiKeyDto } from './dto/create-api-key.dto'
import {
  RevealApiKeyDto,
  SendApiKeyViewCodeDto,
} from './dto/reveal-api-key.dto'
import { UserApiKeysService } from './user-api-keys.service'
import { JwtAuthGuard, type JwtPayload } from './jwt-auth.guard'
import { CurrentUser, actorUserId } from './current-user.decorator'

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly jwt: JwtService,
    private readonly userApiKeys: UserApiKeysService,
  ) {}

  /** 公开：登录选项（验证码开关、无操作自动登出） */
  @Get('login-options')
  loginOptions() {
    return this.authService.getLoginOptions()
  }

  /** 公开：获取图形验证码 */
  @Get('captcha')
  captcha() {
    return this.authService.issueLoginCaptcha()
  }

  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto)
  }

  /** 当前登录用户资料 */
  @Get('me')
  @ApiBearerAuth()
  async me(@Headers('authorization') authorization: string | undefined) {
    const userId = await this.resolveUserId(authorization)
    return this.authService.getMe(userId)
  }

  @Post('change-password')
  @ApiBearerAuth()
  async changePassword(
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: ChangePasswordDto,
  ) {
    const userId = await this.resolveUserId(authorization)
    return this.authService.changePassword(userId, dto)
  }

  /** 自行绑定／更新邮箱 */
  @Post('change-email')
  @ApiBearerAuth()
  async changeEmail(
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: ChangeEmailDto,
  ) {
    const userId = await this.resolveUserId(authorization)
    return this.authService.changeEmail(userId, dto)
  }

  /** 个人 API Key 列表 + MCP 接入地址提示 */
  @Get('api-keys')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  listApiKeys(@CurrentUser() user?: JwtPayload) {
    return this.userApiKeys.listForUser(actorUserId(user))
  }

  /** 签发个人 API Key（明文仅此响应返回一次） */
  @Post('api-keys')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  createApiKey(@CurrentUser() user?: JwtPayload, @Body() dto?: CreateApiKeyDto) {
    return this.userApiKeys.createForUser(actorUserId(user), dto?.name)
  }

  /** 作废个人 API Key */
  @Delete('api-keys/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  revokeApiKey(@CurrentUser() user?: JwtPayload, @Param('id') id?: string) {
    return this.userApiKeys.revokeForUser(actorUserId(user), String(id || ''))
  }

  /** 查看明文：向已绑定邮箱发送验证码 */
  @Post('api-keys/:id/view/send-code')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  sendApiKeyViewCode(
    @CurrentUser() user?: JwtPayload,
    @Param('id') id?: string,
    @Body() dto?: SendApiKeyViewCodeDto,
  ) {
    return this.userApiKeys.sendViewCode(
      actorUserId(user),
      String(id || ''),
      dto?.locale,
    )
  }

  /** 查看明文：校验验证码并返回完整 Key */
  @Post('api-keys/:id/view/reveal')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  revealApiKey(
    @CurrentUser() user?: JwtPayload,
    @Param('id') id?: string,
    @Body() dto?: RevealApiKeyDto,
  ) {
    return this.userApiKeys.revealWithCode(
      actorUserId(user),
      String(id || ''),
      String(dto?.code || ''),
      dto?.locale,
    )
  }

  /** 忘记密码：按登录账号向已绑定邮箱发送验证码 */
  @Post('forgot-password/send-code')
  sendForgotPasswordCode(@Body() dto: ForgotPasswordSendCodeDto) {
    return this.authService.sendForgotPasswordCode(dto)
  }

  /** 忘记密码：校验验证码并设置新密码 */
  @Post('forgot-password/reset')
  resetPasswordWithCode(@Body() dto: ForgotPasswordResetDto) {
    return this.authService.resetPasswordWithCode(dto)
  }

  private async resolveUserId(authorization?: string): Promise<string> {
    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing token')
    }
    const token = authorization.slice(7).trim()
    if (token.startsWith('lbk_')) {
      const payload = await this.userApiKeys.resolveBearerToPayload(token)
      return payload.sub
    }
    try {
      const payload = this.jwt.verify<{ sub: string }>(token)
      return payload.sub
    } catch {
      throw new UnauthorizedException('Invalid token')
    }
  }
}
