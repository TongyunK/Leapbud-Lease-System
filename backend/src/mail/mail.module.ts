import { Module, forwardRef } from '@nestjs/common'
import { MailService } from './mail.service'
import { MailTemplatesModule } from '../mail-templates/mail-templates.module'

@Module({
  // AuthModule → MailModule → MailTemplatesModule → AuthModule，需 forwardRef 打断环
  imports: [forwardRef(() => MailTemplatesModule)],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
