import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { deskPayment, deskPaymentHandlers } from 'src/test/mocks/dailyPayments.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { InvoiceDialog } from './InvoiceDialog'

import type { InvoiceRequestDto } from 'src/api/model'

const open = (invoice?: () => { status: number; code: 'INVOICE_EXISTS' } | null) => {
  const seen = { invoices: [] as InvoiceRequestDto[] }
  server.use(...deskPaymentHandlers({ seen, invoice }))
  const onClose = vi.fn()
  renderWithProviders(<InvoiceDialog payment={deskPayment()} onClose={onClose} />)
  return { seen, onClose, user: userEvent.setup() }
}

const fill = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
  const inside = within(dialog)
  await user.type(inside.getByLabelText('Company name'), 'Firma s.r.o.')
  await user.type(inside.getByLabelText('Company ID'), '12345678')
  await user.type(inside.getByLabelText('Street and number'), 'Hlavní 1')
  await user.type(inside.getByLabelText('Postcode and city'), '110 00 Praha')
}

describe('InvoiceDialog (G-P6, at the desk)', () => {
  it('checks the shape on screen and sends nothing', async () => {
    const { user, seen } = open()
    const inside = within(await screen.findByRole('dialog', { name: 'Issue an invoice' }))
    await user.type(inside.getByLabelText('Company ID'), '123')
    await user.type(inside.getByLabelText('VAT ID, if any'), '123')
    await user.click(inside.getByRole('button', { name: 'Issue an invoice' }))

    expect(await inside.findByText('A company ID has 8 digits.')).toBeInTheDocument()
    expect(inside.getByText(/A VAT ID starts with a country code/u)).toBeInTheDocument()
    expect(seen.invoices).toEqual([])
  })

  it('issues it with the address as lines, and no VAT ID when none is given', async () => {
    const { user, seen, onClose } = open()
    const inside = within(await screen.findByRole('dialog', { name: 'Issue an invoice' }))
    await fill(user, screen.getByRole('dialog', { name: 'Issue an invoice' }))
    await user.click(inside.getByRole('button', { name: 'Issue an invoice' }))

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
    const inside = within(await screen.findByRole('dialog', { name: 'Issue an invoice' }))
    await fill(user, screen.getByRole('dialog', { name: 'Issue an invoice' }))
    await user.click(inside.getByRole('button', { name: 'Issue an invoice' }))

    expect(await inside.findByText('This payment already has an invoice.')).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
    expect(inside.getAllByRole('button', { name: 'Close' })).toHaveLength(2)
  })
})
