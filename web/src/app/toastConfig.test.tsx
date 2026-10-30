import { enqueueSnackbar, SnackbarProvider, type VariantType } from 'notistack'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { act, render, screen } from '@testing-library/react'

import { cssRuleDeclaring, emotionCss } from 'src/test/viewport'

import { createAppTheme } from './theme'
import { toastConfig } from './toastConfig'
import { mockupTokens, tokens } from './tokens'

const SCHEMES = [
  ['light', ':root'],
  ['dark', '.dark'],
] as const

const TOAST_FILL: Record<Exclude<VariantType, 'default'>, string> = {
  success: 'successTint',
  error: 'dangerTint',
  warning: 'warningTint',
  info: 'accentTint',
}

const schemeVars = (selector: string) => cssRuleDeclaring(selector, '--mui-palette-successTint')

const renderToast = (mode: 'light' | 'dark', variant: VariantType) => {
  render(
    <ThemeProvider theme={createAppTheme(null)} defaultMode={mode}>
      <CssBaseline />
      <SnackbarProvider {...toastConfig} />
    </ThemeProvider>,
  )
  act(() => {
    enqueueSnackbar(variant, { variant })
  })
}

describe('toastConfig', () => {
  it.each(SCHEMES)('fills each %s toast with its status tint from the theme variables', async (mode, selector) => {
    renderToast(mode, 'success')

    expect(await screen.findByRole('alert')).toHaveTextContent('success')
    const css = emotionCss()
    Object.values(TOAST_FILL).forEach((name) => {
      expect(css).toContain(`background-color:var(--mui-palette-${name})`)
    })
    expect(css).toContain('color:var(--mui-palette-accentStrong)')
    expect(css).toContain('box-shadow:var(--mui-palette-shadow-popover)')
    const vars = schemeVars(selector)
    expect(vars).toContain(`--mui-palette-successTint:${tokens.color[mode].successTint}`)
    expect(vars).toContain(`--mui-palette-dangerTint:${mockupTokens.color[mode].dangerTint}`)
    expect(vars).toContain(`--mui-palette-warningTint:${mockupTokens.color[mode].warningTint}`)
    expect(vars).toContain(`--mui-palette-accentTint:${tokens.color[mode].accentTint}`)
  })

  it.each(['success', 'error', 'warning', 'info'] as const)(
    'marks a %s toast with the app outline icon',
    async (variant) => {
      renderToast('light', variant)

      const toast = await screen.findByRole('alert')
      expect(toast).toHaveClass(`notistack-MuiContent-${variant}`)
      expect(toast.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    },
  )
})
