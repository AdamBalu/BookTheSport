import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { FontPair } from 'src/api/model'

import { renderTestAccountsFtl, TEST_ACCOUNTS_FTL, testAccounts } from '../../scripts/keycloak-test-accounts.ts'
import {
  fontAssets,
  fontPairStacks,
  renderTokensCss,
  THEME_RESOURCES,
  TOKENS_CSS,
} from '../../scripts/keycloak-theme-assets.ts'
import { basePalette } from './basePalette'
import { FONT_PAIRS } from './fontPairs'
import { mockupTokens, tokens } from './tokens'

// core.autocrlf may check the committed file out with CRLF; the generator writes LF.
const BTS_CSS = join(THEME_RESOURCES, 'css', 'bts.css')
const committed = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')

describe('Keycloak theme assets', () => {
  it('commits tokens.css exactly as the generator renders it from tokens.ts (run `npm run keycloak-theme`)', () => {
    expect(committed(TOKENS_CSS)).toBe(renderTokensCss())
  })

  it('commits the sign-in test accounts exactly as docs/testing-guide.md §1 lists them (run `npm run keycloak-theme`)', () => {
    expect(committed(TEST_ACCOUNTS_FTL)).toBe(renderTestAccountsFtl())
  })

  it('reads every staff setup key and customer account of the guide, and nothing after §1', () => {
    const guide = [
      '## 1. Before you start',
      '  | `test-reception` | `MJ2HG` |',
      '  - `test-customer`: a member.',
      '## 2. What you can try now',
      '  | `test-later` | `ABCDE` |',
      '  - `test-later`: not an account.',
    ].join('\r\n')

    expect(testAccounts(guide)).toEqual({
      staff: [{ user: 'test-reception', key: 'MJ2HG' }],
      customers: [{ user: 'test-customer', note: 'a member.' }],
    })
    expect(() => testAccounts('## 1. Before you start\n## 2. Next')).toThrow(/no staff setup keys/)
    expect(() => renderTestAccountsFtl(guide.replace('a member.', 'a "member".'))).toThrow(/quote/)
  })

  it('commits the font files the generator copies from @fontsource-variable', () => {
    for (const { source, target } of fontAssets()) {
      expect(readFileSync(target).equals(readFileSync(source))).toBe(true)
    }
  })

  it('carries both colour schemes and the mockup-only values', () => {
    const css = renderTokensCss()

    expect(css).toContain(`--bts-canvas: ${tokens.color.light.canvas};`)
    expect(css).toMatch(new RegExp(`prefers-color-scheme: dark[\\s\\S]*--bts-canvas: ${tokens.color.dark.canvas};`))
    expect(css).toContain(`--bts-success-soft: ${mockupTokens.color.light.successSoft};`)
    expect(css).toContain(`--bts-button-height: ${tokens.space.buttonHeight.toString()}px;`)
    expect(css).toContain(`--bts-disabled-opacity: ${mockupTokens.space.disabledOpacity.toString()};`)
  })

  it('lets the mode chosen in the app override the system in tokens.css and bts.css', () => {
    const tokensCss = renderTokensCss()
    const chosen = (mode: 'light' | 'dark') =>
      tokensCss.split(`:root[data-bts-color-mode='${mode}'] {`)[1]?.split('}')[0]

    expect(tokensCss).toContain("@media (prefers-color-scheme: dark) {\n  :root:not([data-bts-color-mode='light']) {")
    expect(chosen('light')).toContain('color-scheme: light;')
    expect(chosen('dark')).toContain('color-scheme: dark;')
    expect(chosen('dark')).toContain(`--bts-canvas: ${tokens.color.dark.canvas};`)
    expect(chosen('dark')).toContain(`--bts-accent: var(--bts-brand-dark-accent, ${basePalette.dark.accent});`)

    const css = committed(BTS_CSS)
    for (const selector of ['.bts-court', '.bts-lights', '.bts-alert-error']) {
      expect(css).toContain(`:root:not([data-bts-color-mode='light']) ${selector} {`)
      expect(css).toContain(`:root[data-bts-color-mode='dark'] ${selector} {`)
    }
    expect(css.match(/prefers-color-scheme/g)).toHaveLength(3)
  })

  it.each(['light', 'dark'] as const)(
    'resolves each %s brand colour from centre-look.js or falls back to the base palette',
    (scheme) => {
      const css = renderTokensCss()
      const block = scheme === 'light' ? css.split('@media (prefers-color-scheme: dark)')[0] : css.split('@media')[1]
      const base = basePalette[scheme]

      for (const [token, value] of [
        ['accent', base.accent],
        ['on-accent', base.onAccent],
        ['accent-tint', base.accentTint],
        ['accent-strong', base.accentStrong],
        ['accent-ink', base.accentInk],
      ] as const) {
        expect(block).toContain(`--bts-${token}: var(--bts-brand-${scheme}-${token}, ${value});`)
      }
    },
  )

  it.each(Object.values(FontPair))('gives the %s pair the app stacks under data-bts-font-pair', (pair) => {
    const css = renderTokensCss()

    expect(fontPairStacks(pair)).toEqual({ heading: FONT_PAIRS[pair].heading, body: FONT_PAIRS[pair].body })
    expect(css).toContain(
      [
        `:root[data-bts-font-pair='${pair}'] {`,
        `  --bts-font-heading: ${FONT_PAIRS[pair].heading};`,
        `  --bts-font-body: ${FONT_PAIRS[pair].body};`,
        '}',
      ].join('\n'),
    )
  })

  it('defaults to the Manrope pair', () => {
    const rootBlock = renderTokensCss().split(':root {')[1] ?? ''

    expect(rootBlock).toContain(`--bts-font-heading: ${FONT_PAIRS.manrope.heading};`)
    expect(rootBlock).toContain(`--bts-font-body: ${FONT_PAIRS.manrope.body};`)
  })

  it('ships a latin and a latin-ext face, with its file, for every family of every pair', () => {
    const css = renderTokensCss()
    const files = fontAssets().map(({ target }) => basename(target))
    const families = new Set(
      Object.values(FONT_PAIRS).flatMap(({ heading, body }) =>
        [heading, body].map((stack) => /^'([^']+) Variable'/.exec(stack)?.[1] ?? stack),
      ),
    )

    for (const family of families) {
      const slug = family.toLowerCase().replaceAll(' ', '-')
      for (const subset of ['latin', 'latin-ext']) {
        const file = `${slug}-${subset}-wght-normal.woff2`
        expect(files).toContain(file)
        expect(css).toMatch(
          new RegExp(
            `font-family: '${family} Variable';[^}]*src: url\\('\\.\\./fonts/${file}'\\) format\\('woff2'\\);[^}]*unicode-range: U\\+`,
          ),
        )
      }
    }
  })
})
