import { Module } from '@nestjs/common'
import { APP_GUARD, ModuleRef } from '@nestjs/core'
import { PassportModule } from '@nestjs/passport'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService } from '../config/app-config.service'
import { LoggingModule } from '../logging/logging.module'
import { TrialAccessPort } from '../platform/trials/trial-access.port'
import { CentreGuard } from '../tenancy/centre.guard'
import { CentreModuleGuard } from '../tenancy/centre-module.guard'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CentreThrottlerGuard } from '../throttling/centre-throttler.guard'
import { ThrottlingModule } from '../throttling/throttling.module'
import { JwtAuthGuard } from './authentication/jwt-auth.guard'
import { JwtJwksStrategy } from './authentication/strategies/jwt.jwks.strategy'
import { JwtKeyStrategy } from './authentication/strategies/jwt.key.strategy'
import { JwtStrategy } from './authentication/strategies/jwt.strategy'
import { AccessGuard } from './authorization/access.guard'
import { ActorContextStore } from './authorization/actor-context.store'
import { KioskAccessReader } from './authorization/kiosk-access.reader'
import { KioskContextStore } from './authorization/kiosk-context.store'
import { StaffAccessReader } from './authorization/staff-access.reader'
import { SupportGrantReader } from './authorization/support-grant.reader'

@Module({
  imports: [PassportModule, LoggingModule, AppConfigModule, TenancyModule, ThrottlingModule],
  providers: [
    {
      provide: JwtStrategy,
      useFactory: (config: AppConfigService, moduleRef: ModuleRef) =>
        'JWKS' === config.oauth.jwtStrategy
          ? moduleRef.create<JwtJwksStrategy>(JwtJwksStrategy)
          : moduleRef.create<JwtKeyStrategy>(JwtKeyStrategy),
      inject: [AppConfigService, ModuleRef],
    },
    StaffAccessReader,
    SupportGrantReader,
    KioskAccessReader,
    KioskContextStore,
    ActorContextStore,
    // Trial design §3.2: AccessGuard's exemption; exported for the staff, customer and payments restrictions (§7).
    TrialAccessPort,
    // The one ordered global guard list (design §b, ADR-0016 draft): unknown centre 404 → rate limit 429 → 401 →
    // access (deny by default; not staff here 404, no 2FA 403, role too low 403) → the centre's modules (404 MODULE_OFF).
    { provide: APP_GUARD, useClass: CentreGuard },
    { provide: APP_GUARD, useClass: CentreThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_GUARD, useClass: CentreModuleGuard },
  ],
  exports: [ActorContextStore, KioskContextStore, StaffAccessReader, TrialAccessPort],
})
export class AuthModule {}
