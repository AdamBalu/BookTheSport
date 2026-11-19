import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  dailyDay,
  dailyHandlers,
  dailyRows,
  deskPayment,
  deskPaymentHandlers,
  deskReceipt,
  openItem,
} from 'src/test/mocks/dailyPayments.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { deskDue, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { DailyPaymentsView } from './DailyPaymentsView'

import type { DailyPaymentsDto, WriteOffDto } from 'src/api/model'

const ROUTE = '/reception/payments?date=2026-11-12'
const OPEN_ROUTE = `${ROUTE}&tab=open`

const receptionWithout = () => {
  const me = staffMe('reception')
  return { ...me, staff: me.staff && { ...me.staff, canRefund: false } }
}

const open = (
  { route = ROUTE, me = () => staffMe('reception') }: { route?: string; me?: () => ReturnType<typeof staffMe> } = {},
  ...handlers: Parameters<typeof server.use>
) => {
  mockViewport('desktop')
  server.use(meHandler(me), ...handlers)
  renderWithProviders(<DailyPaymentsView />, { route })
  return userEvent.setup()
}

describe('DailyPaymentsView (G-P5)', () => {
  it('the day title opens the date picker, and a picked day is the one read; the arrows still move by one', async () => {
    const seen = { daily: [] as string[] }
    const user = open({}, ...dailyHandlers({ seen }))
    await screen.findByRole('table', { name: 'Payments of the day' })

    await user.click(screen.getByRole('button', { name: /^Pick a day/ }))
    await user.click(await screen.findByRole('gridcell', { name: '3 November' }))
    await waitFor(() => {
      expect(seen.daily.at(-1)).toContain('date=2026-11-03')
    })
    await waitFor(() => {
      expect(screen.queryByRole('gridcell', { name: '3 November' })).not.toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    await waitFor(() => {
      expect(seen.daily.at(-1)).toContain('date=2026-11-02')
    })
  })

  it('shows the rows and plain lists, a refund row negative, a test row marked, with no tile', async () => {
    open({}, ...dailyHandlers())
    const table = within(await screen.findByRole('table', { name: 'Payments of the day' }))

    expect(table.getByText('Booking Kurt 5 + debt')).toBeInTheDocument()
    expect(table.getByText('CZK 555')).toBeInTheDocument()
    expect(table.getByText('Refund · Booking Kurt 3')).toBeInTheDocument()
    expect(table.getByText('\u2212CZK 120')).toBeInTheDocument()
    expect(table.getByText('Test')).toBeInTheDocument()
    expect(table.getByText('Anonymised profile')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: 'By payment method' })).toBeInTheDocument()
    expect(screen.getByText('3 payments · 1 refund')).toBeInTheDocument()
    expect(screen.getByText('0 payments · 1 test payment not counted')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'By staff' })).toBeInTheDocument()
    expect(screen.getByText('Taken').nextSibling).toHaveTextContent('CZK 1,200')
    expect(screen.getByText('Returned').nextSibling).toHaveTextContent('CZK 120')
    expect(screen.getByText('Total').nextSibling).toHaveTextContent('CZK 1,080')
  })

  it('on a phone a row is a list item, the test row saying so', async () => {
    server.use(
      meHandler(() => staffMe('reception')),
      ...dailyHandlers(),
    )
    mockViewport('phone')
    renderWithProviders(<DailyPaymentsView />, { route: ROUTE })

    expect(await screen.findByText('Online · test')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Filip Novotný/u })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows no voucher row, and no credit row on a day with no draw', async () => {
    open({}, ...dailyHandlers())
    await screen.findByRole('heading', { name: 'By payment method' })
    expect(screen.queryByText('Voucher')).not.toBeInTheDocument()
    expect(screen.queryByText('From credit')).not.toBeInTheDocument()
  })

  const withDraw = (byStaff?: DailyPaymentsDto['byStaff']): DailyPaymentsDto => {
    const day = dailyDay()
    return {
      ...day,
      byStaff: byStaff ?? day.byStaff,
      rows: {
        ...day.rows,
        data: [
          ...day.rows.data,
          {
            ...dailyRows.payment,
            id: 'e0000000-0000-4000-8000-0000000000c1',
            method: 'credit',
            staffName: null,
            amountMinor: 37000,
            customer: { ...dailyRows.payment.customer, name: 'Tereza Malá' },
          },
        ],
      },
      byMethod: [...day.byMethod, { method: 'credit', count: 1, refundCount: 0, testCount: 0, sumMinor: 37000 }],
    }
  }

  it('"From credit" is a list row with no tile, not income, and the drawer does not count it', async () => {
    open({}, ...dailyHandlers({ day: () => withDraw() }))
    expect(await screen.findByText('From credit')).toBeInTheDocument()

    expect(screen.getByText('1 payment · not income')).toBeInTheDocument()
    expect(
      within(screen.getByText('From credit').closest('div') as HTMLElement).getByText(/^CZK.370$/u),
    ).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Tereza Malá/u })).toHaveTextContent('Credit')
    expect(screen.getByText('Total').nextSibling).toHaveTextContent('CZK 1,080')
  })

  it('on a phone a draw with nobody behind it reads "Credit" alone', async () => {
    server.use(
      meHandler(() => staffMe('reception')),
      ...dailyHandlers({ day: () => withDraw() }),
    )
    mockViewport('phone')
    renderWithProviders(<DailyPaymentsView />, { route: ROUTE })

    expect(await screen.findByText('Credit')).toBeInTheDocument()
  })

  it('a staff filter with only draws has rows and no "By staff" list', async () => {
    open({}, ...dailyHandlers({ day: () => withDraw([]) }))

    expect(await screen.findByText('From credit')).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Tereza Malá/u })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'By staff' })).not.toBeInTheDocument()
  })

  it('an empty day is one line, with the export off and no lists', async () => {
    open({}, ...dailyHandlers({ day: () => dailyDay([]) }))
    const line = await screen.findByText('No payments on this day.')
    expect(line.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(screen.queryByRole('heading', { name: 'By payment method' })).not.toBeInTheDocument()
  })

  it('the staff filter is a dropdown and asks the server', async () => {
    const seen = { daily: [] as string[] }
    const user = open({}, ...dailyHandlers({ seen }))
    await screen.findByRole('table', { name: 'Payments of the day' })

    await user.click(screen.getByRole('button', { name: /Staff/u }))
    await user.click(await screen.findByRole('option', { name: 'Lenka D.' }))

    await waitFor(() => {
      expect(seen.daily.at(-1)).toContain('staffMemberId=d0000000-0000-4000-8000-000000000002')
    })
    expect(seen.daily.at(-1)).toContain('date=2026-11-12')
  })

  it('a row opens the drawer with its documents; "Refund" only with the permission', async () => {
    const user = open({}, ...dailyHandlers(), ...deskPaymentHandlers())
    await user.click(await screen.findByRole('button', { name: 'Filip Novotný' }))
    const drawer = within(await screen.findByRole('dialog', { name: 'Payment · Filip Novotný' }))

    expect(await drawer.findByRole('button', { name: 'JIH-2026-000128' })).toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Issue an invoice' })).toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Refund' })).toBeInTheDocument()
  })

  it('without the permission the drawer has no "Refund"', async () => {
    const user = open({ me: receptionWithout }, ...dailyHandlers(), ...deskPaymentHandlers())
    await user.click(await screen.findByRole('button', { name: 'Filip Novotný' }))
    const drawer = within(await screen.findByRole('dialog', { name: 'Payment · Filip Novotný' }))

    expect(await drawer.findByRole('button', { name: 'Issue an invoice' })).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Refund' })).not.toBeInTheDocument()
  })

  it('a payment with an invoice, or nothing left to return, does not offer them again', async () => {
    const payment = () =>
      deskPayment({
        refundableMinor: 0,
        documents: [deskReceipt, { ...deskReceipt, id: 'f1', number: 'F2026-0033', kind: 'invoice' }],
      })
    const user = open({}, ...dailyHandlers(), ...deskPaymentHandlers({ payment }))
    await user.click(await screen.findByRole('button', { name: 'Filip Novotný' }))
    const drawer = within(await screen.findByRole('dialog', { name: 'Payment · Filip Novotný' }))

    expect(await drawer.findByRole('button', { name: 'F2026-0033' })).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Refund' })).not.toBeInTheDocument()
  })

  it('a payment that went back offers no invoice', async () => {
    const payment = () => deskPayment({ refundableMinor: 0, invoiceAllowed: false })
    const user = open({}, ...dailyHandlers(), ...deskPaymentHandlers({ payment }))
    await user.click(await screen.findByRole('button', { name: 'Filip Novotný' }))
    const drawer = within(await screen.findByRole('dialog', { name: 'Payment · Filip Novotný' }))

    expect(await drawer.findByText('Petra K.', { exact: false })).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Issue an invoice' })).not.toBeInTheDocument()
  })

  it('a refund row with no payment opens nothing', async () => {
    open({}, ...dailyHandlers({ day: () => dailyDay([{ ...dailyRows.refund, paymentId: null }]) }))
    expect(await screen.findByText('Ondřej Beneš')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ondřej Beneš' })).not.toBeInTheDocument()
  })
})

describe('Nezaplaceno (G-P5)', () => {
  it('lists an anonymised row, and reception may take the payment but not write off', async () => {
    open({ route: OPEN_ROUTE }, ...dailyHandlers())
    const table = within(await screen.findByRole('table', { name: 'Unpaid' }))

    expect(table.getByText('Anonymised profile')).toBeInTheDocument()
    expect(table.getByText('Fee · Kurt 1')).toBeInTheDocument()
    expect(table.getByText('CZK 205')).toBeInTheDocument()
    expect(table.getByRole('button', { name: 'Take' })).toBeInTheDocument()
    expect(table.queryByRole('button', { name: 'Write off' })).not.toBeInTheDocument()
  })

  it('"Take" opens the payment dialog by the order', async () => {
    const seen = { previews: [], records: [], dueQueries: [] as string[] }
    const user = open(
      { route: OPEN_ROUTE },
      ...dailyHandlers(),
      ...takePaymentHandlers({ due: () => deskDue([openItem()], { anonymised: true }), seen }),
    )
    await user.click(await screen.findByRole('button', { name: 'Take' }))

    expect(await screen.findByRole('dialog', { name: 'Take payment' })).toBeInTheDocument()
    await waitFor(() => {
      expect(seen.dueQueries).toContain(`?orderId=${openItem().orderId}`)
    })
  })

  it('nothing past due is one line', async () => {
    open({ route: OPEN_ROUTE }, ...dailyHandlers({ open: () => [] }))
    expect(await screen.findByText('Nothing is left to pay.')).toBeInTheDocument()
  })

  it('the centre admin writes off with a reason code alone, also "another reason"', async () => {
    const seen = { writeOffs: [] as WriteOffDto[] }
    const user = open({ route: OPEN_ROUTE, me: () => staffMe('centre_admin') }, ...dailyHandlers({ seen }))
    await user.click(await screen.findByRole('button', { name: 'Write off' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Write off a debt' }))

    expect(dialog.queryByLabelText('Note')).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: /Reason/u }))
    await user.click(await screen.findByRole('option', { name: 'Another reason' }))
    expect(dialog.queryByLabelText('Note')).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: /Write off CZK\s205/u }))

    await waitFor(() => {
      expect(seen.writeOffs).toEqual([{ reason: 'other' }])
    })
  })
})
