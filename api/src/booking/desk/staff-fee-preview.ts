/**
 * What a no-show or a staff cancellation would cost now (reception-calendar design §2.5, §8.5). Pure (depcruise
 * `reception-calendar-pure`): the panel's previews and the actions (T6) call the same functions, so the shown fee is
 * the charged fee. The fee comes from the booking's own policy version (`cancellation-fee.ts`), the settled amount
 * from `SETTLEMENT`, the flags from `attention.ts` and the permissions from the viewer's membership.
 */
import type { BookingStatusValue } from '../bookings/booking-status'
import { cancellationFeeAt, feeOf, PolicyTier } from '../cancellation/cancellation-fee'
import { endedTenders } from '../cancellation/ended-tenders'

type FeeKindValue = 'percent' | 'fixed'

/** Why a no-show cannot be marked (`NO_SHOW_NOT_ALLOWED [reason]`). */
type NoShowBlock = 'not_started' | 'not_active'
/** Why staff cannot cancel (`CANCELLATION_NOT_ALLOWED [reason]`). */
type StaffCancelBlock = 'started' | 'not_active'
/** Why a staff cancellation is free of fee and strike (RES-7, §2.6): the customer is not at fault. */
export type FreeReason = 'closure' | 'outside_hours'

/** The booking as both previews read it; `status` is effective, `baseMinor` Σ its price and reversal lines. */
export interface FeeBooking {
  status: BookingStatusValue
  origin: 'native' | 'imported' | 'imported_history'
  startsAt: Date
  endsAt: Date
  baseMinor: number
  tiers: readonly PolicyTier[]
  /** `SETTLEMENT.settledByBooking` of the booking. */
  settledMinor: number
  /** What the pass settled of that, its uses, and whether the pass can still take them back (passes design §5). */
  passMinor: number
  passUses: number
  passDead: boolean
}

/** The booker's BKG-7 state: the centre's rule (`count` 0 = off) and the strikes counted now (`strikes.ts`). */
export interface StrikeState {
  limitCount: number
  strikes: number
}

/** Who looks: the centre admin may waive a fee; the centre admin or a `canRefund` member may refund. */
export interface FeeViewer {
  centreAdmin: boolean
  mayRefund: boolean
}

interface StrikePreview {
  ruleOn: boolean
  adds: boolean
  strikesAfter: number
  limitCount: number
  reachesLimit: boolean
}

export interface NoShowPreview {
  allowed: boolean
  reason: NoShowBlock | null
  feeKind: FeeKindValue
  feeValue: number
  feeMinor: number
  debtMinor: number
  refundMinor: number
  passUsesReturned: number
  passUsesKept: number
  refundAllowed: boolean
  strike: StrikePreview
}

export interface StaffCancelPreview {
  allowed: boolean
  reason: StaffCancelBlock | null
  feeMinor: number
  tierBeforeStartMinutes: number | null
  free: FreeReason | null
  waivable: boolean
  debtMinor: number
  refundMinor: number
  /** What goes back if the admin waives the fee, the uses' covered amount aside. */
  refundIfWaivedMinor: number
  /** The uses that come back if the admin waives the fee: none onto a voided or expired pass. */
  passUsesReturnedIfWaived: number
  passUsesReturned: number
  passUsesKept: number
  refundAllowed: boolean
  strike: StrikePreview
}

/** "1. přestupek z 2" (G-R21): the strikes after this action and whether they reach the centre's limit. */
function strikeOf(state: StrikeState, adds: boolean): StrikePreview {
  const ruleOn = state.limitCount > 0
  const strikesAfter = state.strikes + (adds ? 1 : 0)
  return {
    ruleOn,
    adds,
    strikesAfter,
    limitCount: state.limitCount,
    reachesLimit: adds && ruleOn && strikesAfter >= state.limitCount,
  }
}

/** The fee against what was settled: what goes back is `endedTenders`' walk, the unsettled part of the fee is owed. */
const moneyOf = (feeMinor: number, booking: FeeBooking) => {
  const { walkRefundMinor, passUsesReturned, passUsesKept } = endedTenders({ ...booking, feeMinor })
  return {
    feeMinor,
    debtMinor: feeMinor - Math.min(feeMinor, booking.settledMinor),
    refundMinor: walkRefundMinor,
    passUsesReturned,
    passUsesKept,
  }
}

const NOTHING = { feeMinor: 0, debtMinor: 0, refundMinor: 0, passUsesReturned: 0, passUsesKept: 0 }

/** Only a confirmed booking of this system is ended by staff; imported history is read-only. */
const confirmed = (booking: FeeBooking): boolean =>
  booking.origin !== 'imported_history' &&
  (booking.status === 'confirmed_unpaid' || booking.status === 'confirmed_paid')

/**
 * The no-show (§2.5): a confirmed booking once it has started, without an upper bound, or one the sweep completed, which
 * was only presumed attended (check-in design §2.5); a `checked_in` one is undone first. The fee is the no-show tier
 * (none: free) on the booking's total; it always counts as a strike, even at 0 % (BKG-9). A refused no-show previews
 * nothing but the policy's tier.
 */
export function noShowPreview(booking: FeeBooking, strikes: StrikeState, viewer: FeeViewer, now: Date): NoShowPreview {
  const tier = booking.tiers.find((t) => t.noShow)
  const feeKind = tier?.feeKind ?? 'percent'
  const feeValue = tier?.feeValue ?? 0
  const markable = confirmed(booking) || (booking.status === 'completed' && booking.origin !== 'imported_history')
  const reason: NoShowBlock | null = !markable ? 'not_active' : booking.startsAt > now ? 'not_started' : null
  const allowed = reason === null
  const money = allowed ? moneyOf(feeOf({ feeKind, feeValue }, booking.baseMinor), booking) : NOTHING
  return {
    allowed,
    reason,
    feeKind,
    feeValue,
    ...money,
    refundAllowed: viewer.mayRefund,
    strike: strikeOf(strikes, allowed),
  }
}

/**
 * The staff cancellation (§2.5): a confirmed booking before its start, at the tier fee of `now`; a booking flagged
 * `free` (under a closure or outside shortened hours) also after its start until its end, free of fee and strike. A fee
 * above 0 is a strike; only the centre admin may waive it. A refused cancellation previews nothing.
 */
export function staffCancelPreview(
  booking: FeeBooking,
  free: FreeReason | null,
  strikes: StrikeState,
  viewer: FeeViewer,
  now: Date,
): StaffCancelPreview {
  const until = free === null ? booking.startsAt : booking.endsAt
  const reason: StaffCancelBlock | null = !confirmed(booking) ? 'not_active' : until > now ? null : 'started'
  const allowed = reason === null
  const fee =
    allowed && free === null
      ? cancellationFeeAt({ startsAt: booking.startsAt, baseMinor: booking.baseMinor }, booking.tiers, now)
      : null
  const money = allowed ? moneyOf(fee?.feeMinor ?? 0, booking) : NOTHING
  const waived = allowed ? moneyOf(0, booking) : NOTHING
  return {
    allowed,
    reason,
    ...money,
    refundIfWaivedMinor: waived.refundMinor,
    passUsesReturnedIfWaived: waived.passUsesReturned,
    tierBeforeStartMinutes: fee?.tierBeforeStartMinutes ?? null,
    free: allowed ? free : null,
    waivable: viewer.centreAdmin && money.feeMinor > 0,
    refundAllowed: viewer.mayRefund,
    strike: strikeOf(strikes, money.feeMinor > 0),
  }
}
