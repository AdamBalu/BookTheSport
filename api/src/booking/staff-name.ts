import { Prisma } from '../../generated/prisma'

/** A staff member's name as the desk shows it (ADR-0023): read through the membership, null until activated. */
export const STAFF_NAME_SELECT = {
  activatedAt: true,
  userAccount: { select: { firstName: true, lastName: true } },
} satisfies Prisma.StaffMemberSelect

type StaffNameModel = Prisma.StaffMemberGetPayload<{ select: typeof STAFF_NAME_SELECT }>

/** A staff member as the desk names them (design §4.2): first name and last initial; null until activated (ADR-0023). */
export function shortStaffName(staff: StaffNameModel | null): string | null {
  if (!staff?.activatedAt) return null
  const { firstName, lastName } = staff.userAccount
  const name = [firstName, lastName ? `${lastName.charAt(0)}.` : null].filter((part) => part).join(' ')
  return name === '' ? null : name
}
