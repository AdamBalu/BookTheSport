import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { IdentityModule } from '../identity/identity.module'
import { LoggingModule } from '../logging/logging.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ConsentService } from './consent.service'
import { MeController } from './me.controller'
import { MeMapper } from './me.mapper'
import { MeService } from './me.service'
import { WalkInController } from './walk-in.controller'
import { WalkInMapper } from './walk-in.mapper'
import { WalkInService } from './walk-in.service'

@Module({
  imports: [AuthModule, IdentityModule, LoggingModule, TenancyModule],
  controllers: [MeController, WalkInController],
  providers: [MeService, MeMapper, ConsentService, WalkInService, WalkInMapper],
  exports: [ConsentService],
})
export class CustomerModule {}
