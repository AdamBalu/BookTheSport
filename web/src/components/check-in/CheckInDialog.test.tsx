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

const MEMBERSHIP_ID = 4

const documentReason = (kind: 'document_expired' | 'document_unverified') => ({
  kind,
  amountMinor: null,
  payLater: null,
  groupId: GROUP_ID,
  groupName: 'Students',
  date: '2026-09-30',
  membershipId: MEMBERSHIP_ID,
  providerName: null,
  cards: null,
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
    expect(screen.getByText('Check the document for the group Students')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Verify: Students' }))
    const verify = await screen.findByRole('dialog', { name: 'Verify: Students' })
    await user.click(within(verify).getByRole('button', { name: /^Document valid until/ }))
    await user.click(await screen.findByRole('gridcell', { name: /^31 / }))
    await user.click(await within(verify).findByRole('button', { name: 'Save the check' }))
    expect(await screen.findByText('The price of this booking does not change')).toBeVisible()
    expect(screen.getByText('Nothing to check')).toBeVisible()
    expect(screen.getByText(/^Students: valid until /)).toBeVisible()
    expect(grants).toHaveLength(1)
  })

  it.each(['document_expired', 'document_unverified'] as const)(
    'revokes the membership a %s row names, without the card, and reads the booking again',
    async (kind) => {
      let revoked: string | null = null
      server.use(
        lookupHandler(() => checkInView({ via: 'manual', reasons: revoked === null ? [documentReason(kind)] : [] })),
        http.post('http://localhost/api/customers/:customerId/group-memberships/:membershipId/revoke', ({ params }) => {
          revoked = String(params.membershipId)
          return HttpResponse.json({ ...evaCard('reception').groups[0], id: MEMBERSHIP_ID, revokedAt: NOW })
        }),
      )
      const user = userEvent.setup()
      renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
      await user.click(await screen.findByRole('button', { name: 'Status no longer valid' }))
      const confirm = await screen.findByRole('dialog', { name: 'Status no longer valid?' })
      await user.click(within(confirm).getByRole('button', { name: 'Remove from the group' }))
      expect(await screen.findByText('Nothing to check')).toBeVisible()
      expect(revoked).toBe(String(MEMBERSHIP_ID))
    },
  )

  it('offers no revoke when the reason names no membership', async () => {
    server.use(
      lookupHandler(() =>
        checkInView({ via: 'manual', reasons: [{ ...documentReason('document_expired'), membershipId: null }] }),
      ),
    )
    renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'Verify: Students' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Status no longer valid' })).not.toBeInTheDocument()
  })

  it('shows the off state inside the dialog when the mode was switched off', async () => {
    server.use(lookupHandler(() => failure(409, 'CHECK_IN_OFF')))
    renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
    expect(await screen.findByText('Check-in is turned off at this centre')).toBeVisible()
  })
})
