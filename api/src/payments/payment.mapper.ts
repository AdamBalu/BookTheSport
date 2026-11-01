import { Injectable } from '@nestjs/common'

import {
  BookingStatus,
  DuePartPurpose,
  OrderLineKind,
  PaymentStatus,
  Prisma,
  RefundReason,
  RefundStatus,
  Tender,
} from '../../generated/prisma'
import { toLocalDate } from '../catalogue/availability/local-time'
import { invoiceAllowed } from '../sales/billing/billing.service'
import { LIVE_PAYMENT_STATUSES } from '../sales/orders/orders.service'
import { DeskPaymentsMapper } from './desk/desk-payments.mapper'
import { MyPaymentDto, MyPaymentItemDto, PaymentOutcomeEnum } from './payments.dto'

const COURT_SELECT = {
  status: true,
  startsAt: true,
  endsAt: true,
  activity: { select: { name: true } },
  resource: { select: { name: true } },
} as const

/** What a customer's own payment answers read. */
export const MY_PAYMENT_SELECT = {
  id: true,
  status: true,
  tender: true,
  amountMinor: true,
  creditReservedMinor: true,
  roundingMinor: true,
  currency: true,
  createdAt: true,
  paidAt: true,
  testCreditVoidedAt: true,
  heldOrderId: true,
  redirectUrl: true,
  parts: {
    select: {
      orderId: true,
      bookingId: true,
      orderDuePart: { select: { purpose: true } },
      booking: { select: COURT_SELECT },
      order: {
        select: {
          lines: {
            where: { kind: { in: [OrderLineKind.credit_top_up, OrderLineKind.product] } },
            select: {
              kind: true,
              label: true,
              product: { select: { kind: true } },
              memberships: { select: { startsOn: true, endsOn: true }, take: 1 },
            },
            orderBy: { id: 'asc' },
          },
        },
      },
    },
    orderBy: { id: 'asc' },
  },
  refunds: {
    select: { amountMinor: true, target: true, status: true, tender: true, reason: true },
    orderBy: { id: 'asc' },
  },
  documents: { orderBy: { id: 'asc' } },
  heldOrder: {
    select: {
      bookings: {
        where: { status: BookingStatus.held },
        select: { holdExpiresAt: true, ...COURT_SELECT },
        orderBy: { id: 'asc' },
      },
    },
  },
} satisfies Prisma.PaymentSelect

type MyPaymentRow = Prisma.PaymentGetPayload<{ select: typeof MY_PAYMENT_SELECT }>

const STATUS_OUTCOMES: Record<PaymentStatus, PaymentOutcomeEnum> = {
  [PaymentStatus.created]: PaymentOutcomeEnum.PENDING,
  [PaymentStatus.pending]: PaymentOutcomeEnum.PENDING,
  [PaymentStatus.paid]: PaymentOutcomeEnum.PAID,
  [PaymentStatus.cancelled]: PaymentOutcomeEnum.CANCELLED,
  [PaymentStatus.failed]: PaymentOutcomeEnum.FAILED,
}

const unique = (values: readonly (string | null)[]): string[] => [
  ...new Set(values.flatMap((value) => (value === null ? [] : [value]))),
]

/**
 * The stamp, the time of the switch, is on the whole payment, but a court already under way then stays settled by it, as the
 * switch's own walk reads it (`voidTestPayments`): gateway money only for a charge paid before its court ended. It did pay.
 */
const paidForSomethingPlayed = (row: MyPaymentRow, voidedAt: Date): boolean =>
  row.parts.some(({ booking, orderDuePart }) => {
    if (booking === null || booking.startsAt > voidedAt) return false
    if (row.tender !== Tender.gateway) return true
    return orderDuePart.purpose === DuePartPurpose.charge && row.paidAt !== null && booking.endsAt > row.paidAt
  })

@Injectable()
export class PaymentMapper {
  constructor(private readonly desk: DeskPaymentsMapper) {}

  mapMyPaymentToDto(row: MyPaymentRow): MyPaymentDto {
    const lateMoney = row.refunds.some((refund) => refund.reason === RefundReason.payment_too_late)
    // All of it found nothing left to settle: going back as surplus, it paid for nothing (§2.5).
    const surplusMinor = row.refunds
      .filter((refund) => refund.reason === RefundReason.surplus && refund.status !== RefundStatus.failed)
      .reduce((sum, refund) => sum + refund.amountMinor, 0)
    const lines = row.parts.flatMap((part) => part.order.lines)
    const topUp = lines.some((line) => line.kind === OrderLineKind.credit_top_up)
    // Test money the switch to live took back paid for nothing, and the booking owes again. A top-up has its own wording.
    const voided = row.testCreditVoidedAt !== null && !topUp && !paidForSomethingPlayed(row, row.testCreditVoidedAt)
    const product = lines.find((line) => line.kind === OrderLineKind.product)
    const [membership] = product?.memberships ?? []
    return {
      id: row.id,
      status: row.status,
      outcome: this.outcomeOf(row.status, lateMoney || surplusMinor >= row.amountMinor, voided),
      tender: row.tender,
      invoiceAllowed: invoiceAllowed(row),
      items: this.itemsOf(row),
      amountMinor: row.amountMinor,
      currency: row.currency,
      createdAt: row.createdAt,
      paidAt: row.paidAt,
      orderIds: unique(row.parts.map((part) => part.orderId)),
      bookingIds: unique(row.parts.map((part) => part.bookingId)),
      heldOrderId: row.heldOrderId,
      redirectUrl: LIVE_PAYMENT_STATUSES.includes(row.status) ? row.redirectUrl : null,
      holdExpiresAt: row.heldOrder?.bookings[0]?.holdExpiresAt ?? null,
      documents: row.documents.map((document) => this.desk.mapDocumentToDto(document)),
      refunds: row.refunds.map(({ amountMinor, target, status, tender, reason }) => ({
        amountMinor,
        target,
        status,
        tender,
        reason,
      })),
      topUp,
      productName: product?.label ?? null,
      productKind: product?.product?.kind ?? null,
      membership: membership
        ? { startsOn: toLocalDate(membership.startsOn), endsOn: toLocalDate(membership.endsOn) }
        : null,
      creditDrawMinor: row.creditReservedMinor,
    }
  }

  private outcomeOf(status: PaymentStatus, lateMoney: boolean, voided: boolean): PaymentOutcomeEnum {
    if (lateMoney) return PaymentOutcomeEnum.RETURNED
    return voided ? PaymentOutcomeEnum.FAILED : STATUS_OUTCOMES[status]
  }

  /** A held order's payment has no parts until it is paid, and its courts are what it is for. */
  private itemsOf(row: MyPaymentRow): MyPaymentItemDto[] {
    if (row.parts.length > 0)
      return row.parts.map(({ orderDuePart, booking }) => ({
        purpose: orderDuePart.purpose,
        activityName: booking?.activity.name ?? null,
        resourceName: booking?.resource.name ?? null,
        bookingStatus: booking?.status ?? null,
      }))
    return (row.heldOrder?.bookings ?? []).map(({ activity, resource, status }) => ({
      purpose: DuePartPurpose.charge,
      activityName: activity.name,
      resourceName: resource.name,
      bookingStatus: status,
    }))
  }

  mapArrayMyPaymentToDto(rows: readonly MyPaymentRow[]): MyPaymentDto[] {
    return rows.map((row) => this.mapMyPaymentToDto(row))
  }
}
