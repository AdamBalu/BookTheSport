import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { jihCentre } from 'src/test/fixtures/centre-context'
import { jihRules } from 'src/test/mocks/bookingRules.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { signOutAndExpectCleared } from 'src/test/signOut'

import {
  ADMIN_AUDIT_LOG_ROUTE,
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  CHECK_IN_ROUTE,
  CUSTOMERS_ROUTE,
  HOME_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
  STAFF_HOME_ROUTE,
} from './routes'
import { StaffLayout } from './StaffLayout'

describe('StaffLayout', () => {
  it('shows who is signed in and signs out from the sidebar', async () => {
    server.use(meHandler(() => staffMe('centre_admin')))
    const user = userEvent.setup()
    const { auth, queryClient } = renderWithProviders(<StaffLayout />)

    expect(await screen.findByText('Martin S.')).toBeInTheDocument()
    expect(screen.getByText('Centre admin')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Staff' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Support access' })).toHaveAttribute('href', ADMIN_SUPPORT_ACCESS_ROUTE)
    expect(screen.getByRole('link', { name: 'Audit log' })).toHaveAttribute('href', ADMIN_AUDIT_LOG_ROUTE)
    expect(screen.getByRole('link', { name: 'Look' })).toHaveAttribute('href', '/admin/look')
    expect(screen.getByRole('link', { name: 'Sports and courts' })).toHaveAttribute('href', '/admin/resources')
    expect(screen.getByRole('link', { name: 'Customer groups' })).toHaveAttribute('href', ADMIN_CUSTOMER_GROUPS_ROUTE)
    expect(screen.getByRole('link', { name: 'Booking rules' })).toHaveAttribute('href', ADMIN_BOOKING_RULES_ROUTE)
    expect(screen.getByRole('link', { name: 'Benefit cards' })).toHaveAttribute('href', ADMIN_BENEFIT_CARDS_ROUTE)
    await signOutAndExpectCleared(user, auth, queryClient)
  })

  it('shows reception no staff-administration link', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffLayout />)

    expect(await screen.findByText('Reception')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute('href', RECEPTION_CALENDAR_ROUTE)
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('href', CUSTOMERS_ROUTE)
    expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Look' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sports and courts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Customer groups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Booking rules' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Benefit cards' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Support access' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument()
  })

  it('opens the customer search with "/" from a screen without one, and focuses it where it is mounted', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route element={<StaffLayout />}>
          <Route path={STAFF_HOME_ROUTE} element={<p>No search here</p>} />
          <Route path={CUSTOMERS_ROUTE} element={<CustomerSearchField />} />
        </Route>
      </Routes>,
      { route: STAFF_HOME_ROUTE },
    )
    await screen.findByText('Reception')

    await user.keyboard('/')
    const field = await screen.findByRole('combobox', { name: 'Search customers' })
    await user.click(screen.getByRole('link', { name: 'Customers' }))
    await user.keyboard('/')

    expect(field).toHaveFocus()
    expect(field).toHaveValue('')
  })

  it('has "Check-in" after "Customers" until the centre turns it off', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const { unmount } = renderWithProviders(<StaffLayout />)
    expect(await screen.findByRole('link', { name: 'Check-in' })).toHaveAttribute('href', CHECK_IN_ROUTE)
    const links = screen.getAllByRole('link').map((link) => link.textContent)
    expect(links.indexOf('Check-in')).toBe(links.indexOf('Customers') + 1)
    unmount()

    server.use(
      http.get('http://localhost/api/booking/rules', () =>
        HttpResponse.json({ ...jihRules([], []), checkIn: { mode: 'off', selfCheckIn: false, kiosks: [] } }),
      ),
    )
    renderWithProviders(<StaffLayout />)
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Check-in' })).not.toBeInTheDocument()
    })
  })

  it('leads back to the centre home from the logo', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route path={HOME_ROUTE} element={<p>Centre home</p>} />
        <Route path={STAFF_HOME_ROUTE} element={<StaffLayout />} />
      </Routes>,
      { route: STAFF_HOME_ROUTE },
    )

    await user.click(screen.getByRole('link', { name: `${jihCentre.name} – home page` }))
    expect(await screen.findByText('Centre home')).toBeInTheDocument()
  })
})
