import { CssBaseline, ThemeProvider } from '@mui/material'
import { render } from '@testing-library/react'

import { emotionCss } from 'src/test/viewport'

import { deriveBrand } from './brand'
import { createAppTheme } from './theme'
import { tokens } from './tokens'

const sever = { accent: '#1D4ED8', secondary: null, tertiary: null }

const renderTheme = (brand: typeof sever | null) =>
  render(
    <ThemeProvider theme={createAppTheme(brand)} defaultMode="system">
      <CssBaseline />
    </ThemeProvider>,
  )

const varsFor = (selector: string) =>
  emotionCss()
    .split('}')
    .find((rule) => {
      const selectors = (rule.split('{')[0] ?? '').split(',').map((part) => part.trim())
      return selectors.includes(selector) && rule.includes('--mui-palette-primary-main')
    }) ?? ''

describe('createAppTheme', () => {
  it('emits the base accent as --mui-palette-primary-main without a brand', () => {
    renderTheme(null)

    expect(varsFor(':root')).toContain(`--mui-palette-primary-main:${tokens.color.light.accent}`)
    expect(varsFor('.dark')).toContain(`--mui-palette-primary-main:${tokens.color.dark.accent}`)
  })

  it('resolves --mui-palette-primary-main to the centre brand', () => {
    renderTheme(sever)

    expect(varsFor(':root')).toContain(`--mui-palette-primary-main:${sever.accent}`)
  })

  it('keeps the brand in the dark scheme through its dark step', () => {
    renderTheme(sever)
    const { dark } = deriveBrand(sever.accent)

    expect(dark.accent).not.toBe(sever.accent)
    expect(varsFor('.dark')).toContain(`--mui-palette-primary-main:${dark.accent}`)
    expect(varsFor('.dark')).toContain(`--mui-palette-accentTint:${dark.accentTint}`)
  })
})
