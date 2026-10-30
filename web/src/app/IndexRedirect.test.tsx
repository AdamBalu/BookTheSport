import { Route, Routes, useLocation } from 'react-router'
import { screen } from '@testing-library/react'

import { customerMe, meHandler, newcomerMe, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { IndexRedirect } from './IndexRedirect'
import { ADMIN_STAFF_ROUTE, CUSTOMERS_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE } from './routes'

import type { MeDto } from 'src/api/model'

const LocationProbe = () => {
  const { pathname } = useLocation()
  return <output>{pathname}</output>
}

const renderAt = (me: MeDto) => {
  server.use(meHandler(() => me))
  renderWithProviders(
    <Routes>
      <Route index element={<IndexRedirect />} />
      <Route path="*" element={<LocationProbe />} />
    </Routes>,
  )
}

describe('IndexRedirect', () => {
  it('sends a customer to the profile', async () => {
    renderAt(customerMe)

    expect(await screen.findByRole('status')).toHaveTextContent(PROFILE_ROUTE)
  })

  it('sends someone without a profile here to the profile as well (onboarding takes over there)', async () => {
    renderAt(newcomerMe)

    expect(await screen.findByRole('status')).toHaveTextContent(PROFILE_ROUTE)
  })

  it('sends platform support with a grant here to the customers (G-S3)', async () => {
    renderAt(supportMe)

    expect(await screen.findByRole('status')).toHaveTextContent(CUSTOMERS_ROUTE)
  })

  it('sends a centre admin to the staff administration', async () => {
    renderAt(staffMe('centre_admin'))

    expect(await screen.findByRole('status')).toHaveTextContent(ADMIN_STAFF_ROUTE)
  })

  it('sends reception to the staff shell, never to customer onboarding', async () => {
    renderAt(staffMe('reception'))

    expect(await screen.findByRole('status')).toHaveTextContent(new RegExp(`^${STAFF_HOME_ROUTE}$`))
  })
})
