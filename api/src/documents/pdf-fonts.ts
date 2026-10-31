import { join } from 'node:path'

import { DEFAULT_FONT_PAIR, FontPairEnum } from '../site/look/site-look.enum'

interface PdfFaces {
  heading: string
  body: string
  bold: string
}

const FONT_DIR = join(__dirname, 'fonts')
/** Heading family at 600, body family at 400 and 600 (`scripts/pdf-fonts.py`; Manrope is both of its pair). */
const FACES: Readonly<Record<FontPairEnum, PdfFaces>> = {
  [FontPairEnum.MANROPE]: { heading: 'manrope-600', body: 'manrope-400', bold: 'manrope-600' },
  [FontPairEnum.OUTFIT_INTER]: { heading: 'outfit-600', body: 'inter-400', bold: 'inter-600' },
  [FontPairEnum.SORA_SOURCE_SANS_3]: { heading: 'sora-600', body: 'source-sans-3-400', bold: 'source-sans-3-600' },
  [FontPairEnum.FRAUNCES_INTER]: { heading: 'fraunces-600', body: 'inter-400', bold: 'inter-600' },
}

const isFontPair = (key: string | null): key is FontPairEnum => key !== null && key in FACES

/** The faces of a centre's font pair, or the default pair's when the key is unknown. */
export const pdfFacesOf = (fontPairKey: string | null): PdfFaces =>
  FACES[isFontPair(fontPairKey) ? fontPairKey : DEFAULT_FONT_PAIR]

/** Where a face's file is, in the sources and in `dist` (`nest-cli.json`). */
export const pdfFontFile = (face: string): string => join(FONT_DIR, `${face}.ttf`)
