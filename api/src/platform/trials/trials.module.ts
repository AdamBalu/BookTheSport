import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common'

import { KeycloakAdminModule } from '../../apis/keycloak-admin/keycloak-admin.module'
import { TurnstileModule } from '../../apis/turnstile/turnstile.module'
import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { IdentityModule } from '../../identity/identity.module'
import { LoggingModule } from '../../logging/logging.module'
import { GatewayCredentialsModule } from '../../payments/gateway-account/gateway-credentials.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformCentresModule } from '../centres/platform-centres.module'
import { PlatformDbModule } from '../db/platform-db.module'
import { TRIALS_TAG } from './config'
import { TrialSampleWriter } from './sample/trial-sample-writer'
import { TrialCorsMiddleware } from './trial-cors.middleware'
import { TrialHostGuard } from './trial-host.guard'
import { TrialProvisioningRunner } from './trial-provisioning.runner'
import { TrialProvisioningBootSweep } from './trial-provisioning-boot-sweep'
import { TrialsController } from './trials.controller'
import { TrialsMapper } from './trials.mapper'
import { TrialsService } from './trials.service'

/**
 * Trial design §2 (PLT-5): the public trial signup on `PLATFORM_HOST`, and the background provisioning of trial
 * centres with their sample. Inside the platform module, which is the only one that imports it.
 */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    GatewayCredentialsModule,
    IdentityModule,
    KeycloakAdminModule,
    LoggingModule,
    PlatformCentresModule,
    PlatformDbModule,
    TenancyModule,
    TurnstileModule,
  ],
  controllers: [TrialsController],
  providers: [
    TrialCorsMiddleware,
    TrialHostGuard,
    TrialProvisioningBootSweep,
    TrialProvisioningRunner,
    TrialSampleWriter,
    TrialsMapper,
    TrialsService,
  ],
  exports: [TrialSampleWriter],
})
export class TrialsModule implements NestModule {
  /** Route-scoped CORS (trial design §2.1), every method so that a preflight `OPTIONS` reaches it too. */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(TrialCorsMiddleware)
      .forRoutes(
        { path: TRIALS_TAG, method: RequestMethod.ALL },
        { path: `${TRIALS_TAG}/*path`, method: RequestMethod.ALL },
      )
  }
}
