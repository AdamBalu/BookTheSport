import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { signOutAndExpectCleared } from 'src/test/signOut'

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
    expect(screen.getByRole('link', { name: 'Look' })).toHaveAttribute('href', '/admin/look')
    expect(screen.getByRole('link', { name: 'Sports and courts' })).toHaveAttribute('href', '/admin/resources')
    await signOutAndExpectCleared(user, auth, queryClient)
  })

  it('shows reception no staff-administration link', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffLayout />)

    expect(await screen.findByText('Reception')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Look' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sports and courts' })).not.toBeInTheDocument()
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
