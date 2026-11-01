import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { PaymentChannelEnum } from '../../booking/bookings/booking-payment.service'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import {
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingVoucherDto,
  ShopProductDto,
} from '../../products/holdings/holdings.dto'
import { CreditSpendReqDto } from '../credit/credit.dto'
import { RecordedPaymentsDto } from '../desk/desk-payments.dto'

/** Beyond any desk sum, and well inside the columns' int4. */
const AMOUNT_MAX = 100_000_000
const SALE_TENDERS_MAX = 3

/** What pays for a product at the desk. Credit pays a pass or a membership; a voucher buys nothing sold (passes §7). */
export enum ProductSaleTenderEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
  CREDIT = 'credit',
}

export class ProductSaleTenderDto {
  @ApiProperty({ enum: ProductSaleTenderEnum, enumName: 'ProductSaleTender' })
  @IsEnum(ProductSaleTenderEnum)
  tender: ProductSaleTenderEnum

  /** The sum in the order's money. Cash is rounded from it (payments design §2.11). */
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

export class RecordProductSaleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string

  @ApiProperty({ type: [ProductSaleTenderDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SALE_TENDERS_MAX)
  @ValidateNested({ each: true })
  @Type(() => ProductSaleTenderDto)
  tenders: ProductSaleTenderDto[]

  /** The day a pass or a membership starts: today or later. Absent is today. */
  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validFrom?: string
}

/** `POST /me/product-orders` (passes design §7). What it costs comes from the server (XC-8). */
export class ProductOrderReqDto {
  /** One per purchase the customer means: the same id again answers the same payment, and buys nothing more. */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string

  @ApiProperty({ enum: PaymentChannelEnum, enumName: 'PaymentChannel' })
  @IsEnum(PaymentChannelEnum)
  channel: PaymentChannelEnum

  /** The centre's terms version when 409 TERMS_CONSENT_REQUIRED named it; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true, minimum: 1 })
  @ValidateIf((_dto: ProductOrderReqDto, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  acceptTermsVersion: number | null

  /** Credit drawn first, for a pass or a membership: the figure the shop showed, never an amount of the client's own. */
  @ApiProperty({ type: CreditSpendReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => CreditSpendReqDto)
  credit?: CreditSpendReqDto

  /** The day it starts, where the product lets the customer choose: from today to its `startChoice.latest`. */
  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validFrom?: string
}

/** `GET /me/products`: a product with how this customer can pay for it, now. */
export class MyShopProductDto extends ShopProductDto {
  /** What the credit tile draws (credit design §2.4): the deposit stays out of it, and a voucher is never bought by credit. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditDrawMinor: number

  /** Whether the centre takes online payment at all. Without it, what is listed is what credit pays whole. */
  @ApiProperty()
  gatewayOffered: boolean
}

export class ProductOrderStartDto {
  @ApiProperty({ format: 'uuid' })
  paymentId: string

  /** null when no gateway is needed: credit paid it whole (task V14). */
  @ApiProperty({ type: String, nullable: true })
  redirectUrl: string | null

  /** Whether the holding already exists; otherwise it comes with `PAID`. */
  @ApiProperty()
  fulfilled: boolean
}

export class ProductSaleDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ type: RecordedPaymentsDto })
  payments: RecordedPaymentsDto

  @ApiProperty({ type: HoldingPassDto, nullable: true })
  pass: HoldingPassDto | null

  @ApiProperty({ type: HoldingMembershipDto, nullable: true })
  membership: HoldingMembershipDto | null

  @ApiProperty({ type: HoldingVoucherDto, nullable: true })
  voucher: HoldingVoucherDto | null
}
