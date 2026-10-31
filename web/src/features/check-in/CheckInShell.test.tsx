import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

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
})
