import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { failure, isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { readKioskToken } from 'src/utils/kioskToken'

import { StartKioskDialog } from './StartKioskDialog'

import type { PairedKioskDto } from 'src/api/model'

const KIOSKS_URL = 'http://localhost/api/reception/check-in/kiosks'

const paired: PairedKioskDto = {
  kiosk: {
    id: 'b00c0000-0000-4000-8000-000000090001',
    createdAt: '2026-10-30T17:00:00.000Z',
    createdByName: 'Petra K.',
    lastUsedAt: null,
  },
  token: 'the-token-of-this-tablet-and-of-no-other-one',
}

const renderDialog = (answer: () => Response) => {
  server.use(http.post(KIOSKS_URL, ({ request }) => (isAuthorized(request) ? answer() : unauthorized())))
  const onClose = vi.fn()
  const user = userEvent.setup()
  const view = renderWithProviders(<StartKioskDialog open onClose={onClose} />, { route: '/check-in' })
  return { ...view, user, onClose }
}

const action = () => screen.getByRole('button', { name: 'Switch the tablet' })

describe('StartKioskDialog', () => {
  it('says what happens before anything does', () => {
    renderDialog(() => HttpResponse.json(paired))

    expect(screen.getByRole('dialog', { name: 'Self check-in mode' })).toBeInTheDocument()
    expect(screen.getByText(/We will then sign you out/)).toBeInTheDocument()
    expect(readKioskToken()).toBeNull()
  })

  it('stores the token, then signs the staff member out to the kiosk screen', async () => {
    const { user, auth, queryClient } = renderDialog(() => HttpResponse.json(paired))

    await user.click(action())

    await waitFor(() => {
      expect(auth.signoutRedirect).toHaveBeenCalledWith({
        post_logout_redirect_uri: `${window.location.origin}/self-check-in`,
      })
    })
    expect(readKioskToken()).toBe(paired.token)
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('stays signed in when the device cannot store the token', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { user, auth } = renderDialog(() => HttpResponse.json(paired))

    await user.click(action())

    expect(await screen.findByText(/This browser cannot store the pairing/)).toBeInTheDocument()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('names the limit under the text and disables the action', async () => {
    const { user, auth } = renderDialog(() => failure(409, 'KIOSK_LIMIT_REACHED'))

    await user.click(action())

    expect(await screen.findByRole('alert')).toHaveTextContent('At most 10 tablets can be paired.')
    expect(action()).toBeDisabled()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
    expect(readKioskToken()).toBeNull()
  })

  it('shows any other refusal as a toast and stays open', async () => {
    const { user, auth } = renderDialog(() => failure(409, 'SELF_CHECK_IN_OFF'))

    await user.click(action())

    expect(await screen.findByText('Self check-in is turned off at this centre.')).toBeInTheDocument()
    expect(action()).toBeEnabled()
    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })
})
