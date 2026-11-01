import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { deskPayment, deskPaymentHandlers } from 'src/test/mocks/dailyPayments.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CreateRefundDialog } from './CreateRefundDialog'

import type { CreateRefundDto } from 'src/api/model'

const open = (options: Parameters<typeof deskPaymentHandlers>[0] = {}) => {
  const seen = { refunds: [] as CreateRefundDto[] }
  mockViewport('desktop')
  server.use(...deskPaymentHandlers({ seen, ...options }))
  const onClose = vi.fn()
  renderWithProviders(<CreateRefundDialog request={{ paymentId: deskPayment().id }} onClose={onClose} />)
  return { seen, onClose, user: userEvent.setup() }
}

const dialog = async () => within(await screen.findByRole('dialog', { name: 'Refund a payment' }))

const pickReason = async (
  user: ReturnType<typeof userEvent.setup>,
  inside: Awaited<ReturnType<typeof dialog>>,
  name: string,
) => {
  await user.click(inside.getByRole('button', { name: /Reason/u }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('CreateRefundDialog (G-P4)', () => {
  it('credit money: back to credit, with no target to choose', async () => {
    open({ payment: () => deskPayment({ tender: 'credit', amountMinor: 25000, refundableMinor: 25000 }) })
    const inside = await dialog()

    expect(await inside.findByText(/CZK\s250 to the customer’s credit/u)).toBeInTheDocument()
    expect(inside.queryByText('Where it goes')).not.toBeInTheDocument()
  })

  it('shows the payment and the limit, offers it whole, and names where it goes', async () => {
    open()
    const inside = await dialog()
    expect(await inside.findByText(/JIH-2026-000128 · at most CZK\s250 can be refunded/u)).toBeInTheDocument()
    expect(inside.getByLabelText('Amount')).toHaveValue('250')
    expect(inside.getByText(/CZK\s250 to the card through Comgate/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /Refund CZK\s250/u })).toBeInTheDocument()
  })

  it('takes digits only and refuses more than the limit on screen', async () => {
    const { user, seen } = open()
    const inside = await dialog()
    const amount = await inside.findByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '3x00')
    expect(amount).toHaveValue('300')
    expect(inside.getByText(/At most CZK\s250 can be refunded\./u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: 'Refund' })).toBeDisabled()
    expect(seen.refunds).toEqual([])
  })

  it('asks for a reason, a note with "another reason", and sends one request id', async () => {
    const { user, seen, onClose } = open()
    const inside = await dialog()
    const amount = await inside.findByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '120')

    await user.click(inside.getByRole('button', { name: /Refund CZK\s120/u }))
    expect(await inside.findByText('Choose a reason for the refund.')).toBeInTheDocument()
    expect(seen.refunds).toEqual([])

    await pickReason(user, inside, 'Other reason')
    await user.click(inside.getByRole('button', { name: /Refund CZK\s120/u }))
    await waitFor(() => {
      expect(inside.getByLabelText('Note')).toHaveAttribute('aria-invalid', 'true')
    })
    await user.type(inside.getByLabelText('Note'), 'Domluva')
    await user.click(inside.getByRole('button', { name: /Refund CZK\s120/u }))

    await waitFor(() => {
      expect(seen.refunds).toHaveLength(1)
    })
    expect(seen.refunds[0]).toMatchObject({
      amountMinor: 12000,
      target: 'original_method',
      reason: 'other',
      note: 'Domluva',
    })
    expect(seen.refunds[0]?.clientRequestId).toMatch(/^[\da-f-]{36}$/u)
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('cash shows what will be handed over, as the server rounds it, and no figure of its own before that', async () => {
    const { user } = open({
      payment: () => deskPayment({ tender: 'cash' }),
      preview: (amountMinor) => (amountMinor === 4625 ? 4600 : amountMinor),
    })
    const inside = await dialog()
    const amount = await inside.findByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '46.25')

    expect(await inside.findByText(/CZK\s46 in cash/u)).toBeInTheDocument()
    expect(inside.queryByText(/46\.25/u)).not.toBeInTheDocument()
    expect(inside.getByRole('button', { name: /Refund CZK\s46$/u })).toBeInTheDocument()
  })

  it('a refund that does not round asks the server nothing', async () => {
    const asked: number[] = []
    const { user } = open({
      payment: () => deskPayment({ tender: 'gateway' }),
      preview: (amountMinor) => {
        asked.push(amountMinor)
        return amountMinor
      },
    })
    const inside = await dialog()
    await inside.findByLabelText('Amount')
    await pickReason(user, inside, 'Customer request')

    expect(inside.getByRole('button', { name: /Refund CZK\s250/u })).toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it('the api refusing the amount moves the limit to its figure', async () => {
    const { user } = open({ refund: () => ({ status: 409, code: 'REFUND_TOO_LARGE', details: ['10000'] }) })
    const inside = await dialog()
    await inside.findByLabelText('Amount')
    await pickReason(user, inside, 'Customer request')
    await user.click(inside.getByRole('button', { name: /Refund CZK\s250/u }))

    expect(await inside.findByText(/At most CZK\s100 can be refunded\./u)).toBeInTheDocument()
  })

  it('an anonymised person is offered no credit', async () => {
    open({ payment: () => deskPayment({ customer: { id: 'c', name: 'x', anonymised: true } }) })
    const inside = await dialog()
    expect(await inside.findByText('Anonymised profile')).toBeInTheDocument()
    expect(inside.queryByRole('radio', { name: 'To credit' })).not.toBeInTheDocument()
  })

  it('warns when the booking still runs, and only then', async () => {
    const part = { duePartId: 'd', bookingId: 'b', orderId: 'o', amountMinor: 37000 }
    open({ payment: () => deskPayment({ parts: [part] }), booking: () => ({ status: 'confirmed_paid' }) })
    const inside = await dialog()
    expect(await inside.findByText(/The booking has not ended yet/u)).toBeInTheDocument()
  })

  it('an ended booking has no such warning, and nothing left has no submit', async () => {
    const part = { duePartId: 'd', bookingId: 'b', orderId: 'o', amountMinor: 37000 }
    open({ payment: () => deskPayment({ parts: [part], refundableMinor: 0 }) })
    const inside = await dialog()
    expect(await inside.findByText('Nothing is left to refund from this payment.')).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Refund/u })).not.toBeInTheDocument()
    expect(inside.queryByText(/The booking has not ended yet/u)).not.toBeInTheDocument()
  })
})
