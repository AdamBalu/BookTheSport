import { Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingSource,
  CheckInMethod,
  ClosureReasonKind,
  OrderLineKind,
  PaymentStatus,
  PersonRelation,
  Prisma,
  RefundTarget,
} from '../../../generated/prisma'
import { BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { billingDocumentToDto } from '../../common/dto/billing-document.dto'
import type { HeldPassUse } from '../../products/tenders/products-tenders.service'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { RefundSplit } from '../../sales/settlement/settlement.port'
import { BenefitUseMapper } from '../bookings/benefit-use.mapper'
import { effectiveStatus, payableMinorOf } from '../bookings/booking-status'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { coverageCourtOf } from '../bookings/coverage-courts'
import { Attention } from '../calendar/attention'
import {
  CalendarAttentionEnum,
  CalendarBookingOriginEnum,
  CalendarBookingSourceEnum,
  CalendarClosureReasonEnum,
} from '../calendar/calendar.enum'
import { CHECK_IN_REFUSALS, CheckInMethodEnum } from '../check-in/check-in.enum'
import { CheckInModeValue, checkInState, undoState } from '../check-in/check-in-rules'
import { MyBookingsMapper, ORDER_SIBLINGS_SELECT, paymentOf, siblingsOf, STATUSES } from '../me/my-bookings.mapper'
import { FeeKindEnum, RefundTargetEnum } from '../rules/booking-rules.enum'
import { shortStaffName, STAFF_NAME_SELECT } from '../staff-name'
import { MoveBlock } from './desk-rules'
import {
  BookingHistoryBenefitDto,
  BookingHistoryDetailsDto,
  BookingHistoryDto,
  NoShowPreviewDto,
  ReceptionBookingDto,
  ReceptionBookingPaymentDto,
  StaffCancelPreviewDto,
} from './reception-booking.dto'
import {
  BookingActorKindEnum,
  BookingEventKindEnum,
  BookingMoveBlockEnum,
  NoShowBlockEnum,
  StaffCancelBlockEnum,
  StaffCancelFreeEnum,
} from './reception-booking.enum'
import { NoShowPreview, StaffCancelPreview } from './staff-fee-preview'

export { shortStaffName, STAFF_NAME_SELECT }

/** The booker's self person (one per profile), as every reception read names the booker. */
export const SELF_PERSON_SELECT = {
  where: { relation: PersonRelation.self },
  select: { firstName: true, lastName: true },
  take: 1,
} satisfies Prisma.CustomerProfile$peopleArgs

/** What the panel reads of a booking: its place, status and version, the booker, the creator, lines, policy, events. */
export const RECEPTION_BOOKING_SELECT = {
  ...BOOKING_WHEN_SELECT,
  version: true,
  status: true,
  source: true,
  origin: true,
  holdExpiresAt: true,
  payLater: true,
  orderId: true,
  order: ORDER_SIBLINGS_SELECT,
  bookerProfileId: true,
  pricingTrace: true,
  orderLines: {
    select: {
      kind: true,
      revision: true,
      label: true,
      addOnId: true,
      quantity: true,
      unitPriceMinor: true,
      amountMinor: true,
      vatRateBp: true,
    },
    orderBy: { id: 'asc' },
  },
  bookerProfile: {
    select: { id: true, phoneE164: true, userAccountId: true, people: SELF_PERSON_SELECT },
  },
  createdByStaff: { select: STAFF_NAME_SELECT },
  cancellationPolicy: {
    select: {
      refundTarget: true,
      tiers: {
        select: { beforeStart: true, beforeStartUnit: true, feeKind: true, feeValue: true, noShow: true },
        where: { deletedAt: null },
        orderBy: { id: 'asc' },
      },
    },
  },
  // What came in for this booking, on whatever day: an attempt that took no money has no row.
  paymentParts: {
    where: { payment: { status: PaymentStatus.paid } },
    select: {
      amountMinor: true,
      payment: {
        select: { id: true, tender: true, paidAt: true, documents: { orderBy: { issuedAt: 'asc' } } },
      },
    },
    orderBy: { id: 'asc' },
  },
  // Newest first: the panel lists the history with the oldest entry last (design §4.2).
  events: {
    select: {
      kind: true,
      fromStatus: true,
      toStatus: true,
      actorKind: true,
      actorAccountId: true,
      details: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.BookingSelect

export type ReceptionBookingRow = Prisma.BookingGetPayload<{ select: typeof RECEPTION_BOOKING_SELECT }>

/** One row per payment, with its share on this booking: one payment may pay several parts here, and other bookings. */
const paymentsOf = ({ paymentParts }: Pick<ReceptionBookingRow, 'paymentParts'>): ReceptionBookingPaymentDto[] => {
  const rows = new Map<string, ReceptionBookingPaymentDto>()
  for (const { amountMinor, payment } of paymentParts) {
    const row = rows.get(payment.id)
    if (row) row.amountMinor += amountMinor
    else
      rows.set(payment.id, {
        id: payment.id,
        tender: payment.tender,
        amountMinor,
        paidAt: payment.paidAt,
        documents: payment.documents.map(billingDocumentToDto),
      })
  }
  return [...rows.values()]
}

/** The panel's previews (`staff-fee-preview.ts`, `desk-rules.ts`) at the extra's `now`. */
export interface ReceptionPreviews {
  move: MoveBlock | null
  noShow: NoShowPreview
  cancel: StaffCancelPreview
  /** What each refund is made of, read from the settlement (payments design §4). */
  refunds: { noShow: RefundSplit; cancel: RefundSplit; cancelIfWaived: RefundSplit; creditAllowed: boolean }
}

export interface ReceptionBookingExtra {
  timezone: string
  /** `SETTLEMENT.settledByBooking` of the booking. */
  settledMinor: number
  /** Σ `ImportedPayment` of its order; null with none. */
  paidInSourceMinor: number | null
  /** `SETTLEMENT.outstandingByBooking` of an ended booking; null while it is active (payments design §7.3). */
  endedOutstandingMinor: number | null
  /** The booking's benefit card use, if any. */
  use: BenefitUse | null
  /** What a pass drew for it, if anything. */
  passUse: HeldPassUse | null
  /** `SETTLEMENT.owedPastDue` of the booker. */
  owedMinor: number
  /** `SETTLEMENT.otherDebtMany`: `owedMinor` without this booking's own rows. */
  otherDebtMinor: number
  /** `SETTLEMENT.creditBalance` of the booker. */
  creditMinor: number
  /** `attention.ts` on the court's day (design §2.2). */
  attention: Attention | null
  closure: { closureId: string; reasonKind: ClosureReasonKind; reason: string } | null
  outsideHours: boolean
  previews: ReceptionPreviews
  /** The centre's current mode; the panel previews `off` instead of refusing (check-in design §5.2). */
  checkInMode: CheckInModeValue
  /** Short names per UserAccount id of the staff in the history (null until activated). */
  staffNames: ReadonlyMap<string, string | null>
  /** Court names per id of the courts a move came from. */
  resourceNames: ReadonlyMap<string, string>
  /** Scheme names per id of the providers in the history. */
  providerNames: ReadonlyMap<string, string>
  now: Date
}

const ATTENTIONS: Record<Attention, CalendarAttentionEnum> = {
  no_show: CalendarAttentionEnum.NO_SHOW,
  closure: CalendarAttentionEnum.CLOSURE,
  outside_hours: CalendarAttentionEnum.OUTSIDE_HOURS,
  verify_benefit: CalendarAttentionEnum.VERIFY_BENEFIT,
  unpaid: CalendarAttentionEnum.UNPAID,
}
const SOURCES: Record<BookingSource, CalendarBookingSourceEnum> = {
  online: CalendarBookingSourceEnum.ONLINE,
  desk: CalendarBookingSourceEnum.DESK,
}
const ORIGINS: Record<BookingOrigin, CalendarBookingOriginEnum> = {
  native: CalendarBookingOriginEnum.NATIVE,
  imported: CalendarBookingOriginEnum.IMPORTED,
  imported_history: CalendarBookingOriginEnum.IMPORTED_HISTORY,
}
const CLOSURE_REASONS: Record<ClosureReasonKind, CalendarClosureReasonEnum> = {
  repair: CalendarClosureReasonEnum.REPAIR,
  tournament: CalendarClosureReasonEnum.TOURNAMENT,
  other: CalendarClosureReasonEnum.OTHER,
}
const MOVE_BLOCKS: Record<MoveBlock, BookingMoveBlockEnum> = {
  held: BookingMoveBlockEnum.HELD,
  ended: BookingMoveBlockEnum.ENDED,
  not_active: BookingMoveBlockEnum.NOT_ACTIVE,
}
const NO_SHOW_BLOCKS: Record<NonNullable<NoShowPreview['reason']>, NoShowBlockEnum> = {
  not_started: NoShowBlockEnum.NOT_STARTED,
  not_active: NoShowBlockEnum.NOT_ACTIVE,
}
const CANCEL_BLOCKS: Record<NonNullable<StaffCancelPreview['reason']>, StaffCancelBlockEnum> = {
  started: StaffCancelBlockEnum.STARTED,
  not_active: StaffCancelBlockEnum.NOT_ACTIVE,
}
const FREE_REASONS: Record<NonNullable<StaffCancelPreview['free']>, StaffCancelFreeEnum> = {
  closure: StaffCancelFreeEnum.CLOSURE,
  outside_hours: StaffCancelFreeEnum.OUTSIDE_HOURS,
}
const FEE_KINDS: Record<NoShowPreview['feeKind'], FeeKindEnum> = {
  percent: FeeKindEnum.PERCENT,
  fixed: FeeKindEnum.FIXED,
}
const REFUND_TARGETS: Record<RefundTarget, RefundTargetEnum> = {
  credit: RefundTargetEnum.CREDIT,
  original_method: RefundTargetEnum.ORIGINAL_METHOD,
}
const EVENT_KINDS: Record<BookingEventKind, BookingEventKindEnum> = {
  created: BookingEventKindEnum.CREATED,
  status_changed: BookingEventKindEnum.STATUS_CHANGED,
  hold_released: BookingEventKindEnum.HOLD_RELEASED,
  moved: BookingEventKindEnum.MOVED,
  fee_waived: BookingEventKindEnum.FEE_WAIVED,
  limit_lifted: BookingEventKindEnum.LIMIT_LIFTED,
}
const ACTOR_KINDS: Record<ActorKind, BookingActorKindEnum> = {
  customer: BookingActorKindEnum.CUSTOMER,
  staff: BookingActorKindEnum.STAFF,
  platform_admin: BookingActorKindEnum.PLATFORM_ADMIN,
  system: BookingActorKindEnum.SYSTEM,
  import: BookingActorKindEnum.IMPORT,
}
const CHECK_IN_METHODS: Record<CheckInMethod, CheckInMethodEnum> = {
  desk_scan: CheckInMethodEnum.DESK_SCAN,
  desk_manual: CheckInMethodEnum.DESK_MANUAL,
  self_service: CheckInMethodEnum.SELF_SERVICE,
  imported: CheckInMethodEnum.IMPORTED,
}
/** The amounts an event's details may carry (design §2.4, §2.5). */
const AMOUNT_KEYS = ['feeMinor', 'refundMinor', 'waivedFeeMinor'] as const
/** What an event's `benefit` may carry beyond the scheme and the counts of a check-in. */
const CARD_KEYS = ['coveredMinor', 'fromCards', 'toCards', 'minutes'] as const

/** The booker's name: the self person's first and last name (raw text, XC-19). */
export function bookerName(row: { id: string; bookerProfile: { people: { firstName: string; lastName: string }[] } }) {
  const self = row.bookerProfile.people[0]
  if (!self) throw new Error(`The booker of booking ${row.id} has no self person.`)
  return `${self.firstName} ${self.lastName}`
}

/** Σ every revision's price lines and their reversals = the current revision's (design §2.4). */
export const bookingTotalOf = (lines: readonly { kind: OrderLineKind; amountMinor: number }[]): number =>
  lines.filter((line) => TOTAL_LINE_KINDS.includes(line.kind)).reduce((total, line) => total + line.amountMinor, 0)

const intOf = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined)
const stringOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

@Injectable()
export class ReceptionBookingMapper {
  constructor(
    private readonly bookings: BookingsMapper,
    private readonly myBookings: MyBookingsMapper,
    private readonly benefitUses: BenefitUseMapper,
  ) {}

  mapReceptionBookingToDto(row: ReceptionBookingRow, extra: ReceptionBookingExtra): ReceptionBookingDto {
    const totalMinor = bookingTotalOf(row.orderLines)
    const { state, settledMinor, outstandingMinor } = paymentOf(
      payableMinorOf(row, totalMinor),
      extra.settledMinor,
      row.payLater,
      extra.endedOutstandingMinor,
    )
    const { previews, closure, use } = extra
    const checkIn = checkInState(row, extra.checkInMode, extra.now)
    return {
      ...this.bookings.mapBookingWhen(row, extra.timezone),
      orderId: row.orderId,
      siblings: siblingsOf(row, extra.now),
      version: row.version,
      status: STATUSES[effectiveStatus(row, extra.now)],
      passUse: extra.passUse,
      attention: extra.attention === null ? null : ATTENTIONS[extra.attention],
      flags: {
        closure:
          closure === null
            ? null
            : { closureId: closure.closureId, reasonKind: CLOSURE_REASONS[closure.reasonKind], reason: closure.reason },
        outsideHours: extra.outsideHours,
      },
      source: SOURCES[row.source],
      origin: ORIGINS[row.origin],
      customer: {
        id: row.bookerProfile.id,
        name: bookerName(row),
        phoneE164: row.bookerProfile.phoneE164,
        hasAccount: row.bookerProfile.userAccountId !== null,
        creditMinor: extra.creditMinor,
      },
      createdByName: shortStaffName(row.createdByStaff),
      payLater: row.payLater,
      lines: this.myBookings.mapLines(row),
      totalMinor,
      payment: { state, settledMinor, outstandingMinor },
      paidInSourceMinor: extra.paidInSourceMinor,
      payments: paymentsOf(row),
      // The settlement holds a confirmed use's own amount too: only the rest is the others' (benefit-cards design §5.2).
      benefit:
        use === null
          ? null
          : this.benefitUses.toSummary(use, {
              court: coverageCourtOf(row, Math.max(0, extra.settledMinor - (use.coveredMinor ?? 0))),
            }),
      customerDebtMinor: extra.owedMinor,
      customerOtherDebtMinor: extra.otherDebtMinor,
      actions: {
        move: { allowed: previews.move === null, reason: previews.move === null ? null : MOVE_BLOCKS[previews.move] },
        noShow: this.mapNoShowToDto(previews, row.cancellationPolicy.refundTarget),
        cancel: this.mapStaffCancelToDto(previews, row.cancellationPolicy.refundTarget),
        checkIn: { allowed: checkIn.allowed, reason: checkIn.reason && CHECK_IN_REFUSALS[checkIn.reason] },
        undoCheckIn: { allowed: undoState(row, extra.timezone, extra.now).allowed },
      },
      history: row.events.map((event) => this.mapHistoryToDto(event, extra)),
    }
  }

  /** The policy's target as the DTO spells it, for the move preview too. */
  mapRefundTarget(target: RefundTarget): RefundTargetEnum {
    return REFUND_TARGETS[target]
  }

  private mapNoShowToDto(previews: ReceptionPreviews, refundTarget: RefundTarget): NoShowPreviewDto {
    const { reason, feeKind, strike, ...amounts } = previews.noShow
    return {
      ...amounts,
      reason: reason === null ? null : NO_SHOW_BLOCKS[reason],
      feeKind: FEE_KINDS[feeKind],
      refundSplit: previews.refunds.noShow,
      refundTarget: REFUND_TARGETS[refundTarget],
      refundCreditAllowed: previews.refunds.creditAllowed,
      strike: { ...strike },
    }
  }

  private mapStaffCancelToDto(previews: ReceptionPreviews, refundTarget: RefundTarget): StaffCancelPreviewDto {
    const { reason, free, strike, ...amounts } = previews.cancel
    return {
      ...amounts,
      refundSplit: previews.refunds.cancel,
      refundSplitIfWaived: previews.refunds.cancelIfWaived,
      refundCreditAllowed: previews.refunds.creditAllowed,
      reason: reason === null ? null : CANCEL_BLOCKS[reason],
      free: free === null ? null : FREE_REASONS[free],
      refundTarget: REFUND_TARGETS[refundTarget],
      strike: { ...strike },
    }
  }

  /**
   * What an event says of the cards (benefit-cards design §5.3–§5.5), the scheme by name. The confirmation writes `cards`,
   * a check-in `cardsDeclared`, `cardsUsed` and `coveredMinor`, its undo `cardsUsed: null`, a move `fromCards`, `toCards`
   * and `minutes`.
   */
  private mapHistoryBenefitToDto(raw: unknown, extra: ReceptionBookingExtra): { benefit?: BookingHistoryBenefitDto } {
    if (raw === null || typeof raw !== 'object') return {}
    const benefit = raw as Record<string, unknown>
    const providerName = extra.providerNames.get(stringOf(benefit.providerId) ?? '')
    if (providerName === undefined) return {}
    const cardsDeclared = intOf(benefit.cards) ?? intOf(benefit.cardsDeclared)
    const resolved: BookingHistoryBenefitDto = {
      providerName,
      ...(cardsDeclared === undefined ? {} : { cardsDeclared }),
      ...('cardsUsed' in benefit ? { cardsUsed: intOf(benefit.cardsUsed) ?? null } : {}),
    }
    for (const key of CARD_KEYS) {
      const value = intOf(benefit[key])
      if (value !== undefined) resolved[key] = value
    }
    return { benefit: resolved }
  }

  /** Names and local minutes resolved from the event's ids and instants (design §4.2); never ids or personal data. */
  private mapHistoryToDto(
    event: ReceptionBookingRow['events'][number],
    extra: ReceptionBookingExtra,
  ): BookingHistoryDto {
    const details = (event.details ?? {}) as Record<string, unknown>
    const fromResourceId = stringOf(details.fromResourceId)
    const fromStartsAt = stringOf(details.fromStartsAt)
    const from = fromStartsAt === undefined ? null : localPartsOf(new Date(fromStartsAt), extra.timezone)
    const fromResourceName = fromResourceId === undefined ? undefined : extra.resourceNames.get(fromResourceId)
    const reason = stringOf(details.reason)
    const method = CHECK_IN_METHODS[stringOf(details.method) as CheckInMethod] as CheckInMethodEnum | undefined
    const resolved: BookingHistoryDetailsDto = {
      ...(fromResourceName === undefined ? {} : { fromResourceName }),
      ...(from === null ? {} : { fromStartMinute: from.minute, fromDate: from.date }),
      ...(reason === undefined ? {} : { reason }),
      ...(method === undefined ? {} : { method }),
      ...this.mapHistoryBenefitToDto(details.benefit, extra),
    }
    for (const key of AMOUNT_KEYS) {
      const value = intOf(details[key])
      if (value !== undefined) resolved[key] = value
    }
    return {
      kind: EVENT_KINDS[event.kind],
      fromStatus: event.fromStatus === null ? null : STATUSES[event.fromStatus],
      toStatus: event.toStatus === null ? null : STATUSES[event.toStatus],
      actorKind: ACTOR_KINDS[event.actorKind],
      actorName:
        event.actorKind === ActorKind.staff && event.actorAccountId !== null
          ? (extra.staffNames.get(event.actorAccountId) ?? null)
          : null,
      at: event.createdAt,
      details: resolved,
    }
  }
}
