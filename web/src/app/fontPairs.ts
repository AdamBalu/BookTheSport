import { tokens } from './tokens'

import type { FontPair } from 'src/api/model'

type FontPairFamilies = { heading: string; body: string; labelKey: string; captionKey: string }

const SANS_FALLBACK = 'system-ui, sans-serif'
const SERIF_FALLBACK = 'Georgia, serif'

// @fontsource-variable registers each family as "<Name> Variable" (app/fonts.ts imports their @font-face rules).
const MANROPE = `'Manrope Variable', ${tokens.font.family}`
const INTER = `'Inter Variable', ${SANS_FALLBACK}`

export const DEFAULT_FONT_PAIR: FontPair = 'manrope'

export const FONT_PAIRS: Record<FontPair, FontPairFamilies> = {
  manrope: {
    heading: MANROPE,
    body: MANROPE,
    labelKey: 'look.fontPair.manrope',
    captionKey: 'look.fontPairCaption.manrope',
  },
  outfit_inter: {
    heading: `'Outfit Variable', ${SANS_FALLBACK}`,
    body: INTER,
    labelKey: 'look.fontPair.outfitInter',
    captionKey: 'look.fontPairCaption.outfitInter',
  },
  sora_source_sans_3: {
    heading: `'Sora Variable', ${SANS_FALLBACK}`,
    body: `'Source Sans 3 Variable', ${SANS_FALLBACK}`,
    labelKey: 'look.fontPair.soraSourceSans3',
    captionKey: 'look.fontPairCaption.soraSourceSans3',
  },
  fraunces_inter: {
    heading: `'Fraunces Variable', ${SERIF_FALLBACK}`,
    body: INTER,
    labelKey: 'look.fontPair.frauncesInter',
    captionKey: 'look.fontPairCaption.frauncesInter',
  },
}

export const CZECH_SLOVAK_LETTERS = 'ěščřžýáíéůúťďňľĺŕôä'
