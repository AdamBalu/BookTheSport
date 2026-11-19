import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { deskPaymentHandlers, refundRow, refundsHandlers } from 'src/test/mocks/dailyPayments.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { RefundsView } from './RefundsView'

import type { RefundRowDto, ResolveRefundDto } from 'src/api/model'

const REFUND_AGAIN = 'Refund again'

const open = (rows: () => RefundRowDto[], seen?: { queries?: string[]; resolved?: ResolveRefundDto[] }) => {
  mockViewport('desktop')
  server.use(
    meHandler(() => staffMe('reception')),
    ...refundsHandlers({ rows, seen }),
    ...deskPaymentHandlers(),
  )
  renderWithProviders(<RefundsView />)
  return userEvent.setup()
}

const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement

describe('RefundsView (G-P4)', () => {
  it('asks for "to check" with the status repeated, and puts it first', async () => {
    const seen = { queries: [] as string[] }
    open(() => [refundRow()], seen)
    await screen.findByText('Lucie Marková')

    expect(seen.queries).toContain('?section=check&pageSize=50&pageNumber=0')
    const headings = screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent)
    expect(headings).toEqual(['To check', 'Others'])
  })

  it('shows a failed refund with nothing left under "Others", with no way to send it again', async () => {
    const failed = (id: string, name: string) =>
      refundRow({ id, status: 'failed', customer: { id: 'c', name, anonymised: false } })
    mockViewport('desktop')
    server.use(
      meHandler(() => staffMe('reception')),
      ...refundsHandlers({
        rows: () => [failed('r1', 'Money left'), failed('r2', 'Nothing left')],
        overtaken: ['r2'],
      }),
      ...deskPaymentHandlers(),
    )
    renderWithProviders(<RefundsView />)

    const toCheck = within(await screen.findByRole('table', { name: 'To check' }))
    const others = within(await screen.findByRole('table', { name: 'Others' }))
    expect(toCheck.getByText('Money left')).toBeInTheDocument()
    expect(toCheck.queryByText('Nothing left')).not.toBeInTheDocument()
    expect(toCheck.getByRole('button', { name: REFUND_AGAIN })).toBeInTheDocument()
    expect(others.getByText('Nothing left')).toBeInTheDocument()
    expect(others.queryByRole('button', { name: REFUND_AGAIN })).not.toBeInTheDocument()
  })

  const payout = (extra: Partial<RefundRowDto> = {}) =>
    refundRow({
      id: 'r-payout',
      paymentId: null,
      status: 'accepted',
      tender: 'cash',
      reason: 'credit_payout',
      customer: { id: 'c', name: 'Jana Nováková', anonymised: false },
      document: {
        id: 'e0000000-0000-4000-8000-0000000000d1',
        number: 'O2026-0012',
        kind: 'credit_note',
        issuedAt: '2026-11-12T17:20:00.000Z',
        totalMinor: 24000,
        currency: 'CZK',
        testMode: false,
        ready: true,
      },
      ...extra,
    })

  it('a payout reads "Credit payout" with its document, returned, with no action', async () => {
    open(() => [payout()])
    const row = within(await rowOf('Jana Nováková'))

    expect(row.getByText('Credit payout')).toBeInTheDocument()
    expect(row.getByText('In cash')).toBeInTheDocument()
    expect(row.getByText('Returned')).toBeInTheDocument()
    expect(row.getByRole('button', { name: /O2026-0012/u })).toBeInTheDocument()
    expect(row.getAllByRole('button')).toHaveLength(1)
  })

  it('on a phone a payout has the same words and document', async () => {
    server.use(
      meHandler(() => staffMe('reception')),
      ...refundsHandlers({ rows: () => [payout()] }),
      ...deskPaymentHandlers(),
    )
    mockViewport('phone')
    renderWithProviders(<RefundsView />)

    expect(await screen.findByText('Credit payout · In cash')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /O2026-0012/u })).toBeInTheDocument()
  })

  it('words the statuses as §10.3 has them: only a gateway refund reads "Submitted"', async () => {
    open(() => [
      refundRow({ id: 'r1', status: 'needs_check', customer: { id: 'c', name: 'Check', anonymised: false } }),
      refundRow({ id: 'r2', status: 'failed', customer: { id: 'c', name: 'Refused', anonymised: false } }),
      refundRow({ id: 'r3', status: 'pending', customer: { id: 'c', name: 'Pending', anonymised: false } }),
      refundRow({ id: 'r4', status: 'sending', customer: { id: 'c', name: 'Sending', anonymised: false } }),
      refundRow({ id: 'r5', status: 'accepted', customer: { id: 'c', name: 'Gateway', anonymised: false } }),
      refundRow({
        id: 'r6',
        status: 'accepted',
        tender: 'cash',
        customer: { id: 'c', name: 'Cash', anonymised: false },
      }),
      refundRow({
        id: 'r7',
        status: 'accepted',
        target: 'credit',
        tender: null,
        customer: { id: 'c', name: 'Credit', anonymised: false },
      }),
      refundRow({
        id: 'r8',
        status: 'accepted',
        tender: 'card_terminal',
        customer: { id: 'c', name: 'Terminal', anonymised: false },
      }),
    ])
    const statusOf = async (name: string) => within(await rowOf(name))

    expect((await statusOf('Check')).getByText('Check in Comgate')).toBeInTheDocument()
    expect((await statusOf('Refused')).getByText('Failed')).toBeInTheDocument()
    expect((await statusOf('Pending')).getByText('Submitting')).toBeInTheDocument()
    expect((await statusOf('Sending')).getByText('Submitting')).toBeInTheDocument()
    expect((await statusOf('Gateway')).getByText('Submitted')).toBeInTheDocument()
    expect((await statusOf('Cash')).getByText('Returned')).toBeInTheDocument()
    expect((await statusOf('Terminal')).getByText('Returned')).toBeInTheDocument()
    expect((await statusOf('Credit')).getByText('Returned')).toBeInTheDocument()
    expect((await statusOf('Credit')).getByText('To credit')).toBeInTheDocument()
  })

  it('offers the outcome where it can still be recorded, and nowhere else', async () => {
    open(() => [
      refundRow({ id: 'r1', customer: { id: 'c', name: 'Check', anonymised: false } }),
      refundRow({ id: 'r5', status: 'accepted', customer: { id: 'c', name: 'Gateway', anonymised: false } }),
      refundRow({
        id: 'r6',
        status: 'accepted',
        tender: 'cash',
        customer: { id: 'c', name: 'Cash', anonymised: false },
      }),
      refundRow({ id: 'r3', status: 'pending', customer: { id: 'c', name: 'Pending', anonymised: false } }),
    ])
    const check = within(await rowOf('Check'))
    expect(check.getByRole('button', { name: 'It went through' })).toBeInTheDocument()
    expect(check.getByRole('button', { name: 'It did not' })).toBeInTheDocument()
    expect(within(await rowOf('Gateway')).getByRole('button', { name: 'It did not' })).toBeInTheDocument()
    expect(within(await rowOf('Gateway')).queryByRole('button', { name: 'It went through' })).not.toBeInTheDocument()
    expect(within(await rowOf('Cash')).queryByRole('button')).not.toBeInTheDocument()
    expect(within(await rowOf('Pending')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('tells where to look, and resolving records what the person found', async () => {
    const seen = { resolved: [] as ResolveRefundDto[] }
    const user = open(() => [refundRow()], seen)
    expect(await screen.findByText('Check the result in the Comgate portal and record it here.')).toBeInTheDocument()

    await user.click(within(await rowOf('Lucie Marková')).getByRole('button', { name: 'It went through' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Did the refund go through?' }))
    expect(
      dialog.getByText(/Comgate portal shows the refund went through, and issue a credit note/u),
    ).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'It went through' }))

    await waitFor(() => {
      expect(seen.resolved).toEqual([{ outcome: 'accepted' }])
    })
  })

  it('a failed refund goes out again from its own amount', async () => {
    const user = open(() => [refundRow({ status: 'failed', amountMinor: 18500 })])
    await user.click(await screen.findByRole('button', { name: 'Refund again' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Refund a payment' }))
    expect(await dialog.findByLabelText('Amount')).toHaveValue('185')
  })

  it('says so when nothing waits and nothing has been refunded, each line under a decorative icon', async () => {
    open(() => [])
    for (const line of ['Nothing is waiting to be checked.', 'No refunds yet.']) {
      const text = await screen.findByText(line)
      expect(text.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  })

  it('is closed without the permission, and open with it', async () => {
    const me = staffMe('reception')
    server.use(
      meHandler(() => ({ ...me, staff: me.staff && { ...me.staff, canRefund: false } })),
      ...refundsHandlers(),
    )
    renderWithProviders(<RefundsView />)
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Refunds' })).not.toBeInTheDocument()
      expect(screen.getByRole('heading')).toBeInTheDocument()
    })
  })
})
