import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, type JwtPayload } from '../auth/jwt-auth.guard';
import { isSuperAdminRole } from '../common/actor-role';
import {
  isMenuAccessSkipped,
  matchMenuApiRule,
  normalizeApiPath,
} from './menu-access';
import { MenuAccessService } from './menu-access.service';

@Injectable()
export class MenuAccessGuard implements CanActivate {
  constructor(
    private readonly jwtAuth: JwtAuthGuard,
    private readonly menuAccess: MenuAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<
      Request & { user?: JwtPayload }
    >();
    if (String(req.method || '').toUpperCase() === 'OPTIONS') return true;

    const path = normalizeApiPath(req.path || req.url || '');
    if (isMenuAccessSkipped(path)) return true;

    const rule = matchMenuApiRule(path);
    if (!rule) return true;

    await this.jwtAuth.canActivate(context);
    const role = (req.user?.role || '').trim();
    if (!role) {
      throw new ForbiddenException('Insufficient menu permissions');
    }
    if (isSuperAdminRole(role) || rule.anyAuthenticated) return true;

    const menus = rule.menus ?? [];
    const ok = await this.menuAccess.roleHasAnyMenu(role, menus);
    if (!ok) {
      throw new ForbiddenException('Insufficient menu permissions');
    }
    return true;
  }
}
