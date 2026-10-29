import { ApiProperty } from '@nestjs/swagger'

import { ImageDto } from '../../documents/image.dto'

export class PublicAddressDto {
  @ApiProperty({ type: String, nullable: true })
  street: string | null

  @ApiProperty({ type: String, nullable: true })
  postalCode: string | null

  @ApiProperty({ type: String, nullable: true })
  city: string | null

  /** E.g. "parkování zdarma". */
  @ApiProperty({ type: String, nullable: true })
  note: string | null
}

export class PublicLocationDto {
  @ApiProperty()
  latitude: number

  @ApiProperty()
  longitude: number
}

export class PublicTermsDto {
  @ApiProperty()
  text: string

  /** Onboarding records the version a customer accepted. */
  @ApiProperty()
  version: number

  @ApiProperty({ type: Date, nullable: true })
  updatedAt: Date | null
}

/**
 * `GET /site/public` (design §7): the centre's public home and text pages. Every text is plain text: clients render it
 * as text only, never as HTML or markdown (XC-19).
 */
export class PublicSiteDto {
  @ApiProperty({ type: String, nullable: true })
  tagline: string | null

  @ApiProperty({ type: String, nullable: true })
  description: string | null

  /** null: no address field is set. */
  @ApiProperty({ type: PublicAddressDto, nullable: true })
  address: PublicAddressDto | null

  @ApiProperty({ type: PublicLocationDto, nullable: true })
  location: PublicLocationDto | null

  /** The static map of the location, captioned "© OpenStreetMap contributors". */
  @ApiProperty({ type: ImageDto, nullable: true })
  mapImage: ImageDto | null

  /** E.164. */
  @ApiProperty({ type: String, nullable: true })
  contactPhone: string | null

  @ApiProperty({ type: String, nullable: true })
  contactEmail: string | null

  /** In display order. */
  @ApiProperty({ type: [ImageDto] })
  photos: ImageDto[]

  /** null: the centre has no terms text yet. */
  @ApiProperty({ type: PublicTermsDto, nullable: true })
  terms: PublicTermsDto | null

  @ApiProperty({ type: String, nullable: true })
  rulesText: string | null

  @ApiProperty({ type: String, nullable: true })
  privacyText: string | null
}
