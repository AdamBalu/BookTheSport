import { Module } from '@nestjs/common'
import { ThrottlerModule, ThrottlerModuleOptions } from '@nestjs/throttler'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService, RateLimitConfigData } from '../config/app-config.service'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { TenancyModule } from '../tenancy/tenancy.module'

/** Overridable in e2e (`createTestApp({ rateLimits })`). */
export const RATE_LIMIT_OPTIONS = Symbol('RATE_LIMIT_OPTIONS')

const MINUTE_MS = 60_000
const NO_CENTRE = 'none'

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
class RateLimitOptionsModule {}

/**
 * ADR-0012 (XC-5): two limiters, keyed across every route — `client` per centre and client IP, `centre` per centre in
 * total (skipped when no centre resolved). In-memory storage while the api runs as one replica.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [RateLimitOptionsModule, TenancyModule],
      inject: [RATE_LIMIT_OPTIONS, CentreContextStore],
      useFactory: (limits: RateLimitConfigData, store: CentreContextStore): ThrottlerModuleOptions => ({
        throttlers: [
          {
            name: 'client',
            ttl: MINUTE_MS,
            limit: limits.clientPerMinute,
            getTracker: (req: { ip?: string }) => `${store.get()?.id ?? NO_CENTRE}:${req.ip ?? ''}`,
          },
          {
            name: 'centre',
            ttl: MINUTE_MS,
            limit: limits.centrePerMinute,
            skipIf: () => !store.get(),
            getTracker: () => store.get()?.id ?? NO_CENTRE,
          },
        ],
        errorMessage: 'Too many requests.',
        // Not per route (the library default): a limit counts every request to the centre.
        generateKey: (_context, tracker, throttlerName) => `${throttlerName}:${tracker}`,
      }),
    }),
  ],
  exports: [ThrottlerModule],
})
export class ThrottlingModule {}
