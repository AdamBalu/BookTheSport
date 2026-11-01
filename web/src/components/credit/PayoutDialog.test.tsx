import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { creditHandlers, creditOf } from 'src/test/mocks/credit.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { PayoutDialog } from './PayoutDialog'

import type { DeskPayoutReqDto, DeskTopUpReqDto, RestoreExpiredReqDto } from 'src/api/model'

const CUSTOMER = 'c0000000-0000-4000-8000-0000000000e1'

type Payout = NonNullable<NonNullable<Parameters<typeof creditHandlers>[0]>['payout']>

// The drawer's read feeds the dialog, as it does on the card; its cash sum is the server's, not the page's own sum.
const Wired = ({ onClose }: { onClose: () => void }) => {
  const credit = useCustomerCreditGet(CUSTOMER).data
  return credit ? (
    <PayoutDialog
      open
      customerId={CUSTOMER}
      customerName="Jana Nováková"
      availableMinor={credit.availableMinor}
      payoutCashMinor={credit.payoutCashMinor}
      onClose={onClose}
    />
  ) : null
}

const open = async (payout?: Payout, answers = [{ availableMinor: 124050, payoutCashMinor: 124100 }]) => {
  const seen = {
    topUps: [] as DeskTopUpReqDto[],
    payouts: [] as DeskPayoutReqDto[],
    restores: [] as RestoreExpiredReqDto[],
  }
  mockViewport('desktop')
  let reads = 0
  const credit = () => creditOf(answers[Math.min(reads++, answers.length - 1)])
  server.use(...creditHandlers({ seen, payout, credit }))
  const onClose = vi.fn()
  renderWithProviders(<Wired onClose={onClose} />)
  return {
    seen,
    onClose,
    user: userEvent.setup(),
    inside: within(await screen.findByRole('dialog', { name: 'Pay out credit' })),
  }
}

describe('PayoutDialog (G-KC6)', () => {
  it('offers no "0 Kč": under half a crown it opens on the terminal, and cash says why and has no button', async () => {
    const { inside, seen, user } = await open(undefined, [{ availableMinor: 49, payoutCashMinor: 0 }])

    const pay = await inside.findByRole('button', { name: /Pay out CZK\s0\.49/u })
    expect(pay).toBeEnabled()

    await user.click(inside.getByRole('radio', { name: /Cash/u }))
    expect(inside.getByText('In cash this comes to nothing. Pay it out on the terminal.')).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /Pay out/u })).not.toBeInTheDocument()
    expect(seen.payouts).toEqual([])
  })

  it('cash: the balance, then the rounded sum and its rounding from the server, with no field to type in', async () => {
    const { inside } = await open()

    expect(inside.getByText(/CZK\s1,240\.50/u)).toBeInTheDocument()
    expect(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })).toBeEnabled()
    expect(inside.getByText(/Rounded to whole crowns: \+CZK\s0\.50/u)).toBeInTheDocument()
    expect(inside.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('terminal: no rounding, the exact balance and its caption', async () => {
    const { inside, user } = await open()
    await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })

    await user.click(inside.getByRole('radio', { name: 'Terminal' }))

    expect(inside.getByRole('button', { name: /Pay out CZK\s1,240\.50/u })).toBeEnabled()
    expect(inside.queryByText(/Rounded/u)).not.toBeInTheDocument()
    expect(
      inside.getByText('Return the amount on the reception terminal. Here you only record it.'),
    ).toBeInTheDocument()
  })

  it('a double tap sends one request, with the figure shown and not the rounded sum', async () => {
    const { inside, user, seen, onClose } = await open()
    const button = await inside.findByRole('button', { name: /Pay out CZK\s1,241/u })

    await user.dblClick(button)

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
    expect(seen.payouts).toHaveLength(1)
    expect(seen.payouts[0]).toMatchObject({ expectedMinor: 124050, tender: 'cash' })
  })

  it('CREDIT_CHANGED: says so and shows the new figure, and nothing is sent again by itself', async () => {
    const { inside, user, seen } = await open(
      () => ({ status: 409, code: 'CREDIT_CHANGED', details: ['80000'] }),
      [
        { availableMinor: 124050, payoutCashMinor: 124100 },
        { availableMinor: 80000, payoutCashMinor: 80000 },
      ],
    )
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(await inside.findByText(/The credit balance has changed/u)).toBeInTheDocument()
    expect(await inside.findByRole('button', { name: /Pay out CZK\s800/u })).toBeEnabled()
    expect(seen.payouts).toHaveLength(1)
  })

  it('CREDIT_TEST_MONEY: says why, and only the way out stays', async () => {
    const { inside, user } = await open(() => ({ status: 409, code: 'CREDIT_TEST_MONEY' }))
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(
      await inside.findByText('The balance includes test money, so it cannot be paid out now.'),
    ).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Pay out/u })).not.toBeInTheDocument()
  })

  it('CREDIT_PAYOUT_OFF: says nothing was recorded, and only the way out stays', async () => {
    const { inside, user } = await open(() => ({ status: 409, code: 'CREDIT_PAYOUT_OFF' }))
    await user.click(await inside.findByRole('button', { name: /Pay out CZK\s1,241/u }))

    expect(await inside.findByText(/Nothing was recorded/iu)).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Pay out/u })).not.toBeInTheDocument()
  })
})
