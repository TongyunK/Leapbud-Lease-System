import { Module, forwardRef } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { NumberingRulesModule } from '../numbering-rules/numbering-rules.module'
import { SystemSettingsModule } from '../system-settings/system-settings.module'
import { WhatsappSendModule } from '../whatsapp-send/whatsapp-send.module'
import { ContractSettlementsModule } from '../contract-settlements/contract-settlements.module'
import { ReceiptsModule } from '../receipts/receipts.module'
import { InvoicesController } from './invoices.controller'
import { InvoicesService } from './invoices.service'
import { InvoiceAutoService } from './invoice-auto.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'
import { SuperAdminGuard } from '../auth/super-admin.guard'

@Module({
  imports: [
    AuthModule,
    NumberingRulesModule,
    SystemSettingsModule,
    WhatsappSendModule,
    forwardRef(() => ContractSettlementsModule),
    forwardRef(() => ReceiptsModule),
  ],
  controllers: [InvoicesController],
  providers: [InvoicesService, InvoiceAutoService, JwtAuthGuard, RolesGuard, SuperAdminGuard],
  exports: [InvoicesService, InvoiceAutoService],
})
export class InvoicesModule {}
