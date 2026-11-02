import { LocalDate } from '../../catalogue/availability/local-time'
import { EntryOptionKindEnum } from './entries.enum'

/** A membership as `entryOptionsOf` reads it; dates are centre-local. */
interface EntryMembership {
  id: string
  name: string
  startsOn: LocalDate
  endsOn: LocalDate
  voided: boolean
}

/** A pass as `entryOptionsOf` reads it, with what each service has left beyond live reservations. */
export interface EntryPass {
  id: string
  name: string
  validFrom: LocalDate
  validUntil: LocalDate | null
  voided: boolean
  allowances: readonly {
    id: string
    activityName: string
    bookable: boolean
    available: number
    granted: number
  }[]
}

export interface EntryHoldings {
  memberships: readonly EntryMembership[]
  passes: readonly EntryPass[]
}

export type EntryOption =
  | {
      kind: EntryOptionKindEnum.MEMBERSHIP
      passId: null
      allowanceId: null
      membershipId: string
      name: string
      activityName: null
      available: null
      granted: null
      validUntil: LocalDate
    }
  | {
      kind: EntryOptionKindEnum.PASS
      passId: string
      allowanceId: string
      membershipId: null
      name: string
      activityName: string
      available: number
      granted: number
      validUntil: LocalDate | null
    }

const membershipOption = (membership: EntryMembership): EntryOption => ({
  kind: EntryOptionKindEnum.MEMBERSHIP,
  passId: null,
  allowanceId: null,
  membershipId: membership.id,
  name: membership.name,
  activityName: null,
  available: null,
  granted: null,
  validUntil: membership.endsOn,
})

/** Null, an open end, sorts last. Local dates compare as text. */
const byEnd = (a: LocalDate | null, b: LocalDate | null): number => {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** Design §6.1's one order: memberships, the pass ending soonest, the fewest left, then ids. */
function byPreference(a: EntryOption, b: EntryOption): number {
  if (a.kind !== b.kind) return a.kind === EntryOptionKindEnum.MEMBERSHIP ? -1 : 1
  return (
    byEnd(a.validUntil, b.validUntil) ||
    (a.available ?? 0) - (b.available ?? 0) ||
    (a.membershipId ?? a.passId).localeCompare(b.membershipId ?? b.passId) ||
    (a.allowanceId ?? '').localeCompare(b.allowanceId ?? '')
  )
}

/**
 * What can be taken today, in the order the dropdown shows and its first element preselected (centre modules design §6.1).
 * A bookable service goes through a booking while Rezervace is on (decision 16). Pure: the caller read the figures.
 */
export function entryOptionsOf(
  holdings: EntryHoldings,
  today: LocalDate,
  set: { reservations: boolean },
): EntryOption[] {
  const memberships = holdings.memberships
    .filter((membership) => !membership.voided && membership.startsOn <= today && today <= membership.endsOn)
    .map(membershipOption)
  const passes = holdings.passes
    .filter((pass) => !pass.voided && pass.validFrom <= today && (pass.validUntil === null || today <= pass.validUntil))
    .flatMap((pass) =>
      pass.allowances
        .filter((allowance) => allowance.available > 0 && (!allowance.bookable || !set.reservations))
        .map((allowance): EntryOption => ({
          kind: EntryOptionKindEnum.PASS,
          passId: pass.id,
          allowanceId: allowance.id,
          membershipId: null,
          name: pass.name,
          activityName: allowance.activityName,
          available: allowance.available,
          granted: allowance.granted,
          validUntil: pass.validUntil,
        })),
    )
  return [...memberships, ...passes].sort(byPreference)
}

/** The pass that ended most recently, for "Permanentka … skončila …"; a voided one didn't end, it was taken back. */
export function latestEndedPass(
  passes: readonly EntryPass[],
  today: LocalDate,
): { name: string; endedOn: LocalDate } | null {
  let latest: { name: string; endedOn: LocalDate } | null = null
  for (const pass of passes) {
    if (pass.voided || pass.validUntil === null || pass.validUntil >= today) continue
    if (latest === null || pass.validUntil > latest.endedOn) latest = { name: pass.name, endedOn: pass.validUntil }
  }
  return latest
}
