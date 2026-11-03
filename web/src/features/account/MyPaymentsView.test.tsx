import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { MY_PAYMENTS_ROUTE } from 'src/app/routes'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import {
  importedDocument,
  importedDocumentsHandlers,
  myPayment,
  myPaymentsHandler,
  receipt,
} from 'src/test/mocks/payments.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { MyPaymentsView } from './MyPaymentsView'

import type { InvoiceRequestDto, MyPaymentDto } from 'src/api/model'

const API = 'http://localhost/api'
const SECOND = 'd0000000-0000-4000-8000-000000000002'

const paid = (change: Partial<MyPaymentDto> = {}) =>
  myPayment({
    id: SECOND,
    status: 'paid',
    outcome: 'paid',
    paidAt: '2026-11-03T10:00:00.000Z',
    documents: [{ ...receipt(true), number: 'JIH-2026-000119' }],
    ...change,
  })

const invoiceDocument = {
  ...receipt(true),
  id: 'e0000000-0000-4000-8000-000000000002',
  number: 'F2026-0033',
  kind: 'invoice' as const,
}

const renderList = (payments: MyPaymentDto[]) => {
  server.use(myPaymentsHandler(payments))
  renderWithProviders(
    <Routes>
      <Route path={MY_PAYMENTS_ROUTE} element={<MyPaymentsView />} />
    </Routes>,
    { route: MY_PAYMENTS_ROUTE },
  )
  return userEvent.setup()
}

const invoiceHandler = (bodies: InvoiceRequestDto[], answer: Response) =>
  http.post(`${API}/me/payments/:paymentId/invoice`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    bodies.push((await request.json()) as InvoiceRequestDto)
    return answer.clone()
  })

const row = (name: string) => {
  const label = screen.getByText(name)
  const item = label.parentElement?.parentElement
  if (!item) throw new Error(`No row for ${name}`)
  return within(item)
}

describe('MyPaymentsView', () => {
  it('lists payments with what they paid, how, the status and the documents', async () => {
    renderList([
      myPayment(),
      paid({
        id: 'd0000000-0000-4000-8000-000000000003',
        tender: 'cash',
        items: [{ purpose: 'fee', activityName: 'Tenis', resourceName: 'Kurt 4', bookingStatus: 'cancelled' }],
      }),
      paid({
        id: 'd0000000-0000-4000-8000-000000000004',
        items: [{ purpose: 'charge', activityName: 'Tenis', resourceName: 'Kurt 1', bookingStatus: 'confirmed_paid' }],
        tender: 'card_terminal',
        documents: [{ ...receipt(true), number: 'JIH-2026-000123' }, invoiceDocument],
      }),
    ])

    const pending = row((await screen.findByText('Squash · Kurt 2')).textContent)
    expect(pending.getByText('Awaiting confirmation')).toBeInTheDocument()
    expect(pending.getByText(/online$/)).toBeInTheDocument()
    expect(pending.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()

    const fee = row('Cancellation fee')
    expect(fee.getByText(/cash$/)).toBeInTheDocument()
    expect(fee.getByRole('button', { name: 'JIH-2026-000119' })).toBeInTheDocument()
    expect(fee.getByRole('button', { name: 'Issue an invoice' })).toBeInTheDocument()

    const invoiced = row('Tenis · Kurt 1')
    expect(invoiced.getByText(/terminal$/)).toBeInTheDocument()
    expect(invoiced.getByRole('button', { name: 'F2026-0033' })).toBeInTheDocument()
    expect(invoiced.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
  })

  it('past its retention the number stays with no link; nothing waits', async () => {
    renderList([paid({ documents: [receipt(false)] })])

    expect(await screen.findByText('Document TEST-1a2b3c4d: the PDF is no longer available.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'TEST-1a2b3c4d' })).not.toBeInTheDocument()
  })

  it('reads a partly returned payment as paid with its refund, "Submitted" only for the gateway', async () => {
    renderList([
      paid({
        refunds: [
          {
            amountMinor: 12000,
            target: 'original_method',
            status: 'accepted',
            tender: 'gateway',
            reason: 'customer_request',
          },
          {
            amountMinor: 3000,
            target: 'original_method',
            status: 'accepted',
            tender: 'cash',
            reason: 'customer_request',
          },
          { amountMinor: 2000, target: 'credit', status: 'accepted', tender: null, reason: 'customer_request' },
        ],
      }),
    ])

    expect(await screen.findByText('Paid')).toBeInTheDocument()
    expect(screen.getByText(/^Refund of CZK\s120 to the original payment$/)).toBeInTheDocument()
    expect(screen.getAllByText('Submitted')).toHaveLength(1)
    expect(screen.getAllByText('Returned')).toHaveLength(2)
  })

  it('reads late money as going back, with its reason', async () => {
    renderList([paid({ outcome: 'returned', documents: [] })])

    expect(await screen.findByText('Going back')).toBeInTheDocument()
    expect(screen.getByText('The payment arrived after the booking had expired')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
  })

  it('a payment going back whole as surplus shows the refund, not the late-money note, and no invoice', async () => {
    renderList([
      paid({
        outcome: 'returned',
        invoiceAllowed: false,
        documents: [],
        refunds: [
          { amountMinor: 37000, target: 'original_method', status: 'pending', tender: 'gateway', reason: 'surplus' },
        ],
      }),
    ])

    expect(await screen.findByText('Going back')).toBeInTheDocument()
    expect(screen.queryByText('The payment arrived after the booking had expired')).not.toBeInTheDocument()
    expect(screen.getByText(/Refund of CZK\s370/u)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
  })

  it('a paid payment refunded whole offers no invoice', async () => {
    renderList([paid({ invoiceAllowed: false, documents: [] })])

    expect(await screen.findByText('Paid')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
  })

  it('offers no booking with Rezervace off', async () => {
    server.use(myPaymentsHandler([]))
    renderWithProviders(
      <Routes>
        <Route path={MY_PAYMENTS_ROUTE} element={<MyPaymentsView />} />
      </Routes>,
      { route: MY_PAYMENTS_ROUTE, centre: stenaCentre },
    )

    expect(await screen.findByText('There are no payments here yet.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /book/iu })).not.toBeInTheDocument()
  })

  it('offers a booking when there are no payments', async () => {
    renderList([])

    expect(await screen.findByText('There are no payments here yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Book' })).toBeInTheDocument()
  })

  it('lists the old system’s documents under the payments, marked, on the customer’s own route', async () => {
    const downloads: string[] = []
    server.use(
      ...importedDocumentsHandlers([
        importedDocument(),
        importedDocument({
          id: 'e0000000-0000-4000-8000-0000000000a3',
          number: 'O20290001',
          kind: 'credit_note',
          totalMinor: -12050,
          ready: false,
        }),
      ]),
      http.get(`${API}/me/billing-documents/:id/pdf`, ({ params, request }) => {
        if (!isAuthorized(request)) return unauthorized()
        downloads.push(String(params.id))
        return new HttpResponse(new Blob(['%PDF']), { headers: { 'Content-Type': 'application/pdf' } })
      }),
    )
    const user = renderList([paid()])

    const invoice = row(await screen.findByText('Invoice').then((label) => label.textContent))
    expect(invoice.getByText(/· from the previous system$/)).toBeInTheDocument()
    expect(invoice.queryByText('Paid')).not.toBeInTheDocument()
    const creditNote = row('Credit note')
    expect(creditNote.getByText('O20290001 · no PDF')).toBeInTheDocument()
    expect(creditNote.getByText(/^[-−]\s?CZK\s120\.50$/)).toBeInTheDocument()
    const order = screen.getAllByText(/^(JIH-2026-000119|Invoice|Credit note)$/).map(({ textContent }) => textContent)
    expect(order).toEqual(['JIH-2026-000119', 'Invoice', 'Credit note'])
    await user.click(screen.getByRole('button', { name: 'F20290003' }))
    await waitFor(() => {
      expect(downloads).toEqual(['e0000000-0000-4000-8000-0000000000a1'])
    })
  })

  it('only the old system’s documents: they show, not the empty state', async () => {
    server.use(...importedDocumentsHandlers([importedDocument()]))
    renderList([])

    expect(await screen.findByRole('button', { name: 'F20290003' })).toBeInTheDocument()
    expect(screen.queryByText('There are no payments here yet.')).not.toBeInTheDocument()
  })

  describe('InvoiceDialog', () => {
    const open = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: 'Issue an invoice' }))
      return within(await screen.findByRole('dialog', { name: 'Issue an invoice' }))
    }

    it('names the document it is for and refuses a malformed company ID and VAT ID', async () => {
      const bodies: InvoiceRequestDto[] = []
      const user = renderList([paid()])
      server.use(invoiceHandler(bodies, HttpResponse.json(invoiceDocument, { status: 201 })))
      const dialog = await open(user)

      expect(dialog.getByText(/^For document JIH-2026-000119 · CZK\s370\./)).toBeInTheDocument()
      await user.type(dialog.getByLabelText('Company ID'), '1234')
      await user.type(dialog.getByLabelText('VAT ID, if any'), '12345678')
      await user.click(dialog.getByRole('button', { name: 'Issue an invoice' }))

      expect(await dialog.findByText('The company ID has 8 digits.')).toBeInTheDocument()
      expect(dialog.getByText('The VAT ID starts with a country code, for example CZ12345678.')).toBeInTheDocument()
      expect(bodies).toHaveLength(0)
    })

    const fill = async (
      user: ReturnType<typeof userEvent.setup>,
      dialog: Pick<typeof screen, 'getByLabelText' | 'getByRole'>,
    ) => {
      await user.type(dialog.getByLabelText('Company name'), 'Firma s.r.o.')
      await user.type(dialog.getByLabelText('Company ID'), '12345678')
      await user.type(dialog.getByLabelText('Street and number'), 'Dlouhá 12')
      await user.type(dialog.getByLabelText('Postcode and city'), '110 00 Praha 1')
      await user.click(dialog.getByRole('button', { name: 'Issue an invoice' }))
    }

    it('issues once with the two address lines, and the row then shows the invoice instead of the action', async () => {
      const bodies: InvoiceRequestDto[] = []
      let payments = [paid()]
      const user = renderList(payments)
      server.use(
        myPaymentsHandler(() => payments),
        http.post(`${API}/me/payments/:paymentId/invoice`, async ({ request }) => {
          if (!isAuthorized(request)) return unauthorized()
          bodies.push((await request.json()) as InvoiceRequestDto)
          payments = [paid({ documents: [{ ...receipt(true), number: 'JIH-2026-000119' }, invoiceDocument] })]
          return HttpResponse.json(invoiceDocument, { status: 201 })
        }),
      )
      await fill(user, await open(user))

      expect(await screen.findByRole('button', { name: 'F2026-0033' })).toBeInTheDocument()
      expect(bodies).toEqual([
        { companyName: 'Firma s.r.o.', ico: '12345678', addressLines: ['Dlouhá 12', '110 00 Praha 1'] },
      ])
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
      })
    })

    it('INVOICE_EXISTS: says so and links the invoice that is already there', async () => {
      let payments = [paid()]
      const user = renderList(payments)
      server.use(
        myPaymentsHandler(() => payments),
        http.post(`${API}/me/payments/:paymentId/invoice`, () => {
          payments = [paid({ documents: [{ ...receipt(true), number: 'JIH-2026-000119' }, invoiceDocument] })]
          return HttpResponse.json({ statusCode: 409, code: 'INVOICE_EXISTS', message: 'x' }, { status: 409 })
        }),
      )
      const dialog = await open(user)
      await fill(user, dialog)

      expect(await dialog.findByText('This payment already has an invoice.')).toBeInTheDocument()
      expect(await dialog.findByRole('button', { name: 'F2026-0033' })).toBeInTheDocument()
      expect(dialog.queryByLabelText('Company name')).not.toBeInTheDocument()
    })

    it('a server error keeps the form and surfaces a toast', async () => {
      const bodies: InvoiceRequestDto[] = []
      const user = renderList([paid()])
      server.use(
        invoiceHandler(bodies, HttpResponse.json({ statusCode: 500, code: 'INTERNAL', message: 'x' }, { status: 500 })),
      )
      const dialog = await open(user)
      await fill(user, dialog)

      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(dialog.getByLabelText('Company name')).toHaveValue('Firma s.r.o.')
    })
  })
})
