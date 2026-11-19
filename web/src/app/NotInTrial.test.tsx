import { Route, Routes, useLocation } from 'react-router'
import { screen, within } from '@testing-library/react'

import { RequireStaff } from 'src/auth/RequireStaff'
import { CompanyView } from 'src/features/company/CompanyView'
import { jihCentre, trialCentre } from 'src/test/fixtures/centre-context'
import { companyStore } from 'src/test/mocks/company.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { IndexRedirect } from './IndexRedirect'
import { NotInTrial } from './NotInTrial'
import { ADMIN_STAFF_ROUTE, STAFF_HOME_ROUTE } from './routes'
import { StaffLayout } from './StaffLayout'

import type { CentreContextDto } from 'src/api/model'

const LocationProbe = () => <output>{useLocation().pathname}</output>

// Design §3.3: what the api refuses in a trial (409 TRIAL_RESTRICTED) is not offered there.
describe('a trial centre', () => {
  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('centre_admin', false)))
  })

  it.each([
    ['a trial', trialCentre(), false],
    ['a real centre', jihCentre, true],
  ] as [string, CentreContextDto, boolean][])(
    'offers the staff page in the settings of %s',
    async (_, centre, shown) => {
      renderWithProviders(<StaffLayout />, { centre })

      const settings = await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(within(settings).queryByRole('link', { name: 'Staff' }) !== null).toBe(shown)
    },
  )

  it('answers the address of the staff page as a page that is not there', async () => {
    renderWithProviders(
      <Routes>
        <Route
          path={ADMIN_STAFF_ROUTE}
          element={
            <NotInTrial>
              <p>Staff list</p>
            </NotInTrial>
          }
        />
      </Routes>,
      { centre: trialCentre(), route: ADMIN_STAFF_ROUTE },
    )

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByText('Staff list')).not.toBeInTheDocument()
  })

  it('starts its admin on the desk instead of the staff list', async () => {
    renderWithProviders(
      <Routes>
        <Route index element={<IndexRedirect />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>,
      { centre: trialCentre() },
    )

    expect(await screen.findByRole('status')).toHaveTextContent(STAFF_HOME_ROUTE)
  })

  it('has no way to live payments', async () => {
    server.use(...companyStore().handlers)
    renderWithProviders(
      <RequireStaff minRole="centre_admin">
        <CompanyView />
      </RequireStaff>,
      { centre: trialCentre() },
    )

    expect(await screen.findByRole('region', { name: 'Comgate payment gateway' })).toBeInTheDocument()
    expect(screen.getByText('Test mode')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Switch to live' })).not.toBeInTheDocument()
  })
})
