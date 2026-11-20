import { Injectable } from '@nestjs/common'

import { Centre, CentreKind, CentreStatus, Currency, Language } from '../../generated/prisma'
import { SiteLook, SiteLookMapper } from '../site/look/site-look.mapper'
import { CentreModuleSet } from '../tenancy/centre-modules'
import { CentreContextDto, CentreOffersDto } from './centre-context.dto'
import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from './centre-context.enum'

const STATUSES: Record<CentreStatus, CentreStatusEnum> = {
  active: CentreStatusEnum.ACTIVE,
  suspended: CentreStatusEnum.SUSPENDED,
  prelive: CentreStatusEnum.PRELIVE,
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
  constructor(private readonly looks: SiteLookMapper) {}

  mapCentreContextToDto(
    centre: Centre & { site: SiteLook | null },
    offers: CentreOffersDto,
    modules: CentreModuleSet,
    paymentsTestMode: boolean,
  ): CentreContextDto {
    return {
      id: centre.id,
      slug: centre.slug,
      name: centre.name,
      status: STATUSES[centre.status],
      suspended: centre.status === CentreStatus.suspended,
      prelive: centre.status === CentreStatus.prelive,
      currency: CURRENCIES[centre.currency],
      defaultLanguage: LANGUAGES[centre.defaultLanguage],
      timezone: centre.timezone,
      look: centre.site ? this.looks.mapCentreLookToDto(centre.site) : null,
      offers,
      modules: { ...modules },
      paymentsTestMode,
      trial: centre.kind === CentreKind.trial && centre.trialExpiresAt ? { expiresAt: centre.trialExpiresAt } : null,
    }
  }

  /** The boot script body: `window.__CENTRE_CONTEXT__=<json|null>;` with every script-unsafe character escaped. */
  mapCentreContextToScript(context: CentreContextDto | null): string {
    const json = JSON.stringify(context).replace(SCRIPT_UNSAFE, (char) => SCRIPT_ESCAPES[char] ?? char)
    return `window.__CENTRE_CONTEXT__=${json};`
  }
}
