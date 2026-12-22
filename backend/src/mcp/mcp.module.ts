import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { BuildingsModule } from '../buildings/buildings.module'
import { ContractsModule } from '../contracts/contracts.module'
import { CustomerRequirementsModule } from '../customer-requirements/customer-requirements.module'
import { CustomersModule } from '../customers/customers.module'
import { DocumentTemplatesModule } from '../document-templates/document-templates.module'
import { InvoicesModule } from '../invoices/invoices.module'
import { ReceiptsModule } from '../receipts/receipts.module'
import { RoomConfigsModule } from '../room-configs/room-configs.module'
import { RoomsModule } from '../rooms/rooms.module'
import { UsersModule } from '../users/users.module'
import { McpController } from './mcp.controller'
import { McpServerFactory } from './mcp.server.factory'
import { McpSessionService } from './mcp.session.service'
import { McpToolsService } from './mcp-tools.service'

@Module({
  imports: [
    AuthModule,
    BuildingsModule,
    RoomsModule,
    CustomersModule,
    CustomerRequirementsModule,
    UsersModule,
    RoomConfigsModule,
    ContractsModule,
    InvoicesModule,
    ReceiptsModule,
    DocumentTemplatesModule,
  ],
  controllers: [McpController],
  providers: [McpToolsService, McpServerFactory, McpSessionService],
})
export class McpModule {}
