import { enqueueSnackbar, type VariantType } from 'notistack'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { cssRuleDeclaring, declarationsFor } from 'src/test/viewport'

import { mockupTokens, tokens } from './tokens'

const VARIANTS: [VariantType, { role: 'status' | 'alert'; fill: string; icon: string | null }][] = [
  ['default', { role: 'status', fill: 'background-paper', icon: null }],
  ['success', { role: 'status', fill: 'successTint', icon: 'accentStrong' }],
  ['error', { role: 'alert', fill: 'dangerTint', icon: 'error-main' }],
  ['warning', { role: 'alert', fill: 'warningTint', icon: 'warning-main' }],
  ['info', { role: 'status', fill: 'accentTint', icon: 'accentStrong' }],
]
const FILLS = VARIANTS.map(([, { fill }]) => fill)

const toast = (message: string, options: { variant?: VariantType; persist?: boolean } = {}) => {
  act(() => {
    enqueueSnackbar(message, options)
  })
}

describe('ToastProvider', () => {
  it.each([
    ['light', ':root'],
    ['dark', '.dark'],
  ] as const)('defines every %s status tint as a theme variable', (mode, selector) => {
    renderWithProviders(<span />)

    const vars = cssRuleDeclaring(selector, '--mui-palette-successTint')
    expect(vars).toContain(`--mui-palette-successTint:${tokens.color[mode].successTint}`)
    expect(vars).toContain(`--mui-palette-dangerTint:${mockupTokens.color[mode].dangerTint}`)
    expect(vars).toContain(`--mui-palette-warningTint:${mockupTokens.color[mode].warningTint}`)
    expect(vars).toContain(`--mui-palette-accentTint:${tokens.color[mode].accentTint}`)
  })

  it.each(VARIANTS)('announces a %s toast as drawn and fills it with its own tint', async (variant, tone) => {
    renderWithProviders(<span />)
    toast(`A ${variant} toast`, { variant })

    const element = await screen.findByRole(tone.role)
    expect(element).toHaveTextContent(`A ${variant} toast`)
    expect(screen.queryByRole(tone.role === 'alert' ? 'status' : 'alert')).not.toBeInTheDocument()
    const css = declarationsFor(element)
    expect(css).toContain(`background-color:var(--mui-palette-${tone.fill})`)
    FILLS.filter((fill) => fill !== tone.fill).forEach((fill) => {
      expect(css).not.toContain(`background-color:var(--mui-palette-${fill})`)
    })
    expect(css).toContain('color:var(--mui-palette-text-primary)')
    expect(css).toContain('box-shadow:var(--mui-palette-shadow-popover)')
    const icon = element.querySelector('svg')
    if (tone.icon === null) {
      expect(icon).toBeNull()
    } else {
      expect(icon).toHaveAttribute('aria-hidden', 'true')
      expect(declarationsFor(icon as SVGElement)).toContain(`color:var(--mui-palette-${tone.icon})`)
    }
  })

  it('gives only a persistent toast a close button, which closes it', async () => {
    const user = userEvent.setup()
    renderWithProviders(<span />)
    toast('Saved', { variant: 'success' })
    toast('Invitation not sent', { variant: 'warning', persist: true })

    const saved = await screen.findByRole('status')
    expect(saved).toHaveTextContent('Saved')
    expect(saved.querySelector('button')).toBeNull()
    const warning = screen.getByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(warning).not.toBeInTheDocument()
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
  })

  it('closes the newest persistent toast on Escape', async () => {
    const user = userEvent.setup()
    renderWithProviders(<span />)
    toast('Older notice', { variant: 'info', persist: true })
    toast('Newer warning', { variant: 'warning', persist: true })
    const older = await screen.findByRole('status')
    const newer = screen.getByRole('alert')

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(newer).not.toBeInTheDocument()
    })
    expect(older).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(older).not.toBeInTheDocument()
    })
  })
})
