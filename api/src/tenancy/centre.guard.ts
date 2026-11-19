import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { InjectThrottlerStorage, ThrottlerException, ThrottlerStorage } from '@nestjs/throttler'
import { Request, Response } from 'express'

import { CentreKind, CentreStatus } from '../../generated/prisma'
import { getRouteAccess } from '../auth/route-access'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { RateLimitConfigData } from '../config/app-config.service'
import { RATE_LIMIT_OPTIONS, RATE_LIMIT_WINDOW_MS } from '../throttling/rate-limit.options'
import { isAvailableWhenSuspended } from './available-when-suspended.decorator'
import { CentreContextStore, ResolvedCentre } from './centre-context.store'
import { CentreResolver } from './centre-resolver.service'
import { getCentreScope } from './centre-scope.decorator'

const MISS_LIMITER = 'miss'
const RATE_LIMITED_MESSAGE = 'Too many requests.'
/** ADR-0014: a 5xx body is generic; `code` alone tells the web to show the suspended view. */
const SUSPENDED_MESSAGE = 'Service unavailable.'
const ROBOTS_HEADER = 'X-Robots-Tag'
const TRIAL_ROBOTS = 'noindex'

/**
 * Trial design §4.2: a trial past its expiry answers as suspended at once, not only once the lifecycle task has suspended
 * it (that task runs hourly, and the resolver caches the status for 60 s).
 */
const effectiveStatus = (centre: ResolvedCentre, now: Date): CentreStatus =>
  centre.kind === CentreKind.trial && (centre.trialExpiresAt === null || centre.trialExpiresAt <= now)
    ? CentreStatus.suspended
    : centre.status

/**
 * First global guard: an unknown centre answers 404 before any 401 (design §b). A client that keeps probing unknown
 * addresses (`miss:<ip>`) answers 429 instead, and while it is blocked it gets no uncached centre lookup at all. A
 * suspended centre answers 503 CENTRE_SUSPENDED, also before any 401, except on `@AvailableWhenSuspended()` routes
 * (PLT-2, design §5). A `prelive` centre answers the same on the routes with no bearer token to tell staff from anyone,
 * public ones and the kiosk's (data migration plan P18); `AccessGuard` answers every other route, once it knows the caller.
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

    const http = context.switchToHttp()
    const req = http.getRequest<Request>()
    const res = http.getResponse<Response>()
    const ip = req.ip ?? ''
    const centre = await this.resolver.resolve(req, () => {
      this.rejectIfBlocked(ip, res)
    })
    if (centre) {
      // Trial design §6 S5: a trial's pages stay out of search engines. The web's static HTML is the proxy's to mark.
      if (centre.kind === CentreKind.trial) res.setHeader(ROBOTS_HEADER, TRIAL_ROBOTS)
      if (this.isClosed(effectiveStatus(centre, new Date()), context)) {
        throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.CENTRE_SUSPENDED, SUSPENDED_MESSAGE)
      }
      this.store.set(centre)
    } else if (scope === 'required') {
      await this.countMiss(ip, res)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.CENTRE_NOT_FOUND,
        'No centre is served at this address.',
      )
    }
    return true
  }

  private isClosed(status: CentreStatus, context: ExecutionContext): boolean {
    if (status === CentreStatus.active || isAvailableWhenSuspended(this.reflector, context)) return false
    if (status === CentreStatus.suspended) return true
    const access = getRouteAccess(this.reflector, [context.getHandler(), context.getClass()])
    return access?.kind === 'public' || access?.kind === 'kiosk'
  }

  private rejectIfBlocked(ip: string, res: Response): void {
    const until = this.blockedUntil.get(ip)
    if (until === undefined) return
    const now = Date.now()
    if (until > now) this.reject(res, Math.ceil((until - now) / 1_000))
    this.blockedUntil.delete(ip)
  }

  /** Per client IP: no centre to key the regular limiters on. */
  private async countMiss(ip: string, res: Response): Promise<void> {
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
    this.reject(res, timeToBlockExpire)
  }

  /** 429 with the standard `Retry-After` (seconds). */
  private reject(res: Response, retryAfterSeconds: number): never {
    res.setHeader('Retry-After', String(retryAfterSeconds))
    throw new ThrottlerException(RATE_LIMITED_MESSAGE)
  }
}
