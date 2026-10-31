import { ApiProperty } from '@nestjs/swagger'
import { IsEnum } from 'class-validator'

import { PaymentStatus, RefundStatus, RefundTarget } from '../../generated/prisma'
import { PaymentChannelEnum } from '../booking/bookings/booking-payment.service'
import { BillingDocumentDto } from './desk/desk-payments.dto'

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

  @ApiProperty({ type: [String] })
  orderIds: string[]

  @ApiProperty({ type: [String] })
  bookingIds: string[]

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  heldOrderId: string | null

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
}
