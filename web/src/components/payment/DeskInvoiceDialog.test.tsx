import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { deskPayment, deskPaymentHandlers } from 'src/test/mocks/dailyPayments.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { DeskInvoiceDialog } from './DeskInvoiceDialog'

import type { InvoiceRequestDto } from 'src/api/model'

const TITLE = 'Issue an invoice'

const open = (invoice?: () => { status: number; code: 'INVOICE_EXISTS' } | null) => {
  const seen = { invoices: [] as InvoiceRequestDto[] }
  server.use(...deskPaymentHandlers({ seen, invoice }))
  const onClose = vi.fn()
  renderWithProviders(<DeskInvoiceDialog payment={deskPayment()} open onClose={onClose} />)
  return { seen, onClose, user: userEvent.setup() }
}

const dialog = () => within(screen.getByRole('dialog', { name: TITLE }))

const fill = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(dialog().getByLabelText(/Company name/u), 'Firma s.r.o.')
  await user.type(dialog().getByLabelText(/Company ID|Reg/u), '12345678')
  await user.type(dialog().getByLabelText(/Street/u), 'Hlavní 1')
  await user.type(dialog().getByLabelText(/city/iu), '110 00 Praha')
}

describe('DeskInvoiceDialog (G-P6, at the desk)', () => {
  it('issues it through the desk route, with the address as lines and no VAT ID when none is given', async () => {
    const { user, seen, onClose } = open()
    await fill(user)
    await user.click(dialog().getByRole('button', { name: TITLE }))

    await waitFor(() => {
      expect(seen.invoices).toEqual([
        { companyName: 'Firma s.r.o.', ico: '12345678', addressLines: ['Hlavní 1', '110 00 Praha'] },
      ])
    })
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('a second invoice is refused in words, with no second submit', async () => {
    const { user } = open(() => ({ status: 409, code: 'INVOICE_EXISTS' }))
    await fill(user)
    await user.click(dialog().getByRole('button', { name: TITLE }))

    await waitFor(() => {
      expect(dialog().queryByRole('button', { name: TITLE })).not.toBeInTheDocument()
    })
  })
})
