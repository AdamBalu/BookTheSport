import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean } from 'class-validator'

import { Currency } from '../../../generated/prisma'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { ErasureBlockerEnum, LoginOutcomeEnum } from './erasure.enum'

/** `POST /customers/:customerId/anonymise`. */
export class AnonymiseCustomerDto {
  /** The centre admin leaves a debt as an anonymous figure; otherwise it refuses (design §2.3.1). */
  @ApiProperty()
  @IsBoolean()
  acceptDebt: boolean

  /** The centre admin leaves a balance as an anonymous figure; otherwise it refuses (payments design §7.4). */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  acceptCredit?: boolean

  /** The centre admin leaves a pass's value with nobody to use it; otherwise it refuses (passes design §9.2). */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  acceptPass?: boolean
}

/** What holds an erasure back at one centre, with the amounts from the server. */
class ErasureCountsDto {
  @ApiProperty({ type: 'integer' })
  upcomingBookings: number

  @ApiProperty({ type: 'integer' })
  debtMinor: number

  /** What the centre still owes this person as credit. */
  @ApiProperty({ type: 'integer' })
  creditMinor: number

  /** What this person's usable passes still hold. */
  @ApiProperty({ type: 'integer' })
  passMinor: number

  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  /** The centre pays credit out at the desk, so the dialog may offer that first (credit design §8.3). */
  @ApiProperty()
  payoutAllowed: boolean

  @ApiProperty({ enum: ErasureBlockerEnum, enumName: 'ErasureBlocker', isArray: true })
  blockers: ErasureBlockerEnum[]
}

/**
 * `GET /customers/:customerId/erasure-preview`: what the anonymise dialog needs. Of the login, only whether one exists:
 * staff of one centre never learn whether the customer has a profile at another (XC-3).
 */
export class CustomerErasurePreviewDto extends ErasureCountsDto {
  /** Duplicates merged into this customer, anonymised with it. */
  @ApiProperty({ type: 'integer' })
  mergedProfiles: number

  @ApiProperty()
  hasLogin: boolean
}

/** `POST /customers/:customerId/anonymise`: when it happened, the same on a retry. Nothing about the login (XC-3). */
export class AnonymisedCustomerDto {
  @ApiProperty()
  anonymisedAt: Date
}

/** One centre of the caller's own: only their counts, never another centre's booking details. */
export class ErasureCentreDto extends ErasureCountsDto {
  @ApiProperty()
  centreName: string

  /** The centre of this request, listed first. */
  @ApiProperty()
  current: boolean
}

/** `GET /me/erasure-preview`: what the delete dialog needs, for both scopes (design §4.2). */
export class ErasurePreviewDto {
  /** The sign-in is too old: the first press signs in again (design §4.1). */
  @ApiProperty()
  reauthRequired: boolean

  @ApiProperty({ type: [ErasureCentreDto] })
  centres: ErasureCentreDto[]

  @ApiProperty({ enum: LoginOutcomeEnum, enumName: 'LoginOutcome' })
  loginAfterThisCentre: LoginOutcomeEnum

  @ApiProperty({ enum: LoginOutcomeEnum, enumName: 'LoginOutcome' })
  loginAfterEverywhere: LoginOutcomeEnum
}

/** `DELETE /me/profile`, `DELETE /me/account`. */
export class ErasureResultDto {
  @ApiProperty()
  loginRemoved: boolean

  @ApiProperty({ enum: LoginOutcomeEnum, enumName: 'LoginOutcome' })
  loginOutcome: LoginOutcomeEnum

  /** The profiles are gone or going, and the login's removal is finishing in the background (design §2.4). */
  @ApiProperty()
  pending: boolean
}
