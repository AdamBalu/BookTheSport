import { ExecutionContext, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

/**
 * `required` (the default): the route answers 404 CENTRE_NOT_FOUND unless a centre resolves.
 * `optional`: the route runs with or without a centre. `none`: no resolution, no tenant transaction, no per-centre rate limit
 * (platform routes have their own per-IP limiter).
 */
type CentreScopeValue = 'required' | 'optional' | 'none'

const CENTRE_SCOPE_KEY = 'centreScope'

export const CentreScope = (scope: CentreScopeValue) => SetMetadata(CENTRE_SCOPE_KEY, scope)

/** Handler first, then class; `required` when neither declares a scope. */
export const getCentreScopeOf = (
  reflector: Reflector,
  targets: Parameters<Reflector['getAllAndOverride']>[1],
): CentreScopeValue =>
  reflector.getAllAndOverride<CentreScopeValue | undefined>(CENTRE_SCOPE_KEY, targets) ?? 'required'

export const getCentreScope = (reflector: Reflector, context: ExecutionContext): CentreScopeValue =>
  getCentreScopeOf(reflector, [context.getHandler(), context.getClass()])
