import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsEnum, IsUUID, Matches, ValidateIf } from 'class-validator'

import { ImageDto } from '../../documents/image.dto'
import { FontPairEnum } from './site-look.enum'

/** `#RRGGBB`, upper case: the `centre_site_colours_hex` CHECK, published so generated clients validate it (XC-19). */
const HEX_PATTERN = '^#[0-9A-F]{6}$'
const HEX = new RegExp(HEX_PATTERN)

/** Either case is accepted and stored upper case (design §7). */
const UpperCase = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value))

export class LookColoursDto {
  @ApiProperty({ pattern: HEX_PATTERN, example: '#0F7C6E' })
  @UpperCase()
  @Matches(HEX)
  accent: string

  @ApiProperty({ pattern: HEX_PATTERN, example: '#F2C14E' })
  @UpperCase()
  @Matches(HEX)
  secondary: string
}

export class UpdateSiteLookDto extends LookColoursDto {
  @ApiProperty({ enum: FontPairEnum, enumName: 'FontPair' })
  @IsEnum(FontPairEnum)
  fontPair: FontPairEnum

  /** An uploaded `centre_logo` Document of this centre (unlinked or the current one), or null for no logo. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  logoDocumentId: string | null
}

/** One scheme of the derived palette (rule R2); every value is `#RRGGBB`. */
export class SchemePaletteDto {
  @ApiProperty({ pattern: HEX_PATTERN })
  accent: string

  @ApiProperty({ pattern: HEX_PATTERN })
  onAccent: string

  @ApiProperty({ pattern: HEX_PATTERN })
  accentTint: string

  @ApiProperty({ pattern: HEX_PATTERN })
  accentStrong: string

  /** Focus and selection rings, availability dots, links and text buttons: 4.5:1 on canvas and surface. */
  @ApiProperty({ pattern: HEX_PATTERN })
  accentInk: string

  @ApiProperty({ pattern: HEX_PATTERN })
  secondary: string

  @ApiProperty({ pattern: HEX_PATTERN })
  onSecondary: string
}

export class SchemePalettesDto {
  @ApiProperty({ type: SchemePaletteDto })
  light: SchemePaletteDto

  @ApiProperty({ type: SchemePaletteDto })
  dark: SchemePaletteDto
}

export class ColourSuggestionDto {
  @ApiProperty({ pattern: HEX_PATTERN })
  value: string

  /** Floored to 2 decimals. */
  @ApiProperty()
  contrast: number
}

/** Rule R1 for one colour as entered. Ratios are floored to 2 decimals. */
export class ColourCheckDto {
  @ApiProperty({ pattern: HEX_PATTERN })
  value: string

  @ApiProperty()
  readable: boolean

  /** White or the hue ink, whichever contrasts more. */
  @ApiProperty({ pattern: HEX_PATTERN })
  onColour: string

  @ApiProperty()
  contrastWithWhite: number

  @ApiProperty()
  contrastWithInk: number

  /** The dark-scheme fill of a readable accent; null for the secondary. */
  @ApiProperty({ type: String, nullable: true, pattern: HEX_PATTERN })
  darkValue: string | null

  /** The nearest readable lightness of the same hue, when the colour is not readable. */
  @ApiProperty({ type: ColourSuggestionDto, nullable: true })
  suggestion: ColourSuggestionDto | null
}

export class LookCheckDto {
  @ApiProperty({ type: ColourCheckDto })
  accent: ColourCheckDto

  @ApiProperty({ type: ColourCheckDto })
  secondary: ColourCheckDto

  /** Null when either colour is not readable. */
  @ApiProperty({ type: SchemePalettesDto, nullable: true })
  palette: SchemePalettesDto | null
}

/** The look as the admin edits it. */
export class SiteLookDto {
  @ApiProperty({ pattern: HEX_PATTERN })
  accent: string

  @ApiProperty({ pattern: HEX_PATTERN })
  secondary: string

  @ApiProperty({ enum: FontPairEnum, enumName: 'FontPair' })
  fontPair: FontPairEnum

  /** The published logo's Document id: what `PUT /site/look` sends back as `logoDocumentId` to keep it. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  logoDocumentId: string | null

  @ApiProperty({ type: ImageDto, nullable: true })
  logo: ImageDto | null

  @ApiProperty({ type: LookCheckDto })
  check: LookCheckDto
}

/** The look as every page applies it (centre-context): never fails, a stored unreadable colour reads as its suggestion. */
export class CentreLookDto {
  @ApiProperty({ enum: FontPairEnum, enumName: 'FontPair' })
  fontPair: FontPairEnum

  @ApiProperty({ type: ImageDto, nullable: true })
  logo: ImageDto | null

  @ApiProperty({ type: SchemePalettesDto })
  palette: SchemePalettesDto
}
