import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { InjectThrottlerStorage, ThrottlerException, ThrottlerStorage } from '@nestjs/throttler'
import { Request } from 'express'

import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { RateLimitConfigData } from '../config/app-config.service'
import { RATE_LIMIT_OPTIONS, RATE_LIMIT_WINDOW_MS } from '../throttling/rate-limit.options'
import { CentreContextStore } from './centre-context.store'
import { CentreResolver } from './centre-resolver.service'
import { getCentreScope } from './centre-scope.decorator'

const MISS_LIMITER = 'miss'

/** First global guard: an unknown centre answers 404 before any 401 (design §b), or 429 once a client keeps probing. */
@Injectable()
export class CentreGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: CentreResolver,
    private readonly store: CentreContextStore,
    @InjectThrottlerStorage() private readonly throttlerStorage: ThrottlerStorage,
    @Inject(RATE_LIMIT_OPTIONS) private readonly limits: RateLimitConfigData,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = getCentreScope(this.reflector, context)
    if (scope === 'none') return true

    const req = context.switchToHttp().getRequest<Request>()
    const centre = await this.resolver.resolve(req)
    if (centre) {
      this.store.set(centre)
    } else if (scope === 'required') {
      await this.countMiss(req)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.CENTRE_NOT_FOUND,
        'No centre is served at this address.',
      )
    }
    return true
  }

  /** Per client IP (`miss:<ip>`): no centre to key the regular limiters on. */
  private async countMiss(req: Request): Promise<void> {
    const { isBlocked } = await this.throttlerStorage.increment(
      `${MISS_LIMITER}:${req.ip ?? ''}`,
      RATE_LIMIT_WINDOW_MS,
      this.limits.missPerMinute,
      RATE_LIMIT_WINDOW_MS,
      MISS_LIMITER,
    )
    if (isBlocked) throw new ThrottlerException('Too many requests.')
  }
}
