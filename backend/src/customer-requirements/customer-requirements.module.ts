import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NumberingRulesModule } from '../numbering-rules/numbering-rules.module';
import { CustomerRequirementsController } from './customer-requirements.controller';
import { CustomerRequirementsService } from './customer-requirements.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';

@Module({
  imports: [AuthModule, NumberingRulesModule],
  controllers: [CustomerRequirementsController],
  providers: [CustomerRequirementsService, JwtAuthGuard, RolesGuard, SuperAdminGuard],
  exports: [CustomerRequirementsService],
})
export class CustomerRequirementsModule {}
