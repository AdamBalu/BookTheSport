import { ApiProperty } from '@nestjs/swagger'

import { Tender } from '../../../generated/prisma'
import { BillingDocumentDto } from '../../common/dto/billing-document.dto'
import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingBenefitDto, BookingPassUseDto, BookingWhenDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import {
  CalendarAttentionEnum,
  CalendarBookingOriginEnum,
  CalendarBookingSourceEnum,
  CalendarClosureReasonEnum,
} from '../calendar/calendar.enum'
import { CheckInMethodEnum, CheckInRefusalEnum } from '../check-in/check-in.enum'
import { BookingSiblingDto } from '../me/my-bookings.dto'
import { FeeKindEnum, RefundTargetEnum } from '../rules/booking-rules.enum'
import {
  BookingActorKindEnum,
  BookingEventKindEnum,
  BookingMoveBlockEnum,
  NoShowBlockEnum,
  StaffCancelBlockEnum,
  StaffCancelFreeEnum,
} from './reception-booking.enum'
import { RefundSplitDto } from './refund-split.dto'

/** The booker as reception sees them (design §4.2): the self person's name, the phone, whether they have an account. */
export class ReceptionCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** First and last name of the profile's self person (raw text, XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty()
  hasAccount: boolean
}

/** The booker as the booking panel shows them: with the credit balance, which the hover does not read. */
export class ReceptionPanelCustomerDto extends ReceptionCustomerDto {
  /** `SETTLEMENT.creditBalance` of the booker. */
  @ApiProperty({ type: 'integer' })
  creditMinor: number
}

/** What `SETTLEMENT` says was settled of the booking's total (v1: nothing at the desk, design §1.1). */
export class ReceptionPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty({ type: 'integer' })
  settledMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/** One payment on this booking, whatever day it was paid: its share here and its documents. */
export class ReceptionBookingPaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: Tender, enumName: 'Tender' })
  tender: Tender

  /** What it paid on this booking; its document may hold more, when it paid other things too. */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: Date, nullable: true })
  paidAt: Date | null

  @ApiProperty({ type: [BillingDocumentDto] })
  documents: BillingDocumentDto[]
}

/** The closure over the booking (RES-7), with its reason as text (raw, XC-19). */
export class ReceptionClosureFlagDto {
  @ApiProperty({ format: 'uuid' })
  closureId: string

  @ApiProperty({ enum: CalendarClosureReasonEnum, enumName: 'ClosureReasonKind' })
  reasonKind: CalendarClosureReasonEnum

  @ApiProperty()
  reason: string
}

/** Derived on every read, never stored (design §2.2, §2.6): what makes a staff cancellation free. */
export class ReceptionFlagsDto {
  /** An active closure of the court overlapping the booking; null without one. */
  @ApiProperty({ type: ReceptionClosureFlagDto, nullable: true })
  closure: ReceptionClosureFlagDto | null

  /** Not inside the court's open hours of that day (shortened hours, a new closed day, a shortened season). */
  @ApiProperty()
  outsideHours: boolean
}

/** BKG-7 (G-R21 "1. přestupek z 2"): whether this action adds a strike and whether it reaches the centre's limit. */
export class StrikePreviewDto {
  /** The centre's late-cancel rule is on (`count` > 0). */
  @ApiProperty()
  ruleOn: boolean

  @ApiProperty()
  adds: boolean

  @ApiProperty({ type: 'integer' })
  strikesAfter: number

  @ApiProperty({ type: 'integer' })
  limitCount: number

  @ApiProperty()
  reachesLimit: boolean
}

/** "Přesunout" (design §2.4): whether the booking can be moved. */
export class MoveActionDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: BookingMoveBlockEnum, enumName: 'BookingMoveBlock', nullable: true })
  reason: BookingMoveBlockEnum | null
}

/** "Označit nedostavení" (design §2.5) as it would be charged now; a refused one previews no amounts. */
export class NoShowPreviewDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: NoShowBlockEnum, enumName: 'NoShowBlock', nullable: true })
  reason: NoShowBlockEnum | null

  /** The policy's no-show tier (percent in basis points, or fixed minor units); a policy without one is free. */
  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  feeKind: FeeKindEnum

  @ApiProperty({ type: 'integer' })
  feeValue: number

  /** The fee the action compares with `expectedFeeMinor`. */
  @ApiProperty({ type: 'integer' })
  feeMinor: number

  /** The part of the fee the settled amount does not cover: owed at once (BKG-13). */
  @ApiProperty({ type: 'integer' })
  debtMinor: number

  @ApiProperty({ type: 'integer' })
  refundMinor: number

  /** Passes design §5: fee 0, the uses come back. */
  @ApiProperty({ type: 'integer' })
  passUsesReturned: number

  /** Any fee above 0, or a pass voided or expired: they stay drawn. */
  @ApiProperty({ type: 'integer' })
  passUsesKept: number

  /** `refundMinor` by the tender of the money behind it. */
  @ApiProperty({ type: RefundSplitDto })
  refundSplit: RefundSplitDto

  /** The policy's target, the dialog's default. */
  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  refundTarget: RefundTargetEnum

  /** The refund may go to credit: false for an anonymised customer, a balance nobody could use. */
  @ApiProperty()
  refundCreditAllowed: boolean

  /** The viewer may refund (centre admin or the Refund permission). */
  @ApiProperty()
  refundAllowed: boolean

  @ApiProperty({ type: StrikePreviewDto })
  strike: StrikePreviewDto
}

/** "Zrušit rezervaci" by staff (design §2.5) as it would be charged now; a refused one previews no amounts. */
export class StaffCancelPreviewDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: StaffCancelBlockEnum, enumName: 'StaffCancelBlock', nullable: true })
  reason: StaffCancelBlockEnum | null

  /** The fee the action compares with `expectedFeeMinor` (0 when `free`). */
  @ApiProperty({ type: 'integer' })
  feeMinor: number

  /** The threshold of the applicable tier; null when free. */
  @ApiProperty({ type: 'integer', nullable: true })
  tierBeforeStartMinutes: number | null

  @ApiProperty({ enum: StaffCancelFreeEnum, enumName: 'StaffCancelFree', nullable: true })
  free: StaffCancelFreeEnum | null

  /** The viewer is the centre admin and there is a fee to waive. */
  @ApiProperty()
  waivable: boolean

  @ApiProperty({ type: 'integer' })
  debtMinor: number

  @ApiProperty({ type: 'integer' })
  refundMinor: number

  /** What goes back if the admin waives the fee: a pass's covered amount comes back as uses, never as money. */
  @ApiProperty({ type: 'integer' })
  refundIfWaivedMinor: number

  /** The uses that come back if the admin waives the fee: none onto a voided or expired pass. */
  @ApiProperty({ type: 'integer' })
  passUsesReturnedIfWaived: number

  /** Where `refundIfWaivedMinor` would go, as `refundSplit` says for `refundMinor`. */
  @ApiProperty({ type: RefundSplitDto })
  refundSplitIfWaived: RefundSplitDto

  /** Passes design §5: fee 0, the uses come back. */
  @ApiProperty({ type: 'integer' })
  passUsesReturned: number

  /** Any fee above 0, or a pass voided or expired: they stay drawn. */
  @ApiProperty({ type: 'integer' })
  passUsesKept: number

  /** `refundMinor` by the tender of the money behind it. */
  @ApiProperty({ type: RefundSplitDto })
  refundSplit: RefundSplitDto

  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  refundTarget: RefundTargetEnum

  /** The refund may go to credit: false for an anonymised customer, a balance nobody could use. */
  @ApiProperty()
  refundCreditAllowed: boolean

  /** The viewer may refund (centre admin or the Refund permission). */
  @ApiProperty()
  refundAllowed: boolean

  @ApiProperty({ type: StrikePreviewDto })
  strike: StrikePreviewDto
}

/** "Check-in" (check-in design §2.3); a centre with the off mode answers `off`, no 409: the panel still opens. */
export class CheckInActionDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: CheckInRefusalEnum, enumName: 'CheckInRefusal', nullable: true })
  reason: CheckInRefusalEnum | null
}

/** "Vrátit check-in" (check-in design §2.6). */
export class UndoCheckInActionDto {
  @ApiProperty()
  allowed: boolean
}

/** The panel's actions, each previewed at the server's now. */
export class ReceptionActionsDto {
  @ApiProperty({ type: MoveActionDto })
  move: MoveActionDto

  @ApiProperty({ type: NoShowPreviewDto })
  noShow: NoShowPreviewDto

  @ApiProperty({ type: StaffCancelPreviewDto })
  cancel: StaffCancelPreviewDto

  @ApiProperty({ type: CheckInActionDto })
  checkIn: CheckInActionDto

  @ApiProperty({ type: UndoCheckInActionDto })
  undoCheckIn: UndoCheckInActionDto
}

/** What an event says of the booking's benefit cards (benefit-cards design §5.3–§5.5). */
export class BookingHistoryBenefitDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  /** The confirmation and a check-in: the cards declared; 0 on a card first shown at the desk. */
  @ApiProperty({ type: 'integer', required: false })
  cardsDeclared?: number

  /** A check-in: the cards verified; null on its undo. */
  @ApiProperty({ type: 'integer', nullable: true, required: false })
  cardsUsed?: number | null

  /** A check-in: what the cards settled. */
  @ApiProperty({ type: 'integer', required: false })
  coveredMinor?: number

  /** A move that lowered the declared cards: from how many. */
  @ApiProperty({ type: 'integer', required: false })
  fromCards?: number

  /** A move that lowered the declared cards: to how many. */
  @ApiProperty({ type: 'integer', required: false })
  toCards?: number

  /** A move that lowered the declared cards: the new length. */
  @ApiProperty({ type: 'integer', required: false })
  minutes?: number
}

/** What an event says beyond its statuses, resolved to names and local minutes (no ids, no instants). */
export class BookingHistoryDetailsDto {
  /** A move: the court it came from (raw text, XC-19). */
  @ApiProperty({ required: false })
  fromResourceName?: string

  /** A move: the local start minute it came from. */
  @ApiProperty({ type: 'integer', required: false })
  fromStartMinute?: number

  /** A move: the local date it came from. */
  @ApiProperty({ format: 'date', required: false })
  fromDate?: string

  @ApiProperty({ type: 'integer', required: false })
  feeMinor?: number

  @ApiProperty({ type: 'integer', required: false })
  refundMinor?: number

  @ApiProperty({ type: 'integer', required: false })
  waivedFeeMinor?: number

  /** A staff cancellation's reason (`closure`, `outside_hours`), `ended` (the sweep) or `check_in_undone`. */
  @ApiProperty({ required: false })
  reason?: string

  /** A check-in: how it was recorded. */
  @ApiProperty({ enum: CheckInMethodEnum, enumName: 'CheckInMethod', required: false })
  method?: CheckInMethodEnum

  @ApiProperty({ type: BookingHistoryBenefitDto, required: false })
  benefit?: BookingHistoryBenefitDto
}

/** One entry of the booking's history (`BookingEvent`), newest first. */
export class BookingHistoryDto {
  @ApiProperty({ enum: BookingEventKindEnum, enumName: 'BookingEventKind' })
  kind: BookingEventKindEnum

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus', nullable: true })
  fromStatus: BookingStatusEnum | null

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus', nullable: true })
  toStatus: BookingStatusEnum | null

  @ApiProperty({ enum: BookingActorKindEnum, enumName: 'BookingActorKind' })
  actorKind: BookingActorKindEnum

  /** Staff: first name and last initial, null until activated (ADR-0023); null for customer, system and import. */
  @ApiProperty({ type: String, nullable: true })
  actorName: string | null

  @ApiProperty({ type: Date })
  at: Date

  @ApiProperty({ type: BookingHistoryDetailsDto })
  details: BookingHistoryDetailsDto
}

/**
 * A booking as reception's panel shows it (design §4.2): `GET /reception/bookings/:bookingId` and the desk create's
 * answer (for several courts the first in display order, the others in `siblings`). Every amount comes from the order
 * lines and `SETTLEMENT`; the previews are the fees the actions charge.
 */
export class ReceptionBookingDto extends BookingWhenDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  /** The order's other courts still taking place (display order); empty for one court (customer-booking §18.3). */
  @ApiProperty({ type: [BookingSiblingDto] })
  siblings: BookingSiblingDto[]

  /** The optimistic version every panel action sends back as `expectedVersion`. */
  @ApiProperty({ type: 'integer' })
  version: number

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  /** What a pass drew for it and has not given back; null without one (passes design §4.3). */
  @ApiProperty({ type: BookingPassUseDto, nullable: true })
  passUse: BookingPassUseDto | null

  /** The block's one mark (design §2.2), the first that applies. */
  @ApiProperty({ enum: CalendarAttentionEnum, enumName: 'CalendarAttention', nullable: true })
  attention: CalendarAttentionEnum | null

  @ApiProperty({ type: ReceptionFlagsDto })
  flags: ReceptionFlagsDto

  @ApiProperty({ enum: CalendarBookingSourceEnum, enumName: 'BookingSource' })
  source: CalendarBookingSourceEnum

  @ApiProperty({ enum: CalendarBookingOriginEnum, enumName: 'BookingOrigin' })
  origin: CalendarBookingOriginEnum

  @ApiProperty({ type: ReceptionPanelCustomerDto })
  customer: ReceptionPanelCustomerDto

  /** The staff member who made a desk booking (first name and last initial); null online or before activation. */
  @ApiProperty({ type: String, nullable: true })
  createdByName: string | null

  @ApiProperty()
  payLater: boolean

  /** The current revision's price lines, then any fee. */
  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]

  /** Σ the booking's price and reversal lines (= Σ the current lines). */
  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: ReceptionPaymentDto })
  payment: ReceptionPaymentDto

  /** What the order's records of the old system add up to (data-migration design §7.5); null with none. Never money here. */
  @ApiProperty({ type: 'integer', nullable: true })
  paidInSourceMinor: number | null

  @ApiProperty({ type: [ReceptionBookingPaymentDto] })
  payments: ReceptionBookingPaymentDto[]

  /** The booking's benefit cards; null without a use (benefit-cards design §4.2). */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null

  /** The booker's debt: `SETTLEMENT.owedPastDue` (BKG-13). */
  @ApiProperty({ type: 'integer' })
  customerDebtMinor: number

  /** The same debt without this booking's own rows: what the customer owes besides it (`SETTLEMENT.otherDebtMany`). */
  @ApiProperty({ type: 'integer' })
  customerOtherDebtMinor: number

  @ApiProperty({ type: ReceptionActionsDto })
  actions: ReceptionActionsDto

  /** Newest first (oldest last). */
  @ApiProperty({ type: [BookingHistoryDto] })
  history: BookingHistoryDto[]
}
