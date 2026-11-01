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
}
