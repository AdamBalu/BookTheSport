import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import {
  arrival,
  arrivalsHandler,
  checkInView,
  type LookupBody,
  lookupHandler,
  SIBLING_ID,
} from 'src/test/mocks/checkIn.mock'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerCardView } from './CustomerCardView'

const renderCard = () => {
  server.use(
    meHandler(() => staffMe('reception')),
    cardHandler(() => evaCard('reception')),
  )
  return renderWithProviders(
    <Routes>
      <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
    </Routes>,
    { route: `/customers/${EVA_ID}` },
  )
}

describe('check-in from the customer card', () => {
  it('names the time for one booking today and opens the dialog', async () => {
    server.use(
      arrivalsHandler(() => [arrival()]),
      lookupHandler(() => checkInView({ via: 'manual' })),
    )
    const user = userEvent.setup()
    renderCard()
    await user.click(await screen.findByRole('button', { name: 'Check-in 18:00' }))
    expect(await screen.findByRole('dialog', { name: 'Check-in' })).toBeVisible()
  })

  it('lets reception pick among several bookings today, one already checked in', async () => {
    const lookups: LookupBody[] = []
    server.use(
      arrivalsHandler(() => [
        arrival({ checkedIn: true, startMinute: 600 }),
        arrival({ bookingId: SIBLING_ID, activityName: 'Squash', resourceName: 'Kurt 2' }),
      ]),
      lookupHandler(() => checkInView({ via: 'manual' }), lookups),
    )
    const user = userEvent.setup()
    renderCard()
    await user.click(await screen.findByRole('button', { name: 'Check-in' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /10:00 · Badminton · Kurt 1.*checked in/ })).toBeVisible()
    await user.click(within(menu).getByRole('menuitem', { name: /18:00 · Squash · Kurt 2/ }))
    await screen.findByRole('dialog', { name: 'Check-in' })
    await waitFor(() => {
      expect(lookups).toEqual([{ bookingId: SIBLING_ID }])
    })
  })

  it('has no "Check-in" without a booking today', async () => {
    renderCard()
    expect(await screen.findByRole('button', { name: /New booking/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Check-in/ })).not.toBeInTheDocument()
  })
})
