import { ApiProperty } from '@nestjs/swagger'
import { IsInt, Max, Min } from 'class-validator'

import { Currency, Tender } from '../../../generated/prisma'
import type { LocalDate } from '../../catalogue/availability/local-time'
import { BillingDocumentDto } from '../../common/dto/billing-document.dto'
import { GetPaginatedDto } from '../../common/dto/paginator.dto'
import { ProductKindEnum } from '../../products/holdings/holdings.enum'
import { AMOUNT_MAX } from '../desk/desk-payments.dto'
import { PayOnlineDto } from '../payments.dto'
import { CreditEntryKindEnum, CreditEntryMethodEnum } from './credit.enum'

/** `POST /me/wallet/top-ups` (credit design §2.3): the server decides whether this amount may be topped up. */
export class WalletTopUpReqDto extends PayOnlineDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX)
  amountMinor: number
}

export class CreditCustomRangeDto {
  @ApiProperty({ type: 'integer' })
  minMinor: number

  @ApiProperty({ type: 'integer' })
  maxMinor: number
}

/** What the centre lets a customer top up; no presets and no range means it offers none. */
export class CreditTopUpOptionsDto {
  @ApiProperty({ type: 'integer', isArray: true })
  presetsMinor: number[]

  @ApiProperty({ type: CreditCustomRangeDto, nullable: true })
  custom: CreditCustomRangeDto | null
}

export class WalletTopUpDto extends CreditTopUpOptionsDto {
  /** The gateway can take it: an active account, the company details, an e-mail or phone of this customer. */
  @ApiProperty()
  online: boolean
}

/** The figure the customer saw: `POST /me/orders/:orderId/credit-spend` and `POST /me/debts/credit-spend` take no amount. */
export class CreditSpendReqDto {
  @ApiProperty({ minimum: 1, type: 'integer' })
  @IsInt()
  @Min(1)
  expectedMinor: number
}

/** CRD-3, CRD-6 (credit design §4): the customer's money at this centre and the rules that decide its sentences. */
export class WalletDto {
  @ApiProperty({ type: 'integer' })
  balanceMinor: number

  /** The balance less what a payment in flight reserves. */
  @ApiProperty({ type: 'integer' })
  availableMinor: number

  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  /** The last day of the credit (`YYYY-MM-DD`, centre-local); null with no rule or no balance. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: LocalDate | null

  @ApiProperty({ type: 'integer', nullable: true })
  expiryMonths: number | null

  @ApiProperty()
  payoutAllowed: boolean

  /** The deposit to hold (BKG-7), only while the customer's late cancellations reach the rule. */
  @ApiProperty({ type: 'integer', nullable: true })
  depositMinor: number | null

  @ApiProperty({ type: 'integer' })
  debtMinor: number

  @ApiProperty({ type: WalletTopUpDto })
  topUp: WalletTopUpDto
}

export class CreditEntryBookingDto {
  @ApiProperty()
  activityName: string

  @ApiProperty()
  resourceName: string

  @ApiProperty()
  startsAt: Date
}

/** One transaction on the account (credit design §2.10). Never a staff name. */
/** What a wallet row bought: the client words it from `kind` ("Permanentka Squash 10×"). */
export class CreditEntryProductDto {
  @ApiProperty({ enum: ProductKindEnum, enumName: 'ProductKind' })
  kind: ProductKindEnum

  /** The line's name as sold. Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string
}

export class CreditEntryDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  at: Date

  /** Positive in, negative out. */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ enum: CreditEntryKindEnum, enumName: 'CreditEntryKind' })
  kind: CreditEntryKindEnum

  @ApiProperty({ enum: CreditEntryMethodEnum, enumName: 'CreditEntryMethod', nullable: true })
  method: CreditEntryMethodEnum | null

  @ApiProperty({ type: CreditEntryBookingDto, nullable: true })
  booking: CreditEntryBookingDto | null

  @ApiProperty({ type: CreditEntryProductDto, nullable: true })
  product: CreditEntryProductDto | null

  /** Only on a payout, which has no other home. */
  @ApiProperty({ type: BillingDocumentDto, nullable: true })
  document: BillingDocumentDto | null
}

export class CreditEntryPage extends GetPaginatedDto(CreditEntryDto) {}

export class CreditLastTopUpDto {
  @ApiProperty()
  at: Date

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ enum: Tender, enumName: 'Tender', nullable: true })
  tender: Tender | null
}

/** The same account as the reception reads it (credit design §4). */
export class CustomerCreditDto {
  @ApiProperty({ type: 'integer' })
  balanceMinor: number

  @ApiProperty({ type: 'integer' })
  availableMinor: number

  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: LocalDate | null

  @ApiProperty({ type: CreditLastTopUpDto, nullable: true })
  lastTopUp: CreditLastTopUpDto | null

  @ApiProperty({ type: CreditTopUpOptionsDto })
  topUp: CreditTopUpOptionsDto

  @ApiProperty()
  payoutAllowed: boolean

  /** What a cash payout of `availableMinor` hands over: the payout's own rounding (payments design §2.11). */
  @ApiProperty({ type: 'integer' })
  payoutCashMinor: number

  /** What expiry took and nothing has put back; 0 offers no restore. */
  @ApiProperty({ type: 'integer' })
  restorableMinor: number
}

export class RestoreExpiredReqDto {
  /** The figure the admin saw: a restore always puts back the whole net, so another figure means it changed. */
  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  expectedMinor: number
}
