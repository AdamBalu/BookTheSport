import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { GatewayCredentialsModule } from '../../payments/gateway-account/gateway-credentials.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { TrialSampleWriter } from './sample/trial-sample-writer'

/** Self-service trial centres (self-service trial design): so far the sample a new trial centre is written with. */
@Module({
  imports: [AppConfigModule, TenancyModule, GatewayCredentialsModule],
  providers: [TrialSampleWriter],
  exports: [TrialSampleWriter],
})
export class TrialsModule {}
