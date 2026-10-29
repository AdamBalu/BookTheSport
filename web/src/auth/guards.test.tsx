import { Route, Routes } from 'react-router'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { customerMe, meHandler, newcomerMe, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { RequireProfile } from './RequireProfile'
import { RequireSignIn } from './RequireSignIn'
import { RequireStaff } from './RequireStaff'

import type { MeDto } from 'src/api/model'

const Secret = () => <p>Inside</p>

describe('RequireSignIn', () => {
  it('starts one sign-in redirect for a guest, from an effect, keeping the requested page', async () => {
    const consoleError = vi.spyOn(console, 'error')
    const { auth } = renderWithProviders(
      <RequireSignIn>
        <Secret />
      </RequireSignIn>,
      { signedIn: false, route: '/profile?x=1' },
    )

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledOnce()
    })
    expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: '/profile?x=1' } }))
    expect(screen.queryByText('Inside')).not.toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('shows a retry instead of redirecting again when the sign-in callback failed', async () => {
    const { auth } = renderWithProviders(
      <RequireSignIn>
        <Secret />
      </RequireSignIn>,
      {
        signedIn: false,
        authError: new Error('No matching state found in storage'),
        route: '/?error=access_denied&state=x',
      },
    )

    expect(screen.getByRole('heading', { name: 'Signing in did not finish' })).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: '/' } }))
  })

  it('shows the retry when the sign-in page cannot be reached', async () => {
    renderWithProviders(
      <RequireSignIn>
        <Secret />
      </RequireSignIn>,
      { signedIn: false, redirectFails: true },
    )

    expect(await screen.findByRole('heading', { name: 'Signing in did not finish' })).toBeInTheDocument()
  })

  it('renders the page for a signed-in user', () => {
    const { auth } = renderWithProviders(
      <RequireSignIn>
        <Secret />
      </RequireSignIn>,
    )

    expect(screen.getByText('Inside')).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })
})

describe('RequireProfile', () => {
  const renderWith = (me: MeDto) => {
    server.use(meHandler(() => me))
    renderWithProviders(
      <Routes>
        <Route
          path="/profile"
          element={
            <RequireProfile>
              <Secret />
            </RequireProfile>
          }
        />
        <Route path="/profile/complete" element={<p>Onboarding</p>} />
      </Routes>,
      { route: '/profile' },
    )
  }

  it('renders the page when the user has a profile here', async () => {
    renderWith(customerMe)

    expect(await screen.findByText('Inside')).toBeInTheDocument()
  })

  it('sends a user without a profile here to onboarding', async () => {
    renderWith(newcomerMe)

    expect(await screen.findByText('Onboarding')).toBeInTheDocument()
  })
})

describe('RequireStaff', () => {
  const renderWith = (me: MeDto) => {
    server.use(meHandler(() => me))
    renderWithProviders(
      <RequireStaff minRole="centre_admin">
        <Secret />
      </RequireStaff>,
    )
  }

  it('lets a centre admin with two-factor sign-in in', async () => {
    renderWith(staffMe('centre_admin'))

    expect(await screen.findByText('Inside')).toBeInTheDocument()
  })

  it('shows reception the forbidden view on an admin page', async () => {
    renderWith(staffMe('reception'))

    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByText('Inside')).not.toBeInTheDocument()
  })

  it('shows staff signed in without the second factor the re-sign-in view', async () => {
    renderWith(staffMe('centre_admin', false))

    expect(await screen.findByRole('heading', { name: 'Sign in with two steps' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument()
    expect(screen.queryByText('Inside')).not.toBeInTheDocument()
  })

  it('answers "not found" to someone who is not staff here (XC-3)', async () => {
    renderWith(customerMe)

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})
