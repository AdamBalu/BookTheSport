import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { NoShowDialog } from 'src/components/booking-fees/NoShowDialog'
import { panelBooking, panelHandlers, startedNoShow } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CancelDialog } from './CancelDialog'

import type { ReceptionBookingDto, StaffCancelPreviewDto } from 'src/api/model'

const ID = 'b0000000-0000-4000-8000-000000000001'
const paid = panelBooking(ID, { payment: { state: 'paid', settledMinor: 20000, outstandingMinor: 0 } })

const withCancel = (extra: Partial<StaffCancelPreviewDto>): ReceptionBookingDto => ({
  ...paid,
  actions: {
    ...paid.actions,
    cancel: {
      ...paid.actions.cancel,
      feeMinor: 0,
      debtMinor: 0,
      refundMinor: 20000,
      refundAllowed: true,
      refundCreditAllowed: true,
      refundTarget: 'original_method',
      refundSplit: { gatewayMinor: 12000, cashMinor: 8000, terminalMinor: 0, voucherMinor: 0 },
      ...extra,
    },
  },
})

const openCancel = (booking: ReceptionBookingDto) => {
  const seen = { 'no-show': [], cancel: [], 'move-preview': [], move: [] } as Record<string, unknown[]>
  server.use(...panelHandlers({ get: () => booking, cancel: () => booking, seen }))
  renderWithProviders(<CancelDialog open booking={booking} reading={false} onChanged={vi.fn()} onClose={vi.fn()} />)
  return { seen, user: userEvent.setup(), inside: within(screen.getByRole('dialog', { name: 'Cancel booking' })) }
}

const pickReason = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: /Reason/ }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('the refund section (G-P3)', () => {
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('credit-paid money: what the split leaves goes to credit whatever the target', () => {
    const { inside } = openCancel(
      withCancel({ refundSplit: { gatewayMinor: 0, cashMinor: 8000, terminalMinor: 0, voucherMinor: 0 } }),
    )

    expect(inside.getByText(/CZK\s80 in cash/u)).toBeInTheDocument()
    expect(inside.getByText(/CZK\s120 to the customer’s credit/u)).toBeInTheDocument()
  })

  it('a split that covers the amount adds no credit line', () => {
    const { inside } = openCancel(withCancel({}))

    expect(inside.queryByText(/to the customer’s credit/u)).not.toBeInTheDocument()
  })

  it('shows the split in plain lines and the policy default', () => {
    const { inside } = openCancel(withCancel({}))

    expect(inside.getByText('CZK 120 to the card through Comgate')).toBeInTheDocument()
    expect(inside.getByText('CZK 80 in cash')).toBeInTheDocument()
    expect(inside.getByRole('radio', { name: 'To the original payment' })).toBeChecked()
  })

  it('to credit reads as one line', async () => {
    const { inside, user } = openCancel(withCancel({}))

    await user.click(inside.getByRole('radio', { name: 'To credit' }))

    expect(inside.getByText('CZK 200 to the customer’s credit')).toBeInTheDocument()
    expect(inside.queryByText('CZK 80 in cash')).not.toBeInTheDocument()
  })

  it('offers no credit where it is not allowed, and sends the original payment', async () => {
    const { inside, user, seen } = openCancel(withCancel({ refundCreditAllowed: false, refundTarget: 'credit' }))

    expect(inside.queryByRole('radio', { name: 'To credit' })).not.toBeInTheDocument()
    await pickReason(user, 'Customer request')
    await user.click(await inside.findByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel).toHaveLength(1)
    })
    expect(seen.cancel?.[0]).toMatchObject({ refund: { target: 'original_method', reason: 'customer_request' } })
  })

  it('requires a reason before it sends anything', async () => {
    const { inside, user, seen } = openCancel(withCancel({}))

    await user.click(await inside.findByRole('button', { name: 'Cancel booking' }))

    expect(await inside.findByText('Choose a reason for the refund.')).toBeInTheDocument()
    expect(seen.cancel).toHaveLength(0)
  })

  it('asks for a note with "Other reason" and sends it', async () => {
    const { inside, user, seen } = openCancel(withCancel({}))

    await pickReason(user, 'Other reason')
    await user.click(await inside.findByRole('button', { name: 'Cancel booking' }))
    expect(await inside.findByText('Write a note.')).toBeInTheDocument()
    expect(seen.cancel).toHaveLength(0)

    await user.type(inside.getByLabelText('Note'), 'Paid twice')
    await user.click(await inside.findByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel).toHaveLength(1)
    })
    expect(seen.cancel?.[0]).toMatchObject({
      refund: { target: 'original_method', reason: 'other', note: 'Paid twice' },
    })
  })

  it('preselects the closure reason on a free cancel (RES-7)', async () => {
    const { inside, user, seen } = openCancel(withCancel({ free: 'closure' }))

    await user.click(await inside.findByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel).toHaveLength(1)
    })
    expect(seen.cancel?.[0]).toMatchObject({ refund: { reason: 'closure' } })
  })

  it('without the permission: the refusal, no fields and no submit', () => {
    const { inside } = openCancel(withCancel({ refundAllowed: false }))

    expect(inside.getByText(/someone with the Refunds permission/)).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /Reason/ })).not.toBeInTheDocument()
    expect(inside.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
    expect(inside.getByRole('button', { name: 'Back' })).toBeEnabled()
  })

  it('sends the refund with a no-show too, and refuses it without the permission', async () => {
    const started = startedNoShow({
      feeMinor: 0,
      refundMinor: 20000,
      refundAllowed: true,
      refundCreditAllowed: true,
      refundSplit: { gatewayMinor: 0, cashMinor: 20000, terminalMinor: 0, voucherMinor: 0 },
    })
    const booking = { ...paid, actions: { ...paid.actions, noShow: started } }
    const seen = { 'no-show': [], cancel: [], 'move-preview': [], move: [] } as Record<string, unknown[]>
    server.use(...panelHandlers({ get: () => booking, noShow: () => booking, seen }))
    const user = userEvent.setup()
    const { unmount } = renderWithProviders(
      <NoShowDialog open booking={booking} reading={false} onChanged={vi.fn()} onClose={vi.fn()} />,
    )
    const inside = within(screen.getByRole('dialog', { name: 'Mark no-show' }))
    await pickReason(user, 'Service problem')
    await user.click(await inside.findByRole('button', { name: 'Mark no-show' }))
    await waitFor(() => {
      expect(seen['no-show']).toHaveLength(1)
    })
    expect(seen['no-show']?.[0]).toMatchObject({ refund: { target: 'credit', reason: 'service_problem' } })
    unmount()

    const denied = { ...booking, actions: { ...booking.actions, noShow: { ...started, refundAllowed: false } } }
    renderWithProviders(<NoShowDialog open booking={denied} reading={false} onChanged={vi.fn()} onClose={vi.fn()} />)
    const refused = within(screen.getByRole('dialog', { name: 'Mark no-show' }))
    expect(refused.getByText(/someone with the Refunds permission/)).toBeInTheDocument()
    expect(refused.queryByRole('button', { name: 'Mark no-show' })).not.toBeInTheDocument()
  })
})
