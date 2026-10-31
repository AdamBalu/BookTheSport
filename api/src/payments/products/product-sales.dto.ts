import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsUUID, Max, Min, ValidateNested } from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'
import { HoldingMembershipDto, HoldingPassDto, HoldingVoucherDto } from '../../products/holdings/holdings.dto'
import { RecordedPaymentsDto } from '../desk/desk-payments.dto'

/** Beyond any desk sum, and well inside the columns' int4. */
const AMOUNT_MAX = 100_000_000
const SALE_TENDERS_MAX = 2

/** What pays for a product at the desk. Credit joins with task V14; a voucher never buys anything sold (passes §7). */
export enum ProductSaleTenderEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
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
