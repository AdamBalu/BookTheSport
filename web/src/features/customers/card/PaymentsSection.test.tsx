import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { importedDocument, importedDocumentsHandlers } from 'src/test/mocks/payments.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { PaymentsSection } from './PaymentsSection'

import type { BillingDocumentDto, MyPaymentDto } from 'src/api/model'

const API = 'http://localhost/api'
const PAYMENT_ID = 'c3000000-0000-4000-8000-000000000001'

const receipt = (extra: Partial<BillingDocumentDto> = {}): BillingDocumentDto => ({
  id: 'd0000000-0000-4000-8000-000000000001',
  number: 'JIH-2026-000127',
  kind: 'receipt',
  issuedAt: '2026-10-29T10:00:00.000Z',
  totalMinor: 30000,
  currency: 'CZK',
  testMode: false,
  ready: true,
  ...extra,
})

const payment = (extra: Partial<MyPaymentDto> = {}): MyPaymentDto => ({
  id: PAYMENT_ID,
  status: 'paid',
  outcome: 'paid',
  tender: 'cash',
  invoiceAllowed: true,
  items: [
    {
      purpose: 'charge',
      activityName: 'Squash',
      resourceName: 'Kurt 2',
      bookingStatus: 'confirmed_paid',
    },
  ],
  amountMinor: 30000,
  creditDrawMinor: 0,
  currency: 'CZK',
  createdAt: '2026-10-29T10:00:00.000Z',
  paidAt: '2026-10-29T10:00:00.000Z',
  orderIds: [],
  bookingIds: [],
  heldOrderId: null,
  redirectUrl: null,
  holdExpiresAt: null,
  documents: [receipt()],
  refunds: [],
  topUp: false,
  productName: null,
  productKind: null,
  membership: null,
  ...extra,
})

const pageOf = (rows: MyPaymentDto[], pageCount = 1, pageNumber = 0) => ({
  data: rows,
  pageNumber,
  pageSize: 10,
  pageCount,
  total: rows.length,
})

const listed = (respond: (pageNumber: number, authorization: string | null) => ReturnType<typeof pageOf>) =>
  http.get(`${API}/customers/${EVA_ID}/payments`, ({ request }) =>
    HttpResponse.json(
      respond(Number(new URL(request.url).searchParams.get('pageNumber')), request.headers.get('Authorization')),
    ),
  )

describe('PaymentsSection', () => {
  it('lists the customer’s payments with what, when, how much and the document, with the bearer', async () => {
    const seen: (string | null)[] = []
    server.use(
      listed((_, authorization) => {
        seen.push(authorization)
        return pageOf([payment()])
      }),
    )
    renderWithProviders(<PaymentsSection card={evaCard()} />)

    const section = within(await screen.findByRole('region', { name: 'Payments' }))
    expect(await section.findByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(section.getByText(/cash$/)).toBeInTheDocument()
    expect(section.getByText(/CZK\s300/)).toBeInTheDocument()
    expect(section.getByRole('button', { name: 'JIH-2026-000127' })).toBeInTheDocument()
    expect(section.getByRole('button', { name: 'Issue an invoice' })).toBeInTheDocument()
    expect(seen[0]).toMatch(/^Bearer /)
  })

  it('loads more on request', async () => {
    const second = payment({ id: 'c3000000-0000-4000-8000-000000000002', documents: [receipt({ number: 'JIH-2' })] })
    server.use(listed((pageNumber) => (pageNumber === 0 ? pageOf([payment()], 2) : pageOf([second], 2, 1))))
    const user = userEvent.setup()
    renderWithProviders(<PaymentsSection card={evaCard()} />)

    await user.click(await screen.findByRole('button', { name: 'Load more' }))

    expect(await screen.findByRole('button', { name: 'JIH-2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('an anonymised card keeps the document and offers no invoice; past retention the number stays with no link', async () => {
    const gone = payment({
      id: 'c3000000-0000-4000-8000-000000000003',
      documents: [receipt({ id: 'd0000000-0000-4000-8000-000000000003', number: 'JIH-OLD', ready: false })],
    })
    server.use(listed(() => pageOf([payment(), gone])))
    renderWithProviders(<PaymentsSection card={evaCard()} readOnly />)

    expect(await screen.findByRole('button', { name: 'JIH-2026-000127' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
    expect(screen.getByText('Document JIH-OLD: the PDF is no longer available.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'JIH-OLD' })).not.toBeInTheDocument()
  })

  it('platform support sees no money and reads nothing; staff see the section', async () => {
    let reads = 0
    server.use(
      listed(() => {
        reads += 1
        return pageOf([])
      }),
    )
    const support = evaCard()
    const { unmount } = renderWithProviders(
      <PaymentsSection card={{ ...support, viewer: { ...support.viewer, support: true } }} />,
    )
    expect(screen.queryByRole('region', { name: 'Payments' })).not.toBeInTheDocument()
    expect(reads).toBe(0)
    unmount()

    renderWithProviders(<PaymentsSection card={evaCard()} />)
    expect(await screen.findByText('No payments here yet.')).toBeInTheDocument()
    await waitFor(() => {
      expect(reads).toBe(1)
    })
  })

  it('the old system’s documents follow the payments, marked, with the PDF where one came and the number where none', async () => {
    const downloads: string[] = []
    server.use(
      listed((pageNumber) => (pageNumber === 0 ? pageOf([payment()], 2) : pageOf([payment({ id: 'c3-2' })], 2, 1))),
      ...importedDocumentsHandlers([
        importedDocument(),
        importedDocument({
          id: 'e0000000-0000-4000-8000-0000000000a2',
          number: 'U201000004',
          kind: 'receipt',
          ready: false,
        }),
      ]),
      http.get(`${API}/reception/billing-documents/:id/pdf`, ({ params }) => {
        downloads.push(String(params.id))
        return new HttpResponse(new Blob(['%PDF']), { headers: { 'Content-Type': 'application/pdf' } })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<PaymentsSection card={evaCard()} />)

    await screen.findByRole('button', { name: 'JIH-2026-000127' })
    expect(screen.queryByText('Invoice')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load more' }))

    const label = await screen.findByText('Invoice')
    const item = label.parentElement?.parentElement
    if (!item) throw new Error('No row for the invoice')
    const invoice = within(item)
    expect(invoice.getByText(/· from the previous system$/)).toBeInTheDocument()
    expect(invoice.getByText(/CZK\s1,250/)).toBeInTheDocument()
    expect(screen.getByText('Payment receipt')).toBeInTheDocument()
    expect(screen.getByText('U201000004 · no PDF')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'U201000004' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'F20290003' }))
    await waitFor(() => {
      expect(downloads).toEqual(['e0000000-0000-4000-8000-0000000000a1'])
    })
  })

  it('only the old system’s documents: no "no payments" line', async () => {
    server.use(
      listed(() => pageOf([])),
      ...importedDocumentsHandlers([importedDocument()]),
    )
    renderWithProviders(<PaymentsSection card={evaCard()} />)

    expect(await screen.findByRole('button', { name: 'F20290003' })).toBeInTheDocument()
    expect(screen.queryByText('No payments here yet.')).not.toBeInTheDocument()
  })

  it('a download that fails says to try again', async () => {
    server.use(
      listed(() => pageOf([payment()])),
      http.get(`${API}/reception/billing-documents/:id/pdf`, () =>
        HttpResponse.json({ statusCode: 503, code: 'DOCUMENT_RENDER_FAILED', message: 'x' }, { status: 503 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<PaymentsSection card={evaCard()} />)

    await user.click(await screen.findByRole('button', { name: 'JIH-2026-000127' }))

    expect(await screen.findByText(/try again/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'JIH-2026-000127' })).toBeEnabled()
  })
})
