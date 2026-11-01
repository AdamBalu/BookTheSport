import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { creditHandlers } from 'src/test/mocks/credit.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { PayoutDialog } from './PayoutDialog'

import type { DeskPaymentPreviewReqDto, DeskPayoutReqDto, DeskTopUpReqDto, RestoreExpiredReqDto } from 'src/api/model'

const CUSTOMER = 'c0000000-0000-4000-8000-0000000000e1'

type Payout = NonNullable<NonNullable<Parameters<typeof creditHandlers>[0]>['payout']>

// The server's rounding, deliberately not the page's: a figure the page could not work out itself.
const roundingPreview = (roundedMinor: number) =>
  http.post('http://localhost/api/reception/payments/preview', async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const { tenders } = (await request.json()) as DeskPaymentPreviewReqDto
    const dueMinor = tenders[0]?.amountMinor ?? 0
    return HttpResponse.json({
      totalMinor: dueMinor,
      tenders: [
        {
          tender: 'cash',
          dueMinor,
          amountMinor: roundedMinor,
          roundingMinor: roundedMinor - dueMinor,
          changeMinor: null,
        },
      ],
    })
  })

const open = (payout?: Payout, availableMinor = 124050) => {
  const seen = {
    topUps: [] as DeskTopUpReqDto[],
    payouts: [] as DeskPayoutReqDto[],
    restores: [] as RestoreExpiredReqDto[],
  }
  mockViewport('desktop')
  server.use(...creditHandlers({ seen, payout }), roundingPreview(124100))
  const onClose = vi.fn()
  renderWithProviders(
    <PayoutDialog
      open
      customerId={CUSTOMER}
      customerName="Jana Nováková"
      availableMinor={availableMinor}
      onClose={onClose}
    />,
  )
  return {
    seen,
    onClose,
    user: userEvent.setup(),
    inside: within(screen.getByRole('dialog', { name: 'Pay out credit' })),
  }
}

describe('PayoutDialog (G-KC6)', () => {
  it('cash: the balance, then the rounded sum and its rounding from the server, with no field to type in', async () => {
    const { inside } = open()

    expect(inside.getByText(/CZK\s1,240\.50/u)).toBeInTheDocument()
    expect(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })).toBeEnabled()
    expect(inside.getByText(/Rounded to whole crowns: \+CZK\s0\.50/u)).toBeInTheDocument()
    expect(inside.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('terminal: no rounding, the exact balance and its caption', async () => {
    const { inside, user } = open()
    await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })

    await user.click(inside.getByRole('radio', { name: 'Terminal' }))

    expect(inside.getByRole('button', { name: /Pay out CZK\s1,240\.50/u })).toBeEnabled()
    expect(inside.queryByText(/Rounded/u)).not.toBeInTheDocument()
    expect(
      inside.getByText('Return the amount on the reception terminal. Here you only record it.'),
    ).toBeInTheDocument()
  })

  it('a double tap sends one request, with the figure shown and not the rounded sum', async () => {
    const { inside, user, seen, onClose } = open()
    const button = await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })

    await user.dblClick(button)

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
    expect(seen.payouts).toHaveLength(1)
    expect(seen.payouts[0]).toMatchObject({ expectedMinor: 124050, tender: 'cash' })
  })

  it('CREDIT_CHANGED: says so and shows the new figure, and nothing is sent again by itself', async () => {
    const { inside, user, seen } = open(() => ({ status: 409, code: 'CREDIT_CHANGED', details: ['80000'] }))
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(await inside.findByText(/The credit has changed/u)).toBeInTheDocument()
    expect(inside.getByText(/CZK\s800/u)).toBeInTheDocument()
    expect(seen.payouts).toHaveLength(1)
  })

  it('CREDIT_TEST_MONEY: says why, and only the way out stays', async () => {
    const { inside, user } = open(() => ({ status: 409, code: 'CREDIT_TEST_MONEY' }))
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(
      await inside.findByText('The balance includes test money, so it cannot be paid out now.'),
    ).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Pay out/u })).not.toBeInTheDocument()
  })

  it('CREDIT_PAYOUT_OFF: says nothing was recorded, and only the way out stays', async () => {
    const { inside, user } = open(() => ({ status: 409, code: 'CREDIT_PAYOUT_OFF' }))
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(await inside.findByText(/Nothing was recorded/iu)).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Pay out/u })).not.toBeInTheDocument()
  })
})
