import { Injectable } from '@nestjs/common'

import { GroupJoinRule, Prisma } from '../../../generated/prisma'
import { BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import { localPartsOf, toLocalDate } from '../../catalogue/availability/local-time'
import type { HeldPassUse } from '../../products/tenders/products-tenders.service'
import { BenefitUseMapper } from '../bookings/benefit-use.mapper'
import { effectiveStatus, payableMinorOf } from '../bookings/booking-status'
import { coverageCourtOf } from '../bookings/coverage-courts'
import { CheckInModeValue, checkInState } from '../check-in/check-in-rules'
import { paymentOf, STATUSES } from '../me/my-bookings.mapper'
import { BookingHoverDto, HoverGroupDto } from './booking-hover.dto'
import { HoverJoinRuleEnum, HoverStandingEnum } from './reception-booking.enum'
import {
  bookerName,
  bookingTotalOf,
  SELF_PERSON_SELECT,
  shortStaffName,
  STAFF_NAME_SELECT,
} from './reception-booking.mapper'

/** The hover card shows at most this many groups (design §4.2). */
const HOVER_GROUPS_MAX = 3
const DAY_MINUTES = 24 * 60

/** What the hover card reads of a booking: its place and time by name, its status, its lines and the booker. */
export const HOVER_BOOKING_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  holdExpiresAt: true,
  origin: true,
  payLater: true,
  bookerProfileId: true,
  activity: { select: { name: true } },
  resource: { select: { id: true, name: true } },
  orderLines: { select: { kind: true, revision: true, amountMinor: true } },
  bookerProfile: {
    select: { id: true, phoneE164: true, userAccountId: true, blockedAt: true, people: SELF_PERSON_SELECT },
  },
} satisfies Prisma.BookingSelect

export type HoverBookingRow = Prisma.BookingGetPayload<{ select: typeof HOVER_BOOKING_SELECT }>

export const HOVER_MEMBERSHIP_SELECT = {
  groupId: true,
  validUntil: true,
  group: { select: { name: true, joinRule: true } },
} satisfies Prisma.CustomerGroupMembershipSelect

type HoverMembershipModel = Prisma.CustomerGroupMembershipGetPayload<{ select: typeof HOVER_MEMBERSHIP_SELECT }>

export const HOVER_NOTE_SELECT = {
  text: true,
  createdAt: true,
  authorStaff: { select: STAFF_NAME_SELECT },
} satisfies Prisma.CustomerNoteSelect

type HoverNoteModel = Prisma.CustomerNoteGetPayload<{ select: typeof HOVER_NOTE_SELECT }>

export interface BookingHoverExtra {
  /** What a pass drew for it, if anything. */
  passUse: HeldPassUse | null
  /** Valid on the booking's date, in the groups' sort order (a group may appear more than once). */
  memberships: readonly HoverMembershipModel[]
  /** The newest live notes. */
  notes: readonly HoverNoteModel[]
  noteCount: number
  /** `SETTLEMENT.settledByBooking` of the booking. */
  settledMinor: number
  /** `SETTLEMENT.outstandingByBooking` of an ended booking; null while it is active (payments design §7.3). */
  endedOutstandingMinor: number | null
  /** The booking's benefit card use, if any. */
  use: BenefitUse | null
  /** `SETTLEMENT.owedPastDue` of the booker. */
  owedMinor: number
  /** BKG-7 limited online now (`CustomerBookingsReader.limitOf`). */
  limited: boolean
  /** The centre's current mode; the card previews it, never refuses (check-in design §5.2). */
  checkInMode: CheckInModeValue
  timezone: string
  now: Date
}

const JOIN_RULES: Record<GroupJoinRule, HoverJoinRuleEnum> = {
  automatic: HoverJoinRuleEnum.AUTOMATIC,
  manual: HoverJoinRuleEnum.MANUAL,
  desk_verified: HoverJoinRuleEnum.DESK_VERIFIED,
  membership: HoverJoinRuleEnum.MEMBERSHIP,
}

@Injectable()
export class BookingHoverMapper {
  constructor(private readonly benefitUses: BenefitUseMapper) {}

  mapBookingHoverToDto(row: HoverBookingRow, extra: BookingHoverExtra): BookingHoverDto {
    const totalMinor = bookingTotalOf(row.orderLines)
    const { state, settledMinor, outstandingMinor } = paymentOf(
      payableMinorOf(row, totalMinor),
      extra.settledMinor,
      row.payLater,
      extra.endedOutstandingMinor,
    )
    const start = localPartsOf(row.startsAt, extra.timezone)
    const end = localPartsOf(row.endsAt, extra.timezone)
    const profile = row.bookerProfile
    // The settlement holds a confirmed use's own amount too: only the rest was paid (benefit-cards design §5.2).
    const paidBeyondCards = Math.max(0, extra.settledMinor - (extra.use?.coveredMinor ?? 0))
    return {
      bookingId: row.id,
      customer: {
        id: profile.id,
        name: bookerName(row),
        phoneE164: profile.phoneE164,
        hasAccount: profile.userAccountId !== null,
      },
      groups: this.mapGroups(extra.memberships),
      booking: {
        date: start.date,
        startMinute: start.minute,
        endMinute: end.date === start.date ? end.minute : end.minute + DAY_MINUTES,
        resourceName: row.resource.name,
        activityName: row.activity.name,
      },
      status: STATUSES[effectiveStatus(row, extra.now)],
      passUse: extra.passUse,
      holdExpiresAt: row.holdExpiresAt,
      payment: {
        state,
        totalMinor,
        settledMinor,
        paidMinor: Math.min(paidBeyondCards, totalMinor),
        outstandingMinor,
        payLater: row.payLater,
      },
      benefit:
        extra.use === null
          ? null
          : this.benefitUses.toSummary(extra.use, { court: coverageCourtOf(row, paidBeyondCards) }),
      debtMinor: extra.owedMinor,
      standing:
        profile.blockedAt !== null ? HoverStandingEnum.BLOCKED : extra.limited ? HoverStandingEnum.LIMITED : null,
      notes: extra.notes.map((note) => ({
        text: note.text,
        authorName: shortStaffName(note.authorStaff),
        createdAt: note.createdAt,
      })),
      noteCount: extra.noteCount,
      checkIn: { allowed: checkInState(row, extra.checkInMode, extra.now).allowed },
    }
  }

  /** One entry per group, in the given order, with the latest end of its memberships (open-ended wins). */
  private mapGroups(memberships: readonly HoverMembershipModel[]): HoverGroupDto[] {
    const groups = new Map<string, HoverGroupDto>()
    for (const membership of memberships) {
      const validUntil = membership.validUntil === null ? null : toLocalDate(membership.validUntil)
      const seen = groups.get(membership.groupId)
      if (seen === undefined)
        groups.set(membership.groupId, {
          name: membership.group.name,
          joinRule: JOIN_RULES[membership.group.joinRule],
          validUntil,
        })
      else if (seen.validUntil !== null && (validUntil === null || validUntil > seen.validUntil))
        seen.validUntil = validUntil
    }
    return [...groups.values()].slice(0, HOVER_GROUPS_MAX)
  }
}
