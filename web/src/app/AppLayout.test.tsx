import { screen } from '@testing-library/react'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'

import { AppLayout } from './AppLayout'

const scriptName = 'Sportcentrum <script>alert(1)</script>'

describe('AppLayout', () => {
  it('shows the centre name', () => {
    renderWithProviders(<AppLayout />)

    expect(screen.getByRole('heading', { level: 1, name: jihCentre.name })).toBeInTheDocument()
  })

  it('renders a centre name with markup as literal text (XC-19)', () => {
    const { container } = renderWithProviders(<AppLayout />, { centre: { ...jihCentre, name: scriptName } })

    expect(screen.getByRole('heading', { level: 1, name: scriptName })).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
  })
})
