/**
 * The curated font pairs (design §4, ADR-0026 draft): heading / body families, all SIL OFL 1.1. The api enum is the
 * list; the web keeps an exhaustive record of it. Stored as text without a CHECK (ERD Choice 25).
 */
export enum FontPairEnum {
  MANROPE = 'manrope',
  OUTFIT_INTER = 'outfit_inter',
  SORA_SOURCE_SANS_3 = 'sora_source_sans_3',
  FRAUNCES_INTER = 'fraunces_inter',
}

/** The default pair, and what an unknown stored key reads as. */
export const DEFAULT_FONT_PAIR = FontPairEnum.MANROPE
