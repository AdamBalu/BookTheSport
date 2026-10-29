import { contrastRatio, fromOklch, mix, type Oklch, toOklch } from 'src/utils/color'

import { mockupTokens, tokens } from './tokens'

export type CentreBrand = { accent: string; secondary: string | null; tertiary: string | null }

type SchemeBrand = { accent: string; onAccent: string; accentTint: string; accentStrong: string }
export type BrandPalette = { light: SchemeBrand; dark: SchemeBrand }

const LIGHT_TINT_AMOUNT = 0.07
const DARK_TINT_AMOUNT = 0.18

const base: BrandPalette = {
  light: {
    accent: tokens.color.light.accent,
    onAccent: tokens.color.light.onAccent,
    accentTint: tokens.color.light.accentTint,
    accentStrong: mockupTokens.color.light.accentStrong,
  },
  dark: {
    accent: tokens.color.dark.accent,
    onAccent: tokens.color.dark.onAccent,
    accentTint: tokens.color.dark.accentTint,
    accentStrong: mockupTokens.color.dark.accentStrong,
  },
}

// Each derived step keeps the lightness offset and chroma ratio the base pair has, applied to the new hue.
const stepFrom = (from: string, to: string) => {
  const a = toOklch(from)
  const b = toOklch(to)
  return (color: Oklch): Oklch => ({
    l: color.l + (b.l - a.l),
    c: a.c > 0 ? (color.c * b.c) / a.c : color.c,
    h: color.h,
  })
}

const darkStep = stepFrom(base.light.accent, base.dark.accent)
const lightStrongStep = stepFrom(base.light.accent, base.light.accentStrong)
const darkStrongStep = stepFrom(base.dark.accent, base.dark.accentStrong)
const baseInk = toOklch(base.dark.onAccent)

// WCAG: white text on dark accents, a near-black ink of the accent's hue on light ones.
const pickOnAccent = (accent: string, ink: string) => {
  const white = tokens.color.light.onAccent
  return contrastRatio(accent, white) >= contrastRatio(accent, ink) ? white : ink
}

export const deriveBrand = (accent: string): BrandPalette => {
  if (accent.toUpperCase() === base.light.accent) return base
  const lightAccent = toOklch(accent)
  const darkAccent = darkStep(lightAccent)
  const ink = fromOklch({ ...baseInk, h: lightAccent.h })
  const dark = fromOklch(darkAccent)
  return {
    light: {
      accent: accent.toUpperCase(),
      onAccent: pickOnAccent(accent, ink),
      accentTint: mix(accent, tokens.color.light.surface, LIGHT_TINT_AMOUNT),
      accentStrong: fromOklch(lightStrongStep(lightAccent)),
    },
    dark: {
      accent: dark,
      onAccent: pickOnAccent(dark, ink),
      accentTint: mix(dark, tokens.color.dark.surface, DARK_TINT_AMOUNT),
      accentStrong: fromOklch(darkStrongStep(darkAccent)),
    },
  }
}
