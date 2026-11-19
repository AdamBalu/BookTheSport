import { SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { PLATFORM_LIMITER, TRIAL_LIMITER } from './rate-limit.options'

/** A limiter of its own, keyed per client IP, for a route that resolves no centre (`@CentreScope('none')`). */
type OwnLimiter = typeof PLATFORM_LIMITER | typeof TRIAL_LIMITER

const RATE_LIMITER_KEY = 'rateLimiter'

/**
 * The route counts against `limiter` alone, never against the per-centre limiters: the anonymous trial routes (trial
 * design §2.5). `Access.platformAdmin()` routes count against `PLATFORM_LIMITER` without it.
 */
export const RateLimiter = (limiter: OwnLimiter) => SetMetadata(RATE_LIMITER_KEY, limiter)

export const getRateLimiterOf = (
  reflector: Reflector,
  targets: Parameters<Reflector['getAllAndOverride']>[1],
): OwnLimiter | undefined => reflector.getAllAndOverride<OwnLimiter | undefined>(RATE_LIMITER_KEY, targets)
