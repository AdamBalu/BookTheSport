import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  bookingItem,
  debtItem,
  deskDue,
  previewOf,
  recordedPayment,
  takePaymentHandlers,
} from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { TakePaymentDialog } from './TakePaymentDialog'

import type { DeskPaymentPreviewReqDto, RecordPaymentsDto } from 'src/api/model'

const BOOKING = { bookingId: bookingItem.bookingId ?? '' }

const open = (scenario: Parameters<typeof takePaymentHandlers>[0], onPaid?: () => void) => {
  const seen = {
    previews: [] as DeskPaymentPreviewReqDto[],
    records: [] as RecordPaymentsDto[],
    dueQueries: [] as string[],
  }
  server.use(...takePaymentHandlers({ seen, ...scenario }))
  const onClose = vi.fn()
  renderWithProviders(<TakePaymentDialog query={BOOKING} onClose={onClose} onPaid={onPaid} />)
  return { seen, onClose, user: userEvent.setup() }
}

const dialog = async () => within(await screen.findByRole('dialog', { name: 'Take payment' }))
const submit = (inside: Awaited<ReturnType<typeof dialog>>, name: RegExp) =>
  waitFor(() => {
    const button = inside.getByRole('button', { name })
    expect(button).toBeEnabled()
    return button
  })

describe('TakePaymentDialog (G-P3)', () => {
  it('preselects everything outstanding and sums it on the button', async () => {
    const { seen } = open({ due: () => deskDue([bookingItem, debtItem]) })
    const inside = await dialog()

    expect(await inside.findByText('Filip Novotný')).toBeInTheDocument()
    expect(await inside.findByText('CZK 370')).toBeInTheDocument()
    expect(inside.getByText('CZK 185')).toBeInTheDocument()
    expect(inside.getByText('Booking · Squash')).toBeInTheDocument()
    expect(inside.getByText('Debt · fee')).toBeInTheDocument()
    const ticks = inside.getAllByRole('checkbox')
    expect(ticks[0]).toBeChecked()
    expect(ticks[1]).toBeChecked()
    expect(inside.getByRole('checkbox', { name: 'Cash' })).toBeChecked()
    expect(inside.getByRole('checkbox', { name: 'Terminal' })).not.toBeChecked()
    await submit(inside, /Take CZK\s555/)
    expect(inside.getByLabelText('Amount')).toHaveValue('555')
    expect(seen.dueQueries[0]).toBe(`?bookingId=${BOOKING.bookingId}`)
  })

  it('unticking an item takes it out of the sum', async () => {
    const { user, seen } = open({ due: () => deskDue([bookingItem, debtItem]) })
    const inside = await dialog()
    await submit(inside, /Take CZK\s555/)

    await user.click(within(inside.getByText('Debt · fee').closest('label') as HTMLElement).getByRole('checkbox'))

    await submit(inside, /Take CZK\s370/)
    expect(seen.previews.at(-1)?.items).toEqual([
      { duePartId: bookingItem.duePartId, bookingId: bookingItem.bookingId, amountMinor: 37000 },
    ])
  })

  it('shows the change and the rounding the preview answers, never its own', async () => {
    const { user } = open({
      due: () => deskDue([{ ...debtItem, outstandingMinor: 4625 }]),
      preview: (body) => previewOf(body, { change: 777, rounding: -25 }),
    })
    const inside = await dialog()
    await submit(inside, /Take CZK\s46/)
    expect(inside.getByLabelText('Amount')).toHaveValue('46')

    await user.type(inside.getByLabelText('Cash received'), '50')

    expect(await inside.findByText('CZK 7.77')).toBeInTheDocument()
    expect(inside.getByText('Rounded to whole crowns: −CZK 0.25')).toBeInTheDocument()
  })

  it('sends what was typed and keeps the amount field digits only (numberInput.ts)', async () => {
    const { user, seen } = open({ due: () => deskDue([bookingItem]) })
    const inside = await dialog()
    await submit(inside, /Take CZK\s370/)

    const tendered = inside.getByLabelText('Cash received')
    await user.type(tendered, '4a0b0')
    expect(tendered).toHaveValue('400')
    await waitFor(() => {
      expect(seen.previews.at(-1)?.tenders).toEqual([{ tender: 'cash', amountMinor: 37000, tenderedMinor: 40000 }])
    })
  })

  it('splits between cash and terminal: the other field takes the rest', async () => {
    const { user, seen } = open({ due: () => deskDue([bookingItem, debtItem]) })
    const inside = await dialog()
    await submit(inside, /Take CZK\s555/)

    await user.click(inside.getByRole('checkbox', { name: 'Terminal' }))
    expect(
      inside.getByText('Charge the amount on the reception terminal. Here you only record it.'),
    ).toBeInTheDocument()
    const cash = inside.getByRole('textbox', { name: 'Cash' })
    await user.clear(cash)
    await user.type(cash, '300')

    expect(inside.getByRole('textbox', { name: 'Terminal' })).toHaveValue('255')
    await submit(inside, /Take CZK\s555/)
    expect(seen.previews.at(-1)?.tenders).toEqual([
      { tender: 'cash', amountMinor: 30000 },
      { tender: 'card_terminal', amountMinor: 25500 },
    ])
  })

  it('a partial amount leaves the rest outstanding, and pays the items from the top', async () => {
    const { user, seen } = open({
      due: () => deskDue([bookingItem, debtItem]),
      record: () => [recordedPayment({ amountMinor: 40000, tenderedMinor: null, changeMinor: null })],
    })
    const inside = await dialog()
    await submit(inside, /Take CZK\s555/)

    const amount = inside.getByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '400')

    expect(inside.getByText('Stays to pay')).toBeInTheDocument()
    expect(inside.getByText('CZK 155')).toBeInTheDocument()
    await user.click(await submit(inside, /Take CZK\s400/))
    await waitFor(() => {
      expect(seen.records).toHaveLength(1)
    })
    expect(seen.records[0]?.items).toEqual([
      { duePartId: bookingItem.duePartId, bookingId: bookingItem.bookingId, amountMinor: 37000 },
      { duePartId: debtItem.duePartId, bookingId: debtItem.bookingId, amountMinor: 3000 },
    ])
  })

  it('refuses more than is due before asking the api', async () => {
    const { user } = open({ due: () => deskDue([bookingItem]) })
    const inside = await dialog()
    await submit(inside, /Take CZK\s370/)

    const amount = inside.getByLabelText('Amount')
    await user.clear(amount)
    await user.type(amount, '500')

    expect(inside.getByText('That is more than there is to pay.')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /^Take/ })).toBeDisabled()
  })

  it('refuses less cash than the amount, as the preview reads it', async () => {
    const { user } = open({ due: () => deskDue([bookingItem]) })
    const inside = await dialog()
    await submit(inside, /Take CZK\s370/)

    await user.type(inside.getByLabelText('Cash received'), '100')

    expect(await inside.findByText('The cash received is less than the amount.')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /^Take/ })).toBeDisabled()
  })

  it('a double tap sends one request, and the clientRequestId stays for one open', async () => {
    const paid = vi.fn()
    const { user, seen, onClose } = open({ due: () => deskDue([bookingItem]) }, paid)
    const inside = await dialog()
    const take = await submit(inside, /Take CZK\s370/)

    await user.dblClick(take)

    expect(await inside.findByRole('button', { name: /JIH-2026-000123/ })).toBeInTheDocument()
    expect(seen.records).toHaveLength(1)
    expect(seen.records[0]?.clientRequestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(paid).not.toHaveBeenCalled()

    const [closeIcon] = inside.getAllByRole('button', { name: 'Close' })
    if (!closeIcon) throw new Error('The close button')
    await user.click(closeIcon)
    expect(paid).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps the clientRequestId across a retry after a failure', async () => {
    let answers = 0
    const { user, seen } = open({
      due: () => deskDue([bookingItem]),
      record: () => {
        answers += 1
        return answers === 1 ? { status: 400, code: 'VALIDATION_FAILED' } : [recordedPayment()]
      },
    })
    const inside = await dialog()
    await user.click(await submit(inside, /Take CZK\s370/))
    await waitFor(() => {
      expect(seen.records).toHaveLength(1)
    })
    await user.click(await submit(inside, /Take CZK\s370/))

    expect(await inside.findByRole('button', { name: /JIH-2026-000123/ })).toBeInTheDocument()
    expect(seen.records[1]?.clientRequestId).toBe(seen.records[0]?.clientRequestId)
  })

  it('saved: what was taken as answered, and the receipt as a link', async () => {
    const { user } = open({ due: () => deskDue([bookingItem, debtItem]) })
    const inside = await dialog()
    await user.click(await submit(inside, /Take CZK\s555/))

    expect(await inside.findByText('Cash received')).toBeInTheDocument()
    expect(inside.getByText('CZK 600')).toBeInTheDocument()
    expect(inside.getByText('CZK 555')).toBeInTheDocument()
    expect(inside.getByText('CZK 45')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /JIH-2026-000123/ })).toBeInTheDocument()
  })

  it('saved before the PDF is rendered: one line, which the link replaces when it is ready', async () => {
    const payment = recordedPayment()
    const notReady = recordedPayment({ receipt: { ...payment.receipt, ready: false } })
    server.use(
      http.get(`http://localhost/api/reception/payments/${payment.id}`, () =>
        HttpResponse.json({ documents: [payment.receipt] }),
      ),
    )
    const { user } = open({ due: () => deskDue([bookingItem]), record: () => [notReady] })
    const inside = await dialog()
    await user.click(await submit(inside, /Take CZK\s370/))

    expect(await inside.findByRole('button', { name: /JIH-2026-000123/ })).toBeInTheDocument()
    expect(inside.queryByText('The document is being prepared.')).not.toBeInTheDocument()
  })

  it('NOTHING_DUE: says nothing was recorded, the list reloads and only the way out stays', async () => {
    let paidMeanwhile = false
    const { user, seen } = open({
      due: () => deskDue(paidMeanwhile ? [] : [bookingItem]),
      record: () => {
        paidMeanwhile = true
        return { status: 409, code: 'NOTHING_DUE' }
      },
    })
    const inside = await dialog()
    await user.click(await submit(inside, /Take CZK\s370/))

    expect(await inside.findByText('These items are already paid. Nothing was recorded.')).toBeInTheDocument()
    expect(await inside.findByText('Nothing to take.')).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Take/ })).not.toBeInTheDocument()
    expect(seen.dueQueries.length).toBeGreaterThan(1)
  })

  it('COMPANY_INCOMPLETE: says why and records nothing', async () => {
    const { user } = open({
      due: () => deskDue([bookingItem]),
      record: () => ({ status: 409, code: 'COMPANY_INCOMPLETE' }),
    })
    const inside = await dialog()
    await user.click(await submit(inside, /Take CZK\s370/))

    expect(await inside.findByText(/the centre admin has to complete the company details/)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /^Take/ })).toBeDisabled()
  })

  it('an anonymised person: the fixed label, and the debt can still be paid', async () => {
    const { user, seen } = open({
      due: () => deskDue([debtItem], { name: 'ignored', anonymised: true }),
    })
    const inside = await dialog()

    expect(await inside.findByText('Anonymised profile')).toBeInTheDocument()
    expect(inside.queryByText('ignored')).not.toBeInTheDocument()
    await user.click(await submit(inside, /Take CZK\s185/))
    await waitFor(() => {
      expect(seen.records).toHaveLength(1)
    })
  })

  it('offers only the tiles of its list: no credit, voucher or pass', async () => {
    open({ due: () => ({ ...deskDue([bookingItem]), creditAvailableMinor: 50000 }) })
    const inside = await dialog()
    await inside.findByText('CZK 370')

    expect(inside.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toHaveLength(3)
    expect(inside.queryByText(/credit|voucher|pass/i)).not.toBeInTheDocument()
  })
})
