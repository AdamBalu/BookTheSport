import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { openRowMenu } from 'src/test/menu'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  adminMember,
  erasedMember,
  pendingMember,
  refundMember,
  resendFailsHandler,
  resendHandler,
  staffListFailsThenHandler,
  staffListHandler,
  updateFailsHandler,
  updateHandler,
} from 'src/test/mocks/staff.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { StaffView } from './StaffView'

const renderStaff = () => {
  server.use(staffListHandler())
  const user = userEvent.setup()
  renderWithProviders(<StaffView />)
  return user
}

const row = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement

describe('StaffView', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-27T18:00:00.000Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers neither edit nor deactivation on the own row', async () => {
    server.use(
      staffListHandler(),
      meHandler(() => staffMe('centre_admin')),
    )
    renderWithProviders(<StaffView />)

    await row('Martin S.')
    expect(screen.queryByRole('button', { name: 'More actions: Martin S.' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions: Lenka D.' })).toBeInTheDocument()
  })

  it('says how many are shown when the centre has more staff than one page', async () => {
    server.use(staffListHandler(() => [adminMember, refundMember], 250))
    renderWithProviders(<StaffView />)

    expect(await screen.findByText(/250 people · .* Showing 2 of 250\./)).toBeInTheDocument()
  })

  it('offers a retry when the list cannot be loaded', async () => {
    let calls = 0
    server.use(
      staffListFailsThenHandler(() => {
        calls += 1
        return calls === 1
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<StaffView />)

    await user.click(await screen.findByRole('button', { name: 'Reload' }))

    expect(await screen.findByText('Martin S.')).toBeInTheDocument()
  })

  it('demoting a centre admin to reception starts the permissions from none', async () => {
    let patch: unknown
    server.use(
      updateHandler((_, body) => {
        patch = body
      }),
    )
    const user = renderStaff()
    await user.click(within(await openRowMenu(user, 'Martin S.')).getByRole('menuitem', { name: 'Edit' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit staff member' })

    await user.click(within(dialog).getByRole('radio', { name: /Reception/ }))

    expect(within(dialog).getByRole('switch', { name: /Refunds/ })).not.toBeChecked()
    expect(within(dialog).getByRole('switch', { name: /Export/ })).not.toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(patch).toEqual({ role: 'reception', canRefund: false, canExport: false })
    })
  })

  it('lists the staff with roles, permissions, two-factor state and last sign-in', async () => {
    renderStaff()

    expect(await screen.findByText('4 people · sign-in always with two factors')).toBeInTheDocument()
    const admin = await row('Martin S.')
    expect(within(admin).getByText('martin@sportcentrumjih.cz')).toBeInTheDocument()
    expect(within(admin).getByText('Centre admin')).toBeInTheDocument()
    expect(within(admin).getByText('All')).toBeInTheDocument()
    expect(within(admin).getByText('Active')).toBeInTheDocument()
    expect(within(admin).getByText('Today 16:03')).toBeInTheDocument()

    const reception = await row('Lenka D.')
    expect(within(reception).getByText('Refunds')).toBeInTheDocument()
    expect(within(reception).getByText('Export')).toBeInTheDocument()
    expect(within(reception).getByText('Yesterday 8:55')).toBeInTheDocument()
  })

  it('shows a pending invitee by e-mail, waiting for setup, with the invitation date', async () => {
    renderStaff()

    const pending = await row(pendingMember.email)
    expect(within(pending).getByText('Waiting for setup')).toBeInTheDocument()
    expect(within(pending).getByText('Invitation sent 28/10')).toBeInTheDocument()
  })

  it('marks a deactivated member and offers only reactivation', async () => {
    let patch: unknown
    server.use(
      updateHandler((_, body) => {
        patch = body
      }),
    )
    const user = renderStaff()

    expect(within(await row('Jakub H.')).getByText('Deactivated')).toBeInTheDocument()
    const menu = await openRowMenu(user, 'Jakub H.')
    expect(within(menu).queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument()
    await user.click(within(menu).getByRole('menuitem', { name: 'Reactivate' }))

    expect(await screen.findByText('Access is active again.')).toBeInTheDocument()
    expect(patch).toEqual({ deactivated: false })
  })

  it('deactivates an active member', async () => {
    let target = ''
    server.use(
      updateHandler((id) => {
        target = id
      }),
    )
    const user = renderStaff()

    await user.click(within(await openRowMenu(user, 'Lenka D.')).getByRole('menuitem', { name: 'Deactivate' }))

    expect(await screen.findByText('Access is deactivated.')).toBeInTheDocument()
    expect(target).toBe(refundMember.id)
  })

  it('resends the invitation only while two-factor setup is pending', async () => {
    let resent = ''
    server.use(
      resendHandler((id) => {
        resent = id
      }),
    )
    const user = renderStaff()

    expect(
      within(await openRowMenu(user, 'Martin S.')).queryByRole('menuitem', { name: 'Send the invitation again' }),
    ).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(
      within(await openRowMenu(user, pendingMember.email)).getByRole('menuitem', { name: 'Send the invitation again' }),
    )

    expect(await screen.findByText('We sent the invitation again.')).toBeInTheDocument()
    expect(resent).toBe(pendingMember.id)
  })

  it('shows the cooldown copy when a resend comes too soon', async () => {
    server.use(resendFailsHandler(429, 'RATE_LIMITED'))
    const user = renderStaff()

    await user.click(
      within(await openRowMenu(user, pendingMember.email)).getByRole('menuitem', { name: 'Send the invitation again' }),
    )

    expect(await screen.findByText('Too many requests. Wait a moment and try again.')).toBeInTheDocument()
  })

  it('shows the last-admin rule when the api refuses a deactivation', async () => {
    server.use(updateFailsHandler(409, 'LAST_CENTRE_ADMIN'))
    const user = renderStaff()

    await user.click(within(await openRowMenu(user, 'Martin S.')).getByRole('menuitem', { name: 'Deactivate' }))

    expect(await screen.findByText('The centre needs at least one admin.')).toBeInTheDocument()
  })

  it('shows an erased account as a deactivated row with no e-mail, sign-in, permissions or menu', async () => {
    server.use(staffListHandler(() => [adminMember, erasedMember]))
    userEvent.setup()
    renderWithProviders(<StaffView />)

    const erased = await row('Deleted account')
    expect(within(erased).getByText('Reception')).toBeInTheDocument()
    expect(within(erased).getByText('Deactivated')).toBeInTheDocument()
    expect(within(erased).queryByText(/@/)).not.toBeInTheDocument()
    expect(within(erased).queryByText('Export')).not.toBeInTheDocument()
    expect(within(erased).queryByRole('button')).not.toBeInTheDocument()
  })

  it('opens the edit dialog with the member read-only and the admin permissions locked on', async () => {
    const user = renderStaff()

    await user.click(within(await openRowMenu(user, 'Martin S.')).getByRole('menuitem', { name: 'Edit' }))

    const dialog = screen.getByRole('dialog', { name: 'Edit staff member' })
    expect(within(dialog).getByText(adminMember.email)).toBeInTheDocument()
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Centre admin/ })).toBeChecked()
    expect(within(dialog).getByRole('switch', { name: /Refunds/ })).toBeChecked()
    expect(within(dialog).getByRole('switch', { name: /Refunds/ })).toBeDisabled()
  })

  it('sends only the permission that changed', async () => {
    let patch: unknown
    server.use(
      updateHandler((_, body) => {
        patch = body
      }),
    )
    const user = renderStaff()
    await user.click(within(await openRowMenu(user, 'Lenka D.')).getByRole('menuitem', { name: 'Edit' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit staff member' })

    await user.click(within(dialog).getByRole('switch', { name: /Export/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Your changes are saved.')).toBeInTheDocument()
    await waitFor(() => {
      expect(patch).toEqual({ canExport: false })
    })
  })
})
