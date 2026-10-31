import { ApiProperty } from '@nestjs/swagger'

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

  @ApiProperty({ type: [HoldingAllowanceDto] })
  allowances: HoldingAllowanceDto[]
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

  /** A membership's dates if bought today; null for the other kinds. */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-02' })
  startsOnIfBought: string | null

  @ApiProperty({ type: String, nullable: true, example: '2027-11-01' })
  endsOnIfBought: string | null
}
