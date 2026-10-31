import { Injectable } from '@nestjs/common'

import { CheckInMethod, Prisma } from '../../../generated/prisma'
import { effectiveStatus, INACTIVE_STATUSES } from '../bookings/booking-status'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { bookerName, SELF_PERSON_SELECT, shortStaffName, STAFF_NAME_SELECT } from '../desk/reception-booking.mapper'
import { STATUSES } from '../me/my-bookings.mapper'
import { CheckInModeEnum } from '../rules/booking-rules.enum'
import { CheckInConfirmationDto, CheckInReasonDto, CheckInSiblingDto, CheckInViewDto } from './check-in.dto'
import {
  CheckInConfirmationKindEnum,
  CheckInMethodEnum,
  CheckInReasonKindEnum,
  CheckInRefusalEnum,
  CheckInUndoRefusalEnum,
  CheckInViaEnum,
} from './check-in.enum'
import { CheckInConfirmation, CheckInFindings, CheckInReason } from './check-in-reasons.port'
import { CHECK_IN_SUBJECT_SELECT } from './check-in-reasons.service'
import { CheckInModeValue, CheckInRefusal, checkInState, needsCheckIn, UndoRefusal, undoState } from './check-in-rules'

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
          id: true,
          version: true,
          status: true,
          holdExpiresAt: true,
          origin: true,
          startsAt: true,
          resource: { select: { name: true } },
        },
        orderBy: [{ resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
      },
    },
  },
} satisfies Prisma.BookingSelect

export type CheckInViewRow = Prisma.BookingGetPayload<{ select: typeof CHECK_IN_VIEW_SELECT }>

export interface CheckInViewExtra {
  findings: CheckInFindings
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
const REFUSALS: Record<CheckInRefusal, CheckInRefusalEnum> = {
  off: CheckInRefusalEnum.OFF,
  too_early: CheckInRefusalEnum.TOO_EARLY,
  already_checked_in: CheckInRefusalEnum.ALREADY_CHECKED_IN,
  completed: CheckInRefusalEnum.COMPLETED,
  not_active: CheckInRefusalEnum.NOT_ACTIVE,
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
      state: { allowed: state.allowed, reason: state.reason && REFUSALS[state.reason], opensAt: state.opensAt },
      reasons: findings.reasons.map(mapReasonToDto),
      confirmations: findings.confirmations.map(mapConfirmationToDto),
      checkedIn: attendance
        ? { at: attendance.checkedInAt, method: METHODS[attendance.method], byName: shortStaffName(attendance.staff) }
        : null,
      undo: { allowed: undo.allowed, reason: undo.reason && UNDO_REFUSALS[undo.reason] },
      siblings: this.siblingsOf(row, mode, now),
      serverNow: now,
    }
  }

  private siblingsOf(row: CheckInViewRow, mode: CheckInModeValue, now: Date): CheckInSiblingDto[] {
    return row.order.bookings.flatMap((sibling) => {
      const status = effectiveStatus(sibling, now)
      const inactive = (INACTIVE_STATUSES as readonly string[]).includes(status)
      if (sibling.id === row.id || inactive || sibling.startsAt.getTime() !== row.startsAt.getTime()) return []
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
}

const mapReasonToDto = (reason: CheckInReason): CheckInReasonDto => ({
  kind: REASON_KINDS[reason.kind],
  amountMinor: reason.amountMinor,
  payLater: reason.payLater,
  groupId: reason.groupId,
  groupName: reason.groupName,
  date: reason.date,
})

const mapConfirmationToDto = (confirmation: CheckInConfirmation): CheckInConfirmationDto => ({
  kind: CONFIRMATION_KINDS[confirmation.kind],
  groupId: confirmation.groupId,
  groupName: confirmation.groupName,
  validUntil: confirmation.validUntil,
})
