import { Injectable } from '@nestjs/common'

import { CheckInMethod, Prisma } from '../../../generated/prisma'
import { CoverageCourt, coverageOptions, maxCards } from '../../benefit-cards/coverage/card-coverage'
import { BenefitOffer, BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import type { HeldPassUse } from '../../products/tenders/products-tenders.service'
import { effectiveStatus, INACTIVE_STATUSES } from '../bookings/booking-status'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { BOOKING_COVERAGE_SELECT, coverageCourtOf } from '../bookings/coverage-courts'
import { bookerName, SELF_PERSON_SELECT, shortStaffName, STAFF_NAME_SELECT } from '../desk/reception-booking.mapper'
import { STATUSES } from '../me/my-bookings.mapper'
import { CheckInModeEnum } from '../rules/booking-rules.enum'
import {
  CheckInBenefitCardsDto,
  CheckInBenefitOfferDto,
  CheckInConfirmationDto,
  CheckInReasonDto,
  CheckInSiblingDto,
  CheckInViewDto,
} from './check-in.dto'
import {
  CHECK_IN_REFUSALS,
  CheckInConfirmationKindEnum,
  CheckInMethodEnum,
  CheckInReasonKindEnum,
  CheckInUndoRefusalEnum,
  CheckInViaEnum,
} from './check-in.enum'
import { CheckInConfirmation, CheckInFindings, CheckInReason } from './check-in-reasons.port'
import { CHECK_IN_SUBJECT_SELECT } from './check-in-reasons.service'
import { CheckInModeValue, checkInState, needsCheckIn, UndoRefusal, undoState } from './check-in-rules'

/** What the view reads of a booking: one read with its order's courts, the participants and the live attendance. */
export const CHECK_IN_VIEW_SELECT = {
  ...CHECK_IN_SUBJECT_SELECT,
  ...BOOKING_WHEN_SELECT,
  version: true,
  status: true,
  holdExpiresAt: true,
  origin: true,
  bookerProfile: { select: { id: true, userAccountId: true, people: SELF_PERSON_SELECT } },
  participants: {
    where: { deletedAt: null },
    select: { person: { select: { firstName: true, lastName: true } } },
    orderBy: { id: 'asc' },
  },
  attendances: {
    where: { deletedAt: null },
    select: { checkedInAt: true, method: true, staff: { select: STAFF_NAME_SELECT } },
    orderBy: { checkedInAt: 'desc' },
    take: 1,
  },
  order: {
    select: {
      bookings: {
        where: { deletedAt: null },
        select: {
          ...BOOKING_COVERAGE_SELECT,
          version: true,
          status: true,
          holdExpiresAt: true,
          origin: true,
          resource: { select: { id: true, name: true } },
        },
        orderBy: [{ resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
      },
    },
  },
} satisfies Prisma.BookingSelect

export type CheckInViewRow = Prisma.BookingGetPayload<{ select: typeof CHECK_IN_VIEW_SELECT }>
type CheckInViewCourt = CheckInViewRow['order']['bookings'][number]

/** What the view shows of the cards, read over the booking and its siblings; null when no longer active. */
export interface CheckInViewCards {
  uses: ReadonlyMap<string, BenefitUse>
  offers: readonly BenefitOffer[]
  /** `SETTLEMENT.settledByBooking`; every shown id is a key. */
  settled: ReadonlyMap<string, number>
}

export interface CheckInViewExtra {
  findings: CheckInFindings
  /** What a pass drew for it, if anything: nothing to re-verify (passes design §4.3). */
  passUse: HeldPassUse | null
  cards: CheckInViewCards | null
  mode: CheckInModeValue
  via: CheckInViaEnum
  timezone: string
  now: Date
}

export const CHECK_IN_MODES: Record<CheckInModeValue, CheckInModeEnum> = {
  when_needed: CheckInModeEnum.WHEN_NEEDED,
  off: CheckInModeEnum.OFF,
  everyone: CheckInModeEnum.EVERYONE,
}
const UNDO_REFUSALS: Record<UndoRefusal, CheckInUndoRefusalEnum> = {
  not_checked_in: CheckInUndoRefusalEnum.NOT_CHECKED_IN,
  day_over: CheckInUndoRefusalEnum.DAY_OVER,
}
const REASON_KINDS: Record<CheckInReason['kind'], CheckInReasonKindEnum> = {
  unpaid: CheckInReasonKindEnum.UNPAID,
  debt: CheckInReasonKindEnum.DEBT,
  document_expired: CheckInReasonKindEnum.DOCUMENT_EXPIRED,
  document_unverified: CheckInReasonKindEnum.DOCUMENT_UNVERIFIED,
  verify_benefit: CheckInReasonKindEnum.VERIFY_BENEFIT,
}
const CONFIRMATION_KINDS: Record<CheckInConfirmation['kind'], CheckInConfirmationKindEnum> = {
  document_valid: CheckInConfirmationKindEnum.DOCUMENT_VALID,
}
const METHODS: Record<CheckInMethod, CheckInMethodEnum> = {
  desk_scan: CheckInMethodEnum.DESK_SCAN,
  desk_manual: CheckInMethodEnum.DESK_MANUAL,
  self_service: CheckInMethodEnum.SELF_SERVICE,
  imported: CheckInMethodEnum.IMPORTED,
}

/**
 * The check-in view (check-in design §4.2). Siblings are the order's other courts at the same start that still take
 * place (P6: a court at another time is checked in on its own, with its own QR); no database here.
 */
@Injectable()
export class CheckInViewMapper {
  constructor(private readonly bookings: BookingsMapper) {}

  toDto(row: CheckInViewRow, extra: CheckInViewExtra): CheckInViewDto {
    const { findings, mode, via, timezone, now } = extra
    const when = this.bookings.mapBookingWhen(row, timezone)
    const state = checkInState(row, mode, now)
    const undo = undoState(row, timezone, now)
    const [attendance] = row.attendances
    return {
      bookingId: row.id,
      version: row.version,
      status: STATUSES[effectiveStatus(row, now)],
      passUse: extra.passUse,
      via,
      mode: CHECK_IN_MODES[mode],
      customer: {
        id: row.bookerProfile.id,
        name: bookerName(row),
        hasAccount: row.bookerProfile.userAccountId !== null,
      },
      booking: {
        activityName: when.activity.name,
        resourceName: when.resource.name,
        date: when.date,
        startMinute: when.startMinute,
        endMinute: when.endMinute,
        minutes: when.minutes,
        startsAt: when.startsAt,
        endsAt: when.endsAt,
      },
      participants: row.participants.map(({ person }) => ({ firstName: person.firstName, lastName: person.lastName })),
      needsCheckIn: state.reason !== 'not_active' && needsCheckIn(mode, findings.reasons),
      state: {
        allowed: state.allowed,
        reason: state.reason && CHECK_IN_REFUSALS[state.reason],
        opensAt: state.opensAt,
      },
      reasons: findings.reasons.map(mapReasonToDto),
      confirmations: findings.confirmations.map(mapConfirmationToDto),
      checkedIn: attendance
        ? { at: attendance.checkedInAt, method: METHODS[attendance.method], byName: shortStaffName(attendance.staff) }
        : null,
      undo: { allowed: undo.allowed, reason: undo.reason && UNDO_REFUSALS[undo.reason] },
      siblings: this.siblingsOf(row, mode, now),
      benefitCards: this.benefitCardsOf(row, extra),
      serverNow: now,
    }
  }

  private siblingsOf(row: CheckInViewRow, mode: CheckInModeValue, now: Date): CheckInSiblingDto[] {
    return siblingCourtsOf(row, now).flatMap((sibling) => {
      const status = effectiveStatus(sibling, now)
      return [
        {
          bookingId: sibling.id,
          version: sibling.version,
          resourceName: sibling.resource.name,
          status: STATUSES[status],
          allowed: checkInState(sibling, mode, now).allowed,
        },
      ]
    })
  }

  /**
   * The booking and its siblings that have a use or can add one (benefit-cards design §2.5), each with its options: a use
   * at its own snapshot, whatever its scheme offers now (XC-26), so a move is priced in and a cleared coverage is not felt.
   * Adding needs a court open for check-in, something outstanding and nothing settled.
   */
  private benefitCardsOf(row: CheckInViewRow, extra: CheckInViewExtra): CheckInBenefitCardsDto[] {
    const { cards, mode, now } = extra
    if (cards === null) return []
    const shown = new Set(siblingCourtsOf(row, now).map((sibling) => sibling.id))
    return row.order.bookings.flatMap((court): CheckInBenefitCardsDto[] => {
      if (court.id !== row.id && !shown.has(court.id)) return []
      const use = cards.uses.get(court.id) ?? null
      const settled = cards.settled.get(court.id) ?? 0
      const coverage = coverageCourtOf(court, Math.max(0, settled - (use?.coveredMinor ?? 0)))
      const outstandingMinor = Math.max(0, coverage.totalMinor - settled)
      if (use !== null)
        return [
          {
            ...courtCardsOf(court, outstandingMinor),
            provider: { id: use.providerId, name: use.providerName },
            cardsDeclared: use.cardsDeclared,
            cardsUsed: use.cardsUsed,
            offers: [offerOf(coverage, use.providerId, use.providerName, use.minutesPerCard)],
          },
        ]
      const canAdd = settled === 0 && outstandingMinor > 0 && checkInState(court, mode, now).allowed
      if (!canAdd || cards.offers.length === 0) return []
      return [
        {
          ...courtCardsOf(court, outstandingMinor),
          provider: null,
          cardsDeclared: 0,
          cardsUsed: null,
          offers: cards.offers.map((offer) =>
            offerOf(coverage, offer.providerId, offer.providerName, offer.minutesPerCard),
          ),
        },
      ]
    })
  }
}

/** The order's other courts at the same start that still take place (P6). */
const siblingCourtsOf = (row: CheckInViewRow, now: Date): CheckInViewCourt[] =>
  row.order.bookings.filter(
    (sibling) =>
      sibling.id !== row.id &&
      !(INACTIVE_STATUSES as readonly string[]).includes(effectiveStatus(sibling, now)) &&
      sibling.startsAt.getTime() === row.startsAt.getTime(),
  )

const courtCardsOf = (court: CheckInViewCourt, outstandingMinor: number) => ({
  bookingId: court.id,
  resourceName: court.resource.name,
  outstandingMinor,
})

const offerOf = (
  court: CoverageCourt,
  providerId: string,
  providerName: string,
  minutesPerCard: number,
): CheckInBenefitOfferDto => ({
  providerId,
  providerName,
  minutesPerCard,
  maxCards: maxCards(court.minutes, minutesPerCard),
  options: coverageOptions(court, minutesPerCard).map(({ cards, coveredMinutes, coveredMinor, remainderMinor }) => ({
    cards,
    coveredMinutes,
    coveredMinor,
    remainderMinor,
  })),
})

const mapReasonToDto = (reason: CheckInReason): CheckInReasonDto => ({
  kind: REASON_KINDS[reason.kind],
  amountMinor: reason.amountMinor,
  payLater: reason.payLater,
  groupId: reason.groupId,
  groupName: reason.groupName,
  date: reason.date,
  membershipId: reason.membershipId,
  providerName: reason.providerName,
  cards: reason.cards,
})

const mapConfirmationToDto = (confirmation: CheckInConfirmation): CheckInConfirmationDto => ({
  kind: CONFIRMATION_KINDS[confirmation.kind],
  groupId: confirmation.groupId,
  groupName: confirmation.groupName,
  validUntil: confirmation.validUntil,
})
