import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { BillingDocumentsRenderStep } from '../documents/billing-documents-render.step'
import { PaymentsWorkTask } from './payments-work.task'

/** The root module of the payments worker: booted by `runTask` instead of `AppModule` (ADR-0057). */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    DocumentsModule,
  ],
  providers: [BillingDocumentsRenderStep, PaymentsWorkTask],
})
export class PaymentsCronModule {}
