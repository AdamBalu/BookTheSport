import { ExecutionContext, Injectable } from '@nestjs/common'
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerRequest } from '@nestjs/throttler'
import { Response } from 'express'

import { getRouteAccess } from '../auth/route-access'
import { getCentreScope } from '../tenancy/centre-scope.decorator'
import { PLATFORM_LIMITER, TRIAL_LIMITER } from './rate-limit.options'
import { getRateLimiterOf } from './rate-limiter.decorator'

/** The limiters a route only ever counts against when it names one (`ownLimiter`). */
const OWN_LIMITERS: readonly string[] = [PLATFORM_LIMITER, TRIAL_LIMITER]

/** ADR-0012: the limiters of `ThrottlingModule`, applied after `CentreGuard` and before authentication. */
@Injectable()
export class CentreThrottlerGuard extends ThrottlerGuard {
  // Other `@CentreScope('none')` routes (health) are never rate limited; platform and trial routes are, per client IP.
  protected override shouldSkip(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(getCentreScope(this.reflector, context) === 'none' && !this.ownLimiter(context))
  }

  // A route with a limiter of its own counts against that one only, any other route against every limiter but those.
  protected override handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    const own = this.ownLimiter(requestProps.context)
    const name = requestProps.throttler.name ?? ''
    if (own ? name !== own : OWN_LIMITERS.includes(name)) return Promise.resolve(true)
    return super.handleRequest(requestProps)
  }

  // The library sets only `Retry-After-<limiter>`; clients and proxies read the standard header (seconds).
  protected override throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(throttlerLimitDetail.timeToBlockExpire))
    return super.throwThrottlingException(context, throttlerLimitDetail)
  }

  /**
   * ADR-0030: `Access.platformAdmin()` marks exactly the platform routes (the route inventory spec enforces it), which
   * count against the platform limiter; a `@RateLimiter(...)` route names its own (trial design §2.5).
   */
  private ownLimiter(context: ExecutionContext): string | undefined {
    const targets = [context.getHandler(), context.getClass()]
    if (getRouteAccess(this.reflector, targets)?.kind === 'platformAdmin') return PLATFORM_LIMITER
    return getRateLimiterOf(this.reflector, targets)
  }
}
