import { ExecutionContext, Injectable } from '@nestjs/common'
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler'
import { Response } from 'express'

import { getCentreScope } from '../tenancy/centre-scope.decorator'

/** ADR-0012: the limiters of `ThrottlingModule`, applied after `CentreGuard` and before authentication. */
@Injectable()
export class CentreThrottlerGuard extends ThrottlerGuard {
  // `@CentreScope('none')` routes (health) are never rate limited.
  protected override shouldSkip(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(getCentreScope(this.reflector, context) === 'none')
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
}
