import { Module } from '@nestjs/common'

import { ComgateGateway } from '../apis/comgate/comgate.gateway'
import { ComgateModule } from '../apis/comgate/comgate.module'
import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { BookingModule } from '../booking/booking.module'
import { CompanyModule } from '../centre/company/company.module'
import { AppConfigModule } from '../config/app-config.module'
import { CustomerModule } from '../customer/customer.module'
import { DocumentsModule } from '../documents/documents.module'
import { LoggingModule } from '../logging/logging.module'
import { ProductsModule } from '../products/products.module'
import { SalesModule } from '../sales/sales.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CreditMapper } from './credit/credit.mapper'
import { CreditRestoreController, DeskCreditController } from './credit/desk-credit.controller'
import { DeskPayoutsService } from './credit/desk-payouts.service'
import { MeCreditSpendController } from './credit/me-credit-spend.controller'
import { MeCreditSpendService } from './credit/me-credit-spend.service'
import { CustomerCreditController, WalletController } from './credit/wallet.controller'
import { WalletService } from './credit/wallet.service'
import { WalletTopUpsService } from './credit/wallet-top-ups.service'
import { DailyPaymentsController } from './daily/daily-payments.controller'
import { DailyPaymentsMapper } from './daily/daily-payments.mapper'
import { DailyPaymentsService } from './daily/daily-payments.service'
import { DeskPaymentsController, DuePartsController } from './desk/desk-payments.controller'
import { DeskPaymentsMapper } from './desk/desk-payments.mapper'
import { DeskPaymentsService } from './desk/desk-payments.service'
import { WriteOffService } from './desk/write-off.service'
import {
  MyBillingDocumentsController,
  ReceptionBillingDocumentsController,
} from './documents/billing-documents.controller'
import { BillingDocumentsService } from './documents/billing-documents.service'
import { BillingDocumentsRenderStep } from './documents/billing-documents-render.step'
import { PAYMENT_GATEWAYS, PaymentGateways } from './gateway/payment-gateway.port'
import { GatewayCredentialsModule } from './gateway-account/gateway-credentials.module'
import { PaymentGatewayController } from './gateway-account/payment-gateway.controller'
import { PaymentGatewayMapper } from './gateway-account/payment-gateway.mapper'
import { PaymentGatewayService } from './gateway-account/payment-gateway.service'
import { TestMoneyWalkModule } from './gateway-account/test-money-walk.module'
import { ComgateNotifyController } from './notifications/comgate-notify.controller'
import { ComgateNotifyService } from './notifications/comgate-notify.service'
import { PaymentMapper } from './payment.mapper'
import { PaymentConfirmer } from './payment-confirmer'
import {
  CustomerPaymentsController,
  MyImportedDocumentsController,
  MyPaymentsController,
  OrderPaymentsController,
  PayLaterController,
} from './payments.controller'
import { PaymentsService } from './payments.service'
import { ProductOrdersService } from './products/product-orders.service'
import { MyProductOrdersController, ProductSalesController } from './products/product-sales.controller'
import { DeskProductSalesService } from './products/product-sales.service'
import { VoidHoldingController } from './products/void-holding.controller'
import { VoidHoldingService } from './products/void-holding.service'
import { ManualRefundsService } from './refunds/manual-refunds.service'
import { RefundMapper } from './refunds/refund.mapper'
import { RefundOutcomes } from './refunds/refund-outcomes'
import { RefundRowMapper } from './refunds/refund-row.mapper'
import { RefundsController, RefundsQueueController } from './refunds/refunds.controller'

/** The money routes (payments design §7). Domain modules never import it; it calls them. */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    AuthModule,
    BookingModule,
    ComgateModule,
    CompanyModule,
    CustomerModule,
    DocumentsModule,
    GatewayCredentialsModule,
    LoggingModule,
    ProductsModule,
    SalesModule,
    TenancyModule,
    TestMoneyWalkModule,
  ],
  controllers: [
    ComgateNotifyController,
    CustomerCreditController,
    CreditRestoreController,
    DeskCreditController,
    // Before the desk's `:paymentId` (plan P17).
    DailyPaymentsController,
    CustomerPaymentsController,
    DeskPaymentsController,
    DuePartsController,
    MeCreditSpendController,
    MyBillingDocumentsController,
    MyImportedDocumentsController,
    MyPaymentsController,
    MyProductOrdersController,
    OrderPaymentsController,
    PayLaterController,
    PaymentGatewayController,
    ProductSalesController,
    RefundsController,
    RefundsQueueController,
    ReceptionBillingDocumentsController,
    VoidHoldingController,
    WalletController,
  ],
  providers: [
    {
      provide: PAYMENT_GATEWAYS,
      useFactory: (comgate: ComgateGateway): PaymentGateways => ({ comgate }),
      inject: [ComgateGateway],
    },
    BillingDocumentsRenderStep,
    BillingDocumentsService,
    ComgateNotifyService,
    ConfigScope,
    CreditMapper,
    DailyPaymentsMapper,
    DailyPaymentsService,
    DeskPaymentsMapper,
    DeskPaymentsService,
    DeskPayoutsService,
    DeskProductSalesService,
    ProductOrdersService,
    ManualRefundsService,
    MeCreditSpendService,
    PaymentConfirmer,
    PaymentGatewayMapper,
    PaymentGatewayService,
    PaymentMapper,
    PaymentsService,
    RefundMapper,
    RefundOutcomes,
    RefundRowMapper,
    VoidHoldingService,
    WalletService,
    WalletTopUpsService,
    WriteOffService,
  ],
})
export class PaymentsModule {}
