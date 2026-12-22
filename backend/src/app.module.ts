import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { BuildingAccessModule } from './building-access/building-access.module';
import { HealthModule } from './health/health.module';
import { BuildingsModule } from './buildings/buildings.module';
import { RoomsModule } from './rooms/rooms.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RoomConfigsModule } from './room-configs/room-configs.module';
import { RoomTypesModule } from './room-types/room-types.module';
import { CustomerSourcesModule } from './customer-sources/customer-sources.module';
import { CustomersModule } from './customers/customers.module';
import { OccupantsModule } from './occupants/occupants.module';
import { RolesModule } from './roles/roles.module';
import { MenusModule } from './menus/menus.module';
import { CustomerRequirementsModule } from './customer-requirements/customer-requirements.module';
import { ContractsModule } from './contracts/contracts.module';
import { ContractConfigsModule } from './contract-configs/contract-configs.module';
import { ContractPeriodsModule } from './contract-periods/contract-periods.module';
import { ContractLoanItemsModule } from './contract-loan-items/contract-loan-items.module';
import { DepositRefundsModule } from './deposit-refunds/deposit-refunds.module';
import { ContractSettlementsModule } from './contract-settlements/contract-settlements.module';
import { InvoicesModule } from './invoices/invoices.module';
import { InvoiceServiceDetailsModule } from './invoice-service-details/invoice-service-details.module';
import { ReceivablesModule } from './receivables/receivables.module';
import { ReceiptsModule } from './receipts/receipts.module';
import { DocumentTemplatesModule } from './document-templates/document-templates.module';
import { NumberingRulesModule } from './numbering-rules/numbering-rules.module';
import { SystemSettingsModule } from './system-settings/system-settings.module';
import { WhatsappBusinessNumbersModule } from './whatsapp-business-numbers/whatsapp-business-numbers.module';
import { WhatsappTemplatesModule } from './whatsapp-templates/whatsapp-templates.module';
import { WhatsappTemplateCategoriesModule } from './whatsapp-template-categories/whatsapp-template-categories.module';
import { MailTemplatesModule } from './mail-templates/mail-templates.module';
import { WhatsappSendModule } from './whatsapp-send/whatsapp-send.module';
import { ScheduledJobsModule } from './scheduled-jobs/scheduled-jobs.module';
import { PermissionsModule } from './permissions/permissions.module';
import { UploadsModule } from './uploads/uploads.module';
import { McpModule } from './mcp/mcp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // 明确从 backend 工作目录加载；改 .env 后须重启进程才会生效
      envFilePath: ['.env', '../.env'],
    }),
    PrismaModule,
    BuildingAccessModule,
    HealthModule,
    McpModule,
    AuthModule,
    PermissionsModule,
    UploadsModule,
    UsersModule,
    BuildingsModule,
    RoomsModule,
    RoomConfigsModule,
    RoomTypesModule,
    CustomerSourcesModule,
    WhatsappBusinessNumbersModule,
    WhatsappTemplatesModule,
    WhatsappTemplateCategoriesModule,
    MailTemplatesModule,
    WhatsappSendModule,
    CustomersModule,
    OccupantsModule,
    CustomerRequirementsModule,
    ContractsModule,
    ContractConfigsModule,
    ContractPeriodsModule,
    ContractLoanItemsModule,
    DepositRefundsModule,
    ContractSettlementsModule,
    InvoicesModule,
    InvoiceServiceDetailsModule,
    ReceivablesModule,
    ReceiptsModule,
    DocumentTemplatesModule,
    NumberingRulesModule,
    SystemSettingsModule,
    ScheduledJobsModule,
    RolesModule,
    MenusModule,
  ],
})
export class AppModule {}
