import { SetMetadata } from '@nestjs/common'

import { StaffRoleEnum } from './staff-role.enum'

export const ACCESS_KEY = 'access'

/** What `AccessGuard` requires of a route; a route with neither this nor `@Public()` is denied (ADR-0016 draft). */
export type AccessRequirement =
  | { kind: 'signedIn' }
  | { kind: 'optionalSignIn' }
  | { kind: 'staff'; minRole: StaffRoleEnum }
  | { kind: 'platformAdmin' }

/** Class level with per-method override, like `@Public()`. */
export const Access = {
  /**
   * Any valid token: customer, staff or platform admin, at the resolved centre. Only a route explicitly scoped
   * `@CentreScope('optional' | 'none')` runs without a centre (the actor then has no staff membership).
   */
  signedIn: () => SetMetadata(ACCESS_KEY, { kind: 'signedIn' } satisfies AccessRequirement),
  /**
   * ADR draft C (customer-booking): a public read that knows its caller when there is one. No `Authorization` header →
   * a guest (`ActorContextStore.find()` is null); a valid token → the actor, as `signedIn`; an invalid or expired token
   * → 401, never a silent downgrade to a guest. Needs the default `required` centre scope (route inventory spec).
   */
  optionalSignIn: () => SetMetadata(ACCESS_KEY, { kind: 'optionalSignIn' } satisfies AccessRequirement),
  /**
   * An active staff member of the resolved centre, signed in with 2FA, with at least `minRole`. Needs the default
   * `required` centre scope: the route inventory spec fails on `Access.staff` with scope `optional` or `none`.
   */
  staff: (minRole: StaffRoleEnum) => SetMetadata(ACCESS_KEY, { kind: 'staff', minRole } satisfies AccessRequirement),
  /**
   * Realm role `platform_admin`, signed in with 2FA, on `PLATFORM_HOST` only (ADR-0030 draft). No centre, no
   * `StaffMember` read: the route must be `@CentreScope('none')`, which the route inventory spec enforces.
   */
  platformAdmin: () => SetMetadata(ACCESS_KEY, { kind: 'platformAdmin' } satisfies AccessRequirement),
}
