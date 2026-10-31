import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { openRowMenu } from 'src/test/menu'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  pendingMember,
  refundMember,
  resetTwoFactorFailsHandler,
  resetTwoFactorHandler,
  staffListHandler,
} from 'src/test/mocks/staff.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { StaffView } from './StaffView'

const RESET = 'Reset two-factor sign-in'
const SENT = `We sent the link to set it up again to ${refundMember.email}.`

const openDialog = async () => {
  const user = userEvent.setup()
  renderWithProviders(<StaffView />)
  await user.click(within(await openRowMenu(user, 'Lenka D.')).getByRole('menuitem', { name: RESET }))
  return { user, dialog: screen.getByRole('dialog', { name: `${RESET}?` }) }
}

describe('ResetTwoFactorDialog', () => {
  beforeEach(() => {
    server.use(staffListHandler())
  })

  it('is offered on an activated colleague, not on the own row, a deactivated member or before activation', async () => {
    server.use(meHandler(() => staffMe('centre_admin')))
    const user = userEvent.setup()
    renderWithProviders(<StaffView />)

    expect(within(await openRowMenu(user, 'Lenka D.')).getByRole('menuitem', { name: RESET })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(within(await openRowMenu(user, 'Jakub H.')).queryByRole('menuitem', { name: RESET })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    const pending = await openRowMenu(user, pendingMember.email)
    expect(within(pending).queryByRole('menuitem', { name: RESET })).not.toBeInTheDocument()
    expect(within(pending).getByRole('menuitem', { name: 'Send the invitation again' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'More actions: Martin S.' })).not.toBeInTheDocument()
  })

  it('says what it does to whom, and on confirm sends the link and names the address', async () => {
    let target = ''
    let listed = 0
    server.use(
      staffListHandler(() => {
        listed += 1
        return [refundMember]
      }),
      resetTwoFactorHandler((id) => {
        target = id
      }),
    )
    const { user, dialog } = await openDialog()
    const listedBefore = listed

    expect(within(dialog).getByText(refundMember.email)).toBeInTheDocument()
    expect(within(dialog).getByText(/It applies at every centre\./)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))

    expect(await screen.findByText(SENT)).toBeInTheDocument()
    expect(target).toBe(refundMember.id)
    expect(listed).toBeGreaterThan(listedBefore)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('shows the rate-limited state and stays open', async () => {
    server.use(resetTwoFactorFailsHandler(429, 'RATE_LIMITED'))
    const { user, dialog } = await openDialog()

    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'We have just sent the link. You can send another in a minute.',
    )
    expect(screen.getByRole('dialog', { name: `${RESET}?` })).toBeInTheDocument()
  })

  it('says to try again when the identity service fails, and pressing again finishes the job', async () => {
    server.use(resetTwoFactorFailsHandler(503, 'IDENTITY_UNAVAILABLE'))
    const { user, dialog } = await openDialog()

    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The sign-in service is not responding. Please try again.',
    )

    server.use(resetTwoFactorHandler(() => undefined))
    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))

    expect(await screen.findByText(SENT)).toBeInTheDocument()
  })

  it.each([
    ['STAFF_TWO_FACTOR_RESET_REFUSED', 'Two-factor sign-in cannot be reset for this account.'],
    ['STAFF_NOT_ACTIVATED', 'This staff member has not set up sign-in yet. Use "Send the invitation again".'],
  ] as const)('shows the refusal %s', async (code, copy) => {
    server.use(resetTwoFactorFailsHandler(409, code))
    const { user, dialog } = await openDialog()

    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(copy)
  })

  it('starts clean after closing a failed attempt', async () => {
    server.use(resetTwoFactorFailsHandler(503, 'IDENTITY_UNAVAILABLE'))
    const { user, dialog } = await openDialog()

    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await user.click(within(await openRowMenu(user, 'Lenka D.')).getByRole('menuitem', { name: RESET }))

    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument()
  })
})
