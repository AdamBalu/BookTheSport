import { generatePath, Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { creditHandlers, creditOf } from 'src/test/mocks/credit.mock'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { holdingsHandlers } from 'src/test/mocks/holdings.mock'
import { refusedRoutes } from 'src/test/mocks/moduleOff.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerCardView } from './CustomerCardView'

import type { CentreContextDto, CentreModulesDto, CustomerCardDto } from 'src/api/model'

const CREDIT = '/customers/:id/credit'
const ARRIVALS = '/reception/check-ins/arrivals'
const HOLDINGS = '/customers/:id/holdings'

const centreWith = (off: Partial<CentreModulesDto>): CentreContextDto => ({
  ...jihCentre,
  modules: { ...jihCentre.modules, ...off },
})

const adminCard = (fields: Partial<CustomerCardDto> = {}) =>
  evaCard('centre_admin', { trustedPayLater: true, ...fields })

const renderCard = async (centre: CentreContextDto, card = adminCard(), routes: readonly string[] = []) => {
  const refused = refusedRoutes(...routes)
  server.use(
    ...refused.handlers,
    cardHandler(() => card),
    ...creditHandlers({ credit: () => creditOf() }),
    ...holdingsHandlers(),
  )
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
    </Routes>,
    { route: generatePath(CUSTOMER_ROUTE, { customerId: EVA_ID }), centre },
  )
  await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })
  return { user, asked: refused.asked }
}

const region = (name: string) => screen.queryByRole('region', { name })
const action = (name: string) => screen.queryByRole('button', { name })

describe('the customer card with a module off (§9.5, G-CM14)', () => {
  it('every module on: every section, as today', async () => {
    await renderCard(jihCentre)

    expect(await screen.findByRole('region', { name: 'Passes and memberships' })).toBeInTheDocument()
    expect(region('Bookings')).toBeInTheDocument()
    expect(region('Late cancellations and no-shows')).toBeInTheDocument()
    expect(screen.getByText('Pay later allowed')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Credit/ })).toBeInTheDocument()
    expect(action('New booking')).toBeInTheDocument()
    expect(action('Sell a product')).toBeInTheDocument()
    expect(action('Top up credit')).toBeInTheDocument()
    expect(action('Take payment')).toBeInTheDocument()
  })

  it('the refused routes do see a read: with Kredit on, the card asks for the credit', async () => {
    const { asked } = await renderCard(jihCentre, adminCard(), [CREDIT])

    await waitFor(() => {
      expect(asked.length).toBeGreaterThan(0)
    })
  })

  it.each([
    {
      module: 'Rezervace',
      off: { reservations: false },
      routes: [ARRIVALS, '/customers/:id/bookings'],
      gone: () => [
        region('Bookings'),
        region('Late cancellations and no-shows'),
        screen.queryByText('Pay later allowed'),
        screen.queryByText(/^Booking history/),
        action('New booking'),
      ],
      kept: 'Sell a product',
    },
    {
      module: 'Kredit',
      off: { credit: false },
      routes: [CREDIT],
      gone: () => [screen.queryByRole('button', { name: /^Credit/ }), action('Top up credit')],
      kept: 'New booking',
    },
    {
      module: 'Permanentky a Poukazy',
      off: { passes: false, vouchers: false },
      routes: [HOLDINGS, '/products'],
      gone: () => [region('Passes and memberships'), action('Sell a product')],
      kept: 'New booking',
    },
  ])('$module off: its sections are gone and its routes are never asked', async ({ off, routes, gone, kept }) => {
    const { asked } = await renderCard(centreWith(off), adminCard(), routes)

    expect(await screen.findByRole('button', { name: kept })).toBeInTheDocument()
    expect(action('Take payment')).toBeInTheDocument()
    await screen.findByRole('region', { name: 'Payments' })
    for (const element of gone()) expect(element).not.toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it('Check-in off alone: no check-in read, the bookings stay', async () => {
    const { asked } = await renderCard(centreWith({ checkIn: false }), adminCard(), [ARRIVALS])

    expect(await screen.findByRole('region', { name: 'Bookings' })).toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it('Rezervace off: the menu has no pay later, and a block names the online sale, not bookings', async () => {
    const { user } = await renderCard(centreWith({ reservations: false }))

    await user.click(screen.getByRole('button', { name: 'More actions' }))
    const menu = within(screen.getByRole('menu'))
    expect(menu.queryByRole('menuitem', { name: 'Withdraw pay later' })).not.toBeInTheDocument()
    expect(menu.getByRole('menuitem', { name: 'Block online purchases' })).toBeInTheDocument()
  })

  it('stena: what the frame draws', async () => {
    const card = adminCard({ debt: { owedMinor: 0, items: [] }, grantableGroups: [] })
    const { asked } = await renderCard(stenaCentre, card, [CREDIT, ARRIVALS])

    expect(await screen.findByRole('region', { name: 'Passes and memberships' })).toBeInTheDocument()
    expect(action('Take payment')).toBeInTheDocument()
    expect(action('Sell a product')).toBeInTheDocument()
    expect(region('Bookings')).not.toBeInTheDocument()
    expect(action('New booking')).not.toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it("Rezervace off: a debt doesn't say online booking waits for it", async () => {
    await renderCard(centreWith({ reservations: false }))

    expect(await screen.findByRole('region', { name: 'Unpaid' })).toBeInTheDocument()
    expect(screen.queryByText(/Online booking stays closed/)).not.toBeInTheDocument()
  })

  describe('Studentský status off', () => {
    it('offers no document group to grant and no verifying; the other groups stay', async () => {
      const { user } = await renderCard(centreWith({ studentStatus: false }))

      expect(screen.queryByRole('button', { name: 'Verify: Studenti' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Add to group' }))
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Group/ }))
      expect(await screen.findByRole('option', { name: /Senioři 65\+/ })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: /Studenti/ })).not.toBeInTheDocument()
    })

    it('with only a document group, there is nothing to add', async () => {
      const [document] = evaCard().grantableGroups
      await renderCard(centreWith({ studentStatus: false }), adminCard({ grantableGroups: document ? [document] : [] }))

      expect(screen.queryByRole('button', { name: 'Add to group' })).not.toBeInTheDocument()
    })

    it('with it on, the document group is offered', async () => {
      await renderCard(jihCentre)

      expect(screen.getByRole('button', { name: 'Verify: Studenti' })).toBeInTheDocument()
    })
  })
})
