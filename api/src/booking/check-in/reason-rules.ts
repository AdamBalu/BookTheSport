/**
 * What needs the desk, from figures the sources read (check-in design §2.2). Pure (depcruise `check-in-pure`): no Nest,
 * no Prisma; dates are centre-local `YYYY-MM-DD`.
 */
import { daysBetween, LocalDate } from '../../catalogue/availability/local-time'
import { CheckInFindings, CheckInReason } from './check-in-reasons.port'

/** An expired status is flagged for this long, so a long-graduated student is not flagged forever (§2.2). */
const DOCUMENT_EXPIRED_DAYS = 365

/** A membership of a desk-verified document group; the source reads non-revoked ones only. */
export interface DocumentMembership {
  id: number
  groupId: string
  groupName: string
  source: 'manual' | 'desk_verified' | 'customer_claimed' | 'membership' | 'imported'
  /** The membership that manages this row, sold or imported. */
  membershipId: string | null
  validFrom: LocalDate
  validUntil: LocalDate | null
}

const NOTHING: CheckInFindings = { reasons: [], confirmations: [] }

const reasonOf = (kind: CheckInReason['kind'], fields: Partial<CheckInReason>): CheckInReason => ({
  kind,
  amountMinor: null,
  payLater: null,
  groupId: null,
  groupName: null,
  date: null,
  membershipId: null,
  providerName: null,
  cards: null,
  ...fields,
})

/** `unpaid` for the booking's own outstanding, `debt` for what its booker owes past due elsewhere; each only when > 0. */
export function paymentReasons(figures: {
  totalMinor: number
  settledMinor: number
  payLater: boolean
  otherDebtMinor: number
}): CheckInReason[] {
  const outstanding = figures.totalMinor - figures.settledMinor
  return [
    ...(outstanding > 0 ? [reasonOf('unpaid', { amountMinor: outstanding, payLater: figures.payLater })] : []),
    ...(figures.otherDebtMinor > 0 ? [reasonOf('debt', { amountMinor: figures.otherDebtMinor })] : []),
  ]
}

/** The latest of `ends`, an open end (null) beating every date. */
function latestEnd(ends: readonly (LocalDate | null)[]): LocalDate | null {
  let latest: LocalDate = ''
  for (const end of ends) {
    if (end === null) return null
    if (end > latest) latest = end
  }
  return latest
}

/** The membership a document reason's end comes from, unless a membership product manages it (it ends with the product). */
function revocableWith(memberships: readonly DocumentMembership[], end: LocalDate | null): number | null {
  const found = memberships.find((m) => m.validUntil === end)
  return found && found.source !== 'membership' && found.membershipId === null ? found.id : null
}

/** One group's memberships on `date`: valid and verified, valid but only claimed, recently expired, or nothing. */
function groupFindings(memberships: readonly DocumentMembership[], date: LocalDate): CheckInFindings {
  const [first] = memberships
  if (!first) return NOTHING
  const { groupId, groupName } = first
  const valid = memberships.filter((m) => m.validFrom <= date && (m.validUntil === null || m.validUntil >= date))
  const verified = valid.filter((m) => m.source !== 'customer_claimed')
  if (verified.length > 0) {
    const validUntil = latestEnd(verified.map((m) => m.validUntil))
    return { reasons: [], confirmations: [{ kind: 'document_valid', groupId, groupName, validUntil }] }
  }
  if (valid.length > 0) {
    const end = latestEnd(valid.map((m) => m.validUntil))
    const membershipId = revocableWith(valid, end)
    return {
      reasons: [reasonOf('document_unverified', { groupId, groupName, date: end, membershipId })],
      confirmations: [],
    }
  }
  const ended = memberships.flatMap((m) => (m.validUntil !== null && m.validUntil < date ? [m.validUntil] : []))
  const expiry = latestEnd(ended)
  if (ended.length === 0 || expiry === null || daysBetween(expiry, date) > DOCUMENT_EXPIRED_DAYS) return NOTHING
  const membershipId = revocableWith(memberships, expiry)
  return {
    reasons: [reasonOf('document_expired', { groupId, groupName, date: expiry, membershipId })],
    confirmations: [],
  }
}

/** Per group, in the order of `memberships` (the groups' display order): a booker's document findings on `date`. */
export function documentFindings(memberships: readonly DocumentMembership[], date: LocalDate): CheckInFindings {
  const groups = new Map<string, DocumentMembership[]>()
  for (const membership of memberships)
    groups.set(membership.groupId, [...(groups.get(membership.groupId) ?? []), membership])
  const findings = [...groups.values()].map((group) => groupFindings(group, date))
  return { reasons: findings.flatMap((f) => f.reasons), confirmations: findings.flatMap((f) => f.confirmations) }
}
