import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CheckInPanel } from 'src/components/check-in/CheckInPanel'
import { useCheckInLookup } from 'src/components/check-in/useCheckInLookup'
import { freezeDate } from 'src/test/clock'
import { BOOKING_ID, lookupHandler } from 'src/test/mocks/checkIn.mock'
import { pendingView, unresolvedArrival, unresolvedHandler } from 'src/test/mocks/checkInCards.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { panelBooking, panelHandlers, startedNoShow } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { UnresolvedCards } from './UnresolvedCards'

const NOW = '2026-10-31T16:50:00.000Z'

const Screen = () => {
  const lookup = useCheckInLookup()
  return (
    <>
      <UnresolvedCards
        wide
        onOpen={(bookingId) => {
          lookup.open({ bookingId })
        }}
      />
      <CheckInPanel lookup={lookup} />
    </>
  )
}

describe('cards to resolve', () => {
  freezeDate(NOW)

  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  it('is hidden at 0', async () => {
    let asked = false
    server.use(
      unresolvedHandler(() => {
        asked = true
        return []
      }),
    )
    renderWithProviders(<Screen />)
    await vi.waitFor(() => {
      expect(asked).toBe(true)
    })
    expect(screen.queryByRole('button', { name: /Cards to resolve/ })).not.toBeInTheDocument()
  })

  it('lists the items, and one opens with "Odbavit" and the no-show action', async () => {
    const ended = pendingView({
      booking: { ...pendingView().booking, endsAt: '2026-10-29T18:00:00.000Z', date: '2026-10-29' },
    })
    const written: Record<string, unknown[]> = {}
    server.use(
      unresolvedHandler(() => [unresolvedArrival()]),
      lookupHandler(() => ended),
      ...panelHandlers({
        get: () =>
          panelBooking(BOOKING_ID, {
            actions: { ...panelBooking(BOOKING_ID).actions, noShow: startedNoShow() },
          }),
        noShow: () => panelBooking(BOOKING_ID, { status: 'no_show' }),
        seen: written,
      }),
    )
    renderWithProviders(<Screen />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cards to resolve (1)' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cards to resolve (1)' }))
    expect(dialog.getByText('Past bookings with unverified cards, oldest first')).toBeVisible()
    expect(dialog.getByText('Squash · Kurt 2 · 2× MultiSport')).toBeVisible()

    await user.click(dialog.getByRole('button', { name: /Jana Nováková/ }))
    expect(await screen.findByRole('button', { name: 'Check in' })).toBeVisible()
    const action = await screen.findByRole('button', { name: /Mark no-show.*Fee 100\s%/ })
    await user.click(action)
    const confirm = within(await screen.findByRole('dialog', { name: 'Mark no-show' }))
    await user.click(confirm.getByRole('button', { name: 'Mark no-show' }))
    await vi.waitFor(() => {
      expect(written['no-show']).toHaveLength(1)
    })
  })

  it('has no no-show action on a booking that has not ended', async () => {
    server.use(
      unresolvedHandler(() => []),
      lookupHandler(() => pendingView()),
    )
    const Open = () => {
      const lookup = useCheckInLookup()
      return (
        <>
          <button
            type="button"
            onClick={() => {
              lookup.open({ bookingId: BOOKING_ID })
            }}
          >
            open
          </button>
          <CheckInPanel lookup={lookup} />
        </>
      )
    }
    renderWithProviders(<Open />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'open' }))
    expect(await screen.findByRole('button', { name: 'Check in' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Mark no-show/ })).not.toBeInTheDocument()
  })
})
