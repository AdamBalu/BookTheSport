import { Injectable } from '@nestjs/common'

import { BookingStatus, OrderLineKind, PaymentStatus, Prisma, RefundReason } from '../../generated/prisma'
import { DeskPaymentsMapper } from './desk/desk-payments.mapper'
import { MyPaymentDto, PaymentOutcomeEnum } from './payments.dto'

/** What a customer's own payment answers read. */
export const MY_PAYMENT_SELECT = {
  id: true,
  status: true,
  amountMinor: true,
  currency: true,
  createdAt: true,
  paidAt: true,
  heldOrderId: true,
  parts: {
    select: {
      orderId: true,
      bookingId: true,
      order: { select: { lines: { where: { kind: OrderLineKind.credit_top_up }, select: { id: true }, take: 1 } } },
    },
    orderBy: { id: 'asc' },
  },
  refunds: { select: { amountMinor: true, target: true, status: true, reason: true }, orderBy: { id: 'asc' } },
  documents: { orderBy: { id: 'asc' } },
  heldOrder: {
    select: {
      bookings: { where: { status: BookingStatus.held }, select: { holdExpiresAt: true }, orderBy: { id: 'asc' } },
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

@Injectable()
export class PaymentMapper {
  constructor(private readonly desk: DeskPaymentsMapper) {}

  mapMyPaymentToDto(row: MyPaymentRow): MyPaymentDto {
    const lateMoney = row.refunds.some((refund) => refund.reason === RefundReason.payment_too_late)
    return {
      id: row.id,
      status: row.status,
      outcome: lateMoney ? PaymentOutcomeEnum.RETURNED : STATUS_OUTCOMES[row.status],
      amountMinor: row.amountMinor,
      currency: row.currency,
      createdAt: row.createdAt,
      paidAt: row.paidAt,
      orderIds: unique(row.parts.map((part) => part.orderId)),
      bookingIds: unique(row.parts.map((part) => part.bookingId)),
      heldOrderId: row.heldOrderId,
      holdExpiresAt: row.heldOrder?.bookings[0]?.holdExpiresAt ?? null,
      documents: row.documents.map((document) => this.desk.mapDocumentToDto(document)),
      refunds: row.refunds.map(({ amountMinor, target, status }) => ({ amountMinor, target, status })),
      topUp: row.parts.some((part) => part.order.lines.length > 0),
    }
  }

  mapArrayMyPaymentToDto(rows: readonly MyPaymentRow[]): MyPaymentDto[] {
    return rows.map((row) => this.mapMyPaymentToDto(row))
  }
}
