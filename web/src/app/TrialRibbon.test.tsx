import { Route, Routes } from 'react-router'
import { screen } from '@testing-library/react'

import { jihCentre, trialCentre } from 'src/test/fixtures/centre-context'
import { customerMe, customerProfile, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerLayout } from './CustomerLayout'
import { BOOK_ROUTE } from './routes'

import type { CentreContextDto, MeDto } from 'src/api/model'

const RIBBON = 'BookTheSport trial demo — not a real sports centre'

const renderPublic = (centre: CentreContextDto, { signedIn = false, route = '/' } = {}) =>
  renderWithProviders(
    <Routes>
      <Route element={<CustomerLayout />}>
        <Route index element={<p>Public home</p>} />
        <Route path={BOOK_ROUTE} element={<p>Booking</p>} />
      </Route>
    </Routes>,
    { centre, signedIn, route },
  )

const asUser = (me: MeDto) => {
  server.use(meHandler(() => me))
}

describe('TrialRibbon', () => {
  it.each([['/'], [BOOK_ROUTE]])('says on the public page %s of a trial that it is no real centre', async (route) => {
    renderPublic(trialCentre(), { route })

    expect(await screen.findByRole('note')).toHaveTextContent(RIBBON)
    expect(screen.queryByText(/days left/)).not.toBeInTheDocument()
  })

  it('stays for a signed-in customer', async () => {
    asUser({ ...customerMe, profile: { ...customerProfile, language: 'en' } })
    renderPublic(trialCentre(), { signedIn: true })

    expect(await screen.findByRole('note')).toHaveTextContent(RIBBON)
  })

  it('also tells the admin of the trial how many days are left', async () => {
    asUser(staffMe('centre_admin', false))
    renderPublic(trialCentre(), { signedIn: true })

    expect(await screen.findByText('Trial centre · 14 days left')).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent(RIBBON)
  })

  it('is not on the public pages of a real centre', async () => {
    renderPublic(jihCentre)

    expect(await screen.findByText('Public home')).toBeInTheDocument()
    expect(screen.queryByText(RIBBON)).not.toBeInTheDocument()
  })
})
