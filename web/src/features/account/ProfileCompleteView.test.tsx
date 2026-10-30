import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { PROFILE_COMPLETE_ROUTE, PROFILE_ROUTE } from 'src/app/routes'
import { jihCentre } from 'src/test/fixtures/centre-context'
import {
  createProfileFailsHandler,
  createProfileHandler,
  customerMe,
  meHandler,
  newcomerMe,
} from 'src/test/mocks/me.mock'
import { jihPublicSite, publicSiteHandler } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ProfileCompleteView } from './ProfileCompleteView'

import type { MeDto } from 'src/api/model'

const renderOnboarding = (me: MeDto = newcomerMe, route: string = PROFILE_COMPLETE_ROUTE) => {
  server.use(meHandler(() => me))
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={PROFILE_COMPLETE_ROUTE} element={<ProfileCompleteView />} />
      <Route path={PROFILE_ROUTE} element={<p>Profile page</p>} />
      <Route path="/book/:activityId" element={<p>Picker page</p>} />
    </Routes>,
    { route },
  )
  return user
}

const finish = () => screen.findByRole('button', { name: 'Finish signing up' })

describe('ProfileCompleteView', () => {
  it('prefills the names from the sign-in and leaves both consents unticked', async () => {
    renderOnboarding()
    await finish()

    expect(screen.getByRole('textbox', { name: 'First name' })).toHaveValue('Klára')
    expect(screen.getByRole('textbox', { name: 'Last name' })).toHaveValue('Dvořáková')
    expect(screen.getByRole('checkbox', { name: /terms and conditions/ })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /news and offers/ })).not.toBeChecked()
  })

  it('requires the terms and the names', async () => {
    const user = renderOnboarding()
    await user.clear(await screen.findByRole('textbox', { name: 'First name' }))

    await user.click(await finish())

    expect(
      await screen.findByText('We cannot create the profile without your agreement to the terms.'),
    ).toBeInTheDocument()
    expect(screen.getByText('This field is required.')).toBeInTheDocument()
  })

  it('creates the profile with the terms, no marketing and the current language, then opens the profile', async () => {
    let body: unknown
    server.use(
      createProfileHandler((received) => {
        body = received
      }),
    )
    const user = renderOnboarding()
    await user.type(await screen.findByRole('textbox', { name: 'Phone' }), '604 123 456')
    await user.click(screen.getByRole('checkbox', { name: /terms and conditions/ }))

    await user.click(await finish())

    expect(await screen.findByText('Profile page')).toBeInTheDocument()
    expect(screen.getByText('Your profile is ready.')).toBeInTheDocument()
    expect(body).toEqual({
      firstName: 'Klára',
      lastName: 'Dvořáková',
      phone: '604 123 456',
      language: 'en',
      acceptTerms: true,
      marketingConsent: false,
    })
  })

  it('announces a desk profile it can claim, and confirms the claim', async () => {
    server.use(createProfileHandler(() => undefined, { claimed: true, deskProfileHint: false }))
    const user = renderOnboarding({ ...newcomerMe, claimableProfile: true })

    expect(
      await screen.findByText(
        'Reception already has your profile with this e-mail. When you finish, we link it to your account.',
      ),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /terms and conditions/ }))
    await user.click(await finish())

    expect(await screen.findByText('We linked your profile from reception to your account.')).toBeInTheDocument()
  })

  it('asks to see reception when only the phone matched a desk profile', async () => {
    server.use(createProfileHandler(() => undefined, { claimed: false, deskProfileHint: true }))
    const user = renderOnboarding()
    await user.click(await screen.findByRole('checkbox', { name: /terms and conditions/ }))

    await user.click(await finish())

    expect(
      await screen.findByText(
        'Reception has a profile with the same phone number. Ask reception to link it to your account.',
      ),
    ).toBeInTheDocument()
  })

  it('shows the error copy of the api code and stays on the form', async () => {
    server.use(createProfileFailsHandler('INVALID_PHONE'))
    const user = renderOnboarding()
    await user.type(await screen.findByRole('textbox', { name: 'Phone' }), '12')
    await user.click(screen.getByRole('checkbox', { name: /terms and conditions/ }))

    await user.click(await finish())

    expect(await screen.findByText('The phone number is not valid.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Phone' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('Profile page')).not.toBeInTheDocument()
  })

  it('opens the profile when it was created meanwhile', async () => {
    server.use(createProfileFailsHandler('PROFILE_EXISTS'))
    const user = renderOnboarding()
    await user.click(await screen.findByRole('checkbox', { name: /terms and conditions/ }))

    await user.click(await finish())

    expect(await screen.findByText('Profile page')).toBeInTheDocument()
  })

  it('renders a centre name with markup as text in the consent (XC-19)', async () => {
    server.use(meHandler(() => newcomerMe))
    const { container } = renderWithProviders(<ProfileCompleteView />, {
      centre: { ...jihCentre, name: '<b>x</b> Centrum' },
    })

    expect(await screen.findByRole('checkbox', { name: /of <b>x<\/b> Centrum\./ })).toBeInTheDocument()
    expect([...container.querySelectorAll('b')].map((element) => element.textContent)).not.toContain('x')
  })

  it('shows the centre terms in a dialog from the consent card, without ticking the consent', async () => {
    server.use(publicSiteHandler(jihPublicSite))
    const user = renderOnboarding()

    await user.click(await screen.findByRole('button', { name: 'Show the terms' }))

    const dialog = await screen.findByRole('dialog', { name: 'Terms and cancellation policy' })
    expect(await within(dialog).findByText(/^1\. Rezervace/)).toBeInTheDocument()
    expect(within(dialog).getByText('Version 3 · valid from 01/11/2026')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('checkbox', { name: /terms and conditions/ })).not.toBeChecked()
  })

  it('returns to the selection it was opened from once the profile exists (G12)', async () => {
    server.use(createProfileHandler(() => undefined))
    const back = '/book/squash?date=2026-11-02&start=1140&minutes=60&resources=k1&restored=1'
    const user = renderOnboarding(
      newcomerMe,
      `${PROFILE_COMPLETE_ROUTE}?${new URLSearchParams({ returnTo: back }).toString()}`,
    )
    await user.click(await screen.findByRole('checkbox', { name: /terms and conditions/ }))
    await user.click(await finish())
    expect(await screen.findByText('Picker page')).toBeInTheDocument()
  })

  it('opens the profile instead of a return address on another site', async () => {
    renderOnboarding(customerMe, `${PROFILE_COMPLETE_ROUTE}?returnTo=${encodeURIComponent('//evil.test')}`)
    expect(await screen.findByText('Profile page')).toBeInTheDocument()
  })
})
