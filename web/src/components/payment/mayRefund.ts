import { hasStaffRole } from 'src/auth/staffRole'

import type { MeStaffDto } from 'src/api/model'

// PAY-3: returning money is for a centre admin or a member with the Refund permission; the api checks it too.
export const mayRefund = (staff: MeStaffDto | null | undefined) =>
  !!staff && (hasStaffRole(staff.role, 'centre_admin') || staff.canRefund)
