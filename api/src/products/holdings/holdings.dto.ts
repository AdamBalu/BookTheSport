import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsInt, IsString, IsUUID, Length, Max, Min, NotEquals } from 'class-validator'

import { PassAdjustReason } from '../../../generated/prisma'
import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { ProductItemDto } from '../catalogue/products.dto'
import { ProductKindEnum } from '../catalogue/products.enum'
import { HoldingMembershipStateEnum, HoldingPassStateEnum, HoldingVoucherStateEnum } from './holdings.enum'

export class HoldingAllowanceDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  activityId: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  activityName: string

  @ApiProperty()
  bookable: boolean

  @ApiProperty()
  usesGranted: number

  @ApiProperty()
  remaining: number

  @ApiProperty()
  minutesPerUse: number
}

export class HoldingPassDto {
  @ApiProperty()
  id: string

  /** As sold (XC-26). Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ example: '2026-11-02' })
  validFrom: string

  @ApiProperty({ type: String, nullable: true, example: '2027-05-01' })
  validUntil: string | null

  @ApiProperty({ enum: HoldingPassStateEnum, enumName: 'HoldingPassState' })
  state: HoldingPassStateEnum

  /** A membership's free time: it goes with its membership and holds no value. */
  @ApiProperty()
  fromMembership: boolean

  /** Whether "Vrátit a zrušit" applies: sold here, not voided, with value left. The amount is the void's preview. */
  @ApiProperty()
  refundable: boolean

  /** Whether the void with no money applies: from the old system, not voided, with a use or value left. */
  @ApiProperty()
  importedVoidable: boolean

  @ApiProperty({ type: [HoldingAllowanceDto] })
  allowances: HoldingAllowanceDto[]
}

/** Far beyond any pass; the columns are int4. */
const PASS_USES_MAX = 1000

export class DrawPassReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  allowanceId: string

  @ApiProperty({ type: 'integer', minimum: 1, maximum: PASS_USES_MAX })
  @IsInt()
  @Min(1)
  @Max(PASS_USES_MAX)
  uses: number

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string
}

export class AdjustPassReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  allowanceId: string

  /** Minus takes uses off, plus gives them back. */
  @ApiProperty({ type: 'integer', minimum: -PASS_USES_MAX, maximum: PASS_USES_MAX })
  @IsInt()
  @NotEquals(0)
  @Min(-PASS_USES_MAX)
  @Max(PASS_USES_MAX)
  delta: number

  @ApiProperty({ enum: PassAdjustReason, enumName: 'PassAdjustReason' })
  @IsEnum(PassAdjustReason)
  reason: PassAdjustReason

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string
}

export class HoldingMembershipDto {
  @ApiProperty()
  id: string

  /** As sold (XC-26). Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  periodMonths: number

  @ApiProperty({ example: '2026-11-02' })
  startsOn: string

  @ApiProperty({ example: '2027-11-01' })
  endsOn: string

  @ApiProperty({ enum: HoldingMembershipStateEnum, enumName: 'HoldingMembershipState' })
  state: HoldingMembershipStateEnum

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  groupName: string

  @ApiProperty({ type: Number, nullable: true })
  horizonDays: number | null

  @ApiProperty({ type: Number, nullable: true })
  freeMinutes: number | null

  /** The product to buy again, while it is on sale where the caller is: the account online, the desk at the desk. */
  @ApiProperty({ type: String, nullable: true })
  renewProductId: string | null

  /** Whether the void with no money applies: from the old system, not voided. */
  @ApiProperty()
  importedVoidable: boolean
}

/** Never a code or a hash (VOU-3). */
export class HoldingVoucherDto {
  @ApiProperty()
  id: string

  /** As sold (XC-26). Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  /** Null until the code exists. */
  @ApiProperty({ type: String, nullable: true })
  last4: string | null

  @ApiProperty()
  faceValueMinor: number

  @ApiProperty()
  remainingMinor: number

  @ApiProperty({ type: String, nullable: true, example: '2027-05-01' })
  validUntil: string | null

  @ApiProperty({ enum: HoldingVoucherStateEnum, enumName: 'HoldingVoucherState' })
  state: HoldingVoucherStateEnum

  /** Whether its PDF can be downloaded: one brought from an old system or seeded has none (404). */
  @ApiProperty()
  hasPdf: boolean
}

/** Usable first, then what ended in the last 12 months. */
export class HoldingsDto {
  @ApiProperty({ type: [HoldingPassDto] })
  passes: HoldingPassDto[]

  @ApiProperty({ type: [HoldingMembershipDto] })
  memberships: HoldingMembershipDto[]

  @ApiProperty({ type: [HoldingVoucherDto] })
  vouchers: HoldingVoucherDto[]
}

/** A voucher from the old system, which no customer's card lists (passes design §9.5). Never a code or a hash (VOU-3). */
export class ImportedVoucherDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: String, nullable: true })
  last4: string | null

  @ApiProperty()
  remainingMinor: number

  @ApiProperty({ type: String, nullable: true, format: 'date', example: '2027-11-01' })
  validUntil: string | null
}

/** Only the last four: a whole code in a query string would reach the access logs. */
export class ImportedVouchersQuery extends PaginatedQuery {
  @ApiProperty({ required: false, minLength: 4, maxLength: 4 })
  @NotRequired()
  @IsString()
  @Length(4, 4)
  last4?: string
}

/** The days a start can be chosen from, by the centre's calendar. */
export class StartChoiceDto {
  @ApiProperty({ format: 'date', example: '2026-11-02' })
  earliest: string

  /** Null: staff, on a product with no last day of its own, have no limit. */
  @ApiProperty({ type: String, nullable: true, format: 'date', example: '2027-01-31' })
  latest: string | null
}

export class ProductDatesQuery {
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  validFrom: string
}

export class DeskProductDatesQuery extends ProductDatesQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId: string
}

/** What a purchase starting on the chosen day gives this customer. The browser computes no validity of its own. */
export class ProductDatesDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  startsOn: string

  /** Null: a pass with no limit. */
  @ApiProperty({ type: String, nullable: true, format: 'date', example: '2027-05-31' })
  endsOn: string | null

  /** A membership that has to wait for the group's running one, so `startsOn` is later than the day chosen. */
  @ApiProperty()
  laterThanChosen: boolean
}

export class ShopProductDto {
  @ApiProperty()
  id: string

  @ApiProperty({ enum: ProductKindEnum, enumName: 'ProductKind' })
  kind: ProductKindEnum

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  priceMinor: number

  @ApiProperty({ type: Number, nullable: true })
  validityMonths: number | null

  @ApiProperty({ type: String, nullable: true, example: '2027-03-31' })
  validUntilDate: string | null

  @ApiProperty({ type: Number, nullable: true })
  periodMonths: number | null

  @ApiProperty({ type: [ProductItemDto] })
  items: ProductItemDto[]

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  grantsGroupName: string | null

  @ApiProperty({ type: Number, nullable: true })
  horizonDays: number | null

  @ApiProperty({ type: Number, nullable: true })
  freeMinutes: number | null

  @ApiProperty({ type: Number, nullable: true })
  voucherValueMinor: number | null

  /** The caller's membership of this group that a purchase would follow; always null at the desk, which names no customer. */
  @ApiProperty({ type: String, nullable: true })
  renewsMembershipId: string | null

  /** Null: its start can't be chosen here. */
  @ApiProperty({ type: StartChoiceDto, nullable: true })
  startChoice: StartChoiceDto | null

  /** A membership's dates if bought today; null for the other kinds. */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-02' })
  startsOnIfBought: string | null

  @ApiProperty({ type: String, nullable: true, example: '2027-11-01' })
  endsOnIfBought: string | null
}
