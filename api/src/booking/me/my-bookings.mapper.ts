import { Injectable } from '@nestjs/common'

import { BookingOrigin, FeeKind, OrderLineKind, Prisma, RefundTarget } from '../../../generated/prisma'
import { BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import type { PricingTraceV1 } from '../../pricing/engine/pricing.types'
import type { HeldPassUse } from '../../products/tenders/products-tenders.service'
import { currentPriceLines, PRICE_LINE_KINDS, TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import type { FeeBalance, PaidBy } from '../../sales/settlement/settlement.port'
import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingLineKindEnum } from '../availability/booking-availability.enum'
import { BenefitUseMapper } from '../bookings/benefit-use.mapper'
import { BookingStatusValue, effectiveStatus, payableMinorOf } from '../bookings/booking-status'
import { BookingBenefitDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { coverageCourtOf } from '../bookings/coverage-courts'
import { CancellationBlockEnum } from '../cancellation/cancellation.enum'
import { CANCELLATION_SELECT, CancellationBlock, CancellationPreview } from '../cancellation/cancellation.service'
import { FeeKindEnum, RefundTargetEnum } from '../rules/booking-rules.enum'
import {
  BookingFeeDto,
  BookingPaymentDto,
  BookingSiblingDto,
  CancellationPreviewDto,
  MyBookingDto,
  MyBookingSummaryDto,
  MyOrderDto,
  MyOrderSummaryDto,
} from './my-bookings.dto'

/** §18.5: the order's courts, for `siblings` (the other active ones, in court display order). */
export const ORDER_SIBLINGS_SELECT = {
  select: {
    bookings: {
      where: { deletedAt: null },
      select: { id: true, status: true, holdExpiresAt: true, resource: { select: { name: true } } },
      orderBy: [{ resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
    },
  },
} satisfies Prisma.OrderDefaultArgs

/** What a page item reads of a booking: its place, status, price lines and fee due parts. */
export const MY_BOOKING_SUMMARY_SELECT = {
  ...BOOKING_WHEN_SELECT,
  status: true,
  holdExpiresAt: true,
  origin: true,
  payLater: true,
  orderId: true,
  orderLines: { select: { kind: true, amountMinor: true, revision: true }, orderBy: { id: 'asc' } },
  order: ORDER_SIBLINGS_SELECT,
} satisfies Prisma.BookingSelect

type MyBookingSummaryRow = Prisma.BookingGetPayload<{ select: typeof MY_BOOKING_SUMMARY_SELECT }>

/**
 * What `MyBookingDto` reads of a booking: the page item's fields, the QR, the trace, the participants, every order line
 * and what the cancellation preview needs (`CANCELLATION_SELECT`).
 */
export const MY_BOOKING_SELECT = {
  ...CANCELLATION_SELECT,
  ...MY_BOOKING_SUMMARY_SELECT,
  qrToken: true,
  pricingTrace: true,
  participants: { select: { person: { select: { firstName: true, lastName: true } } }, orderBy: { id: 'asc' } },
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
} satisfies Prisma.BookingSelect

export type MyBookingRow = Prisma.BookingGetPayload<{ select: typeof MY_BOOKING_SELECT }>

/** What the current lines read of a booking: its window, court, trace and order lines (the desk panel reads them too). */
export type BookingLinesRow = Pick<MyBookingRow, 'startsAt' | 'endsAt' | 'pricingTrace' | 'orderLines'> & {
  resource: { id: string }
}

export interface MyBookingSummaryExtra {
  timezone: string
  /** `SETTLEMENT.settled` of the booking's order. */
  settledMinor: number
  /** `SETTLEMENT.outstandingByBooking` of a booking that `owesByLedger`; null while it is active (payments design §2.2). */
  endedOutstandingMinor: number | null
  /** `SETTLEMENT.owedByBooking`. */
  owedMinor: number
  /** `SETTLEMENT.feeBalanceByBooking`: what its fee parts still owe and what was written off them. */
  feeBalance: FeeBalance
  /** The booking's benefit card use, if any. */
  use: BenefitUse | null
  /** What a pass drew for it, if anything. */
  passUse: HeldPassUse | null
  /** What paying online would charge, for the whole order. */
  orderPayableMinor: number
  now: Date
}

export interface MyBookingExtra extends MyBookingSummaryExtra {
  /** `CancellationService.preview`: null for a cancelled or expired booking. */
  preview: CancellationPreview | null
  emailQueued: boolean
  /** What voucher money settled on it, net of refunds. */
  voucherMinor: number
  paidBy: PaidBy
  /** What "Zaplatit z kreditu" would draw on the order; 0 where the route would refuse. */
  orderCreditDrawMinor: number
}

export const STATUSES: Record<BookingStatusValue, BookingStatusEnum> = {
  held: BookingStatusEnum.HELD,
  confirmed_unpaid: BookingStatusEnum.CONFIRMED_UNPAID,
  confirmed_paid: BookingStatusEnum.CONFIRMED_PAID,
  checked_in: BookingStatusEnum.CHECKED_IN,
  completed: BookingStatusEnum.COMPLETED,
  cancelled: BookingStatusEnum.CANCELLED,
  no_show: BookingStatusEnum.NO_SHOW,
  expired: BookingStatusEnum.EXPIRED,
}
const LINE_KINDS: Partial<Record<OrderLineKind, BookingLineKindEnum>> = {
  court_time: BookingLineKindEnum.COURT_TIME,
  surcharge: BookingLineKindEnum.SURCHARGE,
  add_on: BookingLineKindEnum.ADD_ON,
  imported: BookingLineKindEnum.IMPORTED,
  discount: BookingLineKindEnum.DISCOUNT,
  cancellation_fee: BookingLineKindEnum.CANCELLATION_FEE,
  no_show_fee: BookingLineKindEnum.NO_SHOW_FEE,
}
const FEE_KINDS: Record<FeeKind, FeeKindEnum> = { percent: FeeKindEnum.PERCENT, fixed: FeeKindEnum.FIXED }
const REFUND_TARGETS: Record<RefundTarget, RefundTargetEnum> = {
  credit: RefundTargetEnum.CREDIT,
  original_method: RefundTargetEnum.ORIGINAL_METHOD,
}
const BLOCKS: Record<CancellationBlock, CancellationBlockEnum> = {
  started: CancellationBlockEnum.STARTED,
  not_active: CancellationBlockEnum.NOT_ACTIVE,
  refund_unavailable: CancellationBlockEnum.REFUND_UNAVAILABLE,
}
const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]
/** The statuses whose booking still takes place: the QR code is shown for them while upcoming (CHK-1). */
const QR_STATUSES: readonly BookingStatusEnum[] = [
  BookingStatusEnum.CONFIRMED_UNPAID,
  BookingStatusEnum.CONFIRMED_PAID,
  BookingStatusEnum.CHECKED_IN,
]

/** A sibling is active while it is not cancelled or expired (design §2.1, §18.3). */
const blocksSiblingTime = (status: BookingStatusValue): boolean => status !== 'cancelled' && status !== 'expired'

/** §18.3: the booking's other courts still taking place (a stale hold is expired, so not one). */
export const siblingsOf = (
  row: { id: string; order: Prisma.OrderGetPayload<typeof ORDER_SIBLINGS_SELECT> },
  now: Date,
): BookingSiblingDto[] =>
  row.order.bookings
    .filter((b) => b.id !== row.id && blocksSiblingTime(effectiveStatus(b, now)))
    .map((b) => ({ id: b.id, resourceName: b.resource.name }))

const sum = (lines: readonly { amountMinor: number }[]): number => lines.reduce((total, l) => total + l.amountMinor, 0)

/** The page item's money: the booking's own price, what was settled of it, and its fees. */
interface Money {
  totalMinor: number
  payment: BookingPaymentDto
  fee: BookingFeeDto | null
  owedMinor: number
}

/** A booking that no longer takes place: not counted in its order's totals. */
const ENDED_STATUSES: readonly BookingStatusEnum[] = [BookingStatusEnum.CANCELLED, BookingStatusEnum.EXPIRED]

/** What is settled of a price; a total of 0 is `paid`: nothing is owed (settled 0 ≥ total 0). */
export const paymentOf = (
  totalMinor: number,
  settled: number,
  payLater: boolean,
  endedOutstandingMinor: number | null = null,
): BookingPaymentDto => {
  const settledMinor = Math.min(settled, totalMinor)
  return {
    state:
      settledMinor >= totalMinor
        ? PaymentStateEnum.PAID
        : settledMinor > 0
          ? PaymentStateEnum.PARTLY_PAID
          : PaymentStateEnum.UNPAID,
    payLater,
    settledMinor,
    outstandingMinor: endedOutstandingMinor ?? totalMinor - settledMinor,
  }
}

@Injectable()
export class MyBookingsMapper {
  constructor(
    private readonly bookings: BookingsMapper,
    private readonly benefitUses: BenefitUseMapper,
  ) {}

  mapMyBookingSummaryToDto(row: MyBookingSummaryRow, extra: MyBookingSummaryExtra): MyBookingSummaryDto {
    return {
      ...this.bookings.mapBookingWhen(row, extra.timezone),
      status: STATUSES[effectiveStatus(row, extra.now)],
      ...this.orderOf(row, extra.now),
      ...this.moneyOf(row, extra),
      benefit: this.benefitOf(row, extra),
      passUse: extra.passUse,
      orderPayableMinor: extra.orderPayableMinor,
    }
  }

  mapArrayMyBookingSummaryToDto(
    rows: readonly MyBookingSummaryRow[],
    extra: Omit<
      MyBookingSummaryExtra,
      'settledMinor' | 'endedOutstandingMinor' | 'owedMinor' | 'feeBalance' | 'use' | 'passUse' | 'orderPayableMinor'
    > & {
      settledByBooking: ReadonlyMap<string, number>
      endedOutstanding: ReadonlyMap<string, number>
      owedByBooking: ReadonlyMap<string, number>
      feeBalances: ReadonlyMap<string, FeeBalance>
      uses: ReadonlyMap<string, BenefitUse>
      passUses: ReadonlyMap<string, HeldPassUse>
      payableByOrder: ReadonlyMap<string, number>
    },
  ): MyBookingSummaryDto[] {
    return rows.map((row) =>
      this.mapMyBookingSummaryToDto(row, {
        ...extra,
        settledMinor: extra.settledByBooking.get(row.id) ?? 0,
        endedOutstandingMinor: extra.endedOutstanding.get(row.id) ?? null,
        owedMinor: extra.owedByBooking.get(row.id) ?? 0,
        feeBalance: extra.feeBalances.get(row.id) ?? { outstandingMinor: 0, waivedMinor: 0 },
        use: extra.uses.get(row.id) ?? null,
        passUse: extra.passUses.get(row.id) ?? null,
        orderPayableMinor: extra.payableByOrder.get(row.orderId) ?? 0,
      }),
    )
  }

  mapMyBookingToDto(row: MyBookingRow, extra: MyBookingExtra): MyBookingDto {
    const status = STATUSES[effectiveStatus(row, extra.now)]
    return {
      ...this.bookings.mapBookingWhen(row, extra.timezone),
      status,
      passUse: extra.passUse,
      voucherMinor: extra.voucherMinor,
      creditMinor: extra.paidBy.creditMinor,
      gatewayMinor: extra.paidBy.gatewayMinor,
      orderPayableMinor: extra.orderPayableMinor,
      orderCreditDrawMinor: extra.orderCreditDrawMinor,
      participants: row.participants.map(({ person }) => ({ firstName: person.firstName, lastName: person.lastName })),
      lines: this.mapLines(row),
      ...this.orderOf(row, extra.now),
      ...this.moneyOf(row, extra),
      benefit: this.benefitOf(row, extra),
      qrToken: QR_STATUSES.includes(status) && row.endsAt > extra.now ? row.qrToken : null,
      cancellation: extra.preview === null ? null : this.mapPreviewToDto(extra.preview),
      emailQueued: extra.emailQueued,
    }
  }

  /** The settlement holds a confirmed use's own amount too: only the rest is the others' (benefit-cards design §5.2). */
  private benefitOf(row: MyBookingSummaryRow, extra: MyBookingSummaryExtra): BookingBenefitDto | null {
    if (extra.use === null) return null
    const settledByOthers = Math.max(0, extra.settledMinor - (extra.use.coveredMinor ?? 0))
    return this.benefitUses.toSummary(extra.use, { court: coverageCourtOf(row, settledByOthers) })
  }

  /**
   * The booking's own money (`settledByBooking`): what was settled of its price, and its fees as the ledger has them. A
   * fee taken from a payment left no fee part, so nothing owed; a written-off one is owed no more, though never settled.
   * Imported history has no price to settle: what an imported debt left on it is simply unpaid.
   */
  private moneyOf(row: MyBookingSummaryRow, extra: MyBookingSummaryExtra): Money {
    // Σ every revision's price lines and their reversals = the current revision's (reception-calendar design §7.2).
    const totalMinor = sum(row.orderLines.filter((line) => TOTAL_LINE_KINDS.includes(line.kind)))
    const fees = row.orderLines.filter((line) => FEE_LINE_KINDS.includes(line.kind))
    const payableMinor = payableMinorOf(row, totalMinor)
    const settledMinor = Math.min(extra.settledMinor, payableMinor)
    const payment = paymentOf(payableMinor, settledMinor, row.payLater, extra.endedOutstandingMinor)
    return {
      totalMinor,
      payment:
        row.origin === BookingOrigin.imported_history && payment.outstandingMinor > 0
          ? {
              state: PaymentStateEnum.UNPAID,
              payLater: payment.payLater,
              settledMinor: payment.settledMinor,
              outstandingMinor: payment.outstandingMinor,
            }
          : payment,
      fee: fees.length === 0 ? null : { amountMinor: sum(fees), ...extra.feeBalance },
      owedMinor: extra.owedMinor,
    }
  }

  /**
   * An order's bookings (display order) as one answer (design §18.3): the totals are Σ the bookings that still take
   * place or took place; a cancelled or expired court owes nothing of the order's price (§18.5).
   */
  mapMyOrderToDto(orderId: string, bookings: MyBookingDto[], extra: { emailQueued: boolean }): MyOrderDto {
    return { orderId, bookings, ...this.orderMoneyOf(bookings), emailQueued: extra.emailQueued }
  }

  /** A page item of the order list. */
  mapMyOrderSummaryToDto(orderId: string, bookings: MyBookingSummaryDto[]): MyOrderSummaryDto {
    return { orderId, bookings, ...this.orderMoneyOf(bookings) }
  }

  /**
   * The order's money over the courts that count. Each court's own `payment` already answers for a no-show from the
   * ledger and for imported history with nothing owed, so the order's state follows what is due, not its total.
   */
  private orderMoneyOf(
    bookings: readonly Pick<MyBookingSummaryDto, 'status' | 'totalMinor' | 'payment' | 'benefit'>[],
  ): Pick<MyOrderDto, 'totalMinor' | 'payment' | 'benefit'> {
    const counted = bookings.filter((booking) => !ENDED_STATUSES.includes(booking.status))
    const totalMinor = sum(counted.map((booking) => ({ amountMinor: booking.totalMinor })))
    const settledMinor = sum(counted.map((booking) => ({ amountMinor: booking.payment.settledMinor })))
    const outstandingMinor = sum(counted.map((booking) => ({ amountMinor: booking.payment.outstandingMinor })))
    const unpaid = settledMinor > 0 ? PaymentStateEnum.PARTLY_PAID : PaymentStateEnum.UNPAID
    return {
      totalMinor,
      payment: {
        state: outstandingMinor === 0 ? PaymentStateEnum.PAID : unpaid,
        payLater: bookings.every((booking) => booking.payment.payLater),
        settledMinor,
        outstandingMinor,
      },
      benefit: this.orderBenefitOf(counted, totalMinor),
    }
  }

  /** A court without a use still owes its price, so the remainder is the order's total less what the cards cover. */
  private orderBenefitOf(
    counted: readonly Pick<MyBookingDto, 'benefit'>[],
    totalMinor: number,
  ): BookingBenefitDto | null {
    const uses = counted.flatMap((booking) => (booking.benefit === null ? [] : [booking.benefit]))
    const [first] = uses
    if (!first) return null
    const coveredMinor = uses.reduce((total, use) => total + use.coveredMinor, 0)
    const confirmed = uses.flatMap((use) => (use.cardsUsed === null ? [] : [use.cardsUsed]))
    return {
      providerName: first.providerName,
      cardsDeclared: uses.reduce((total, use) => total + use.cardsDeclared, 0),
      cardsUsed: confirmed.length < uses.length ? null : confirmed.reduce((total, cards) => total + cards, 0),
      coveredMinor,
      remainderMinor: totalMinor - coveredMinor,
    }
  }

  private orderOf(row: MyBookingSummaryRow, now: Date): Pick<MyBookingSummaryDto, 'orderId' | 'siblings'> {
    return { orderId: row.orderId, siblings: siblingsOf(row, now) }
  }

  private mapPreviewToDto(preview: CancellationPreview): CancellationPreviewDto {
    return {
      allowed: preview.allowed,
      reason: preview.reason === null ? null : BLOCKS[preview.reason],
      tiers: preview.tiers.map((tier) => ({
        beforeStartMinutes: tier.beforeStartMinutes,
        feeKind: FEE_KINDS[tier.feeKind],
        feeValue: tier.feeValue,
        current: tier.current,
      })),
      noShow: { feeKind: FEE_KINDS[preview.noShow.feeKind], feeValue: preview.noShow.feeValue },
      feeMinor: preview.feeMinor,
      refundMinor: preview.refundMinor,
      refundSplit: preview.refundSplit,
      passUsesReturned: preview.passUsesReturned,
      passUsesKept: preview.passUsesKept,
      refundTarget: REFUND_TARGETS[preview.refundTarget],
      becomesDebt: preview.becomesDebt,
      freeUntil: preview.freeUntil,
    }
  }

  /**
   * The current lines (PRC-7) in their order: the price lines of the highest revision (a move appends a reversal and a
   * new revision, reception-calendar design §2.4), then any fee. A court-time line gets its window from the booking's
   * pricing trace, whose lines are the current quote's in the same order. A row priced outside the engine (seeded, no
   * trace) has the booking's window when it has one court-time line, else none.
   */
  mapLines(row: BookingLinesRow): BookingLineDto[] {
    const current = new Set(currentPriceLines(row.orderLines))
    const lines = row.orderLines.filter((line) => current.has(line) || FEE_LINE_KINDS.includes(line.kind))
    const trace = row.pricingTrace as PricingTraceV1 | null
    const windows = (trace?.lines ?? []).flatMap((line) =>
      line.kind === 'court_time' ? [{ startsAt: line.startsAt, endsAt: line.endsAt }] : [],
    )
    const courtLines = lines.filter((line) => line.kind === OrderLineKind.court_time).length
    if (!trace && courtLines === 1)
      windows.push({ startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() })
    let court = 0
    return lines.map((line): BookingLineDto => {
      const kind = LINE_KINDS[line.kind]
      if (!kind) throw new Error(`A booking line of kind ${line.kind} has no customer view yet.`)
      const window = line.kind === OrderLineKind.court_time ? windows[court++] : undefined
      return {
        kind,
        label: line.label,
        addOnId: line.addOnId,
        resourceId: PRICE_LINE_KINDS.includes(line.kind) ? row.resource.id : null,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        amountMinor: line.amountMinor,
        vatRateBp: line.vatRateBp,
        startsAt: window ? new Date(window.startsAt) : null,
        endsAt: window ? new Date(window.endsAt) : null,
      }
    })
  }
}
