import { Injectable } from '@nestjs/common'

import { Centre, CentreSite, CentreStatus, Currency, Language } from '../../generated/prisma'
import { CentreBrandDto, CentreContextDto } from './centre-context.dto'
import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

const STATUSES: Record<CentreStatus, CentreStatusEnum> = {
  active: CentreStatusEnum.ACTIVE,
  suspended: CentreStatusEnum.SUSPENDED,
}
const CURRENCIES: Record<Currency, CurrencyEnum> = { CZK: CurrencyEnum.CZK, EUR: CurrencyEnum.EUR }
const LANGUAGES: Record<Language, LanguageEnum> = { cs: LanguageEnum.CS, en: LanguageEnum.EN }

/** Characters that could end the script element or the statement early, as JSON `\uXXXX` escapes (XC-19). */
const SCRIPT_ESCAPES: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
}
const SCRIPT_UNSAFE = /[<>&\u2028\u2029]/g

@Injectable()
export class CentreContextMapper {
  mapCentreContextToDto(centre: Centre & { site: CentreSite | null }): CentreContextDto {
    return {
      id: centre.id,
      slug: centre.slug,
      name: centre.name,
      status: STATUSES[centre.status],
      currency: CURRENCIES[centre.currency],
      defaultLanguage: LANGUAGES[centre.defaultLanguage],
      timezone: centre.timezone,
      brand: centre.site ? this.mapCentreBrandToDto(centre.site) : null,
    }
  }

  /** The boot script body: `window.__CENTRE_CONTEXT__=<json|null>;` with every script-unsafe character escaped. */
  mapCentreContextToScript(context: CentreContextDto | null): string {
    const json = JSON.stringify(context).replace(SCRIPT_UNSAFE, (char) => SCRIPT_ESCAPES[char] ?? char)
    return `window.__CENTRE_CONTEXT__=${json};`
  }

  private mapCentreBrandToDto(site: CentreSite): CentreBrandDto {
    return { accent: site.accentColor, secondary: site.secondaryColor, tertiary: site.tertiaryColor }
  }
}
