import { ApiProperty } from '@nestjs/swagger'

import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

/** `#RRGGBB`, upper case: the `centre_site_colours_hex` CHECK, published so generated clients validate it (XC-19). */
const BRAND_COLOUR_PATTERN = '^#[0-9A-F]{6}$'

/** Brand colours. A response DTO carries Swagger decorators only; the database CHECK enforces the format. */
export class CentreBrandDto {
  @ApiProperty({ pattern: BRAND_COLOUR_PATTERN })
  accent: string

  @ApiProperty({ pattern: BRAND_COLOUR_PATTERN })
  secondary: string

  @ApiProperty({ type: String, nullable: true, pattern: BRAND_COLOUR_PATTERN })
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
