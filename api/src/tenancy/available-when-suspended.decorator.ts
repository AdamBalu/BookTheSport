import { ExecutionContext, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

const AVAILABLE_WHEN_SUSPENDED_KEY = 'availableWhenSuspended'

/**
 * PLT-2 (design §5): the route still answers on a suspended centre, instead of 503 CENTRE_SUSPENDED. Only what the
 * web needs to show the suspended view in the centre's look: the centre context (JSON and `.js`) and public files.
 * The route-inventory spec pins the allowlist.
 */
export const AvailableWhenSuspended = () => SetMetadata(AVAILABLE_WHEN_SUSPENDED_KEY, true)

/** Handler first, then class. */
export const isAvailableWhenSuspendedOf = (
  reflector: Reflector,
  targets: Parameters<Reflector['getAllAndOverride']>[1],
): boolean => reflector.getAllAndOverride<boolean | undefined>(AVAILABLE_WHEN_SUSPENDED_KEY, targets) === true

export const isAvailableWhenSuspended = (reflector: Reflector, context: ExecutionContext): boolean =>
  isAvailableWhenSuspendedOf(reflector, [context.getHandler(), context.getClass()])
