import { Module, forwardRef } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { NumberingRulesModule } from '../numbering-rules/numbering-rules.module'
import { ContractSettlementsModule } from '../contract-settlements/contract-settlements.module'
import { WhatsappSendModule } from '../whatsapp-send/whatsapp-send.module'
import { ReceiptsController } from './receipts.controller'
import { ReceiptsService } from './receipts.service'
import { BookingDepositService } from './booking-deposit.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'
import { SuperAdminGuard } from '../auth/super-admin.guard'

@Module({
  imports: [
    AuthModule,
    NumberingRulesModule,
    WhatsappSendModule,
    forwardRef(() => ContractSettlementsModule),
  ],
  controllers: [ReceiptsController],
  providers: [ReceiptsService, BookingDepositService, JwtAuthGuard, RolesGuard, SuperAdminGuard],
  exports: [ReceiptsService, BookingDepositService],
})
export class ReceiptsModule {}
