import { Button, CssBaseline, ThemeProvider } from '@mui/material'
import { render } from '@testing-library/react'

import { jihCentre, severLook } from 'src/test/fixtures/centre-context'
import { emotionCss } from 'src/test/viewport'

import { FONT_PAIRS } from './fontPairs'
import { createAppTheme, focusRing } from './theme'
import { tokens } from './tokens'

import type { CentreLookDto } from 'src/api/model'

const PALETTE_VARS = {
  accent: 'primary-main',
  onAccent: 'primary-contrastText',
  accentStrong: 'primary-dark',
  accentTint: 'accentTint',
  accentInk: 'accentInk',
  secondary: 'secondary-main',
  onSecondary: 'secondary-contrastText',
} as const

const renderTheme = (look: CentreLookDto | null) =>
  render(
    <ThemeProvider theme={createAppTheme(look)} defaultMode="system">
      <CssBaseline />
    </ThemeProvider>,
  )

const varsFor = (selector: string, prefix = 'mui') =>
  emotionCss()
    .split('}')
    .find((rule) => {
      const selectors = (rule.split('{')[0] ?? '').split(',').map((part) => part.trim())
      return selectors.includes(selector) && rule.includes(`--${prefix}-palette-primary-main`)
    }) ?? ''

describe('createAppTheme', () => {
  it('emits the base palette without a centre look', () => {
    renderTheme(null)

    expect(varsFor(':root')).toContain(`--mui-palette-primary-main:${tokens.color.light.accent}`)
    expect(varsFor(':root')).toContain(`--mui-palette-accentInk:${tokens.color.light.accent}`)
    expect(varsFor('.dark')).toContain(`--mui-palette-primary-main:${tokens.color.dark.accent}`)
  })

  it.each(['light', 'dark'] as const)('maps every served %s palette field to its MUI variable', (mode) => {
    renderTheme(severLook)
    const vars = varsFor(mode === 'light' ? ':root' : '.dark')

    Object.entries(PALETTE_VARS).forEach(([field, name]) => {
      expect(vars).toContain(`--mui-palette-${name}:${severLook.palette[mode][field as keyof typeof PALETTE_VARS]}`)
    })
  })

  it('keeps the base accent verbatim for the base look', () => {
    const jih = createAppTheme(jihCentre.look)
    const base = createAppTheme(null)

    expect(jih.colorSchemes.light?.palette.primary).toEqual(base.colorSchemes.light?.palette.primary)
    expect(jih.colorSchemes.dark?.palette.accentInk).toBe(base.colorSchemes.dark?.palette.accentInk)
  })

  it('sets headings in the heading family and everything else in the body family', () => {
    const { typography } = createAppTheme(severLook)
    const pair = FONT_PAIRS.outfit_inter

    expect(typography.h1.fontFamily).toBe(pair.heading)
    expect(typography.h2.fontFamily).toBe(pair.heading)
    expect(typography.fontFamily).toBe(pair.body)
    expect(typography.body1.fontFamily).toBe(pair.body)
  })

  it('scopes the variables to a prefix and a root selector', () => {
    render(
      <ThemeProvider theme={createAppTheme(severLook, { cssVarPrefix: 'pv-light', rootSelector: '#preview' })}>
        <CssBaseline />
      </ThemeProvider>,
    )

    expect(varsFor('#preview', 'pv-light')).toContain(
      `--pv-light-palette-primary-main:${severLook.palette.light.accent}`,
    )
  })

  it('renders a single scheme at the scoped root, for a dark preview inside a light page', () => {
    render(
      <ThemeProvider
        theme={createAppTheme(severLook, { scheme: 'dark', cssVarPrefix: 'pv-dark', rootSelector: '#dark-preview' })}
        disableNestedContext
        colorSchemeNode={null}
        storageManager={null}
        defaultMode="dark"
      >
        <CssBaseline />
      </ThemeProvider>,
    )

    expect(varsFor('#dark-preview', 'pv-dark')).toContain(
      `--pv-dark-palette-primary-main:${severLook.palette.dark.accent}`,
    )
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('draws focus rings and text buttons in accentInk, not in the accent fill', () => {
    const theme = createAppTheme(severLook)
    render(
      <ThemeProvider theme={theme}>
        <Button variant="text">Text</Button>
      </ThemeProvider>,
    )

    expect(JSON.stringify(focusRing(theme))).toContain('var(--mui-palette-accentInk')
    expect(emotionCss()).toMatch(/[{;]color:var\(--mui-palette-accentInk\b/)
  })
})
