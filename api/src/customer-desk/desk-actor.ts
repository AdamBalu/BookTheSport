import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { StaffAccess } from '../auth/authorization/staff-access.reader'
import { CardViewer } from './card/customer-card.mapper'

/** The staff member behind a desk write: every desk write is staff-only (support reads only, customers design §2.11). */
export function deskStaff(actors: ActorContextStore): StaffAccess {
  const { staff } = actors.get()
  if (!staff) throw new Error('A desk write needs a staff actor (Access.staff).')
  return staff
}

/** The card's viewer for the staff member writing: what they may delete or revoke in the answer. */
export const deskViewer = (staff: StaffAccess): CardViewer => ({
  staffMemberId: staff.staffMemberId,
  role: staff.role,
  support: false,
})
