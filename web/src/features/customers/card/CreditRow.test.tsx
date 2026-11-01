import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { creditEntry, creditHandlers, creditOf } from 'src/test/mocks/credit.mock'
import { evaCard } from 'src/test/mocks/customerCard.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CardActionRow } from './CardActionRow'
import { CreditRow } from './CreditRow'

import type { CustomerCreditDto, DeskPayoutReqDto, DeskTopUpReqDto, MeDto, RestoreExpiredReqDto } from 'src/api/model'

type Options = {
  role?: 'reception' | 'centre_admin'
  canRefund?: boolean
  credit?: Partial<CustomerCreditDto>
  scenario?: Parameters<typeof creditHandlers>[0]
}

const withRefund = (role: 'reception' | 'centre_admin', canRefund: boolean): MeDto => {
  const me = staffMe(role)
  return { ...me, staff: me.staff && { ...me.staff, canRefund } }
}

const open = ({ role = 'reception', canRefund = true, credit, scenario }: Options = {}) => {
  const seen = {
    topUps: [] as DeskTopUpReqDto[],
    payouts: [] as DeskPayoutReqDto[],
    restores: [] as RestoreExpiredReqDto[],
  }
  mockViewport('desktop')
  server.use(
    meHandler(() => withRefund(role, canRefund)),
    ...creditHandlers({ seen, credit: () => creditOf(credit), ...scenario }),
  )
  renderWithProviders(<CreditRow card={evaCard(role)} />)
  return { seen, user: userEvent.setup() }
}

const drawer = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /^Credit/u }))
  return within(await screen.findByRole('dialog', { name: /^Credit: / }))
}

describe('the credit row on the customer card (G-KC6)', () => {
  it('reads as drawn: the last top-up and the balance', async () => {
    open()

    const row = await screen.findByRole('button', { name: /^Credit/u })
    expect(row).toHaveTextContent(/Last top-up .* · CZK\s1,000 in cash/u)
    expect(row).toHaveTextContent(/CZK\s1,240/u)
  })

  it('never topped up: no caption', async () => {
    open({ credit: { lastTopUp: null } })
    const row = await screen.findByRole('button', { name: /^Credit/u })
    expect(row).not.toHaveTextContent('Last top-up')
  })

  it('platform support reads no money: no row', () => {
    server.use(...creditHandlers())
    const support = evaCard('reception')
    renderWithProviders(<CreditRow card={{ ...support, viewer: { ...support.viewer, support: true } }} />)
    expect(screen.queryByRole('button', { name: /^Credit/u })).not.toBeInTheDocument()
  })

  it('the drawer lists entries with their signs, and a payout carries its document', async () => {
    const { user } = open({
      role: 'reception',
      scenario: {
        entries: () => ({
          rows: [
            creditEntry(),
            creditEntry({ id: 'e2', kind: 'top_up', method: 'cash', booking: null, amountMinor: 100000 }),
            creditEntry({ id: 'e3', kind: 'expiry', booking: null, amountMinor: -50000 }),
            creditEntry({ id: 'e4', kind: 'cancellation_refund', booking: null, amountMinor: 18500 }),
            creditEntry({
              id: 'e5',
              kind: 'payout',
              method: 'cash',
              booking: null,
              amountMinor: -124000,
              document: {
                id: 'f0000000-0000-4000-8000-000000000009',
                number: 'O2026-0012',
                kind: 'credit_note',
                issuedAt: '2026-10-15T10:00:00.000Z',
                totalMinor: 124000,
                currency: 'CZK',
                testMode: false,
                ready: true,
              },
            }),
          ],
          pageCount: 1,
        }),
      },
    })
    const inside = await drawer(user)

    expect(await inside.findByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(inside.getByText(/^−CZK\s370/u)).toBeInTheDocument()
    expect(inside.getByText('Top-up · cash')).toBeInTheDocument()
    expect(inside.getByText(/^\+CZK\s1,000/u)).toBeInTheDocument()
    expect(inside.getByText('Expired credit')).toBeInTheDocument()
    expect(inside.getByText('Cancellation refund')).toBeInTheDocument()
    expect(inside.getByText('Credit payout · cash')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /O2026-0012/u })).toBeInTheDocument()
  })

  it('"Load more" reads the next page', async () => {
    const { user } = open({
      scenario: {
        entries: (page) => ({
          rows: [
            page === 0
              ? creditEntry()
              : creditEntry({
                  id: 'e2',
                  booking: { activityName: 'Padel', resourceName: 'Kurt 2', startsAt: '2026-10-31T17:00:00.000Z' },
                }),
          ],
          pageCount: 2,
        }),
      },
    })
    const inside = await drawer(user)
    await inside.findByText('Squash · Kurt 2')

    await user.click(inside.getByRole('button', { name: 'Load more' }))

    expect(await inside.findByText('Padel · Kurt 2')).toBeInTheDocument()
    expect(inside.getByText('Squash · Kurt 2')).toBeInTheDocument()
  })

  it('no entries: says so', async () => {
    const { user } = open({ scenario: { entries: () => ({ rows: [], pageCount: 0 }) } })
    const inside = await drawer(user)
    expect(await inside.findByText('There are no entries yet.')).toBeInTheDocument()
  })

  describe('the two rare actions', () => {
    it('payout: shown with the Refund permission and the setting on', async () => {
      const { user } = open({ canRefund: true })
      const inside = await drawer(user)
      expect(await inside.findByRole('button', { name: 'Pay out credit' })).toBeInTheDocument()
    })

    it('payout: hidden without the permission', async () => {
      const { user } = open({ canRefund: false })
      const inside = await drawer(user)
      await inside.findByText('Squash · Kurt 2')
      expect(inside.queryByRole('button', { name: 'Pay out credit' })).not.toBeInTheDocument()
    })

    it('payout: hidden with the setting off', async () => {
      const { user } = open({ credit: { payoutAllowed: false } })
      const inside = await drawer(user)
      await inside.findByText('Squash · Kurt 2')
      expect(inside.queryByRole('button', { name: 'Pay out credit' })).not.toBeInTheDocument()
    })

    it('restore: not for reception, whatever is restorable', async () => {
      const { user } = open({ credit: { restorableMinor: 50000 } })
      const inside = await drawer(user)
      await inside.findByText('Squash · Kurt 2')
      expect(inside.queryByRole('button', { name: /Restore expired credit/u })).not.toBeInTheDocument()
    })

    it('restore: not for an admin with nothing to restore', async () => {
      const { user } = open({ role: 'centre_admin' })
      const inside = await drawer(user)
      await inside.findByText('Squash · Kurt 2')
      expect(inside.queryByRole('button', { name: /Restore expired credit/u })).not.toBeInTheDocument()
    })

    it('restore: one confirmation names the figure and the expiry day, and sends the figure it showed', async () => {
      const { user, seen } = open({
        role: 'centre_admin',
        credit: { restorableMinor: 50000 },
        scenario: {
          entries: () => ({
            rows: [creditEntry({ kind: 'expiry', booking: null, amountMinor: -50000, at: '2026-09-02T10:00:00.000Z' })],
            pageCount: 1,
          }),
        },
      })
      const inside = await drawer(user)
      await inside.findByText('Expired credit')
      await user.click(inside.getByRole('button', { name: /Restore expired credit CZK\s500/u }))

      const confirm = within(await screen.findByRole('dialog', { name: 'Restore expired credit?' }))
      expect(confirm.getByText(/We will put back CZK\s500 that expired on .*2026/u)).toBeInTheDocument()
      expect(seen.restores).toHaveLength(0)
      await user.click(confirm.getByRole('button', { name: /Restore CZK\s500/u }))

      await waitFor(() => {
        expect(seen.restores).toEqual([{ expectedMinor: 50000 }])
      })
    })

    it('restore: a stale figure tells the admin and sends no second request', async () => {
      const { user, seen } = open({
        role: 'centre_admin',
        credit: { restorableMinor: 50000 },
        scenario: { restore: () => ({ status: 409, code: 'CONFLICT' }) },
      })
      const inside = await drawer(user)
      await user.click(await inside.findByRole('button', { name: /Restore expired credit/u }))
      const confirm = within(await screen.findByRole('dialog', { name: 'Restore expired credit?' }))
      await user.click(confirm.getByRole('button', { name: /Restore CZK\s500/u }))

      await waitFor(() => {
        expect(seen.restores).toHaveLength(1)
      })
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Restore expired credit?' })).not.toBeInTheDocument()
      })
    })
  })
})

describe('"Top up credit" among the card actions', () => {
  const renderActions = (credit: Partial<CustomerCreditDto>) => {
    mockViewport('desktop')
    server.use(...creditHandlers({ credit: () => creditOf(credit) }))
    renderWithProviders(<CardActionRow onSell={() => undefined} card={evaCard('reception')} />)
  }

  it('is there while the centre offers top-ups', async () => {
    renderActions({})
    expect(await screen.findByRole('button', { name: 'Top up credit' })).toBeInTheDocument()
  })

  it('is gone with no presets and no custom amount', async () => {
    renderActions({ topUp: { presetsMinor: [], custom: null } })
    await screen.findByRole('button', { name: 'Take payment' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: 'Top up credit' })).not.toBeInTheDocument()
  })
})
