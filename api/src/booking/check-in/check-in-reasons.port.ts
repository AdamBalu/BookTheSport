import { LocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'

/**
 * Check-in design §7.1: what needs the desk comes from reason sources, one ordered array behind this token. v1 lists the
 * benefit, the payment and the document source; benefit-cards' is imported by its class file only (ADR-0038 pattern).
 */
export const CHECK_IN_REASON_SOURCES = Symbol('CHECK_IN_REASON_SOURCES')

/** What a reader of the evaluation knows of a booking. */
export interface CheckInBooking {
  bookingId: string
  orderId: string
  bookerProfileId: string
  activityId: string
  date: LocalDate
  startsAt: Date
  endsAt: Date
  /** The payment source echoes it on `unpaid` (`CheckInReasonDto.payLater`), without another read. */
  payLater: boolean
}

/** The booking facts every source needs, batched over the bookings evaluated. */
export interface CheckInSubject extends CheckInBooking {
  /** `SETTLEMENT.settledByBooking`, read once for all sources (payments plan P8). */
  settledMinor: number
}

/** A reason the booking needs the desk (§2.2). Flat, as `CheckInReasonDto` is; a kind fills only its own fields. */
export interface CheckInReason {
  kind: 'unpaid' | 'debt' | 'document_expired' | 'document_unverified' | 'verify_benefit'
  amountMinor: number | null
  payLater: boolean | null
  groupId: string | null
  groupName: string | null
  date: LocalDate | null
  /** A document reason: the membership the desk can revoke; null when it is managed elsewhere. */
  membershipId: number | null
  /** `verify_benefit`: the scheme to verify (raw text, XC-19). */
  providerName: string | null
  /** `verify_benefit`: the declared cards. */
  cards: number | null
}

/** Shown on the result, needs nothing (STU-1 "no card needed"). */
export interface CheckInConfirmation {
  kind: 'document_valid'
  groupId: string
  groupName: string
  validUntil: LocalDate | null
}

export interface CheckInFindings {
  reasons: CheckInReason[]
  confirmations: CheckInConfirmation[]
}

export interface CheckInReasonSource {
  /** Stable name: 'payment', 'document', 'benefit'. */
  readonly name: string
  /** Reasons and confirmations per booking id, batched over the subjects. */
  evaluate(tx: TenantTx, subjects: readonly CheckInSubject[], now: Date): Promise<Map<string, CheckInFindings>>
}
