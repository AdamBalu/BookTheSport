type Rgb = readonly [number, number, number]
export type Oklch = { l: number; c: number; h: number }

const HEX_PATTERN = /^#([0-9a-f]{6})$/i
const CHANNEL_MAX = 255
const GAMUT_EPSILON = 1e-4
const GAMUT_STEPS = 24

const parseHex = (hex: string): Rgb => {
  const match = HEX_PATTERN.exec(hex)
  if (!match?.[1]) throw new Error(`Not a #RRGGBB colour: ${hex}`)
  const value = Number.parseInt(match[1], 16)
  return [((value >> 16) & 0xff) / CHANNEL_MAX, ((value >> 8) & 0xff) / CHANNEL_MAX, (value & 0xff) / CHANNEL_MAX]
}

const toHex = (rgb: Rgb): string =>
  `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * CHANNEL_MAX)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const fromLinear = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

const linearToOklch = ([r, g, b]: Rgb): Oklch => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const okL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: okL, c: Math.hypot(okA, okB), h: Math.atan2(okB, okA) }
}

const oklchToLinear = ({ l: okL, c, h }: Oklch): Rgb => {
  const okA = c * Math.cos(h)
  const okB = c * Math.sin(h)
  const l = (okL + 0.3963377774 * okA + 0.2158037573 * okB) ** 3
  const m = (okL - 0.1055613458 * okA - 0.0638541728 * okB) ** 3
  const s = (okL - 0.0894841775 * okA - 1.291485548 * okB) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

const inGamut = (rgb: Rgb) => rgb.every((channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON)

export const toOklch = (hex: string): Oklch => linearToOklch(parseHex(hex).map(toLinear) as unknown as Rgb)

// Lowers chroma until the colour fits sRGB, keeping lightness and hue.
export const fromOklch = (color: Oklch): string => {
  const l = Math.min(1, Math.max(0, color.l))
  let low = 0
  let high = color.c
  if (inGamut(oklchToLinear({ ...color, l }))) low = high
  for (let step = 0; step < GAMUT_STEPS && high - low > GAMUT_EPSILON; step += 1) {
    const mid = (low + high) / 2
    if (inGamut(oklchToLinear({ l, c: mid, h: color.h }))) low = mid
    else high = mid
  }
  return toHex(oklchToLinear({ l, c: low, h: color.h }).map(fromLinear) as unknown as Rgb)
}

export const relativeLuminance = (hex: string): number => {
  const [r, g, b] = parseHex(hex).map(toLinear) as unknown as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrastRatio = (a: string, b: string): number => {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

export const mix = (color: string, base: string, amount: number): string => {
  const top = parseHex(color)
  const bottom = parseHex(base)
  return toHex(top.map((channel, i) => channel * amount + (bottom[i] ?? 0) * (1 - amount)) as unknown as Rgb)
}
