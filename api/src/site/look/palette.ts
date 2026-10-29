import { BASE_DESIGN } from './base-design'
import { contrastRatio, fromOklch, mix, Oklch, toOklch } from './colour'

/** WCAG AA for normal text. */
const AA_TEXT_CONTRAST = 4.5
const WHITE = '#FFFFFF'
const BLACK = '#000000'
const LIGHT_TINT_AMOUNT = 0.07
const DARK_TINT_AMOUNT = 0.18
/** OKLCH lightness step of every search; each candidate is rechecked after rounding to hex. */
const LIGHTNESS_STEP = 0.005
const MAX_STEPS = Math.ceil(1 / LIGHTNESS_STEP)
/** The dark step never lightens past this (OKLCH L), unless the accent itself is lighter: a yellow stays yellow. */
const DARK_FILL_MAX_LIGHTNESS = 0.85
/** The dark `accentStrong` step stops here unless the fill is lighter: active navigation keeps its hue, never white. */
const DARK_STRONG_MAX_LIGHTNESS = 0.92

type Scheme = 'light' | 'dark'

interface SchemePalette {
  accent: string
  onAccent: string
  accentTint: string
  accentStrong: string
  accentInk: string
  secondary: string
  onSecondary: string
}

export type SchemePalettes = Record<Scheme, SchemePalette>

export interface ColourCheck {
  /** As entered, upper case. */
  value: string
  readable: boolean
  /** White or the hue ink, whichever contrasts more with `value`. */
  onColour: string
  contrastWithWhite: number
  contrastWithInk: number
  /** The dark-scheme fill of a readable accent; null for the secondary (one fill in both schemes). */
  darkValue: string | null
  /** The nearest readable lightness of the same hue, when `value` is not readable. */
  suggestion: { value: string; contrast: number } | null
}

/** Ratios are reported floored to 2 decimals, so a value under 4.5 never reads as 4.50. */
const floor2 = (ratio: number): number => Math.floor(ratio * 100) / 100

// Each derived step keeps the lightness offset and chroma ratio the base pair has, applied to the new hue.
const stepFrom = (from: string, to: string) => {
  const a = toOklch(from)
  const b = toOklch(to)
  return (colour: Oklch): Oklch => ({
    l: colour.l + (b.l - a.l),
    c: a.c > 0 ? (colour.c * b.c) / a.c : colour.c,
    h: colour.h,
  })
}

const darkStep = stepFrom(BASE_DESIGN.light.accent, BASE_DESIGN.dark.accent)
const lightStrongStep = stepFrom(BASE_DESIGN.light.accent, BASE_DESIGN.light.accentStrong)
const darkStrongStep = stepFrom(BASE_DESIGN.dark.accent, BASE_DESIGN.dark.accentStrong)
const BASE_INK = toOklch(BASE_DESIGN.dark.onAccent)

/** Below this OKLCH chroma a colour is grey: its hue angle is noise, so its ink is a neutral grey too. */
const ACHROMATIC_CHROMA = 0.01

/** The hue ink: the lightness and chroma of the base dark `onAccent`, at the colour's own hue (neutral for a grey). */
const hueInk = (hex: string): string => {
  const { c, h } = toOklch(hex)
  return fromOklch({ ...BASE_INK, c: c < ACHROMATIC_CHROMA ? 0 : BASE_INK.c, h })
}

interface OnColour {
  onColour: string
  contrast: number
  withWhite: number
  withInk: number
}

/** Rule R1, measured unrounded: text on the fill is white or the hue ink, whichever contrasts more. */
function onColourOf(hex: string): OnColour {
  const ink = hueInk(hex)
  const withWhite = contrastRatio(hex, WHITE)
  const withInk = contrastRatio(hex, ink)
  return withWhite >= withInk
    ? { onColour: WHITE, contrast: withWhite, withWhite, withInk }
    : { onColour: ink, contrast: withInk, withWhite, withInk }
}

const isReadable = (hex: string): boolean => onColourOf(hex).contrast >= AA_TEXT_CONTRAST

/** Moves the OKLCH lightness one way until `passes` (chroma clamped to sRGB); the colour itself first. */
function moveLightness(hex: string, direction: 1 | -1, passes: (candidate: string) => boolean): string {
  const start = toOklch(hex)
  for (let step = 0; step <= MAX_STEPS; step += 1) {
    const candidate = step === 0 ? hex : fromOklch({ ...start, l: start.l + direction * step * LIGHTNESS_STEP })
    if (passes(candidate)) return candidate
  }
  return direction < 0 ? BLACK : WHITE
}

/** The nearest readable lightness of the same hue on either side; the darker one wins a tie. */
function nearestReadable(hex: string): string | null {
  const start = toOklch(hex)
  for (let step = 1; step <= MAX_STEPS; step += 1) {
    for (const direction of [-1, 1]) {
      const l = start.l + direction * step * LIGHTNESS_STEP
      const candidate = l >= 0 && l <= 1 ? fromOklch({ ...start, l }) : null
      if (candidate && isReadable(candidate)) return candidate
    }
  }
  return null
}

/** Rule R2: marks and accent-coloured text reach 4.5:1 against both the canvas and the surface of the scheme. */
const inkOn = (hex: string, scheme: Scheme): string => {
  const { canvas, surface } = BASE_DESIGN[scheme]
  return moveLightness(
    hex,
    scheme === 'light' ? -1 : 1,
    (candidate) =>
      contrastRatio(candidate, canvas) >= AA_TEXT_CONTRAST && contrastRatio(candidate, surface) >= AA_TEXT_CONTRAST,
  )
}

/** The dark strong step, capped like the dark fill so a light accent's strong text keeps its colour. */
const darkStrongOf = (fill: Oklch): Oklch => {
  const stepped = darkStrongStep(fill)
  return { ...stepped, l: Math.min(stepped.l, Math.max(fill.l, DARK_STRONG_MAX_LIGHTNESS)) }
}

/** Active navigation text on the tint. */
const strongOn = (hex: string, tint: string, scheme: Scheme): string =>
  moveLightness(hex, scheme === 'light' ? -1 : 1, (candidate) => contrastRatio(candidate, tint) >= AA_TEXT_CONTRAST)

/**
 * The dark-scheme fill: the base light→dark step (capped, so a light accent is not washed out to white), then lightened
 * until its `onAccent` passes R1.
 */
const darkAccentOf = (accent: string): string => {
  const light = toOklch(accent)
  const stepped = darkStep(light)
  const l = Math.min(stepped.l, Math.max(light.l, DARK_FILL_MAX_LIGHTNESS))
  return moveLightness(fromOklch({ ...stepped, l }), 1, isReadable)
}

/** Rule R1 for one colour as entered (TEN-3), with the nearest readable suggestion when it fails. */
export function checkColour(hex: string, kind: 'accent' | 'secondary'): ColourCheck {
  const value = hex.toUpperCase()
  const { onColour, contrast, withWhite, withInk } = onColourOf(value)
  const readable = contrast >= AA_TEXT_CONTRAST
  const suggested = readable ? null : nearestReadable(value)
  return {
    value,
    readable,
    onColour,
    contrastWithWhite: floor2(withWhite),
    contrastWithInk: floor2(withInk),
    darkValue: readable && kind === 'accent' ? darkAccentOf(value) : null,
    suggestion: suggested ? { value: suggested, contrast: floor2(onColourOf(suggested).contrast) } : null,
  }
}

/** What a stored colour reads as: itself when readable, else its suggestion (design §2: reading never fails). */
export function readableColour(hex: string, kind: 'accent' | 'secondary'): string {
  const check = checkColour(hex, kind)
  return check.readable ? check.value : (check.suggestion?.value ?? BASE_DESIGN.light.accent)
}

function deriveAccent(accent: string, scheme: Scheme): Omit<SchemePalette, 'secondary' | 'onSecondary'> {
  const base = BASE_DESIGN[scheme]
  if (accent === BASE_DESIGN.light.accent) {
    const { accentTint, accentStrong, onAccent } = base
    return { accent: base.accent, onAccent, accentTint, accentStrong, accentInk: inkOn(base.accent, scheme) }
  }
  const fill = scheme === 'light' ? accent : darkAccentOf(accent)
  const tint = mix(fill, base.surface, scheme === 'light' ? LIGHT_TINT_AMOUNT : DARK_TINT_AMOUNT)
  const fillOklch = toOklch(fill)
  const strong = scheme === 'light' ? lightStrongStep(fillOklch) : darkStrongOf(fillOklch)
  return {
    accent: fill,
    onAccent: onColourOf(fill).onColour,
    accentTint: tint,
    accentStrong: strongOn(fromOklch(strong), tint, scheme),
    accentInk: inkOn(fill, scheme),
  }
}

/**
 * Rule R2 (design §2): the light and dark palette of a readable accent and secondary (upper-case `#RRGGBB`). The base
 * accent returns the base tokens verbatim; the secondary is one fill in both schemes.
 */
export function derivePalette(accent: string, secondary: string): SchemePalettes {
  const onSecondary = onColourOf(secondary).onColour
  return {
    light: { ...deriveAccent(accent, 'light'), secondary, onSecondary },
    dark: { ...deriveAccent(accent, 'dark'), secondary, onSecondary },
  }
}
