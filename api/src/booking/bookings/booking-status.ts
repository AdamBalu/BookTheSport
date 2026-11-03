/**
 * A booking's status as every reader sees it (customer-booking design §2.1, ADR draft A). Pure (depcruise
 * `booking-free-time-pure`): the unions mirror the Prisma enums `BookingStatus` and `BookingOrigin` structurally, so a
 * row from the generated client is accepted as it is.
 */
export type BookingStatusValue =
  'held' | 'confirmed_unpaid' | 'confirmed_paid' | 'checked_in' | 'completed' | 'cancelled' | 'no_show' | 'expired'
type BookingOriginValue = 'native' | 'imported' | 'imported_history'

/** The statuses that never block time (outside the XC-7 exclusion's predicate). */
export const INACTIVE_STATUSES = ['cancelled', 'expired'] as const satisfies readonly BookingStatusValue[]

/** The statuses of a booking that no longer takes place and no longer counts in its order's charge. */
export const ENDED_STATUSES = [...INACTIVE_STATUSES, 'no_show'] as const satisfies readonly BookingStatusValue[]

interface StatusRow {
  status: BookingStatusValue
  holdExpiresAt: Date | null
}

/** A `held` row past its `holdExpiresAt` is expired for every reader before the sweep writes it (Choice 43). */
export function effectiveStatus(row: StatusRow, now: Date): BookingStatusValue {
  return row.status === 'held' && row.holdExpiresAt !== null && row.holdExpiresAt <= now ? 'expired' : row.status
}

/**
 * What a booking's price asks of the ledger: its total, except imported history, which carries no money (data migration
 * design §7.1, §7.3). Its source amount is shown and never reads as owed, or a played booking would be a debt on opening
 * day.
 */
export function payableMinorOf(row: { origin: BookingOriginValue }, totalMinor: number): number {
  return row.origin === 'imported_history' ? 0 : totalMinor
}

/** Whether a booking no longer takes place: its money is read from the ledger, not from its total (payments design §2.2). */
export function isEnded(row: StatusRow, now: Date): boolean {
  return (ENDED_STATUSES as readonly BookingStatusValue[]).includes(effectiveStatus(row, now))
}

/**
 * Whether a booking's money is read from the ledger rather than from its total: it no longer takes place, or it is imported
 * history, which owes only what an imported debt on it says (data migration design §7.2).
 */
export function owesByLedger(row: StatusRow & { origin: BookingOriginValue }, now: Date): boolean {
  return isEnded(row, now) || row.origin === 'imported_history'
}

/**
 * Whether a row blocks its time (XC-7, design §2.1 "active"): not cancelled or expired, effectively included (a stale
 * hold is free), not imported history. The database's `booking_no_overlap` predicate, minus the stale holds it cannot
 * see (`now()` is not immutable); every insert path expires those first.
 */
export function blocksTime(row: StatusRow & { origin: BookingOriginValue }, now: Date): boolean {
  const status = effectiveStatus(row, now)
  return status !== 'cancelled' && status !== 'expired' && row.origin !== 'imported_history'
}
