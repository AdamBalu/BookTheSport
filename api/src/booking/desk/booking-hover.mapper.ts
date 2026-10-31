import { Injectable } from '@nestjs/common'

import { GroupJoinRule, Prisma } from '../../../generated/prisma'
import { localPartsOf, toLocalDate } from '../../catalogue/availability/local-time'
import { effectiveStatus } from '../bookings/booking-status'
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
  resource: { select: { name: true } },
  orderLines: { select: { kind: true, amountMinor: true } },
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
  /** Valid on the booking's date, in the groups' sort order (a group may appear more than once). */
  memberships: readonly HoverMembershipModel[]
  /** The newest live notes. */
  notes: readonly HoverNoteModel[]
  noteCount: number
  /** `SETTLEMENT.settledByBooking` of the booking. */
  settledMinor: number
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
}

@Injectable()
export class BookingHoverMapper {
  mapBookingHoverToDto(row: HoverBookingRow, extra: BookingHoverExtra): BookingHoverDto {
    const totalMinor = bookingTotalOf(row.orderLines)
    const { state, settledMinor, outstandingMinor } = paymentOf(totalMinor, extra.settledMinor, row.payLater)
    const start = localPartsOf(row.startsAt, extra.timezone)
    const end = localPartsOf(row.endsAt, extra.timezone)
    const profile = row.bookerProfile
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
      holdExpiresAt: row.holdExpiresAt,
      payment: { state, totalMinor, settledMinor, outstandingMinor, payLater: row.payLater },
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
