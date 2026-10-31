import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { BOOKING_ID, checkInView, GROUP_ID, lookupHandler } from 'src/test/mocks/checkIn.mock'
import { evaCard } from 'src/test/mocks/customerCard.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CheckInDialog } from './CheckInDialog'

const NOW = '2026-10-30T14:40:00.000Z'

const documentReason = (kind: 'document_expired' | 'document_unverified') => ({
  kind,
  amountMinor: null,
  payLater: null,
  groupId: GROUP_ID,
  groupName: 'Students',
  date: '2026-09-30',
})

describe('the check-in dialog', () => {
  freezeDate(NOW)

  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  it('re-runs the lookup after a student is verified, and says the price stays', async () => {
    let verified = false
    const grants: unknown[] = []
    server.use(
      lookupHandler(() =>
        verified
          ? checkInView({
              via: 'manual',
              confirmations: [
                { kind: 'document_valid', groupId: GROUP_ID, groupName: 'Students', validUntil: '2027-06-30' },
              ],
            })
          : checkInView({ via: 'manual', reasons: [documentReason('document_expired')] }),
      ),
      http.post('http://localhost/api/customers/:customerId/group-memberships', async ({ request }) => {
        grants.push(await request.json())
        verified = true
        return HttpResponse.json({
          ...evaCard('reception').groups[0],
          groupId: GROUP_ID,
          groupName: 'Students',
          validUntil: '2027-06-30',
          renewed: true,
        })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
    expect(await screen.findByText(/^Students: expired on /)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Status no longer valid' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Verify student' }))
    const verify = await screen.findByRole('dialog', { name: 'Verify student' })
    await user.click(within(verify).getByRole('button', { name: /^Card valid until/ }))
    await user.click(await screen.findByRole('gridcell', { name: /^31 / }))
    await user.click(await within(verify).findByRole('button', { name: 'Save student' }))
    expect(await screen.findByText('The price of this booking does not change')).toBeVisible()
    expect(screen.getByText('Nothing to check')).toBeVisible()
    expect(screen.getByText(/^Students: valid until /)).toBeVisible()
    expect(grants).toHaveLength(1)
  })

  it('shows the off state inside the dialog when the mode was switched off', async () => {
    server.use(lookupHandler(() => failure(409, 'CHECK_IN_OFF')))
    renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
    expect(await screen.findByText('Check-in is turned off at this centre')).toBeVisible()
  })
})
