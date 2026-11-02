import { Route, Routes } from 'react-router'
import { screen } from '@testing-library/react'

import { RequireStaff } from 'src/auth/RequireStaff'
import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { customerMe, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CHECK_IN_ROUTE, CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE, STAFF_HOME_ROUTE } from './routes'
import { StaffHomeRedirect } from './StaffHomeRedirect'

const FORBIDDEN = 'You do not have access to this page.'

const renderHome = (centre = jihCentre, minRole: 'reception' | 'centre_admin' = 'reception') =>
  renderWithProviders(
    <Routes>
      <Route
        path={STAFF_HOME_ROUTE}
        element={
          <RequireStaff minRole={minRole}>
            <StaffHomeRedirect />
          </RequireStaff>
        }
      />
      <Route path={RECEPTION_CALENDAR_ROUTE} element={<p>The calendar</p>} />
      <Route path={CHECK_IN_ROUTE} element={<p>The desk</p>} />
      <Route path={CUSTOMERS_ROUTE} element={<p>The customers</p>} />
    </Routes>,
    { centre, route: STAFF_HOME_ROUTE },
  )

describe('StaffHomeRedirect', () => {
  beforeEach(() => {
    server.use(meHandler(() => staffMe('reception')))
  })

  it('opens on the calendar with Rezervace on', async () => {
    renderHome()

    expect(await screen.findByText('The calendar')).toBeInTheDocument()
  })

  it('opens on the desk with Rezervace off', async () => {
    renderHome(stenaCentre)

    expect(await screen.findByText('The desk')).toBeInTheDocument()
  })

  it('opens on the customers with Check-in off too', async () => {
    renderHome({ ...stenaCentre, modules: { ...stenaCentre.modules, checkIn: false } })

    expect(await screen.findByText('The customers')).toBeInTheDocument()
  })

  it('is not a way around the role: a role too low stays forbidden', async () => {
    renderHome(stenaCentre, 'centre_admin')

    expect(await screen.findByRole('heading', { name: FORBIDDEN })).toBeInTheDocument()
    expect(screen.queryByText('The desk')).not.toBeInTheDocument()
  })

  it('is not a way in for someone who is not staff', async () => {
    server.use(meHandler(() => customerMe))
    renderHome(stenaCentre)

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})
