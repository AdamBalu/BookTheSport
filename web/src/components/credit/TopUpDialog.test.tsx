import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { creditHandlers, creditOf } from 'src/test/mocks/credit.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { TopUpDialog } from './TopUpDialog'

import type { CustomerCreditDto, DeskPayoutReqDto, DeskTopUpReqDto, RestoreExpiredReqDto } from 'src/api/model'

const CUSTOMER = 'c0000000-0000-4000-8000-0000000000e1'

const Harness = ({ credit, onClose }: { credit: CustomerCreditDto; onClose: () => void }) => {
  const [isOpen, setOpen] = useState(true)
  return (
    <>
      <button
        type="button"
        data-testid="reopen"
        onClick={() => {
          setOpen(!isOpen)
        }}
      />
      <TopUpDialog open={isOpen} customerId={CUSTOMER} customerName="Jana Nováková" credit={credit} onClose={onClose} />
    </>
  )
}

const open = (
  credit: CustomerCreditDto = creditOf(),
  topUp?: NonNullable<Parameters<typeof creditHandlers>[0]>['topUp'],
) => {
  const seen = {
    topUps: [] as DeskTopUpReqDto[],
    payouts: [] as DeskPayoutReqDto[],
    restores: [] as RestoreExpiredReqDto[],
  }
  mockViewport('desktop')
  server.use(...creditHandlers({ seen, topUp }))
  const onClose = vi.fn()
  renderWithProviders(<Harness credit={credit} onClose={onClose} />)
  return {
    seen,
    onClose,
    user: userEvent.setup(),
    inside: within(screen.getByRole('dialog', { name: 'Top up credit' })),
  }
}

describe('TopUpDialog (G-KC5)', () => {
  it('offers the settings: presets, the custom field and its range, and sums only for display', async () => {
    const { inside, user } = open()

    expect(inside.getByText('Jana Nováková')).toBeInTheDocument()
    expect(inside.getByText('Current balance')).toBeInTheDocument()
    expect(inside.getByText(/From CZK\s100 to CZK\s20,000/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /^CZK\s2,000$/u })).toHaveAttribute('aria-pressed', 'true')
    expect(inside.getByText(/CZK\s3,240/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /Top up CZK\s2,000/u })).toBeEnabled()

    await user.click(inside.getByRole('button', { name: /^CZK\s500$/u }))

    expect(inside.getByText(/CZK\s1,740/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /Top up CZK\s500/u })).toBeEnabled()
  })

  it('presets only: the custom field is gone', () => {
    const { inside } = open(creditOf({ topUp: { presetsMinor: [50000], custom: null } }))
    expect(inside.queryByLabelText('Other amount')).not.toBeInTheDocument()
    expect(inside.queryByText(/^From /u)).not.toBeInTheDocument()
  })

  it('catches a custom amount out of range before sending, and takes digits only', async () => {
    const { inside, user, seen } = open()
    const field = inside.getByLabelText('Other amount')

    await user.type(field, '5a0')

    expect(field).toHaveValue('50')
    await user.tab()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(inside.getByRole('button', { name: /^Top up$/ })).toBeDisabled()
    expect(seen.topUps).toHaveLength(0)
  })

  it('a typed amount replaces the tapped preset', async () => {
    const { inside, user } = open()
    await user.click(inside.getByRole('button', { name: /^CZK\s500$/u }))

    await user.type(inside.getByLabelText('Other amount'), '750')

    expect(inside.getByRole('button', { name: /^CZK\s500$/u })).toHaveAttribute('aria-pressed', 'false')
    expect(inside.getByRole('button', { name: /Top up CZK\s750/u })).toBeEnabled()
  })

  it('saved: one request with one id for a double tap, the balance from the answer and the receipt link', async () => {
    const { inside, user, seen } = open(undefined, () => ({ balanceMinor: 999900 }))
    await user.click(inside.getByRole('button', { name: /^CZK\s2,000$/u }))
    await user.click(inside.getByRole('radio', { name: 'Terminal' }))

    await user.dblClick(inside.getByRole('button', { name: /Top up CZK\s2,000/u }))

    expect(await inside.findByText('Topped up on the terminal')).toBeInTheDocument()
    expect(inside.getByText(/CZK\s9,999/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /JIH-2026-000128/u })).toBeInTheDocument()
    expect(seen.topUps).toHaveLength(1)
    expect(seen.topUps[0]).toMatchObject({ amountMinor: 200000, tender: 'card_terminal' })
  })

  it('keeps one clientRequestId per open: a new open records anew', async () => {
    const { inside, user, seen } = open()
    await user.click(inside.getByRole('button', { name: /^CZK\s500$/u }))
    await user.click(inside.getByRole('button', { name: /Top up CZK\s500/u }))
    await inside.findByText('Topped up in cash')

    fireEvent.click(screen.getByTestId('reopen'))
    fireEvent.click(screen.getByTestId('reopen'))
    const again = within(await screen.findByRole('dialog', { name: 'Top up credit' }))
    await user.click(again.getByRole('button', { name: /^CZK\s500$/u }))
    await user.click(again.getByRole('button', { name: /Top up CZK\s500/u }))

    await waitFor(() => {
      expect(seen.topUps).toHaveLength(2)
    })
    expect(seen.topUps[0]?.clientRequestId).not.toBe(seen.topUps[1]?.clientRequestId)
  })

  it('CREDIT_TOP_UP_OFF: says nothing was recorded and only the way out stays', async () => {
    const { inside, user } = open(undefined, () => ({ status: 409, code: 'CREDIT_TOP_UP_OFF' }))
    await user.click(inside.getByRole('button', { name: /^CZK\s500$/u }))
    await user.click(inside.getByRole('button', { name: /Top up CZK\s500/u }))

    expect(await inside.findByText(/Credit top-ups are off right now/u)).toBeInTheDocument()
    expect(inside.queryByRole('button', { name: /^Top up/u })).not.toBeInTheDocument()
    expect(inside.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0)
  })

  it('COMPANY_INCOMPLETE: says why and keeps the form with nothing to confirm', async () => {
    const { inside, user } = open(undefined, () => ({ status: 409, code: 'COMPANY_INCOMPLETE' }))
    await user.click(inside.getByRole('button', { name: /^CZK\s500$/u }))
    await user.click(inside.getByRole('button', { name: /Top up CZK\s500/u }))

    expect(await inside.findByText(/a centre admin must complete the company details/u)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: /Top up CZK\s500/u })).toBeDisabled()
  })
})
