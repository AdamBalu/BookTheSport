import { Module } from '@nestjs/common'

import { ComgateGateway } from '../../apis/comgate/comgate.gateway'
import { ComgateModule } from '../../apis/comgate/comgate.module'
import { BookingModule } from '../../booking/booking.module'
import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { ProductsModule } from '../../products/products.module'
import { SalesModule } from '../../sales/sales.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { BillingDocumentsRenderStep } from '../documents/billing-documents-render.step'
import { PAYMENT_GATEWAYS, PaymentGateways } from '../gateway/payment-gateway.port'
import { GatewayCredentialsModule } from '../gateway-account/gateway-credentials.module'
import { PaymentConfirmer } from '../payment-confirmer'
import { RefundOutcomes } from '../refunds/refund-outcomes'
import { RefundSender } from '../refunds/refund-sender'
import { ComgateIpsCheckTask } from './comgate-ips-check.task'
import { PaymentsWorkTask } from './payments-work.task'
import { ReconcileStep } from './reconcile.step'

/**
 * The root module of the payments worker: booted by `runTask` instead of `AppModule` (ADR-0057). It binds the gateway
 * port itself; `BookingModule` is the way to `PaymentConfirmer`'s confirmation (plan P10).
 */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    DocumentsModule,
    BookingModule,
    ComgateModule,
    GatewayCredentialsModule,
    ProductsModule,
    SalesModule,
  ],
  providers: [
    {
      provide: PAYMENT_GATEWAYS,
      useFactory: (comgate: ComgateGateway): PaymentGateways => ({ comgate }),
      inject: [ComgateGateway],
    },
    PaymentConfirmer,
    BillingDocumentsRenderStep,
    ReconcileStep,
    RefundOutcomes,
    RefundSender,
    ComgateIpsCheckTask,
    PaymentsWorkTask,
  ],
})
export class PaymentsCronModule {}
