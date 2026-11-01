import { ApiProperty } from '@nestjs/swagger'
import { IsEnum } from 'class-validator'

import {
  BookingStatus,
  DuePartPurpose,
  PaymentStatus,
  ProductKind,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../generated/prisma'
import { PaymentChannelEnum } from '../booking/bookings/booking-payment.service'
import { BillingDocumentDto } from '../common/dto/billing-document.dto'

/** What the return page and "Moje platby" say happened; `returned` = late money went back. */
export enum PaymentOutcomeEnum {
  PENDING = 'pending',
  PAID = 'paid',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
  RETURNED = 'returned',
}

/** Paying later online (payments design §2.12): the amounts come from the server (XC-8). */
export class PayOnlineDto {
  @ApiProperty({ enum: PaymentChannelEnum, enumName: 'PaymentChannel' })
  @IsEnum(PaymentChannelEnum)
  channel: PaymentChannelEnum
}

export class PaymentStartDto {
  @ApiProperty({ format: 'uuid' })
  paymentId: string

  @ApiProperty()
  redirectUrl: string

  @ApiProperty({ type: Date, nullable: true })
  holdExpiresAt: Date | null
}

export class MyPaymentRefundDto {
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ enum: RefundTarget, enumName: 'RefundTarget' })
  target: RefundTarget

  @ApiProperty({ enum: RefundStatus, enumName: 'RefundStatus' })
  status: RefundStatus

  /** How the money goes back: "Zadáno" only for the gateway. Null on a refund to credit. */
  @ApiProperty({ enum: Tender, enumName: 'Tender', nullable: true })
  tender: Tender | null

  @ApiProperty({ enum: RefundReason, enumName: 'RefundReason' })
  reason: RefundReason
}

/** What one share of a payment paid for, for the customer's own list (G-P6). */
export class MyPaymentItemDto {
  @ApiProperty({ enum: DuePartPurpose, enumName: 'DuePartPurpose' })
  purpose: DuePartPurpose

  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: String, nullable: true })
  resourceName: string | null

  /** Which fee it is: a cancelled booking's or a no-show's. */
  @ApiProperty({ enum: BookingStatus, enumName: 'BookingStatus', nullable: true })
  bookingStatus: BookingStatus | null
}

export class MyPaymentMembershipDto {
  @ApiProperty({ example: '2026-11-02' })
  startsOn: string

  @ApiProperty({ example: '2027-11-01' })
  endsOn: string
}

export class MyPaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status: PaymentStatus

  @ApiProperty({ enum: PaymentOutcomeEnum, enumName: 'PaymentOutcome' })
  outcome: PaymentOutcomeEnum

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty()
  currency: string

  @ApiProperty({ type: Date })
  createdAt: Date

  @ApiProperty({ type: Date, nullable: true })
  paidAt: Date | null

  @ApiProperty({ enum: Tender, enumName: 'Tender' })
  tender: Tender

  /** False once the money went back: late money, or nothing left of it (409 `INVOICE_NOT_AVAILABLE`). */
  @ApiProperty()
  invoiceAllowed: boolean

  /** The shares it paid; a held order's courts while its payment is in flight. */
  @ApiProperty({ type: [MyPaymentItemDto] })
  items: MyPaymentItemDto[]

  @ApiProperty({ type: [String] })
  orderIds: string[]

  @ApiProperty({ type: [String] })
  bookingIds: string[]

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  heldOrderId: string | null

  /** The gateway's page while the payment is in flight, so the customer can go back to it; null before it answered. */
  @ApiProperty({ type: String, nullable: true })
  redirectUrl: string | null

  /** While the held order is still held; the time the customer has left to retry. */
  @ApiProperty({ type: Date, nullable: true })
  holdExpiresAt: Date | null

  @ApiProperty({ type: [BillingDocumentDto] })
  documents: BillingDocumentDto[]

  @ApiProperty({ type: [MyPaymentRefundDto] })
  refunds: MyPaymentRefundDto[]

  /** The money went on the customer's credit: the return page says so and reads the new balance (credit design §4). */
  @ApiProperty()
  topUp: boolean

  /** Raw text (XC-19): what this payment bought, as sold; null when it paid for no product (passes design §8.3). */
  @ApiProperty({ type: String, nullable: true })
  productName: string | null

  /** What kind of thing it bought; null as `productName`. */
  @ApiProperty({ enum: ProductKind, enumName: 'ProductKind', nullable: true })
  productKind: ProductKind | null

  /** The membership it bought, once paid: its period, since a renewal starts after the current one. */
  @ApiProperty({ type: MyPaymentMembershipDto, nullable: true })
  membership: MyPaymentMembershipDto | null

  /** What credit pays beside this gateway payment, posted when it is paid. Zero for anything else. */
  @ApiProperty({ type: 'integer' })
  creditDrawMinor: number
}
