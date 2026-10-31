import { hasStaffRole } from 'src/auth/staffRole'

import type { MeStaffDto } from 'src/api/model'

// XC-16: the customer files are for a centre admin or a member with the Export permission; the api checks it too.
export const mayExport = (staff: MeStaffDto | null | undefined) =>
  !!staff && (hasStaffRole(staff.role, 'centre_admin') || staff.canExport)
