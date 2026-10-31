import { Route, Routes } from 'react-router'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CustomerLayout } from 'src/app/CustomerLayout'
import { HOME_ROUTE, PROFILE_ROUTE } from 'src/app/routes'
import { http as httpClient } from 'src/common/http'
import { meErasurePendingHandler, STAFF_MEMBER_PATH, staffErasurePendingHandler } from 'src/test/mocks/erasure.mock'
import { customerMe, RENEWED_ACCESS_TOKEN, staleSessionMeHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { RequireProfile } from './RequireProfile'
import { RequireSignIn } from './RequireSignIn'
import { useSessionStore } from './session.store'

const Profile = () => <p>Profile page</p>

const renderProfile = () =>
  renderWithProviders(
    <Routes>
      <Route
        path={PROFILE_ROUTE}
        element={
          <RequireSignIn>
            <RequireProfile>
              <Profile />
            </RequireProfile>
          </RequireSignIn>
        }
      />
    </Routes>,
    { route: `${PROFILE_ROUTE}?tab=1` },
  )

const genericError = 'Something went wrong'

describe('a session the api no longer accepts', () => {
  beforeEach(() => {
    useSessionStore.getState().reset()
    window.sessionStorage.clear()
  })

  it('tries one silent renewal, then sends the user back to sign-in on the same page', async () => {
    const authorizations: (string | null)[] = []
    server.use(staleSessionMeHandler(() => customerMe, authorizations))
    const { auth } = renderProfile()

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledOnce()
    })
    expect(auth.signinSilent).toHaveBeenCalledOnce()
    expect(auth.removeUser).toHaveBeenCalled()
    expect(auth.signinRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ state: { returnTo: `${PROFILE_ROUTE}?tab=1` } }),
    )
    expect(authorizations).toEqual(['Bearer test-access-token'])
    expect(screen.queryByText(genericError, { exact: false })).not.toBeInTheDocument()
    expect(screen.queryByText('Profile page')).not.toBeInTheDocument()
  })

  it('retries the request with the renewed token when the silent renewal works', async () => {
    const authorizations: (string | null)[] = []
    server.use(staleSessionMeHandler(() => customerMe, authorizations))
    const { auth } = renderProfile()
    auth.signinSilent.mockResolvedValueOnce({ access_token: RENEWED_ACCESS_TOKEN })

    expect(await screen.findByText('Profile page')).toBeInTheDocument()
    expect(authorizations).toEqual(['Bearer test-access-token', `Bearer ${RENEWED_ACCESS_TOKEN}`])
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })

  it('shows the signed-out state instead of a second automatic redirect right after the first', async () => {
    window.sessionStorage.setItem('bts-session-ended-at', String(Date.now()))
    server.use(staleSessionMeHandler(() => customerMe))
    const { auth } = renderProfile()

    expect(await screen.findByRole('heading', { name: 'You have been signed out' })).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
    expect(screen.queryByText(genericError, { exact: false })).not.toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }))
    expect(auth.signinRedirect).toHaveBeenCalledOnce()
    expect(auth.signinRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ state: { returnTo: `${PROFILE_ROUTE}?tab=1` } }),
    )
  })

  it('signs a login that is being deleted out, once, to the home page', async () => {
    server.use(meErasurePendingHandler())
    const { auth } = renderProfile()

    await waitFor(() => {
      expect(auth.signoutRedirect).toHaveBeenCalledOnce()
    })
    expect(auth.signoutRedirect).toHaveBeenCalledWith({
      post_logout_redirect_uri: `${window.location.origin}${HOME_ROUTE}`,
    })
    await expect(httpClient.get('/me')).rejects.toThrow()
    expect(auth.signoutRedirect).toHaveBeenCalledOnce()
  })

  it('takes the same code on a staff route as being about the member, not the caller', async () => {
    server.use(staffErasurePendingHandler())
    const { auth } = renderWithProviders(<p>Staff page</p>)

    await expect(httpClient.patch(STAFF_MEMBER_PATH, {})).rejects.toThrow()

    expect(auth.signoutRedirect).not.toHaveBeenCalled()
  })

  it('drops a public page to the guest without redirecting', async () => {
    server.use(staleSessionMeHandler(() => customerMe))
    const { auth } = renderWithProviders(<CustomerLayout />)

    expect(await screen.findByRole('button', { name: 'Sign in', hidden: true })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
    expect(auth.removeUser).toHaveBeenCalled()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })
})
