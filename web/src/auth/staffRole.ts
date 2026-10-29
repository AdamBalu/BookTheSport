import type { StaffRole } from 'src/api/model'

const RANK: Record<StaffRole, number> = { reception: 0, centre_admin: 1 }

export const hasStaffRole = (role: StaffRole, minRole: StaffRole) => RANK[role] >= RANK[minRole]
