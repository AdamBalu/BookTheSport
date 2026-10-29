import { ExecutionContext, Injectable } from '@nestjs/common'
import { ThrottlerGuard } from '@nestjs/throttler'

import { getCentreScope } from '../tenancy/centre-scope.decorator'

/** ADR-0012: the limiters of `ThrottlingModule`, applied after `CentreGuard` and before authentication. */
@Injectable()
export class CentreThrottlerGuard extends ThrottlerGuard {
  // `@CentreScope('none')` routes (health) are never rate limited.
  protected override shouldSkip(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(getCentreScope(this.reflector, context) === 'none')
  }
}
