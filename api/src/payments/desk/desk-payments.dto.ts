import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { PaymentStatus, Tender } from '../../../generated/prisma'
import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { RefundDto } from '../refunds/refunds.dto'
import { DeskTenderEnum, DeskTopUpTenderEnum, DueKindEnum, WriteOffReasonEnum } from './desk-payments.enum'

const ITEMS_MAX = 50
const TENDERS_MAX = 4
const CODE_MAX = 64
/** Beyond any desk sum, and well inside the columns' int4. */
export const AMOUNT_MAX = 100_000_000
const WRITE_OFF_NOTE_MAX = 200
const COMPANY_NAME_MAX = 200
const ADDRESS_LINE_MAX = 200
const ADDRESS_LINES_MAX = 4

export class RecordPaymentItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  duePartId: string

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  bookingId: string | null

  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX)
  amountMinor: number
}

export class DeskPreviewTenderReqDto {
  @ApiProperty({ enum: DeskTenderEnum, enumName: 'DeskTender' })
  @IsEnum(DeskTenderEnum)
  tender: DeskTenderEnum

  /** The sum in the order's money: what it settles. Cash is rounded from it (payments design §2.11). */
  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX)
  amountMinor: number

  @ApiProperty({ type: 'integer', minimum: 1, required: false })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX)
  tenderedMinor?: number
}

export class RecordPaymentTenderDto extends DeskPreviewTenderReqDto {
  /** A voucher's code (`DeskTenderEnum.VOUCHER` only). Goes through `CodeGate`; never logged, stored or answered. */
  @ApiProperty({ required: false, maxLength: CODE_MAX })
  @NotRequired()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code?: string
}

/** What the dialog has before it records; the client computes nothing that counts (XC-8). */
export class DeskPaymentPreviewReqDto {
  @ApiProperty({ type: [RecordPaymentItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ITEMS_MAX)
  @ValidateNested({ each: true })
  @Type(() => RecordPaymentItemDto)
  items: RecordPaymentItemDto[]

  @ApiProperty({ type: [DeskPreviewTenderReqDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TENDERS_MAX)
  @ValidateNested({ each: true })
  @Type(() => DeskPreviewTenderReqDto)
  tenders: DeskPreviewTenderReqDto[]
}

export class RecordPaymentsDto extends DeskPaymentPreviewReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ type: [RecordPaymentTenderDto] })
  @ValidateNested({ each: true })
  @Type(() => RecordPaymentTenderDto)
  declare tenders: RecordPaymentTenderDto[]
}

export class DeskPaymentPreviewTenderDto {
  @ApiProperty({ enum: DeskTenderEnum, enumName: 'DeskTender' })
  tender: DeskTenderEnum

  @ApiProperty({ type: 'integer' })
  dueMinor: number

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  roundingMinor: number

  /** Null until something is tendered, and while what is tendered does not cover the sum. */
  @ApiProperty({ type: 'integer', nullable: true })
  changeMinor: number | null
}

export class DeskPaymentPreviewDto {
  @ApiProperty({ type: [DeskPaymentPreviewTenderDto] })
  tenders: DeskPaymentPreviewTenderDto[]

  @ApiProperty({ type: 'integer' })
  totalMinor: number
}

export class BillingDocumentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  number: string

  @ApiProperty({ enum: ['receipt', 'invoice', 'credit_note'], enumName: 'BillingDocumentKind' })
  kind: 'receipt' | 'invoice' | 'credit_note'

  @ApiProperty()
  issuedAt: Date

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty()
  currency: string

  @ApiProperty()
  testMode: boolean

  /** The PDF is there to download (rendered after commit, payments design §2.13). */
  @ApiProperty()
  ready: boolean
}

export class RecordedPaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: Tender, enumName: 'Tender' })
  tender: Tender

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  roundingMinor: number

  @ApiProperty({ type: 'integer', nullable: true })
  tenderedMinor: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  changeMinor: number | null

  @ApiProperty({ type: BillingDocumentDto })
  receipt: BillingDocumentDto
}

export class RecordedPaymentsDto {
  @ApiProperty({ type: [RecordedPaymentDto] })
  payments: RecordedPaymentDto[]
}

export class DeskDueQuery {
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  customerId?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  bookingId?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  orderId?: string
}

export class OpenItemsQuery extends PaginatedQuery {}

export class DeskCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** The fixed label for an anonymised profile. */
  @ApiProperty()
  name: string

  @ApiProperty()
  anonymised: boolean
}

export class DeskDueItemDto {
  @ApiProperty({ format: 'uuid' })
  duePartId: string

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  bookingId: string | null

  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ enum: DueKindEnum, enumName: 'DueKind' })
  kind: DueKindEnum

  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: String, nullable: true })
  resourceName: string | null

  @ApiProperty({ type: Date, nullable: true })
  startsAt: Date | null

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

export class DeskDueDto {
  @ApiProperty({ type: DeskCustomerDto })
  customer: DeskCustomerDto

  @ApiProperty({ type: [DeskDueItemDto] })
  items: DeskDueItemDto[]

  @ApiProperty()
  currency: string

  /** What the payer can draw now, less any live reservation (credit design §2.4); null for an anonymised person. */
  @ApiProperty({ type: 'integer', nullable: true })
  creditAvailableMinor: number | null
}

export class OpenItemDto extends DeskDueItemDto {
  @ApiProperty({ type: DeskCustomerDto })
  customer: DeskCustomerDto

  @ApiProperty()
  dueAt: Date
}

export class DeskRefundDto extends RefundDto {
  /** Only to staff who may refund (payments design §4). */
  @ApiProperty({ type: String, nullable: true })
  note: string | null
}

export class DeskPaymentPartDto {
  @ApiProperty({ format: 'uuid' })
  duePartId: string

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  bookingId: string | null

  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ type: 'integer' })
  amountMinor: number
}

export class DeskPaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: Tender, enumName: 'Tender' })
  tender: Tender

  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status: PaymentStatus

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  roundingMinor: number

  @ApiProperty({ type: 'integer', nullable: true })
  tenderedMinor: number | null

  @ApiProperty()
  currency: string

  @ApiProperty({ type: Date, nullable: true })
  paidAt: Date | null

  @ApiProperty()
  testMode: boolean

  @ApiProperty({ type: DeskCustomerDto })
  customer: DeskCustomerDto

  @ApiProperty({ type: String, nullable: true })
  recordedByName: string | null

  @ApiProperty({ type: [DeskPaymentPartDto] })
  parts: DeskPaymentPartDto[]

  /** In the order's money: the amount less its rounding and every refund that has not failed (plan P13). */
  @ApiProperty({ type: 'integer' })
  refundableMinor: number

  @ApiProperty({ type: [DeskRefundDto] })
  refunds: DeskRefundDto[]

  @ApiProperty({ type: [BillingDocumentDto] })
  documents: BillingDocumentDto[]
}

/** `POST /reception/customers/:customerId/credit/top-ups` (credit design §2.3): one tender, a whole unit of the currency. */
export class DeskTopUpReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX)
  amountMinor: number

  @ApiProperty({ enum: DeskTopUpTenderEnum, enumName: 'DeskTopUpTender' })
  @IsEnum(DeskTopUpTenderEnum)
  tender: DeskTopUpTenderEnum
}

/**
 * `POST /reception/customers/:customerId/credit/payouts` (credit design §2.7): all that is available, never part of it.
 * `expectedMinor` is the figure the dialog shows; 409 `CREDIT_CHANGED [availableMinor]` when it no longer holds.
 */
export class DeskPayoutReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  expectedMinor: number

  @ApiProperty({ enum: DeskTopUpTenderEnum, enumName: 'DeskTopUpTender' })
  @IsEnum(DeskTopUpTenderEnum)
  tender: DeskTopUpTenderEnum
}

export class DeskTopUpDto {
  @ApiProperty({ type: DeskPaymentDto })
  payment: DeskPaymentDto

  /** The balance after it, for the card. */
  @ApiProperty({ type: 'integer' })
  balanceMinor: number
}

/** Digits and shape only, no register lookup (payments design §2.13). */
export class InvoiceRequestDto {
  @ApiProperty({ minLength: 1, maxLength: COMPANY_NAME_MAX })
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMPANY_NAME_MAX)
  @NoControlCharacters()
  companyName: string

  @ApiProperty({ pattern: '^\\d{8}$' })
  @IsString()
  @Matches(/^\d{8}$/)
  ico: string

  @ApiProperty({ required: false, pattern: '^[A-Z]{2}\\d{8,12}$' })
  @NotRequired()
  @IsString()
  @Matches(/^[A-Z]{2}\d{8,12}$/)
  dic?: string

  @ApiProperty({ type: [String], minItems: 1, maxItems: ADDRESS_LINES_MAX })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ADDRESS_LINES_MAX)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(ADDRESS_LINE_MAX, { each: true })
  @NoControlCharacters({ each: true })
  addressLines: string[]
}

export class WriteOffDto {
  @ApiProperty({ enum: WriteOffReasonEnum, enumName: 'WriteOffReason' })
  @IsEnum(WriteOffReasonEnum)
  reason: WriteOffReasonEnum

  /** Required with `other`. Free text never reaches an append-only row, so only that it was given is kept. */
  @ApiProperty({ required: false, maxLength: WRITE_OFF_NOTE_MAX })
  @NotRequired()
  @IsString()
  @IsNotEmpty()
  @MaxLength(WRITE_OFF_NOTE_MAX)
  @NoControlCharacters()
  note?: string
}
