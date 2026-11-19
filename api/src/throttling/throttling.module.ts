import { Module } from '@nestjs/common'
import { ThrottlerModule, ThrottlerModuleOptions } from '@nestjs/throttler'

import { RateLimitConfigData } from '../config/app-config.service'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { TenancyModule } from '../tenancy/tenancy.module'
import {
  PLATFORM_LIMITER,
  RATE_LIMIT_OPTIONS,
  RATE_LIMIT_WINDOW_MS,
  RateLimitOptionsModule,
  TRIAL_LIMITER,
} from './rate-limit.options'

const NO_CENTRE = 'none'

/**
 * ADR-0012 (XC-5): two limiters, keyed across every route — `client` per centre and client IP, `centre` per centre in
 * total (skipped when no centre resolved) — plus `platform` per client IP across the platform routes and `trial` per
 * client IP on `POST /trials` (trial design §2.5), each counting its own routes alone (`CentreThrottlerGuard`). In-memory storage while the api runs as one replica. `CentreGuard` uses
 * the same storage for its per-IP `miss` limiter.
 */
@Module({
  imports: [
    RateLimitOptionsModule,
    ThrottlerModule.forRootAsync({
      imports: [RateLimitOptionsModule, TenancyModule],
      inject: [RATE_LIMIT_OPTIONS, CentreContextStore],
      useFactory: (limits: RateLimitConfigData, store: CentreContextStore): ThrottlerModuleOptions => ({
        throttlers: [
          {
            name: 'client',
            ttl: RATE_LIMIT_WINDOW_MS,
            limit: limits.clientPerMinute,
            // `req.ip` honours X-Forwarded-For only as far as TRUST_PROXY trusts it.
            getTracker: (req: { ip?: string }) => `${store.get()?.id ?? NO_CENTRE}:${req.ip ?? ''}`,
          },
          {
            name: 'centre',
            ttl: RATE_LIMIT_WINDOW_MS,
            limit: limits.centrePerMinute,
            skipIf: () => !store.get(),
            getTracker: () => store.get()?.id ?? NO_CENTRE,
          },
          {
            name: PLATFORM_LIMITER,
            ttl: RATE_LIMIT_WINDOW_MS,
            limit: limits.platformPerMinute,
            getTracker: (req: { ip?: string }) => req.ip ?? '',
          },
          {
            name: TRIAL_LIMITER,
            ttl: RATE_LIMIT_WINDOW_MS,
            limit: limits.trialPerMinute,
            getTracker: (req: { ip?: string }) => req.ip ?? '',
          },
        ],
        errorMessage: 'Too many requests.',
        // Not per route (the library default): a limit counts every request to the centre.
        generateKey: (_context, tracker, throttlerName) => `${throttlerName}:${tracker}`,
      }),
    }),
  ],
  exports: [ThrottlerModule, RateLimitOptionsModule],
})
export class ThrottlingModule {}
