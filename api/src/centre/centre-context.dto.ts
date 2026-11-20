import { ApiProperty } from '@nestjs/swagger'

import { CentreLookDto } from '../site/look/site-look.dto'
import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

/** What this centre has for its customers, read from its data. Holds nothing of any customer. */
export class CentreOffersDto {
  /** A live pass product, sold online or at the desk. */
  @ApiProperty()
  passes: boolean

  /** A live membership product, sold online or at the desk. */
  @ApiProperty()
  memberships: boolean

  /** A live gift voucher product, sold online or at the desk. */
  @ApiProperty()
  vouchers: boolean

  /** A live gift voucher product, or a voucher that still holds money: a typed code can be a voucher. */
  @ApiProperty()
  voucherCodes: boolean

  /** A discount code that has not ended and is not used up. */
  @ApiProperty()
  discountCodes: boolean

  /** A bookable, live racket sport with a live court: the loader's rally needs one. */
  @ApiProperty()
  racketSport: boolean

  /** A live group a customer joins by showing a document at the desk: the home page's student status line. */
  @ApiProperty()
  documentGroup: boolean
}

/** What this centre has (centre modules design §3). Public, as `offers` is: a flag holds nothing of value. */
export class CentreModulesDto {
  @ApiProperty()
  reservations: boolean

  @ApiProperty()
  passes: boolean

  @ApiProperty()
  vouchers: boolean

  @ApiProperty()
  credit: boolean

  @ApiProperty()
  onlinePayments: boolean

  @ApiProperty()
  studentStatus: boolean

  @ApiProperty()
  benefitCards: boolean

  @ApiProperty()
  checkIn: boolean
}

/** PLT-5: what the web shows of a self-service trial (trial design §3.3): the banner's days left. */
export class CentreTrialDto {
  /** From then on the trial answers as suspended; it is deleted a few days later. */
  @ApiProperty()
  expiresAt: Date
}

export class CentreContextDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  slug: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ enum: CentreStatusEnum, enumName: 'CentreStatus' })
  status: CentreStatusEnum

  /** `status` is `suspended`: the web shows the suspended view in the centre's look (PLT-2). */
  @ApiProperty()
  suspended: boolean

  /** `status` is `prelive`: the public site shows the not-yet-open view, staff get in (data migration design §8.5). */
  @ApiProperty()
  prelive: boolean

  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  defaultLanguage: LanguageEnum

  /** IANA time zone. */
  @ApiProperty()
  timezone: string

  /** The centre's look with its derived palette (design §7); `null`: the base design. */
  @ApiProperty({ type: CentreLookDto, nullable: true })
  look: CentreLookDto | null

  /** What customers are shown at all; a customer's own holdings are shown whatever this says. */
  @ApiProperty({ type: CentreOffersDto })
  offers: CentreOffersDto

  @ApiProperty({ type: CentreModulesDto })
  modules: CentreModulesDto

  /** The active gateway account is in test mode: the web labels the pay buttons as a simulated payment. */
  @ApiProperty()
  paymentsTestMode: boolean

  /** Set for a self-service trial centre (PLT-5); `null` for every real centre. */
  @ApiProperty({ type: CentreTrialDto, nullable: true })
  trial: CentreTrialDto | null
}
