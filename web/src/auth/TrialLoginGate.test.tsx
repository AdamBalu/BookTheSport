import { screen, waitFor } from '@testing-library/react'

import { START_ROUTE } from 'src/app/routes'
import { trialCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'

import { scrubTrialLogin, takeTrialLogin } from './trialLogin'
import { TrialLoginGate } from './TrialLoginGate'

const TRIAL_USERNAME = 'k7m2qx@trial.bookthesport.com'

describe('takeTrialLogin', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('takes the username out of the fragment and leaves the address without it', () => {
    window.history.replaceState(null, '', `/book?x=1#trial-login=${encodeURIComponent(TRIAL_USERNAME)}`)

    expect(takeTrialLogin()).toBe(TRIAL_USERNAME)
    expect(window.location.hash).toBe('')
    expect(window.location.pathname).toBe('/book')
    expect(window.location.search).toBe('?x=1')
  })

  it('leaves any other fragment alone', () => {
    window.history.replaceState(null, '', '/#section')

    expect(takeTrialLogin()).toBeNull()
    expect(window.location.hash).toBe('#section')
  })

  it('reads an empty or malformed username as none', () => {
    window.history.replaceState(null, '', '/#trial-login=%E0%A4%A')

    expect(takeTrialLogin()).toBeNull()
    expect(window.location.hash).toBe('')
  })
})

describe('scrubTrialLogin', () => {
  it('filters the username out of a breadcrumb, leaving everything else as it was', () => {
    const fragment = `#trial-login=${encodeURIComponent(TRIAL_USERNAME)}`

    expect(
      scrubTrialLogin({
        category: 'navigation',
        message: `went to /${fragment}`,
        data: { from: `/${fragment}`, to: '/staff', status: 200 },
      }),
    ).toEqual({
      category: 'navigation',
      message: 'went to /#trial-login=[Filtered]',
      data: { from: '/#trial-login=[Filtered]', to: '/staff', status: 200 },
    })
    expect(scrubTrialLogin({ category: 'ui.click' })).toEqual({ category: 'ui.click' })
  })
})

describe('TrialLoginGate', () => {
  const trial = trialCentre()

  it('goes to the sign-in page with the username filled in, and comes back to the staff start', async () => {
    const { auth } = renderWithProviders(
      <TrialLoginGate username={TRIAL_USERNAME}>
        <p>The app</p>
      </TrialLoginGate>,
      { signedIn: false, centre: trial },
    )

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledTimes(1)
    })
    expect(auth.signinRedirect).toHaveBeenCalledWith(
      expect.objectContaining({ login_hint: TRIAL_USERNAME, prompt: 'login', state: { returnTo: START_ROUTE } }),
    )
    expect(screen.queryByText('The app')).not.toBeInTheDocument()
  })

  it('asks for the password again when another account is signed in', async () => {
    const { auth } = renderWithProviders(
      <TrialLoginGate username={TRIAL_USERNAME}>
        <p>The app</p>
      </TrialLoginGate>,
      { centre: trial },
    )

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ login_hint: TRIAL_USERNAME, prompt: 'login' }),
      )
    })
  })

  it('opens the app at once for the account already signed in', () => {
    const { auth } = renderWithProviders(
      <TrialLoginGate username="TEST-customer@example.com">
        <p>The app</p>
      </TrialLoginGate>,
      { centre: trial },
    )

    expect(screen.getByText('The app')).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })

  it('opens the app without a trial username', () => {
    const { auth } = renderWithProviders(
      <TrialLoginGate username={null}>
        <p>The app</p>
      </TrialLoginGate>,
      { signedIn: false, centre: trial },
    )

    expect(screen.getByText('The app')).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })

  it('ignores a trial username on a real centre: opens the app and starts no sign-in', () => {
    const { auth } = renderWithProviders(
      <TrialLoginGate username={TRIAL_USERNAME}>
        <p>The app</p>
      </TrialLoginGate>,
      { signedIn: false },
    )

    expect(screen.getByText('The app')).toBeInTheDocument()
    expect(auth.signinRedirect).not.toHaveBeenCalled()
  })

  it('opens the app and says so when the sign-in page cannot be reached', async () => {
    renderWithProviders(
      <TrialLoginGate username={TRIAL_USERNAME}>
        <p>The app</p>
      </TrialLoginGate>,
      { signedIn: false, redirectFails: true, centre: trial },
    )

    expect(await screen.findByText('The app')).toBeInTheDocument()
    expect(
      await screen.findByText('Signing in is not available right now. Please try again shortly.'),
    ).toBeInTheDocument()
  })
})
