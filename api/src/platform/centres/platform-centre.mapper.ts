import { Injectable } from '@nestjs/common'

import { Centre, CentreStatus, Currency, Language, Prisma } from '../../../generated/prisma'
import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from '../../centre/centre-context.enum'
import { BASE_DESIGN } from '../../site/look/base-design'
import { CentreModuleColumns, MODULE_COLUMNS_SELECT, moduleSetOf, modulesOffOf } from '../../tenancy/centre-modules'
import { CreateCentreDto, PlatformCentreDto } from './platform-centre.dto'
import { CentreAdminStatusEnum } from './platform-centre.enum'

/** The centre columns a platform answer is built from. */
export type PlatformCentre = Pick<
  Centre,
  | 'id'
  | 'name'
  | 'slug'
  | 'customDomain'
  | 'status'
  | 'suspendedAt'
  | 'currency'
  | 'defaultLanguage'
  | 'timezone'
  | 'createdAt'
> &
  CentreModuleColumns

/** The select that reads a `PlatformCentre`. */
export const CENTRE_SELECT = {
  id: true,
  name: true,
  slug: true,
  customDomain: true,
  status: true,
  suspendedAt: true,
  currency: true,
  defaultLanguage: true,
  timezone: true,
  createdAt: true,
  ...MODULE_COLUMNS_SELECT,
} as const satisfies Prisma.CentreSelect

export interface PlatformCentreExtra {
  /** `CentreAdminStatusEnum` by centre id; a centre missing from the map has no admin. */
  adminStatuses: Map<string, CentreAdminStatusEnum>
  /** The first `CENTRE_BASE_DOMAINS` entry: a centre without a custom domain is served at `<slug>.<it>`. */
  baseDomain: string
}

interface CentreCreateExtra {
  /** The acting platform admin's UserAccount id (NFR-11). */
  updatedBy: string
}

const STATUSES: Record<CentreStatus, CentreStatusEnum> = {
  [CentreStatus.active]: CentreStatusEnum.ACTIVE,
  [CentreStatus.suspended]: CentreStatusEnum.SUSPENDED,
  [CentreStatus.prelive]: CentreStatusEnum.PRELIVE,
}
const CURRENCY_DTOS: Record<Currency, CurrencyEnum> = {
  [Currency.CZK]: CurrencyEnum.CZK,
  [Currency.EUR]: CurrencyEnum.EUR,
}
const LANGUAGE_DTOS: Record<Language, LanguageEnum> = { [Language.cs]: LanguageEnum.CS, [Language.en]: LanguageEnum.EN }
const CURRENCIES: Record<CurrencyEnum, Currency> = {
  [CurrencyEnum.CZK]: Currency.CZK,
  [CurrencyEnum.EUR]: Currency.EUR,
}
const LANGUAGES: Record<LanguageEnum, Language> = { [LanguageEnum.CS]: Language.cs, [LanguageEnum.EN]: Language.en }
const CENTRE_STATUSES: Record<CentreStatusEnum, CentreStatus> = {
  [CentreStatusEnum.ACTIVE]: CentreStatus.active,
  [CentreStatusEnum.SUSPENDED]: CentreStatus.suspended,
  [CentreStatusEnum.PRELIVE]: CentreStatus.prelive,
}

/**
 * The base design (design §7: a new centre starts with it). The base defines no secondary colour, so a new centre's
 * secondary is the base's own strong accent until its admin picks one (site look, ADM-1).
 */
/** The base design's colours: what a new centre's site starts with (PLT-1, and every trial). */
export const BASE_LOOK = { accentColor: BASE_DESIGN.light.accent, secondaryColor: BASE_DESIGN.light.accentStrong }

@Injectable()
export class PlatformCentreMapper {
  mapPlatformCentreToDto(centre: PlatformCentre, extra: PlatformCentreExtra): PlatformCentreDto {
    return {
      id: centre.id,
      name: centre.name,
      slug: centre.slug,
      customDomain: centre.customDomain,
      webHost: centre.customDomain ?? `${centre.slug}.${extra.baseDomain}`,
      status: STATUSES[centre.status],
      suspendedAt: centre.suspendedAt,
      currency: CURRENCY_DTOS[centre.currency],
      defaultLanguage: LANGUAGE_DTOS[centre.defaultLanguage],
      timezone: centre.timezone,
      adminStatus: extra.adminStatuses.get(centre.id) ?? CentreAdminStatusEnum.NONE,
      modulesOff: modulesOffOf(moduleSetOf(centre)),
      createdAt: centre.createdAt,
    }
  }

  mapArrayPlatformCentreToDto(centres: PlatformCentre[], extra: PlatformCentreExtra): PlatformCentreDto[] {
    return centres.map((centre) => this.mapPlatformCentreToDto(centre, extra))
  }

  mapCentreStatusFromDto(status: CentreStatusEnum): CentreStatus {
    return CENTRE_STATUSES[status]
  }

  /** The centre, active, with its `CentreSite`: the base look, the address, `termsVersion` 1 (the column default). */
  createCentreFromDto(dto: CreateCentreDto, extra: CentreCreateExtra): Prisma.CentreCreateInput {
    return {
      name: dto.name,
      slug: dto.slug,
      customDomain: dto.customDomain,
      currency: CURRENCIES[dto.currency],
      defaultLanguage: LANGUAGES[dto.defaultLanguage],
      timezone: dto.timezone,
      updatedBy: extra.updatedBy,
      site: {
        create: {
          ...BASE_LOOK,
          addressStreet: dto.addressStreet,
          addressPostalCode: dto.addressPostalCode,
          addressCity: dto.addressCity,
          updatedBy: extra.updatedBy,
        },
      },
    }
  }
}
