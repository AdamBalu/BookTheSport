import { SetMetadata } from '@nestjs/common'

import { StaffRoleEnum } from './staff-role.enum'

export const ACCESS_KEY = 'access'

/** What `AccessGuard` requires of a route; a route with neither this nor `@Public()` is denied (ADR-0016 draft). */
export type AccessRequirement = { kind: 'signedIn' } | { kind: 'staff'; minRole: StaffRoleEnum }

/** Class level with per-method override, like `@Public()`. */
export const Access = {
  /** Any valid token at the resolved centre: customer, staff or platform admin. */
  signedIn: () => SetMetadata(ACCESS_KEY, { kind: 'signedIn' } satisfies AccessRequirement),
  /** An active staff member of the resolved centre, signed in with 2FA, with at least `minRole`. */
  staff: (minRole: StaffRoleEnum) => SetMetadata(ACCESS_KEY, { kind: 'staff', minRole } satisfies AccessRequirement),
}
