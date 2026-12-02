import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { PermissionsModule } from '../permissions/permissions.module'
import { SystemSettingsModule } from '../system-settings/system-settings.module'
import { NumberingRulesModule } from '../numbering-rules/numbering-rules.module'
import { DocumentTemplatesModule } from '../document-templates/document-templates.module'
import { MailModule } from '../mail/mail.module'
import { MailTemplatesModule } from '../mail-templates/mail-templates.module'
import { WhatsappSendController } from './whatsapp-send.controller'
import { WhatsappWebhookController } from './whatsapp-webhook.controller'
import { WhatsappSendService } from './whatsapp-send.service'
import { WhatsappAutoNotifyService } from './whatsapp-auto-notify.service'
import { WhatsappSendDocumentService } from './whatsapp-send-document.service'
import { YCloudWhatsappClient } from './ycloud-whatsapp.client'

@Module({
  imports: [
    AuthModule,
    PermissionsModule,
    SystemSettingsModule,
    NumberingRulesModule,
    DocumentTemplatesModule,
    MailModule,
    MailTemplatesModule,
  ],
  controllers: [WhatsappSendController, WhatsappWebhookController],
  providers: [
    WhatsappSendService,
    WhatsappAutoNotifyService,
    WhatsappSendDocumentService,
    YCloudWhatsappClient,
  ],
  exports: [WhatsappSendService, WhatsappAutoNotifyService, YCloudWhatsappClient],
})
export class WhatsappSendModule {}
