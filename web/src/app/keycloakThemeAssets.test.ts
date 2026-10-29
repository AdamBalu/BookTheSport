import { readFileSync } from 'node:fs'

import { fontAssets, renderTokensCss, TOKENS_CSS } from '../../scripts/keycloak-theme-assets.ts'
import { mockupTokens, tokens } from './tokens'

// core.autocrlf may check the committed file out with CRLF; the generator writes LF.
const committed = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')

describe('Keycloak theme assets', () => {
  it('commits tokens.css exactly as the generator renders it from tokens.ts (run `npm run keycloak-theme`)', () => {
    expect(committed(TOKENS_CSS)).toBe(renderTokensCss())
  })

  it('commits the Manrope files the generator copies from @fontsource-variable/manrope', () => {
    for (const { source, target } of fontAssets()) {
      expect(readFileSync(target).equals(readFileSync(source))).toBe(true)
    }
  })

  it('carries both colour schemes and the mockup-only values', () => {
    const css = renderTokensCss()

    expect(css).toContain(`--bts-accent: ${tokens.color.light.accent};`)
    expect(css).toMatch(new RegExp(`prefers-color-scheme: dark[\\s\\S]*--bts-accent: ${tokens.color.dark.accent};`))
    expect(css).toContain(`--bts-accent-strong: ${mockupTokens.color.light.accentStrong};`)
    expect(css).toContain(`--bts-button-height: ${tokens.space.buttonHeight.toString()}px;`)
    expect(css).toContain(`--bts-disabled-opacity: ${mockupTokens.space.disabledOpacity.toString()};`)
  })
})
