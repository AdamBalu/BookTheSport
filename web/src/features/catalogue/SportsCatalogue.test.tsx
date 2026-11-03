import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { stenaCentre } from 'src/test/fixtures/centre-context'
import { catalogueStore } from 'src/test/mocks/catalogue.mock'
import { refusedRoutes } from 'src/test/mocks/moduleOff.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ResourcesView } from './ResourcesView'

const renderSports = () => {
  const refused = refusedRoutes('/catalogue/resources', '/catalogue/activities/:id/add-ons', '/payment-gateway')
  server.use(...refused.handlers, ...catalogueStore().handlers)
  mockViewport('desktop')
  renderWithProviders(<ResourcesView />, { centre: stenaCentre })
  return { asked: refused.asked, user: userEvent.setup() }
}

describe('ResourcesView with Rezervace off (§9.5, G-CM14)', () => {
  it('is the sports alone: titled "Sports", no courts asked, no booking settings', async () => {
    const { asked } = renderSports()

    expect(await screen.findByRole('heading', { name: 'Sports', level: 1 })).toBeInTheDocument()
    expect(
      await screen.findByText('No courts or bookings. An entry is taken from a pass at reception.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New sport' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^More actions/ })).toBeInTheDocument()

    for (const gone of ['Bookings', 'Courts', 'Add-ons', 'Payment'])
      expect(screen.queryByRole('region', { name: gone })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /bookable/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it('counts only the sports, and a row has no caption', async () => {
    renderSports()

    await screen.findByRole('heading', { name: 'Sports', level: 1 })
    expect(screen.getByText(/^\d+ sports?$/)).toBeInTheDocument()
    const list = within(screen.getByRole('radiogroup', { name: 'Sports' }))
    expect(list.queryByText(/court/i)).not.toBeInTheDocument()
  })

  it('a new sport asks only its kind and name', async () => {
    const { user } = renderSports()

    await user.click(await screen.findByRole('button', { name: 'New sport' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('Name')).toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: /^Slot/ })).not.toBeInTheDocument()
  })
})
