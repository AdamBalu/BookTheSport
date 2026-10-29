// agent-stack:sample-feature (deletable) — specs of the sample feature; replaced with the first real feature's specs.
import { screen } from '@testing-library/react'

import { Role } from 'src/auth/role.enum'
import { renderWithProviders } from 'src/test/render'

import { DemoView } from './DemoView'

describe('DemoView', () => {
  it('renders the seeded items', async () => {
    renderWithProviders(<DemoView />, { roles: [Role.ProductsAdmin] })

    expect(await screen.findByText('Tennis court 1')).toBeInTheDocument()
    expect(screen.getByText('Padel court 2')).toBeInTheDocument()
  })

  it('shows the create action to products admins only', async () => {
    const admin = renderWithProviders(<DemoView />, { roles: [Role.ProductsAdmin] })
    expect(await screen.findByRole('button', { name: 'New item' })).toBeInTheDocument()
    admin.unmount()

    renderWithProviders(<DemoView />, { roles: [Role.User] })
    expect(await screen.findByText('Tennis court 1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New item' })).not.toBeInTheDocument()
  })
})
