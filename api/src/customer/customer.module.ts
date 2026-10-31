import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { IdentityModule } from '../identity/identity.module'
import { LoggingModule } from '../logging/logging.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ConsentService } from './consent.service'
import { MeController } from './me.controller'
import { MeMapper } from './me.mapper'
import { MeService } from './me.service'
import { OnlineStandingService } from './online-standing'
import { CustomerProfileLock } from './profile-lock'
import { WalkInController } from './walk-in.controller'
import { WalkInMapper } from './walk-in.mapper'
import { WalkInService } from './walk-in.service'

@Module({
  imports: [AuditModule, AuthModule, IdentityModule, LoggingModule, TenancyModule],
  controllers: [MeController, WalkInController],
  providers: [
    MeService,
    MeMapper,
    ConsentService,
    WalkInService,
    WalkInMapper,
    CustomerProfileLock,
    OnlineStandingService,
  ],
  // The shared profile helpers of customers design §7.1: the desk, booking and later online sale paths use them.
  // WalkInService: the reception desk creates a walk-in in its booking's transaction (reception-calendar design §2.3).
  exports: [ConsentService, CustomerProfileLock, OnlineStandingService, WalkInService],
})
export class CustomerModule {}
