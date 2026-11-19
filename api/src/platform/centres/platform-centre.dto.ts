import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsEmail, IsEnum, IsIn, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator'

import { CentreStatusEnum, CurrencyEnum, LanguageEnum } from '../../centre/centre-context.enum'
import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { IsPlainEmail } from '../../common/validation/is-plain-email.decorator'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CITY_MAX, POSTAL_CODE_MAX, STREET_MAX } from '../../site/details/site-details.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { CentreAdminStatusEnum } from './platform-centre.enum'

const NAME_MAX = 120
const SEARCH_MAX = 120
/** RFC 5321's path limit. */
const EMAIL_MAX = 254
const DOMAIN_MAX = 253
/** The `centre_slug_format` CHECK (and `CentreResolver`'s copy of it). */
const SLUG_FORMAT = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
/**
 * Two labels or more, each 1–63 of `[a-z0-9-]` not starting or ending with `-`: a subset of `CentreResolver`'s
 * DOMAIN_FORMAT, so every accepted domain resolves (a single label or `a..b` never would).
 */
const DOMAIN_FORMAT = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/
const TIME_ZONES = Intl.supportedValuesOf('timeZone')

/** A single-line text: NFC, line breaks and tabs folded into one space, trimmed (like the site details, XC-19). */
export const SingleLine = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .normalize('NFC')
          .replace(/\s*[\t\r\n]+\s*/g, ' ')
          .trim()
      : value,
  )

/** Domains compare case-insensitively (Review Focus 5): trimmed and lower-cased before any check. */
const LowerCase = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))

export class PlatformCentreQueryDto extends PaginatedQuery {
  /** Part of the name, slug or custom domain, case-insensitive; blank = no filter. */
  @ApiProperty({ required: false, maxLength: SEARCH_MAX })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(SEARCH_MAX)
  search?: string

  @ApiProperty({ required: false, enum: CentreStatusEnum, enumName: 'CentreStatus' })
  @NotRequired()
  @IsEnum(CentreStatusEnum)
  status?: CentreStatusEnum
}

/** A centre as the platform console lists it: configuration and aggregates only, never a person (XC-20). */
export class PlatformCentreDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  slug: string

  @ApiProperty({ type: String, nullable: true })
  customDomain: string | null

  /** The custom domain, else `<slug>.<first CENTRE_BASE_DOMAINS entry>`; no scheme, no port. */
  @ApiProperty()
  webHost: string

  @ApiProperty({ enum: CentreStatusEnum, enumName: 'CentreStatus' })
  status: CentreStatusEnum

  @ApiProperty({ type: Date, nullable: true })
  suspendedAt: Date | null

  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  defaultLanguage: LanguageEnum

  /** IANA time zone. */
  @ApiProperty()
  timezone: string

  @ApiProperty({ enum: CentreAdminStatusEnum, enumName: 'CentreAdminStatus' })
  adminStatus: CentreAdminStatusEnum

  /** What is switched off here, in the console's order (centre modules design §3). */
  @ApiProperty({ enum: CentreModuleEnum, enumName: 'CentreModule', isArray: true })
  modulesOff: CentreModuleEnum[]

  @ApiProperty()
  createdAt: Date
}

export class PlatformCentreSummaryDto {
  @ApiProperty()
  active: number

  @ApiProperty()
  suspended: number

  @ApiProperty()
  prelive: number
}

/** `POST /platform/centres` (PLT-1). The centre starts with the base design; its first admin is invited. */
export class CreateCentreDto {
  @ApiProperty({ minLength: 1, maxLength: NAME_MAX })
  @SingleLine()
  @IsString()
  @Length(1, NAME_MAX)
  @NoControlCharacters()
  name: string

  /** Lower case, digits and inner hyphens; not reserved (400 CENTRE_SLUG_RESERVED). */
  @ApiProperty({ pattern: SLUG_FORMAT.source })
  @IsString()
  @Matches(SLUG_FORMAT)
  slug: string

  /**
   * In addition to the subdomain, never instead of it. Lower-cased; not the platform host and not equal to or under a
   * centre base domain (400 CENTRE_DOMAIN_NOT_ALLOWED).
   */
  @ApiProperty({ type: String, nullable: true, maxLength: DOMAIN_MAX, pattern: DOMAIN_FORMAT.source })
  @LowerCase()
  @ValidateIf((_dto, value) => value !== null)
  @IsString()
  @MaxLength(DOMAIN_MAX)
  @Matches(DOMAIN_FORMAT)
  customDomain: string | null

  @ApiProperty({ minLength: 1, maxLength: STREET_MAX })
  @SingleLine()
  @IsString()
  @Length(1, STREET_MAX)
  @NoControlCharacters()
  addressStreet: string

  @ApiProperty({ minLength: 1, maxLength: POSTAL_CODE_MAX })
  @SingleLine()
  @IsString()
  @Length(1, POSTAL_CODE_MAX)
  @NoControlCharacters()
  addressPostalCode: string

  @ApiProperty({ minLength: 1, maxLength: CITY_MAX })
  @SingleLine()
  @IsString()
  @Length(1, CITY_MAX)
  @NoControlCharacters()
  addressCity: string

  /** Invited as the centre's first admin; never answered back (XC-20). */
  @ApiProperty({ maxLength: EMAIL_MAX })
  @IsEmail()
  @IsPlainEmail()
  @MaxLength(EMAIL_MAX)
  firstAdminEmail: string

  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  @IsEnum(CurrencyEnum)
  currency: CurrencyEnum

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  @IsEnum(LanguageEnum)
  defaultLanguage: LanguageEnum

  /** IANA time zone, as `Intl.supportedValuesOf('timeZone')` lists them. */
  @ApiProperty({ example: 'Europe/Prague' })
  @IsString()
  @IsIn(TIME_ZONES, { message: 'timezone must be a supported IANA time zone.' })
  timezone: string
}

/** `POST /platform/centres/{centreId}/admin-invitation`: a pending invitation with this e-mail is resent. */
export class AdminInvitationDto {
  @ApiProperty({ maxLength: EMAIL_MAX })
  @IsEmail()
  @IsPlainEmail()
  @MaxLength(EMAIL_MAX)
  email: string
}
