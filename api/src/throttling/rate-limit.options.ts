import { Module } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService, RateLimitConfigData } from '../config/app-config.service'

/** Overridable in e2e (`createTestApp({ rateLimits })`). */
export const RATE_LIMIT_OPTIONS = Symbol('RATE_LIMIT_OPTIONS')

export const RATE_LIMIT_WINDOW_MS = 60_000

/** The per-client-IP limiter of the platform routes, which resolve no centre. */
export const PLATFORM_LIMITER = 'platform'

/** Trial design §2.5: `POST /trials` per client IP, apart from every other limiter. */
export const TRIAL_LIMITER = 'trial'

@Module({
  imports: [AppConfigModule],
  providers: [
    {
      provide: RATE_LIMIT_OPTIONS,
      useFactory: (config: AppConfigService): RateLimitConfigData => config.rateLimit,
      inject: [AppConfigService],
    },
  ],
  exports: [RATE_LIMIT_OPTIONS],
})
export class RateLimitOptionsModule {}
