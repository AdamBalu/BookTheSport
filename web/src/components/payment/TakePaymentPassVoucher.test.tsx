import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { panelBooking } from 'src/test/mocks/receptionPanel.mock'
import { failure, isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { bookingItem, deskDue, recordedPayment, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { TakePaymentDialog } from './TakePaymentDialog'

import type {
  ApplyPassReqDto,
  CodeCheckDto,
  DeskPaymentPreviewReqDto,
  PassOfferDto,
  RecordPaymentsDto,
} from 'src/api/model'

const BOOKING_ID = bookingItem.bookingId ?? ''
const API = 'http://localhost/api/reception'

const offer: PassOfferDto = {
  passId: 'ab000000-0000-4000-8000-000000000002',
  name: 'Squash 10×',
  validUntil: '2027-03-21',
  usesGranted: 10,
  remaining: 7,
  usesNeeded: 1,
  coveredMinor: 37000,
  remainderMinor: 0,
  courts: [{ bookingId: BOOKING_ID, uses: 1, coveredMinor: 37000 }],
}

const checked: CodeCheckDto = {
  kind: 'voucher',
  reason: null,
  last4: '3F7K',
  remainingMinor: 80000,
  validUntil: '2027-03-31',
}

type Scenario = {
  items?: () => (typeof bookingItem)[]
  offers?: () => PassOfferDto[]
  apply?: (body: ApplyPassReqDto) => { status: number; code: 'PASS_NOT_APPLICABLE' } | null
  check?: () => CodeCheckDto | { status: number; code: 'CODE_ATTEMPTS_BLOCKED' }
  record?: Parameters<typeof takePaymentHandlers>[0]['record']
}

const open = ({ items = () => [bookingItem], offers = () => [], apply, check = () => checked, record }: Scenario) => {
  const seen = {
    previews: [] as DeskPaymentPreviewReqDto[],
    records: [] as RecordPaymentsDto[],
    dueQueries: [] as string[],
    applied: [] as ApplyPassReqDto[],
    returned: 0,
    codes: [] as string[],
  }
  server.use(
    ...takePaymentHandlers({ seen, due: () => deskDue(items()), record }),
    http.get(`${API}/bookings/:id/pass-options`, ({ request }) =>
      isAuthorized(request) ? HttpResponse.json(offers()) : unauthorized(),
    ),
    http.post(`${API}/bookings/:id/pass`, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as ApplyPassReqDto
      seen.applied.push(body)
      const refused = apply?.(body)
      if (refused) return failure(refused.status, refused.code)
      return HttpResponse.json({ ...panelBooking(BOOKING_ID), passUse: { passName: 'Squash 10×', uses: 1 } })
    }),
    http.delete(`${API}/bookings/:id/pass`, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      seen.returned += 1
      return HttpResponse.json(panelBooking(BOOKING_ID))
    }),
    http.post(`${API}/codes/check`, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      seen.codes.push(((await request.json()) as { code: string }).code)
      const answer = check()
      return 'code' in answer ? failure(429, answer.code) : HttpResponse.json(answer)
    }),
  )
  renderWithProviders(<TakePaymentDialog query={{ bookingId: BOOKING_ID }} onClose={vi.fn()} />)
  return { seen, user: userEvent.setup() }
}

const dialog = async () => within(await screen.findByRole('dialog', { name: 'Take payment' }))

const pickVoucher = async (user: ReturnType<typeof userEvent.setup>) => {
  const inside = await dialog()
  await inside.findByText(/CZK\s370/u)
  await user.click(inside.getByRole('checkbox', { name: 'Voucher' }))
  return inside
}

const checkCode = async (
  user: ReturnType<typeof userEvent.setup>,
  inside: Awaited<ReturnType<typeof dialog>>,
  code = 'TEST-2026-DEV0-1000',
) => {
  await user.type(inside.getByLabelText('Voucher code'), code)
  await user.click(inside.getByRole('button', { name: 'Check' }))
}

describe('the pass tile (G-V10)', () => {
  it('offers the pass above the methods, a tap draws at once and the booking leaves what is due', async () => {
    let items = [bookingItem]
    let offers = [offer]
    const { seen, user } = open({
      items: () => items,
      offers: () => offers,
      apply: () => {
        items = []
        offers = []
        return null
      },
    })
    const inside = await dialog()
    const tile = await inside.findByRole('button', { name: /Squash 10× · Kurt 5/ })
    expect(tile).toHaveTextContent('7 of 10 uses left · takes 1')

    await user.click(tile)

    expect(await inside.findByText('Nothing to take.')).toBeInTheDocument()
    expect(seen.applied).toEqual([{ passId: offer.passId, expectedUses: 1 }])
    expect(inside.getByText('By pass')).toBeInTheDocument()
    expect(inside.getByText('Squash 10× · 1 use')).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Take/ })).not.toBeInTheDocument()
  })

  it('"Vrátit vstupy" in the dialog gives the uses back and the booking is due again', async () => {
    let items = [bookingItem]
    const { seen, user } = open({
      items: () => items,
      offers: () => [offer],
      apply: () => {
        items = []
        return null
      },
    })
    const inside = await dialog()
    await user.click(await inside.findByRole('button', { name: /Squash 10× · Kurt 5/ }))
    const back = await inside.findByRole('button', { name: 'Return uses' })
    items = [bookingItem]
    await user.click(back)

    await waitFor(() => {
      expect(seen.returned).toBe(1)
    })
    await inside.findByRole('checkbox', { name: 'Cash' })
    expect(inside.queryByText('By pass')).not.toBeInTheDocument()
  })

  it('PASS_NOT_APPLICABLE: the note, the tile leaves, nothing drawn', async () => {
    let offers = [offer]
    const { user } = open({
      offers: () => offers,
      apply: () => {
        offers = []
        return { status: 409, code: 'PASS_NOT_APPLICABLE' }
      },
    })
    const inside = await dialog()
    await user.click(await inside.findByRole('button', { name: /Squash 10× · Kurt 5/ }))

    expect(await inside.findByText("A pass can't be used on this booking.")).toBeInTheDocument()
    await waitFor(() => {
      expect(inside.queryByRole('button', { name: /Squash 10× · Kurt 5/ })).not.toBeInTheDocument()
    })
  })

  it('no offer: no tile, and a fee is never asked about', async () => {
    open({ offers: () => [] })
    const inside = await dialog()
    await inside.findByText(/CZK\s370/u)
    expect(inside.queryByText('Pass')).not.toBeInTheDocument()
  })
})

describe('the voucher tile (G-V10)', () => {
  it('stands alone with its code field, and nothing can be taken before it is checked', async () => {
    const { user } = open({})
    const inside = await pickVoucher(user)

    expect(inside.getByRole('checkbox', { name: 'Cash' })).not.toBeChecked()
    expect(inside.getByLabelText('Voucher code')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /^Take/ })).toBeDisabled()
  })

  it('a checked voucher pays up to what it holds, sends its code only with the recording', async () => {
    const { seen, user } = open({
      record: () => [
        recordedPayment({ tender: 'voucher', amountMinor: 37000, tenderedMinor: null, changeMinor: null }),
      ],
    })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)

    expect(await inside.findByText('Voucher ••••3F7K')).toBeInTheDocument()
    expect(inside.getByText(/CZK\s800 left · until/u)).toBeInTheDocument()
    expect(inside.getByLabelText('From the voucher')).toHaveValue('370')
    expect(inside.getByText(/CZK\s800 available/u)).toBeInTheDocument()
    await waitFor(() => {
      expect(seen.previews.at(-1)?.tenders).toEqual([{ tender: 'voucher', amountMinor: 37000 }])
    })

    const take = await inside.findByRole('button', { name: /Take CZK\s370/u })
    await waitFor(() => {
      expect(take).toBeEnabled()
    })
    await user.click(take)

    await waitFor(() => {
      expect(seen.records[0]?.tenders).toEqual([{ tender: 'voucher', amountMinor: 37000, code: 'TEST-2026-DEV0-1000' }])
    })
    expect(await inside.findByText('From the voucher')).toBeInTheDocument()
  })

  it('a voucher that holds less leaves the rest to the drawer', async () => {
    const { seen, user } = open({ check: () => ({ ...checked, remainingMinor: 20000 }) })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)

    await inside.findByText('Voucher ••••3F7K')
    expect(inside.getByLabelText('From the voucher')).toHaveValue('200')
    expect(inside.getByRole('checkbox', { name: 'Cash' })).toBeChecked()
    await waitFor(() => {
      expect(seen.previews.at(-1)?.tenders).toEqual([
        { tender: 'cash', amountMinor: 17000 },
        { tender: 'voucher', amountMinor: 20000 },
      ])
    })
  })

  it('a voucher with no stored last four applies under a plain line and pays with its code', async () => {
    const { seen, user } = open({
      check: () => ({ ...checked, last4: null }),
      record: () => [
        recordedPayment({ tender: 'voucher', amountMinor: 37000, tenderedMinor: null, changeMinor: null }),
      ],
    })
    const inside = await pickVoucher(user)
    await checkCode(user, inside, 'AB12CD3')

    expect(await inside.findByText(/CZK\s800 left · until/u)).toBeInTheDocument()
    expect(inside.getAllByText('Voucher')).toHaveLength(2)
    expect(inside.queryByText(/••••|null/u)).not.toBeInTheDocument()
    expect(inside.getByLabelText('From the voucher')).toHaveValue('370')

    const take = await inside.findByRole('button', { name: /Take CZK\s370/u })
    await waitFor(() => {
      expect(take).toBeEnabled()
    })
    await user.click(take)

    await waitFor(() => {
      expect(seen.records[0]?.tenders).toEqual([{ tender: 'voucher', amountMinor: 37000, code: 'AB12CD3' }])
    })
  })

  it('more than it holds is caught before sending', async () => {
    const { user } = open({ check: () => ({ ...checked, remainingMinor: 20000 }) })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)
    const field = await inside.findByLabelText('From the voucher')
    await user.clear(field)
    await user.type(field, '300')
    expect(await inside.findByText(/Only CZK\s200 is available on the voucher\./u)).toBeInTheDocument()
  })

  it.each([
    [{ ...checked, kind: null, reason: 'not_valid', last4: null, remainingMinor: null }, "We don't know this code."],
    [{ ...checked, reason: 'expired' }, 'This voucher has expired.'],
    [{ ...checked, reason: 'empty' }, 'There is nothing left on this voucher.'],
    [{ ...checked, reason: 'not_ready' }, "This voucher isn't ready yet. Please try again in a moment."],
    [{ ...checked, kind: 'discount', reason: null }, "A discount code can't be used at the desk."],
  ] as const)('refuses by reason: %s', async (answer, message) => {
    const { user } = open({ check: () => answer })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)
    expect(await inside.findByText(message)).toBeInTheDocument()
    expect(inside.queryByLabelText('From the voucher')).not.toBeInTheDocument()
  })

  it('a code longer than any is a wrong code, asked of nobody (breaker C3)', async () => {
    const { user, seen } = open({})
    const inside = await pickVoucher(user)
    await checkCode(user, inside, 'X'.repeat(65))
    expect(await inside.findByText("We don't know this code.")).toBeInTheDocument()
    expect(seen.codes).toEqual([])
  })

  it('blocked after too many tries', async () => {
    const { user } = open({ check: () => ({ status: 429, code: 'CODE_ATTEMPTS_BLOCKED' }) })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)
    expect(await inside.findByText('Too many attempts. Please try again in a moment.')).toBeInTheDocument()
  })

  it('the recording answers less than the check did: the cap and why', async () => {
    const { user } = open({
      record: () => ({ status: 400, code: 'PAYMENT_AMOUNT_MISMATCH', details: ['15000'] }),
    })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)
    await inside.findByText('Voucher ••••3F7K')
    const take = await inside.findByRole('button', { name: /Take CZK\s370/u })
    await waitFor(() => {
      expect(take).toBeEnabled()
    })
    await user.click(take)

    expect(await inside.findByText(/CZK\s150 available\. Part of it is reserved/u)).toBeInTheDocument()
  })

  it('a voucher spent meanwhile: the field comes back with why', async () => {
    const { user } = open({ record: () => ({ status: 409, code: 'VOUCHER_EMPTY' }) })
    const inside = await pickVoucher(user)
    await checkCode(user, inside)
    await inside.findByText('Voucher ••••3F7K')
    const take = await inside.findByRole('button', { name: /Take CZK\s370/u })
    await waitFor(() => {
      expect(take).toBeEnabled()
    })
    await user.click(take)

    expect(await inside.findByText('There is nothing left on this voucher.')).toBeInTheDocument()
    expect(inside.getByLabelText('Voucher code')).toHaveValue('')
  })

  it('an anonymised person: no credit tile, a voucher still works', async () => {
    server.use(
      ...takePaymentHandlers({
        due: () => ({ ...deskDue([bookingItem], { anonymised: true }), creditAvailableMinor: null }),
      }),
    )
    renderWithProviders(<TakePaymentDialog query={{ bookingId: BOOKING_ID }} onClose={vi.fn()} />)
    const inside = await dialog()
    await inside.findByText(/CZK\s370/u)
    expect(inside.queryByRole('checkbox', { name: /^Credit/ })).not.toBeInTheDocument()
    expect(inside.getByRole('checkbox', { name: 'Voucher' })).toBeInTheDocument()
  })
})
