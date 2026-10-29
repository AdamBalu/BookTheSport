import type { ColourCheckDto, LookColoursDto, SiteLookDto } from 'src/api/model'

const WHITE = '#FFFFFF'
/** The current logo's Document id: null without a logo, undefined when the api sent a logo without its id. */
export const currentLogoId = (look: SiteLookDto): string | null | undefined =>
  look.logo && !look.logoDocumentId ? undefined : look.logoDocumentId

export const sameColours = (a: LookColoursDto, b: LookColoursDto) =>
  a.accent === b.accent && a.secondary === b.secondary

export const textOnColourIsWhite = (check: ColourCheckDto) => check.onColour === WHITE

export const textContrast = (check: ColourCheckDto) =>
  textOnColourIsWhite(check) ? check.contrastWithWhite : check.contrastWithInk

// Floored, never rounded: a rejected 4.47 must not read as "4.5 : 1" (design §7).
export const formatRatio = (ratio: number, language: string) =>
  new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    Math.floor(ratio * 10) / 10,
  )
