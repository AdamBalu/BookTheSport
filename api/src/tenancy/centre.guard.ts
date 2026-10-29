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
const RATE_LIMITED_MESSAGE = 'Too many requests.'

/**
 * First global guard: an unknown centre answers 404 before any 401 (design §b). A client that keeps probing unknown
 * addresses (`miss:<ip>`) answers 429 instead, and while it is blocked it gets no uncached centre lookup at all.
 */
@Injectable()
export class CentreGuard implements CanActivate {
  /** client IP → block end (ms). Only blocked IPs, pruned as their blocks expire. */
  private readonly blockedUntil = new Map<string, number>()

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
    const ip = req.ip ?? ''
    const centre = await this.resolver.resolve(req, () => {
      this.rejectIfBlocked(ip)
    })
    if (centre) {
      this.store.set(centre)
    } else if (scope === 'required') {
      await this.countMiss(ip)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.CENTRE_NOT_FOUND,
        'No centre is served at this address.',
      )
    }
    return true
  }

  private rejectIfBlocked(ip: string): void {
    const until = this.blockedUntil.get(ip)
    if (until === undefined) return
    if (until > Date.now()) throw new ThrottlerException(RATE_LIMITED_MESSAGE)
    this.blockedUntil.delete(ip)
  }

  /** Per client IP: no centre to key the regular limiters on. */
  private async countMiss(ip: string): Promise<void> {
    const { isBlocked, timeToBlockExpire } = await this.throttlerStorage.increment(
      `${MISS_LIMITER}:${ip}`,
      RATE_LIMIT_WINDOW_MS,
      this.limits.missPerMinute,
      RATE_LIMIT_WINDOW_MS,
      MISS_LIMITER,
    )
    if (!isBlocked) return
    const now = Date.now()
    for (const [blockedIp, until] of this.blockedUntil) {
      if (until <= now) this.blockedUntil.delete(blockedIp)
    }
    this.blockedUntil.set(ip, now + timeToBlockExpire * 1_000)
    throw new ThrottlerException(RATE_LIMITED_MESSAGE)
  }
}
