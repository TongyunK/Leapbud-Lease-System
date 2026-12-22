import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Request } from 'express'
import { extractAccessToken } from './extract-access-token'
import { UserApiKeysService } from './user-api-keys.service'

export type JwtPayload = {
  sub: string
  account: string
  role: string
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly userApiKeys: UserApiKeysService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { user?: JwtPayload }>()

    // CORS 预检：勿要求鉴权（否则浏览器／部分网关会报 Missing token）
    if (String(req.method || '').toUpperCase() === 'OPTIONS') {
      return true
    }

    const token = extractAccessToken(req)
    if (!token) {
      throw new UnauthorizedException('Missing token')
    }

    // 个人 API Key（MCP／Integration）：lbk_…
    if (token.startsWith('lbk_')) {
      req.user = await this.userApiKeys.resolveBearerToPayload(token)
      return true
    }

    try {
      const payload = this.jwt.verify<JwtPayload>(token)
      req.user = payload
      return true
    } catch {
      throw new UnauthorizedException('Invalid token')
    }
  }
}
