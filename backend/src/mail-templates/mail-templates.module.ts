import { Module, forwardRef } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { MailTemplatesController } from './mail-templates.controller'
import { MailTemplatesService } from './mail-templates.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/roles.guard'

@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [MailTemplatesController],
  providers: [MailTemplatesService, JwtAuthGuard, RolesGuard],
  exports: [MailTemplatesService],
})
export class MailTemplatesModule {}
