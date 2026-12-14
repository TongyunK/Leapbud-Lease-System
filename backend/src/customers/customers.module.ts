import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NumberingRulesModule } from '../numbering-rules/numbering-rules.module';
import { SystemSettingsModule } from '../system-settings/system-settings.module';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';

@Module({
  imports: [AuthModule, NumberingRulesModule, SystemSettingsModule],
  controllers: [CustomersController],
  providers: [CustomersService, JwtAuthGuard, RolesGuard, SuperAdminGuard],
  exports: [CustomersService],
})
export class CustomersModule {}
