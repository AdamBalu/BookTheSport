import { Module } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService, RateLimitConfigData } from '../config/app-config.service'

/** Overridable in e2e (`createTestApp({ rateLimits })`). */
export const RATE_LIMIT_OPTIONS = Symbol('RATE_LIMIT_OPTIONS')

export const RATE_LIMIT_WINDOW_MS = 60_000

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
