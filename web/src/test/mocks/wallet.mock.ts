import { http, HttpResponse } from 'msw'

import { isAuthorized, unauthorized } from './respond'

import type { CreditEntryDto, MyBookingSummaryDto, WalletDto } from 'src/api/model'

const API = 'http://localhost/api'

export const walletOf = (change: Partial<WalletDto> = {}): WalletDto => ({
  balanceMinor: 124000,
  availableMinor: 124000,
  currency: 'CZK',
  expiresOn: null,
  expiryMonths: null,
  payoutAllowed: false,
  depositMinor: null,
  debtMinor: 0,
  topUp: {
    presetsMinor: [50000, 100000, 200000, 500000],
    custom: { minMinor: 10000, maxMinor: 2000000 },
    online: true,
  },
  ...change,
})

export const entryOf = (change: Partial<CreditEntryDto> = {}): CreditEntryDto => ({
  id: crypto.randomUUID(),
  at: '2026-10-30T10:00:00.000Z',
  amountMinor: 200000,
  kind: 'top_up',
  method: 'google_pay',
  booking: null,
  product: null,
  document: null,
  ...change,
})

export const debtBooking = (change: Partial<MyBookingSummaryDto> = {}): MyBookingSummaryDto => ({
  id: 'b00c0000-0000-4000-8000-000000010013',
  activity: { id: 'ca7a0000-0000-4000-8000-000000010001', name: 'Squash' },
  date: '2026-10-26',
  startMinute: 600,
  endMinute: 630,
  startsAt: '2026-10-26T09:00:00.000Z',
  endsAt: '2026-10-26T09:30:00.000Z',
  minutes: 30,
  resource: {
    id: 'ca7a0000-0000-4000-8000-000000020005',
    name: 'Kurt 5',
    surface: 'wood',
    surfaceName: null,
    indoor: true,
  },
  status: 'cancelled',
  orderId: '5a1e0000-0000-4000-8000-000000010013',
  orderPayableMinor: 0,
  siblings: [],
  totalMinor: 37000,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 18500 },
  fee: { amountMinor: 18500, outstandingMinor: 18500, waivedMinor: 0 },
  owedMinor: change.fee === undefined ? 18500 : (change.fee?.outstandingMinor ?? 0),
  benefit: null,
  passUse: null,
  ...change,
})

/** GET /me/wallet: what the wallet page reads, or what the function answers now. */
export const fullWalletHandler = (wallet: WalletDto | (() => WalletDto | Response)) =>
  http.get(`${API}/me/wallet`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const answer = typeof wallet === 'function' ? wallet() : wallet
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  })

/** GET /me/wallet/entries: pages of the size the client asks for. */
export const walletEntriesHandler = (entries: CreditEntryDto[] | (() => CreditEntryDto[])) =>
  http.get(`${API}/me/wallet/entries`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const all = typeof entries === 'function' ? entries() : entries
    const { searchParams } = new URL(request.url)
    const pageNumber = Number(searchParams.get('pageNumber') ?? 0)
    const pageSize = Number(searchParams.get('pageSize'))
    return HttpResponse.json({
      data: all.slice(pageNumber * pageSize, (pageNumber + 1) * pageSize),
      pageSize,
      pageNumber,
      pageCount: Math.ceil(all.length / pageSize),
      total: all.length,
    })
  })

/** GET /me/bookings?scope=past: what a debt is made of. */
export const debtBookingsHandler = (bookings: MyBookingSummaryDto[]) =>
  http.get(`${API}/me/bookings`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json({ data: bookings, pageSize: 100, pageNumber: 0, pageCount: 1, total: bookings.length })
  })
