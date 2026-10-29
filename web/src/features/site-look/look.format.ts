import type { ColourCheckDto, ImageDto } from 'src/api/model'

const WHITE = '#FFFFFF'
const FILE_ID = /\/files\/([0-9a-f-]{36})$/i

// SiteLookDto carries the logo as an image only; its Document id is the last segment of the served URL.
export const logoDocumentId = (logo: ImageDto | null) => (logo ? (FILE_ID.exec(logo.url)?.[1] ?? null) : null)

export const textOnColourIsWhite = (check: ColourCheckDto) => check.onColour === WHITE

export const textContrast = (check: ColourCheckDto) =>
  textOnColourIsWhite(check) ? check.contrastWithWhite : check.contrastWithInk

// Floored, never rounded: a rejected 4.47 must not read as "4.5 : 1" (design §7).
export const formatRatio = (ratio: number, language: string) =>
  new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    Math.floor(ratio * 10) / 10,
  )
