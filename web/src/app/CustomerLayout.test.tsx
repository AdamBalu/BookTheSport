import { screen } from '@testing-library/react'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { customerMe, customerProfile, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerLayout } from './CustomerLayout'

const scriptName = 'Sportcentrum <script>alert(1)</script>'

describe('CustomerLayout', () => {
  beforeEach(() => {
    server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, language: 'en' } })))
  })

  it('shows the centre and the profile section', async () => {
    renderWithProviders(<CustomerLayout />)

    expect(screen.getByText(jihCentre.name)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Profile' })).not.toHaveLength(0)
    // The desktop top bar is hidden at jsdom's width; its account link still renders.
    expect(await screen.findByRole('link', { name: 'Account', hidden: true })).toBeInTheDocument()
  })

  it('renders a centre name with markup as literal text (XC-19)', () => {
    const { container } = renderWithProviders(<CustomerLayout />, { centre: { ...jihCentre, name: scriptName } })

    expect(screen.getByText(scriptName)).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
  })

  it('applies the profile language once the profile has loaded', async () => {
    server.use(meHandler(() => customerMe))
    renderWithProviders(<CustomerLayout />)

    expect(await screen.findAllByRole('link', { name: 'Profil' })).not.toHaveLength(0)
    expect(window.localStorage.getItem('bts-language')).toBe('cs')
  })
})
