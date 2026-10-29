import { ApiProperty } from '@nestjs/swagger'

import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

/** Brand colours as `#RRGGBB` (CHECK-constrained, XC-19). */
export class CentreBrandDto {
  @ApiProperty()
  accent: string

  @ApiProperty()
  secondary: string

  @ApiProperty({ type: String, nullable: true })
  tertiary: string | null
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

  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  defaultLanguage: LanguageEnum

  /** IANA time zone. */
  @ApiProperty()
  timezone: string

  /** `null`: the base design. */
  @ApiProperty({ type: CentreBrandDto, nullable: true })
  brand: CentreBrandDto | null
}
