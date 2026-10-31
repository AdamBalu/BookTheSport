import { Reflector } from '@nestjs/core'

import { IS_PUBLIC_KEY } from './authentication/public.decorator'
import { ACCESS_KEY, AccessRequirement } from './authorization/access.decorator'

/** A handler or a controller class, as `Reflector.get` takes it. */
type MetadataTarget = Parameters<Reflector['get']>[1]

export type RouteAccess = { kind: 'public' } | AccessRequirement

/**
 * XC-20 (customers design §4.1, ADR draft D): the only routes that may declare `Access.staff(min, { support: true })`,
 * as `<METHOD> /<path>` with the declared path parameters. All are reads; the route inventory spec fails on any other
 * route declaring support and on a listed route that exists without it.
 */
export const SUPPORT_ROUTES: readonly string[] = [
  'POST /customers/search',
  'POST /customers/list',
  'GET /customers/:customerId/card',
  'GET /customers/:customerId/bookings',
]

/** Check-in design §2.7: the only routes that may declare `Access.kiosk()`, in the form of `SUPPORT_ROUTES`. */
export const KIOSK_ROUTES: readonly string[] = ['POST /self-check-in']

/**
 * What a route declares, read the same way by `JwtAuthGuard`, `AccessGuard` and the route inventory spec: the handler's
 * own declaration (`@Public()` or `Access.*`) overrides the class's, whichever key either uses. At one level, `Access.*`
 * wins over `@Public()` (the stricter rule). `undefined` = nothing declared: denied.
 */
export function getRouteAccess(reflector: Reflector, targets: readonly MetadataTarget[]): RouteAccess | undefined {
  for (const target of targets) {
    const requirement = reflector.get<AccessRequirement | undefined>(ACCESS_KEY, target)
    if (requirement) return requirement
    if (reflector.get<boolean | undefined>(IS_PUBLIC_KEY, target)) return { kind: 'public' }
  }
  return undefined
}
