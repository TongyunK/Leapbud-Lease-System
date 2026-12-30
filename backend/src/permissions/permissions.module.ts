import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { PermissionsController } from './permissions.controller';
import { PermissionsService } from './permissions.service';
import { PermissionsGuard } from './permissions.guard';
import { MenuAccessService } from './menu-access.service';
import { MenuAccessGuard } from './menu-access.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [PermissionsController],
  providers: [
    PermissionsService,
    PermissionsGuard,
    MenuAccessService,
    MenuAccessGuard,
    JwtAuthGuard,
    RolesGuard,
    { provide: APP_GUARD, useClass: MenuAccessGuard },
  ],
  exports: [PermissionsService, PermissionsGuard, MenuAccessService],
})
export class PermissionsModule {}
