import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { mockupTokens, tokens } from '../src/app/tokens.ts'
import { renderTestAccountsFtl, TEST_ACCOUNTS_FTL } from './keycloak-test-accounts.ts'

import type { FontPair } from 'src/api/model'

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const fontsource = (family: FontFamily) => join(webRoot, 'node_modules', '@fontsource-variable', family)

export const THEME_RESOURCES = join(webRoot, '..', 'keycloak', 'themes', 'bookthesport', 'login', 'resources')
export const TOKENS_CSS = join(THEME_RESOURCES, 'css', 'tokens.css')

const FONT_SUBSETS = ['latin-ext', 'latin'] as const
const UNITLESS_SPACE = /(Opacity|Cap)$/
/** A duration kept beside the sizes it belongs to, such as `attributeTipMs`. */
const MS_SPACE_SUFFIX = 'Ms'
const UNITLESS_MOTION = new Set(['ease', 'pressScale'])
const PX_MOTION = new Set(['rise'])

type Scalar = string | number
type Mode = 'light' | 'dark'

const FONT_FAMILIES = {
  manrope: { name: 'Manrope Variable', fallback: tokens.font.family },
  outfit: { name: 'Outfit Variable', fallback: 'system-ui, sans-serif' },
  inter: { name: 'Inter Variable', fallback: 'system-ui, sans-serif' },
  sora: { name: 'Sora Variable', fallback: 'system-ui, sans-serif' },
  'source-sans-3': { name: 'Source Sans 3 Variable', fallback: 'system-ui, sans-serif' },
  fraunces: { name: 'Fraunces Variable', fallback: 'Georgia, serif' },
} as const

type FontFamily = keyof typeof FONT_FAMILIES

// The app's FONT_PAIRS (src/app/fontPairs.ts) as package names; keycloakThemeAssets.test.ts asserts the same stacks.
const KEYCLOAK_FONT_PAIRS: Record<FontPair, { heading: FontFamily; body: FontFamily }> = {
  manrope: { heading: 'manrope', body: 'manrope' },
  outfit_inter: { heading: 'outfit', body: 'inter' },
  sora_source_sans_3: { heading: 'sora', body: 'source-sans-3' },
  fraunces_inter: { heading: 'fraunces', body: 'inter' },
}

const DEFAULT_FONT_PAIR: FontPair = 'manrope'

// The centre palette fields the theme draws with; centre-look.js sets --bts-brand-<mode>-<field> from centre-context.
const BRAND_FIELDS = ['accent', 'onAccent', 'accentTint', 'accentStrong', 'accentInk'] as const

const basePalette = (mode: Mode) => ({
  accent: tokens.color[mode].accent,
  onAccent: tokens.color[mode].onAccent,
  accentTint: tokens.color[mode].accentTint,
  accentStrong: mockupTokens.color[mode].accentStrong,
  accentInk: tokens.color[mode].accent,
})

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
const px = (value: number) => `${value.toString()}px`
const declarations = (entries: [string, Scalar][]) =>
  entries.map(([name, value]) => `  --bts-${name}: ${String(value)};`)

const isBrandField = (name: string): name is (typeof BRAND_FIELDS)[number] =>
  (BRAND_FIELDS as readonly string[]).includes(name)

const colors = (mode: Mode) => {
  const base = basePalette(mode)
  const fixed = Object.entries({ ...tokens.color[mode], ...mockupTokens.color[mode] }).filter(
    ([name]) => !isBrandField(name),
  )
  return declarations([
    ...BRAND_FIELDS.map((name): [string, Scalar] => [
      kebab(name),
      `var(--bts-brand-${mode}-${kebab(name)}, ${base[name]})`,
    ]),
    ...fixed.map(([name, value]): [string, Scalar] => [kebab(name), value]),
  ])
}

const shadows = (mode: Mode) =>
  declarations([
    ['shadow-card', mode === 'light' ? tokens.shadow.cardLight : tokens.shadow.cardDark],
    ['shadow-popover', mockupTokens.shadow.popover],
  ])

const space = () =>
  declarations(
    Object.entries({ ...tokens.space, ...mockupTokens.space }).map(([name, value]) => [
      kebab(name),
      UNITLESS_SPACE.test(name) ? value : name.endsWith(MS_SPACE_SUFFIX) ? `${value.toString()}ms` : px(value),
    ]),
  )

const type = () =>
  Object.entries({ ...tokens.type, ...mockupTokens.type }).flatMap(([role, scale]) =>
    declarations([
      [`${kebab(role)}-size`, px(scale.size)],
      [`${kebab(role)}-weight`, scale.weight],
      [`${kebab(role)}-line-height`, scale.lineHeight],
      ...('letterSpacing' in scale
        ? ([[`${kebab(role)}-letter-spacing`, scale.letterSpacing]] as [string, Scalar][])
        : []),
    ]),
  )

const motion = () =>
  declarations(
    Object.entries(tokens.motion).map(([name, value]) => {
      if (UNITLESS_MOTION.has(name)) return [kebab(name), value]
      if (PX_MOTION.has(name)) return [kebab(name), px(Number(value))]
      return [kebab(name), `${String(value)}ms`]
    }),
  )

const fontFileName = (family: FontFamily, subset: (typeof FONT_SUBSETS)[number]) =>
  `${family}-${subset}-wght-normal.woff2`

const FACE_PROPERTIES = { weight: /font-weight:\s*([^;]+);/, range: /unicode-range:\s*([^;]+);/ }

const faceProperty = (
  family: FontFamily,
  subset: (typeof FONT_SUBSETS)[number],
  property: keyof typeof FACE_PROPERTIES,
) => {
  const css = readFileSync(join(fontsource(family), 'wght.css'), 'utf8')
  const block = css.split('@font-face').find((face) => face.includes(fontFileName(family, subset)))
  const value = block?.match(FACE_PROPERTIES[property])?.[1]
  if (value === undefined) throw new Error(`@fontsource-variable/${family} has no ${subset} ${property}`)
  return value
}

const stack = (family: FontFamily) => `'${FONT_FAMILIES[family].name}', ${FONT_FAMILIES[family].fallback}`

export const fontPairStacks = (pair: FontPair) => ({
  heading: stack(KEYCLOAK_FONT_PAIRS[pair].heading),
  body: stack(KEYCLOAK_FONT_PAIRS[pair].body),
})

const families = () => Object.keys(FONT_FAMILIES) as FontFamily[]

const fontFaces = () =>
  families().flatMap((family) =>
    FONT_SUBSETS.map((subset) =>
      [
        '@font-face {',
        `  font-family: '${FONT_FAMILIES[family].name}';`,
        '  font-style: normal;',
        '  font-display: swap;',
        `  font-weight: ${faceProperty(family, subset, 'weight')};`,
        `  src: url('../fonts/${fontFileName(family, subset)}') format('woff2');`,
        `  unicode-range: ${faceProperty(family, subset, 'range')};`,
        '}',
      ].join('\n'),
    ),
  )

const fontPairDeclarations = (pair: FontPair) => {
  const { heading, body } = fontPairStacks(pair)
  return declarations([
    ['font-heading', heading],
    ['font-body', body],
  ])
}

const fontPairBlocks = () =>
  (Object.keys(KEYCLOAK_FONT_PAIRS) as FontPair[]).map((pair) =>
    [`:root[data-bts-font-pair='${pair}'] {`, ...fontPairDeclarations(pair), '}'].join('\n'),
  )

export const renderTokensCss = () => {
  const blocks = [
    '/* Generated by `npm run keycloak-theme` in web/ from web/src/app/tokens.ts. Do not edit. */',
    ...fontFaces(),
    [
      ':root {',
      ...fontPairDeclarations(DEFAULT_FONT_PAIR),
      ...space(),
      ...type(),
      ...motion(),
      ...colors('light'),
      ...shadows('light'),
      '}',
    ].join('\n'),
    [
      '@media (prefers-color-scheme: dark) {',
      "  :root:not([data-bts-color-mode='light']) {",
      ...[...colors('dark'), ...shadows('dark')].map((line) => `  ${line}`),
      '  }',
      '}',
    ].join('\n'),
    // centre-look.js sets the attribute from the mode chosen in the app; without it the media query above decides.
    [":root[data-bts-color-mode='light'] {", '  color-scheme: light;', '}'].join('\n'),
    [":root[data-bts-color-mode='dark'] {", '  color-scheme: dark;', ...colors('dark'), ...shadows('dark'), '}'].join(
      '\n',
    ),
    ...fontPairBlocks(),
  ]
  return `${blocks.join('\n\n')}\n`
}

export const fontAssets = () =>
  families().flatMap((family) =>
    FONT_SUBSETS.map((subset) => ({
      source: join(fontsource(family), 'files', fontFileName(family, subset)),
      target: join(THEME_RESOURCES, 'fonts', fontFileName(family, subset)),
    })),
  )

const write = () => {
  mkdirSync(dirname(TOKENS_CSS), { recursive: true })
  writeFileSync(TOKENS_CSS, renderTokensCss())
  writeFileSync(TEST_ACCOUNTS_FTL, renderTestAccountsFtl())
  for (const { source, target } of fontAssets()) {
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
  }
}

if (import.meta.main) write()
