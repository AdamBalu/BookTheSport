import { GroupJoinRule, GroupMembershipSource, GroupValidityKind, Prisma } from '../../generated/prisma'
import { daysBetween, LocalDate, toLocalDate } from '../catalogue/availability/local-time'

/** An expired status stays visible for as long as check-in flags it (check-in design §2.2), then it is gone. */
const EXPIRED_VISIBLE_DAYS = 365

/**
 * STU-1, STU-2: verified memberships of non-archived desk-verified document groups. The rule follows the group's join
 * and validity rules, not a "student" flag, like check-in's document reasons; a customer's own claim verifies nothing.
 */
export const VERIFIED_DOCUMENT_MEMBERSHIP = {
  deletedAt: null,
  source: { not: GroupMembershipSource.customer_claimed },
  group: {
    joinRule: GroupJoinRule.desk_verified,
    validityKind: GroupValidityKind.document,
    archivedAt: null,
    deletedAt: null,
  },
} as const satisfies Prisma.CustomerGroupMembershipWhereInput

/** A verified membership as `/me` reads it, in the groups' display order. */
export interface DocumentMembershipRow {
  groupId: string
  validFrom: Date
  validUntil: Date | null
  revokedAt: Date | null
  group: { name: string }
}

export interface DocumentStatus {
  groupId: string
  groupName: string
  validUntil: LocalDate | null
  expired: boolean
}

/** The later of two ends, an open end (null) beating every date. */
export const laterEnd = (a: LocalDate | null, b: LocalDate | null): LocalDate | null =>
  a === null || b === null ? null : a > b ? a : b

/** One group's rows on `today`: valid until their latest end, recently expired, or nothing to show (null). */
function groupStatus(rows: readonly DocumentMembershipRow[], today: LocalDate): DocumentStatus | null {
  const started = rows.filter((row) => toLocalDate(row.validFrom) <= today)
  const [first, ...others] = started
  if (!first) return null
  const endOf = (row: DocumentMembershipRow) => (row.validUntil === null ? null : toLocalDate(row.validUntil))
  const latest = others.reduce((end, row) => laterEnd(end, endOf(row)), endOf(first))
  const expired = latest !== null && latest < today
  if (expired && daysBetween(latest, today) > EXPIRED_VISIBLE_DAYS) return null
  return { groupId: first.groupId, groupName: first.group.name, validUntil: latest, expired }
}

/** Per group, in the order of `rows`: what the customer sees of their verified document groups on `today`. */
export function documentStatuses(
  rows: readonly DocumentMembershipRow[],
  today: LocalDate,
  now: Date,
): DocumentStatus[] {
  const groups = new Map<string, DocumentMembershipRow[]>()
  for (const row of rows) {
    if (row.revokedAt !== null && row.revokedAt <= now) continue
    groups.set(row.groupId, [...(groups.get(row.groupId) ?? []), row])
  }
  return [...groups.values()].flatMap((group) => groupStatus(group, today) ?? [])
}
