import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean } from 'class-validator'

import { Currency } from '../../../generated/prisma'
import { ErasureBlockerEnum } from './erasure.enum'

/** `POST /customers/:customerId/anonymise`. */
export class AnonymiseCustomerDto {
  /** The centre admin leaves a debt as an anonymous figure; otherwise it refuses (design §2.3.1). */
  @ApiProperty()
  @IsBoolean()
  acceptDebt: boolean
}

/**
 * `GET /customers/:customerId/erasure-preview`: what the anonymise dialog needs. Of the login, only whether one exists:
 * staff of one centre never learn whether the customer has a profile at another (XC-3).
 */
export class CustomerErasurePreviewDto {
  @ApiProperty({ type: 'integer' })
  upcomingBookings: number

  @ApiProperty({ type: 'integer' })
  debtMinor: number

  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  @ApiProperty({ enum: ErasureBlockerEnum, enumName: 'ErasureBlocker', isArray: true })
  blockers: ErasureBlockerEnum[]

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
