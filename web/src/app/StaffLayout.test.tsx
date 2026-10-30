import { Route, Routes } from 'react-router'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { jihCentre } from 'src/test/fixtures/centre-context'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { signOutAndExpectCleared } from 'src/test/signOut'

import {
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  CUSTOMERS_ROUTE,
  HOME_ROUTE,
  STAFF_HOME_ROUTE,
} from './routes'
import { StaffHomeView } from './StaffHomeView'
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
    expect(screen.getByRole('link', { name: 'Look' })).toHaveAttribute('href', '/admin/look')
    expect(screen.getByRole('link', { name: 'Sports and courts' })).toHaveAttribute('href', '/admin/resources')
    expect(screen.getByRole('link', { name: 'Customer groups' })).toHaveAttribute('href', ADMIN_CUSTOMER_GROUPS_ROUTE)
    expect(screen.getByRole('link', { name: 'Booking rules' })).toHaveAttribute('href', ADMIN_BOOKING_RULES_ROUTE)
    await signOutAndExpectCleared(user, auth, queryClient)
  })

  it('shows reception no staff-administration link', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffLayout />)

    expect(await screen.findByText('Reception')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('href', CUSTOMERS_ROUTE)
    expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Look' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sports and courts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Customer groups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Booking rules' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Support access' })).not.toBeInTheDocument()
  })

  it('opens the customer search with "/" from a screen without one, and focuses it where it is mounted', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route element={<StaffLayout />}>
          <Route path={STAFF_HOME_ROUTE} element={<StaffHomeView />} />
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

describe('StaffHomeView', () => {
  it('tells reception who they are without promising features', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffHomeView />)

    expect(screen.getByRole('heading', { name: 'You are signed in' })).toBeInTheDocument()
    expect(
      await screen.findByText('Reception · Sportcentrum Jih. There is nothing here for your role yet.'),
    ).toBeInTheDocument()
  })
})
