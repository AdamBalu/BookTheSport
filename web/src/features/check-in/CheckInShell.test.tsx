import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import { jihRules, rulesStore } from 'src/test/mocks/bookingRules.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CheckInShell } from './CheckInShell'

const SWITCH = 'Self check-in mode on this device'

const openMenu = async (selfCheckIn: boolean) => {
  const rules = jihRules([], [])
  server.use(
    meHandler(() => staffMe('reception')),
    ...rulesStore({ ...rules, checkIn: { ...rules.checkIn, selfCheckIn } }).handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(<CheckInShell>the screen</CheckInShell>, { route: '/check-in' })
  await user.click(await screen.findByRole('button', { name: /^Account/ }))
  return user
}

describe('CheckInShell', () => {
  it('offers the switch to self check-in while the centre has it on, and it asks first', async () => {
    const user = await openMenu(true)

    await user.click(await screen.findByRole('menuitem', { name: SWITCH }))

    expect(await screen.findByRole('dialog', { name: 'Self check-in mode' })).toBeInTheDocument()
  })

  it('does not offer it while self check-in is off', async () => {
    await openMenu(false)

    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: SWITCH })).not.toBeInTheDocument()
  })

  it('keeps the calendar and the title with Rezervace on', async () => {
    await openMenu(false)

    expect(screen.getByRole('link', { name: 'Calendar', hidden: true })).toHaveAttribute(
      'href',
      RECEPTION_CALENDAR_ROUTE,
    )
    expect(screen.getByText('Check-in')).toBeInTheDocument()
  })

  describe('with Rezervace off (G-CM8)', () => {
    const renderOff = async () => {
      const asked = vi.fn()
      server.use(
        meHandler(() => staffMe('reception')),
        http.get('http://localhost/api/booking/rules', () => {
          asked()
          return HttpResponse.json(jihRules([], []))
        }),
      )
      const user = userEvent.setup()
      renderWithProviders(<CheckInShell>the screen</CheckInShell>, { route: '/check-in', centre: stenaCentre })
      await user.click(await screen.findByRole('button', { name: /^Account/ }))
      return asked
    }

    it('reads "Entries" and leads to the customers rather than the calendar', async () => {
      await renderOff()

      expect(screen.getByRole('link', { name: 'Customers', hidden: true })).toHaveAttribute('href', CUSTOMERS_ROUTE)
      expect(screen.queryByRole('link', { name: 'Calendar', hidden: true })).not.toBeInTheDocument()
      expect(screen.getByText('Entries')).toBeInTheDocument()
    })

    it('offers no self check-in and asks for no rules', async () => {
      const asked = await renderOff()

      expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: SWITCH })).not.toBeInTheDocument()
      expect(asked).not.toHaveBeenCalled()
    })
  })
})
