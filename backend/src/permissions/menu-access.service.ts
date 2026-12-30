import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isSuperAdminRole } from '../common/actor-role';

@Injectable()
export class MenuAccessService {
  private readonly cache = new Map<string, { routes: Set<string>; at: number }>();
  private static readonly CACHE_TTL_MS = 15_000;

  constructor(private readonly prisma: PrismaService) {}

  invalidateCache(roleCode?: string) {
    if (roleCode) this.cache.delete(roleCode);
    else this.cache.clear();
  }

  async routeNamesForRole(roleCode: string): Promise<Set<string>> {
    const code = (roleCode || '').trim();
    if (!code) return new Set();

    const cached = this.cache.get(code);
    if (cached && Date.now() - cached.at < MenuAccessService.CACHE_TTL_MS) {
      return cached.routes;
    }

    const role = await this.prisma.role.findFirst({
      where: { code, active: true },
      select: {
        roleMenus: {
          select: {
            menu: { select: { routeName: true, active: true, type: true } },
          },
        },
      },
    });

    const routes = new Set<string>();
    for (const row of role?.roleMenus ?? []) {
      const menu = row.menu;
      if (!menu?.active || menu.type !== 'menu') continue;
      const name = (menu.routeName || '').trim();
      if (name) routes.add(name);
    }
    this.cache.set(code, { routes, at: Date.now() });
    return routes;
  }

  async roleHasAnyMenu(roleCode: string, menus: readonly string[]): Promise<boolean> {
    if (isSuperAdminRole(roleCode)) return true;
    if (!menus.length) return false;
    const owned = await this.routeNamesForRole(roleCode);
    return menus.some((name) => owned.has(name));
  }
}
