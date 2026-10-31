import { Module } from '@nestjs/common'

import { BookingMailSource } from '../../booking/notifications/booking-mail.source'
import { AppConfigModule } from '../../config/app-config.module'
import { StudentStatusMailSource } from '../../customer/notifications/student-status-mail.source'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { PaymentMailSource } from '../../payments/mail/payment-mail.source'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { MembershipMailSource } from '../../products/mail/membership-mail.source'
import { CreditMailSource } from '../../sales/credit/notifications/credit-mail.source'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { MAIL_SENDER } from '../mail/mail-sender.port'
import { SmtpMailSender } from '../mail/smtp-mail-sender'
import { MailCentreReader } from '../mail-centre.reader'
import { NOTIFICATION_SOURCES, NotificationSource } from '../notification-source.port'
import { NotificationsSendTask } from './notifications-send.task'

/**
 * The root module of the send worker (design §5, ADR-0057), booted by `runTask` instead of `AppModule`. The one place
 * that may import a domain's source (depcruise `notifications-core-generic`): a module owning a kind adds its source to
 * the factory, and nothing else. A row whose kind has no source ends `failed` / `no_source`.
 */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    DocumentsModule,
  ],
  providers: [
    NotificationsSendTask,
    MailCentreReader,
    { provide: MAIL_SENDER, useClass: SmtpMailSender },
    {
      provide: NOTIFICATION_SOURCES,
      useFactory: (): NotificationSource[] => [
        new BookingMailSource(),
        new StudentStatusMailSource(),
        new PaymentMailSource(),
        new CreditMailSource(),
        new MembershipMailSource(),
      ],
    },
  ],
})
export class NotificationsCronModule {}
