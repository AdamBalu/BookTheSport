import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsString, Length, Matches } from 'class-validator'

import { PaymentProvider } from '../../../generated/prisma'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'

/** No `:` (it would break Basic auth) and no `|` (it separates the cipher's bound values). */
const MERCHANT_ID = /^[A-Za-z0-9._-]{1,64}$/
const SECRET_MAX = 256

/** Never the secret or its ciphertext (payments design §4). */
export class PaymentGatewayAccountDto {
  @ApiProperty({ enum: PaymentProvider, enumName: 'PaymentProvider' })
  provider: PaymentProvider

  @ApiProperty()
  merchantIdMasked: string

  @ApiProperty()
  testMode: boolean

  @ApiProperty()
  secretChangedAt: Date
}

/** What the screen shows. The setup facts are readable with no account: the portal needs them before the first connect. */
export class PaymentGatewayDto {
  @ApiProperty({ type: PaymentGatewayAccountDto, nullable: true })
  account: PaymentGatewayAccountDto | null

  @ApiProperty()
  notifyUrl: string

  @ApiProperty({ type: [String] })
  serverIps: string[]

  @ApiProperty()
  liveAllowed: boolean
}

/** What the switch to live would take back now (credit design §2.9): the switch itself, rolled back. */
export class PaymentGatewayModePreviewDto {
  /** Courts still to come that test money, or a holding bought with it, paid for: they go back to unpaid. */
  @ApiProperty()
  futureBookingCount: number

  /** Debts test money settled, and the test share of a holding part-paid with real money: owed again. */
  @ApiProperty()
  debtCount: number

  @ApiProperty()
  creditMinor: number

  /** Passes, vouchers and memberships bought with test money: voided. */
  @ApiProperty()
  holdingCount: number
}

export class PutPaymentGatewayDto {
  @IsString()
  @Matches(MERCHANT_ID)
  @ApiProperty({ pattern: MERCHANT_ID.source })
  merchantId: string

  @IsString()
  @Length(1, SECRET_MAX)
  @NoControlCharacters()
  @ApiProperty({ minLength: 1, maxLength: SECRET_MAX, writeOnly: true })
  secret: string
}

export class PatchPaymentGatewayModeDto {
  @IsBoolean()
  @ApiProperty()
  testMode: boolean
}

export class PaymentGatewayTestDto {
  /** False: the gateway refused the stored credentials, or our server's IP. */
  @ApiProperty()
  ok: boolean

  @ApiProperty({ type: [String] })
  methods: string[]
}
