import { Route, Routes, useLocation } from 'react-router'
import { screen } from '@testing-library/react'

import { jihPublicSite, publicSiteHandler } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { HomeRoute } from './HomeRoute'
import { HOME_ROUTE, START_ROUTE } from './routes'

const LocationProbe = () => {
  const { pathname, search, hash } = useLocation()
  return <output>{`${pathname}${search}${hash}`}</output>
}

const renderAt = (route: string) => {
  server.use(publicSiteHandler(jihPublicSite))
  renderWithProviders(
    <Routes>
      <Route path={HOME_ROUTE} element={<HomeRoute />} />
      <Route path={START_ROUTE} element={<LocationProbe />} />
    </Routes>,
    { signedIn: false, route },
  )
}

describe('HomeRoute', () => {
  it('shows the public home on a plain visit', async () => {
    renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: 'Sportcentrum Jih' })).toBeInTheDocument()
  })

  it('moves a sign-in answer on to the start page with its query and fragment', () => {
    renderAt('/?code=a&state=b#frag')

    expect(screen.getByRole('status')).toHaveTextContent(`${START_ROUTE}?code=a&state=b#frag`)
  })

  it('moves a failed sign-in answer on as well, so the retry shows there', () => {
    renderAt('/?error=access_denied&state=e2e')

    expect(screen.getByRole('status')).toHaveTextContent(`${START_ROUTE}?error=access_denied&state=e2e`)
  })
})
