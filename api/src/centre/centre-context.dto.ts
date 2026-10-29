import { ApiProperty } from '@nestjs/swagger'

import { CentreLookDto } from '../site/look/site-look.dto'
import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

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

  /** The centre's look with its derived palette (design §7); `null`: the base design. */
  @ApiProperty({ type: CentreLookDto, nullable: true })
  look: CentreLookDto | null
}
