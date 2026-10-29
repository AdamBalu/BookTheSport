import { ExecutionContext, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

/**
 * `required` (the default): the route answers 404 CENTRE_NOT_FOUND unless a centre resolves.
 * `optional`: the route runs with or without a centre. `none`: no resolution, no tenant transaction, no rate limit.
 */
type CentreScopeValue = 'required' | 'optional' | 'none'

const CENTRE_SCOPE_KEY = 'centreScope'

export const CentreScope = (scope: CentreScopeValue) => SetMetadata(CENTRE_SCOPE_KEY, scope)

export const getCentreScope = (reflector: Reflector, context: ExecutionContext): CentreScopeValue =>
  reflector.getAllAndOverride<CentreScopeValue | undefined>(CENTRE_SCOPE_KEY, [
    context.getHandler(),
    context.getClass(),
  ]) ?? 'required'
