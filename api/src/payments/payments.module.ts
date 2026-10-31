import { Module } from '@nestjs/common'

import { ComgateGateway } from '../apis/comgate/comgate.gateway'
import { ComgateModule } from '../apis/comgate/comgate.module'
import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { CompanyModule } from '../centre/company/company.module'
import { AppConfigModule } from '../config/app-config.module'
import { LoggingModule } from '../logging/logging.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { PAYMENT_GATEWAYS, PaymentGateways } from './gateway/payment-gateway.port'
import { GatewayCredentialsModule } from './gateway-account/gateway-credentials.module'
import { PaymentGatewayController } from './gateway-account/payment-gateway.controller'
import { PaymentGatewayMapper } from './gateway-account/payment-gateway.mapper'
import { PaymentGatewayService } from './gateway-account/payment-gateway.service'

/** The money routes (payments design §7). Domain modules never import it; it calls them. */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    AuthModule,
    ComgateModule,
    CompanyModule,
    GatewayCredentialsModule,
    LoggingModule,
    TenancyModule,
  ],
  controllers: [PaymentGatewayController],
  providers: [
    {
      provide: PAYMENT_GATEWAYS,
      useFactory: (comgate: ComgateGateway): PaymentGateways => ({ comgate }),
      inject: [ComgateGateway],
    },
    ConfigScope,
    PaymentGatewayMapper,
    PaymentGatewayService,
  ],
})
export class PaymentsModule {}
