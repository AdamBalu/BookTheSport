import { Injectable } from '@nestjs/common'

import { CentreSite, Document } from '../../../generated/prisma'
import { ImageMapper } from '../../documents/image.mapper'
import { checkColour, derivePalette, readableColour } from './palette'
import { CentreLookDto, LookCheckDto, SiteLookDto } from './site-look.dto'
import { DEFAULT_FONT_PAIR, FontPairEnum } from './site-look.enum'

/** A centre site as the look reads it: its logo Document joined. */
export type SiteLook = Pick<CentreSite, 'accentColor' | 'secondaryColor' | 'fontPairKey'> & {
  logoDocument: Pick<Document, 'id' | 'imageWidth' | 'imageHeight'> | null
}

const FONT_PAIRS: ReadonlyMap<string, FontPairEnum> = new Map(Object.values(FontPairEnum).map((pair) => [pair, pair]))

/** An unknown stored key (a pair removed from the list) reads as the default: no migration needed (ERD Choice 25). */
const fontPairOf = (key: string): FontPairEnum => FONT_PAIRS.get(key) ?? DEFAULT_FONT_PAIR

/** The palette is derived on every read and never stored (ERD Choice 24); the rules live in `palette.ts`. */
@Injectable()
export class SiteLookMapper {
  constructor(private readonly images: ImageMapper) {}

  mapLookCheckToDto(accent: string, secondary: string): LookCheckDto {
    const accentCheck = checkColour(accent, 'accent')
    const secondaryCheck = checkColour(secondary, 'secondary')
    const readable = accentCheck.readable && secondaryCheck.readable
    return {
      accent: accentCheck,
      secondary: secondaryCheck,
      palette: readable ? derivePalette(accentCheck.value, secondaryCheck.value) : null,
    }
  }

  mapSiteLookToDto(site: SiteLook): SiteLookDto {
    return {
      accent: site.accentColor,
      secondary: site.secondaryColor,
      fontPair: fontPairOf(site.fontPairKey),
      logoDocumentId: site.logoDocument?.id ?? null,
      logo: site.logoDocument ? this.images.mapDocumentToImageDto(site.logoDocument) : null,
      check: this.mapLookCheckToDto(site.accentColor, site.secondaryColor),
    }
  }

  /** Reading never fails (design §2): a stored colour that does not pass R1 reads as its suggestion. */
  mapCentreLookToDto(site: SiteLook): CentreLookDto {
    return {
      fontPair: fontPairOf(site.fontPairKey),
      logo: site.logoDocument ? this.images.mapDocumentToImageDto(site.logoDocument) : null,
      palette: derivePalette(
        readableColour(site.accentColor, 'accent'),
        readableColour(site.secondaryColor, 'secondary'),
      ),
    }
  }
}
