import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { openRowMenu } from 'src/test/menu'
import {
  centresListHandler,
  centresSummaryHandler,
  jihRow,
  resetAdminTwoFactorFailsHandler,
  resetAdminTwoFactorHandler,
} from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CentresView } from './CentresView'

const TITLE = "Reset the administrator's two-factor sign-in"
const EMAIL = 'spravce@sportcentrumjih.cz'

const openDialog = async () => {
  server.use(centresListHandler(), centresSummaryHandler())
  const user = userEvent.setup()
  renderWithProviders(<CentresView />)
  await user.click(within(await openRowMenu(user, 'Sportcentrum Jih')).getByRole('menuitem', { name: TITLE }))
  return { user, dialog: screen.getByRole('dialog', { name: TITLE }) }
}

const submit = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, email: string) => {
  await user.type(within(dialog).getByLabelText('Administrator e-mail'), email)
  await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))
}

describe('ResetAdminTwoFactorDialog', () => {
  it("names the centre and the operator's check, and on confirm sends the link and names the address", async () => {
    let call: unknown[] = []
    server.use(
      resetAdminTwoFactorHandler((id, body) => {
        call = [id, body]
      }),
    )
    const { user, dialog } = await openDialog()

    expect(within(dialog).getByText('Sportcentrum Jih')).toBeInTheDocument()
    expect(within(dialog).getByText(/Verify the administrator's identity first/)).toBeInTheDocument()
    await submit(user, dialog, EMAIL)

    expect(await screen.findByText(`We sent the link to set it up again to ${EMAIL}.`)).toBeInTheDocument()
    expect(call).toEqual([jihRow.id, { email: EMAIL }])
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('sends no request for an empty e-mail', async () => {
    let called = false
    server.use(
      resetAdminTwoFactorHandler(() => {
        called = true
      }),
    )
    const { user, dialog } = await openDialog()

    await user.click(within(dialog).getByRole('button', { name: /^Reset/ }))

    await waitFor(() => {
      expect(within(dialog).getByLabelText('Administrator e-mail')).toHaveAttribute('aria-invalid', 'true')
    })
    expect(called).toBe(false)
  })

  it('marks the field on a 404 until the e-mail is edited', async () => {
    server.use(resetAdminTwoFactorFailsHandler(404, 'NOT_FOUND'))
    const { user, dialog } = await openDialog()

    await submit(user, dialog, EMAIL)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This centre has no active administrator with this e-mail.',
    )
    const field = within(dialog).getByLabelText('Administrator e-mail')
    expect(field).toHaveAttribute('aria-invalid', 'true')

    await user.type(field, 'x')

    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'false')
  })

  it.each([
    [429, 'RATE_LIMITED', 'We have just sent the link. You can send another in a minute.'],
    [503, 'IDENTITY_UNAVAILABLE', 'The sign-in service is not responding. Please try again.'],
    [409, 'STAFF_TWO_FACTOR_RESET_REFUSED', 'Two-factor sign-in cannot be reset for this account.'],
    [409, 'STAFF_ACCOUNT_DISABLED', 'This e-mail belongs to a disabled account, so its sign-in cannot be reset.'],
  ] as const)('stays open with the state of a %i %s', async (status, code, copy) => {
    server.use(resetAdminTwoFactorFailsHandler(status, code))
    const { user, dialog } = await openDialog()

    await submit(user, dialog, EMAIL)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(copy)
    expect(within(dialog).getByLabelText('Administrator e-mail')).toHaveValue(EMAIL)
  })
})
