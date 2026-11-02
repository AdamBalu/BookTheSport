import { getI18n } from 'react-i18next'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import {
  centreModules,
  centreModulesHandlers,
  centreModulesReadFails,
  centreModulesSlowHandler,
  jihRow,
} from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentreModulesDialog } from './CentreModulesDialog'

import type { PlatformCentreDto } from 'src/api/model'

const MODULES_IN_ORDER = [
  'Reservations',
  'Passes and memberships',
  'Vouchers and discount codes',
  'Credit',
  'Online payments',
  'Student status',
  'Benefit cards',
  'Check-in',
]

const renderDialog = (centre: PlatformCentreDto = jihRow) => {
  const user = userEvent.setup()
  const onClose = vi.fn()
  renderWithProviders(<CentreModulesDialog centre={centre} onClose={onClose} />)
  return { user, onClose }
}

const toggle = (name: string) => screen.findByRole('switch', { name })

describe('CentreModulesDialog', () => {
  it('lists the eight modules in order, with the centre under the title and no save button', async () => {
    server.use(...centreModulesHandlers())
    renderDialog()

    await toggle('Reservations')
    const dialog = screen.getByRole('dialog', { name: 'Centre modules' })
    expect(within(dialog).getByText('Sportcentrum Jih')).toBeInTheDocument()
    expect(
      within(dialog)
        .getAllByRole('switch')
        .map((control) => control.getAttribute('aria-label')),
    ).toEqual(MODULES_IN_ORDER)
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toContain('Close')
    expect(within(dialog).queryByRole('button', { name: /save|cancel/i })).not.toBeInTheDocument()
  })

  it('takes a name as text: a centre called <script> stays in the caption', async () => {
    server.use(...centreModulesHandlers())
    renderDialog({ ...jihRow, name: '<script>alert(1)</script>' })

    await toggle('Reservations')
    expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument()
    expect(document.querySelector('[role="dialog"] script')).toBeNull()
  })

  it('shows skeleton rows and says it is loading, with the title real', async () => {
    server.use(centreModulesSlowHandler())
    renderDialog()

    expect(await screen.findByRole('status')).toHaveTextContent('Loading…')
    expect(screen.getByRole('dialog', { name: 'Centre modules' })).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  it('says a failed read and retries it', async () => {
    const read = centreModulesReadFails()
    server.use(read.handler)
    const { user } = renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent("The modules couldn't be loaded.")
    read.recover()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await toggle('Credit')).toBeChecked()
  })

  it('saves a switch by itself: the check, and the switch holds', async () => {
    const puts: [string, boolean][] = []
    server.use(
      ...centreModulesHandlers(undefined, {
        onPut: (module, enabled) => {
          puts.push([module, enabled])
        },
      }),
    )
    const { user } = renderDialog()

    await user.click(await toggle('Credit'))

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(puts).toEqual([['credit', false]])
    expect(await toggle('Credit')).not.toBeChecked()
  })

  it('puts the switch back on a network failure, with the X and its tooltip, and the X tries again', async () => {
    const puts: boolean[] = []
    server.use(
      ...centreModulesHandlers(undefined, {
        refuse: ['network'],
        onPut: (_, enabled) => {
          puts.push(enabled)
        },
      }),
    )
    const { user } = renderDialog()

    await user.click(await toggle('Credit'))

    const retry = await screen.findByRole('button', { name: 'Try saving again' })
    expect(await toggle('Credit')).toBeChecked()
    await user.hover(retry)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Click to save again.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(retry)

    await waitFor(() => {
      expect(puts).toEqual([false, false])
    })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(await toggle('Credit')).not.toBeChecked()
  })

  describe('a refusal', () => {
    const refusal = { status: 409, code: 'MODULE_LIVE' as const, details: ['upcoming_bookings:3', 'refund_to_credit'] }

    it('springs back and says exactly what is live under the row, in Czech', async () => {
      await act(() => getI18n().changeLanguage('cs'))
      server.use(...centreModulesHandlers(undefined, { refuse: [refusal] }))
      const { user } = renderDialog()

      await user.click(await toggle('Rezervace'))

      const sentence = await screen.findByRole('alert')
      expect(sentence).toHaveTextContent(/^Nejde vypnout: 3 nadcházející rezervace, storna vrací peníze na kredit\.$/)
      const control = await toggle('Rezervace')
      expect(control).toBeChecked()
      expect(control).toHaveAccessibleDescription(sentence.textContent)
      expect(screen.queryByText('Zkusit uložit znovu')).not.toBeInTheDocument()
    })

    it('stays until the next action there, and another row does not clear it', async () => {
      server.use(...centreModulesHandlers(undefined, { refuse: [refusal] }))
      const { user } = renderDialog()

      await user.click(await toggle('Reservations'))
      await screen.findByRole('alert')

      await user.click(await toggle('Credit'))
      await screen.findByText('Saved')
      expect(screen.getByRole('alert')).toBeInTheDocument()

      await user.click(await toggle('Reservations'))
      await waitFor(() => {
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      })
      await waitFor(async () => {
        expect(await toggle('Reservations')).not.toBeChecked()
      })
    })

    it('falls back to a whole sentence when no item can be named', async () => {
      server.use(
        ...centreModulesHandlers(undefined, {
          refuse: [{ status: 409, code: 'MODULE_LIVE', details: ['from_a_newer_api:2'] }],
        }),
      )
      const { user } = renderDialog()

      await user.click(await toggle('Reservations'))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "This module can't be turned off yet: something in it is still in use.",
      )
    })

    it('shows a rule the dialog had stale as the X, with the api set read again', async () => {
      server.use(
        ...centreModulesHandlers(undefined, {
          refuse: [{ status: 409, code: 'MODULE_NEEDS', details: ['reservations'] }],
        }),
      )
      const { user } = renderDialog()

      await user.click(await toggle('Benefit cards'))

      expect(await screen.findByRole('button', { name: 'Fix the value' })).toBeInTheDocument()
      expect(await toggle('Benefit cards')).toBeChecked()
    })
  })

  describe('a switch it can not change', () => {
    const blocked = centreModules({
      reservations: { blockReason: 'core' },
      passes: { enabled: false, blockReason: 'needs', blockedBy: ['reservations', 'credit'] },
      checkIn: { blockReason: 'needed_by', blockedBy: ['benefitCards'] },
    })

    it.each([
      ['Reservations', 'Reservations, or Passes and memberships, must stay on.'],
      ['Passes and memberships', 'Needs Reservations, Credit.'],
      ['Check-in', 'Turn Benefit cards off first.'],
    ])('%s says why, is described by it, and refuses', async (name, caption) => {
      const puts = vi.fn()
      server.use(...centreModulesHandlers(blocked, { onPut: puts }))
      const { user } = renderDialog()

      const control = await toggle(name)
      expect(screen.getByText(caption)).toBeInTheDocument()
      expect(control).toHaveAccessibleDescription(caption)
      expect(control).toHaveAttribute('aria-disabled', 'true')
      expect(control).toBeEnabled()

      const checked = (control as HTMLInputElement).checked
      await user.click(control)

      expect((control as HTMLInputElement).checked).toBe(checked)
      expect(puts).not.toHaveBeenCalled()
    })

    it('stays in the tab order', async () => {
      server.use(...centreModulesHandlers(blocked))
      const { user } = renderDialog()

      const control = await toggle('Reservations')
      await user.tab()
      await user.tab()

      expect(control).toHaveFocus()
    })
  })

  describe('off with something live', () => {
    it('says so on the off row, is described by it, and is one click from on', async () => {
      await act(() => getI18n().changeLanguage('cs'))
      const onRow = { kind: 'live_passes' as const, count: 2 }
      server.use(
        ...centreModulesHandlers(
          centreModules({
            reservations: { enabled: false, live: [{ kind: 'upcoming_bookings', count: 1 }] },
            passes: { live: [onRow] },
          }),
        ),
      )
      const { user } = renderDialog()

      const control = await toggle('Rezervace')
      const sentence = 'Vypnuto, ale: 1 nadcházející rezervace.'
      expect(screen.getByText(sentence)).toBeInTheDocument()
      expect(control).toHaveAccessibleDescription(sentence)
      expect(screen.queryByText(/permanentky se zbývajícími vstupy/)).not.toBeInTheDocument()

      await user.click(control)

      await waitFor(() => {
        expect(screen.queryByText(sentence)).not.toBeInTheDocument()
      })
      expect(await toggle('Rezervace')).toBeChecked()
    })
  })

  it('leaves by the close button', async () => {
    server.use(...centreModulesHandlers())
    const { user, onClose } = renderDialog()

    await toggle('Credit')
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledOnce()
  })
})
