import { Module } from '@nestjs/common'
import { APP_GUARD, ModuleRef } from '@nestjs/core'
import { PassportModule } from '@nestjs/passport'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService } from '../config/app-config.service'
import { LoggingModule } from '../logging/logging.module'
import { CentreGuard } from '../tenancy/centre.guard'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CentreThrottlerGuard } from '../throttling/centre-throttler.guard'
import { ThrottlingModule } from '../throttling/throttling.module'
import { JwtAuthGuard } from './authentication/jwt-auth.guard'
import { JwtJwksStrategy } from './authentication/strategies/jwt.jwks.strategy'
import { JwtKeyStrategy } from './authentication/strategies/jwt.key.strategy'
import { JwtStrategy } from './authentication/strategies/jwt.strategy'
import { RolesGuard } from './authorization/roles.guard'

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
    // The one ordered global guard list (design §b): unknown centre 404 → rate limit 429 → 401 → 403.
    { provide: APP_GUARD, useClass: CentreGuard },
    { provide: APP_GUARD, useClass: CentreThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AuthModule {}
