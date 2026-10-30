import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { inviteFailsHandler, inviteHandler } from 'src/test/mocks/staff.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { StaffDialog } from './StaffDialog'

const renderInvite = () => {
  const onClose = vi.fn()
  const user = userEvent.setup()
  renderWithProviders(<StaffDialog member={null} open onClose={onClose} />)
  const dialog = screen.getByRole('dialog', { name: 'Invite a staff member' })
  const fill = async (name: string, email: string) => {
    if (name) await user.type(within(dialog).getByRole('textbox', { name: 'First and last name' }), name)
    if (email) await user.type(within(dialog).getByRole('textbox', { name: 'E-mail' }), email)
  }
  const send = () => user.click(within(dialog).getByRole('button', { name: 'Send invitation' }))
  return { user, dialog, fill, send, onClose }
}

describe('StaffDialog (invite)', () => {
  it('starts as reception without extra permissions and explains the two-factor setup', () => {
    const { dialog } = renderInvite()

    expect(within(dialog).getByRole('radio', { name: /Reception/ })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: /Reception.*Bookings and check-in/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Centre admin.*Plus settings and staff/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('switch', { name: /Refunds/ })).not.toBeChecked()
    expect(within(dialog).getByRole('switch', { name: /Export/ })).not.toBeChecked()
    expect(within(dialog).getByText('They set up two-factor sign-in when they first sign in.')).toBeInTheDocument()
  })

  it('validates the name and the e-mail', async () => {
    const { dialog, fill, send, onClose } = renderInvite()

    await fill('Ondřej', 'not-an-email')
    await send()

    expect(await within(dialog).findByText('Enter both the first and the last name.')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter a valid e-mail.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('refuses an e-mail the api would refuse: only plain characters before the @', async () => {
    const { dialog, fill, send, onClose } = renderInvite()

    await fill('Ondřej Malý', "o'maly@sportcentrumjih.cz")
    await send()

    expect(
      await within(dialog).findByText(
        'Before the @ only letters without accents, digits, dot, hyphen, underscore and plus are allowed.',
      ),
    ).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('invites with the split name, the role and the permissions, then confirms', async () => {
    let body: unknown
    server.use(
      inviteHandler((received) => {
        body = received
      }),
    )
    const { user, dialog, fill, send, onClose } = renderInvite()

    await fill('Ondřej Veselý', 'ondrej@sportcentrumjih.cz')
    await user.click(within(dialog).getByRole('switch', { name: /Refunds/ }))
    await send()

    expect(await screen.findByText('We sent the invitation to ondrej@sportcentrumjih.cz.')).toBeInTheDocument()
    expect(body).toEqual({
      firstName: 'Ondřej',
      lastName: 'Veselý',
      email: 'ondrej@sportcentrumjih.cz',
      role: 'reception',
      canRefund: true,
      canExport: false,
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('grants every permission to a centre admin and locks the switches', async () => {
    let body: unknown
    server.use(
      inviteHandler((received) => {
        body = received
      }),
    )
    const { user, dialog, fill, send } = renderInvite()

    await fill('Martin Svoboda', 'martin@sportcentrumjih.cz')
    await user.click(within(dialog).getByRole('radio', { name: /Centre admin/ }))

    expect(within(dialog).getByRole('switch', { name: /Export/ })).toBeChecked()
    expect(within(dialog).getByRole('switch', { name: /Export/ })).toBeDisabled()
    await send()
    await screen.findByText('We sent the invitation to martin@sportcentrumjih.cz.')
    expect(body).toMatchObject({ role: 'centre_admin', canRefund: true, canExport: true })
  })

  it('says so when the member was added but the e-mail did not go out', async () => {
    server.use(inviteHandler(() => undefined, false))
    const { fill, send } = renderInvite()

    await fill('Ondřej Veselý', 'ondrej@sportcentrumjih.cz')
    await send()

    expect(await screen.findByText(/the invitation could not be sent/)).toBeInTheDocument()
  })

  it.each([
    ['STAFF_EXISTS', 'This person is already on the staff.'],
    ['STAFF_ACCOUNT_DISABLED', 'This e-mail belongs to a disabled account and cannot be invited.'],
  ] as const)('shows the copy of %s and stays open', async (code, copy) => {
    server.use(inviteFailsHandler(409, code))
    const { fill, send, onClose } = renderInvite()

    await fill('Ondřej Veselý', 'ondrej@sportcentrumjih.cz')
    await send()

    expect(await screen.findByText(copy)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
