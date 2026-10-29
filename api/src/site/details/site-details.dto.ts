import { ApiProperty } from '@nestjs/swagger'
import { IsEmail, ValidateIf } from 'class-validator'

import { IsNumberOrNull } from '../../common/validation/is-number-or-null.decorator'
import { IsStringOrNull } from '../../common/validation/is-string-or-null.decorator'
import { PHONE_MAX } from '../../customer/customer.dto'
import { ImageDto } from '../../documents/image.dto'

/** Design §5. All plain text, rendered as text only (XC-19); empty strings are saved as null. */
const TAGLINE_MAX = 120
const DESCRIPTION_MAX = 600
const STREET_MAX = 120
const POSTAL_CODE_MAX = 12
const CITY_MAX = 80
const ADDRESS_NOTE_MAX = 120
const EMAIL_MAX = 254
const TEXT_MAX = 50_000

/** `PUT /site/details`: every field is required, `null` clears it (a full replacement, last write wins). */
export class UpdateSiteDetailsDto {
  @ApiProperty({ type: String, nullable: true, maxLength: TAGLINE_MAX })
  @IsStringOrNull({ maxLength: TAGLINE_MAX })
  tagline: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: DESCRIPTION_MAX })
  @IsStringOrNull({ maxLength: DESCRIPTION_MAX })
  description: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: STREET_MAX })
  @IsStringOrNull({ maxLength: STREET_MAX })
  addressStreet: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: POSTAL_CODE_MAX })
  @IsStringOrNull({ maxLength: POSTAL_CODE_MAX })
  addressPostalCode: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: CITY_MAX })
  @IsStringOrNull({ maxLength: CITY_MAX })
  addressCity: string | null

  /** E.g. "parkování zdarma". */
  @ApiProperty({ type: String, nullable: true, maxLength: ADDRESS_NOTE_MAX })
  @IsStringOrNull({ maxLength: ADDRESS_NOTE_MAX })
  addressNote: string | null

  /** The map point: both or neither (400 MAP_LOCATION_INCOMPLETE). */
  @ApiProperty({ type: Number, nullable: true, minimum: -90, maximum: 90 })
  @IsNumberOrNull({ min: -90, max: 90 })
  latitude: number | null

  @ApiProperty({ type: Number, nullable: true, minimum: -180, maximum: 180 })
  @IsNumberOrNull({ min: -180, max: 180 })
  longitude: number | null

  /** As entered; saved as E.164 with the centre's default region (400 INVALID_PHONE). */
  @ApiProperty({ type: String, nullable: true, maxLength: PHONE_MAX })
  @IsStringOrNull({ maxLength: PHONE_MAX })
  contactPhone: string | null

  /** Saved lower-cased. */
  @ApiProperty({ type: String, nullable: true, maxLength: EMAIL_MAX, format: 'email' })
  @IsStringOrNull({ maxLength: EMAIL_MAX })
  // null and '' (saved as null) skip the e-mail check; anything else, a missing field included, is validated.
  @ValidateIf((_dto, value) => value !== null && !(typeof value === 'string' && value.trim() === ''))
  @IsEmail()
  contactEmail: string | null

  /** A change of the normalised text (line endings, trailing spaces) increments `termsVersion`. */
  @ApiProperty({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsStringOrNull({ maxLength: TEXT_MAX })
  termsText: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsStringOrNull({ maxLength: TEXT_MAX })
  rulesText: string | null

  @ApiProperty({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsStringOrNull({ maxLength: TEXT_MAX })
  privacyText: string | null
}

/** The centre's public details as the admin edits them. */
export class SiteDetailsDto {
  @ApiProperty({ type: String, nullable: true })
  tagline: string | null

  @ApiProperty({ type: String, nullable: true })
  description: string | null

  @ApiProperty({ type: String, nullable: true })
  addressStreet: string | null

  @ApiProperty({ type: String, nullable: true })
  addressPostalCode: string | null

  @ApiProperty({ type: String, nullable: true })
  addressCity: string | null

  @ApiProperty({ type: String, nullable: true })
  addressNote: string | null

  @ApiProperty({ type: Number, nullable: true })
  latitude: number | null

  @ApiProperty({ type: Number, nullable: true })
  longitude: number | null

  /** E.164. */
  @ApiProperty({ type: String, nullable: true })
  contactPhone: string | null

  @ApiProperty({ type: String, nullable: true })
  contactEmail: string | null

  @ApiProperty({ type: String, nullable: true })
  termsText: string | null

  @ApiProperty({ type: String, nullable: true })
  rulesText: string | null

  @ApiProperty({ type: String, nullable: true })
  privacyText: string | null

  /** Onboarding records the version a customer accepted. */
  @ApiProperty()
  termsVersion: number

  @ApiProperty({ type: Date, nullable: true })
  termsUpdatedAt: Date | null

  /** The static map of the location (© OpenStreetMap contributors); null until one was rendered. */
  @ApiProperty({ type: ImageDto, nullable: true })
  mapImage: ImageDto | null
}
