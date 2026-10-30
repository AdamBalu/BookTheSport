import { ExecutionContext, Injectable } from '@nestjs/common'
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerRequest } from '@nestjs/throttler'
import { Response } from 'express'

import { getRouteAccess } from '../auth/route-access'
import { getCentreScope } from '../tenancy/centre-scope.decorator'
import { PLATFORM_LIMITER } from './rate-limit.options'

/** ADR-0012: the limiters of `ThrottlingModule`, applied after `CentreGuard` and before authentication. */
@Injectable()
export class CentreThrottlerGuard extends ThrottlerGuard {
  // Other `@CentreScope('none')` routes (health) are never rate limited; platform routes are, per client IP.
  protected override shouldSkip(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(getCentreScope(this.reflector, context) === 'none' && !this.isPlatformRoute(context))
  }

  // A platform route counts against the platform limiter only, any other route against every limiter but that one.
  protected override handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    if ((requestProps.throttler.name === PLATFORM_LIMITER) !== this.isPlatformRoute(requestProps.context)) {
      return Promise.resolve(true)
    }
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

  /** ADR-0030: `Access.platformAdmin()` marks exactly the platform routes (the route inventory spec enforces it). */
  private isPlatformRoute(context: ExecutionContext): boolean {
    return getRouteAccess(this.reflector, [context.getHandler(), context.getClass()])?.kind === 'platformAdmin'
  }
}
