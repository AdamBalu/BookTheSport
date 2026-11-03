import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { evaCard } from 'src/test/mocks/customerCard.mock'
import {
  holdingsHandlers,
  mix8,
  noHoldings,
  seenHoldings,
  squash10,
  squashUses,
  voidPreviewOf,
  voucher1000,
  yearly,
} from 'src/test/mocks/holdings.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { panelBooking } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { HoldingsSection } from './HoldingsSection'

import type { CentreContextDto, MeDto } from 'src/api/model'

const everything = { passes: [squash10, mix8], memberships: [yearly], vouchers: [voucher1000] }
const BOOKING_ID = 'b0000000-0000-4000-8000-000000000041'

type Options = Parameters<typeof holdingsHandlers>[0] & {
  role?: 'reception' | 'centre_admin'
  canRefund?: boolean
  centre?: CentreContextDto
}

const withRefund = (role: 'reception' | 'centre_admin', canRefund: boolean): MeDto => {
  const me = staffMe(role)
  return { ...me, staff: me.staff && { ...me.staff, canRefund } }
}

const open = ({
  role = 'reception',
  canRefund = false,
  holdings = () => everything,
  centre = jihCentre,
  ...scenario
}: Options = {}) => {
  const seen = seenHoldings()
  server.use(
    meHandler(() => withRefund(role, canRefund)),
    ...holdingsHandlers({ holdings, seen, ...scenario }),
  )
  renderWithProviders(<HoldingsSection card={evaCard(role)} />, { centre })
  return { seen, user: userEvent.setup() }
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole('button', { name: `More actions · ${name}` }))
}

describe('the holdings on the customer card (G-V9)', () => {
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('reads as drawn: one service as a figure, several as lines, the vouchers in their own block', async () => {
    open()
    expect(await screen.findByText('7 of 10 uses')).toBeInTheDocument()
    expect(screen.getByText('Mix 8')).toBeInTheDocument()
    expect(screen.getByText('3 of 5')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Draw a use' })).toBeInTheDocument()
    expect(screen.getByText(/Member prices · booking 21 days ahead/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Vouchers bought' })).toBeInTheDocument()
    expect(screen.getByText(/••••3F7K/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print the voucher' })).toBeInTheDocument()
    expect(screen.getByText(/CZK\s800 left/u)).toBeInTheDocument()
  })

  it('nothing held: one line, and no vouchers block', async () => {
    open({ holdings: () => noHoldings })
    expect(await screen.findByText('No passes or memberships.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Vouchers bought' })).not.toBeInTheDocument()
  })

  it('what ended sits behind "Skončené" and says how', async () => {
    const { user } = open({
      holdings: () => ({
        passes: [{ ...squash10, state: 'expired', validUntil: '2026-08-31' }],
        memberships: [{ ...yearly, state: 'void' }],
        vouchers: [],
      }),
    })
    await user.click(await screen.findByRole('button', { name: 'Ended (2)' }))
    expect(screen.getByText(/Expired .* · 7 of 10 left/)).toBeInTheDocument()
    expect(screen.getByText('Refunded')).toBeInTheDocument()
  })

  it('an imported pass with uses left reads as a sold one does; not behind "Skončené"', async () => {
    // Its product lands archived (data migration design §3.4): that changes nothing on the card. Its service, below.
    const imported = {
      ...squash10,
      id: 'ab000000-0000-4000-8000-000000000091',
      name: 'Stará permanentka',
      refundable: false,
      importedVoidable: true,
    }
    open({ holdings: () => ({ ...noHoldings, passes: [squash10, imported] }) })
    const live = within(await screen.findByRole('region', { name: 'Passes and memberships' }))
    const rowOf = (name: string) => live.getByText(name).closest('div')?.parentElement?.parentElement
    expect(rowOf('Stará permanentka')?.className).toBe(rowOf('Squash 10×')?.className)
    expect(live.getAllByText('7 of 10 uses')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /^Ended/ })).not.toBeInTheDocument()
  })

  it('a voucher with no PDF, as one from an old system, has no print button', async () => {
    open({ holdings: () => ({ ...noHoldings, vouchers: [{ ...voucher1000, hasPdf: false }] }) })
    await screen.findByText(/CZK\s800 left/u)
    expect(screen.queryByRole('button', { name: 'Print the voucher' })).not.toBeInTheDocument()
  })

  it('a preparing voucher has its badge and no print button', async () => {
    open({ holdings: () => ({ ...noHoldings, vouchers: [{ ...voucher1000, last4: null, state: 'preparing' }] }) })
    expect(await screen.findByText('Being prepared')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Print the voucher' })).not.toBeInTheDocument()
  })

  it('hides "Vrátit a zrušit" on a pass that is not refundable or comes from a membership', async () => {
    open({
      role: 'reception',
      canRefund: true,
      holdings: () => ({
        ...noHoldings,
        passes: [
          { ...squash10, refundable: false },
          { ...mix8, fromMembership: true },
        ],
      }),
    })
    await screen.findByText('7 of 10 uses')
    expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
  })

  it('gates "Upravit vstupy" to a centre admin, present and absent', async () => {
    const reception = open({ role: 'reception', holdings: () => ({ ...noHoldings, passes: [squash10] }) })
    await openMenu(reception.user, 'Squash 10×')
    expect(await screen.findByRole('menuitem', { name: 'Refund and void' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Adjust uses' })).not.toBeInTheDocument()
  })

  it('a centre admin adjusts a service: what remains moves, and a reason is asked for', async () => {
    const { seen, user } = open({ role: 'centre_admin', holdings: () => ({ ...noHoldings, passes: [mix8] }) })
    await openMenu(user, 'Mix 8')
    await user.click(await screen.findByRole('menuitem', { name: 'Adjust uses' }))
    const inside = within(await screen.findByRole('dialog', { name: 'Adjust uses' }))

    await user.click(inside.getByRole('button', { name: 'More' }))
    expect(inside.getByText('4 of 5')).toBeInTheDocument()
    await user.click(inside.getByRole('button', { name: 'Adjust uses' }))
    expect(await inside.findByText('Choose a reason.')).toBeInTheDocument()
    expect(seen.adjusts).toHaveLength(0)

    await user.click(inside.getByRole('button', { name: /^Reason/ }))
    await user.click(await screen.findByRole('option', { name: 'Goodwill' }))
    await user.click(inside.getByRole('button', { name: 'Adjust uses' }))
    await waitFor(() => {
      expect(seen.adjusts[0]).toMatchObject({ allowanceId: mix8.allowances[0]?.id, delta: 1, reason: 'goodwill' })
    })
  })

  it('"Odečíst vstup" draws a service that cannot be booked, more than is left caught before sending', async () => {
    const { seen, user } = open({ holdings: () => ({ ...noHoldings, passes: [mix8] }) })
    await user.click(await screen.findByRole('button', { name: 'Draw a use' }))
    const inside = within(await screen.findByRole('dialog', { name: 'Draw a use' }))
    expect(inside.getByText('Mix 8 · Sauna · 1 of 1 left')).toBeInTheDocument()

    const count = inside.getByLabelText('Number of uses')
    await user.clear(count)
    await user.type(count, '2')
    expect(inside.getByText('Only 1 use left.')).toBeInTheDocument()
    expect(inside.getByRole('button', { name: 'Draw 2 uses' })).toBeDisabled()

    await user.clear(count)
    await user.type(count, '1')
    await user.click(inside.getByRole('button', { name: 'Draw 1 use' }))
    await waitFor(() => {
      expect(seen.draws[0]).toMatchObject({ allowanceId: mix8.allowances[1]?.id, uses: 1 })
    })
  })

  it('a usable pass on an archived court service is drawn at the desk, imported or sold alike', async () => {
    // The api reads an archived service as not bookable: it takes no new bookings, and what was sold is still used.
    const archived = { ...squashUses, usesGranted: 10, remaining: 7, bookable: false }
    const imported = {
      ...squash10,
      id: 'ab000000-0000-4000-8000-000000000092',
      name: 'Stará permanentka',
      refundable: false,
      importedVoidable: true,
      allowances: [{ ...archived, id: 'ab100000-0000-4000-8000-000000000092' }],
    }
    const { seen, user } = open({
      holdings: () => ({ ...noHoldings, passes: [{ ...squash10, allowances: [archived] }, imported] }),
    })
    const [sold, old, ...more] = await screen.findAllByRole('button', { name: 'Draw a use' })
    expect([sold, old, more]).toEqual([expect.any(HTMLElement), expect.any(HTMLElement), []])
    expect(screen.getAllByText('7 of 10')).toHaveLength(2)

    if (!old) throw new Error('The imported pass has its draw.')
    await user.click(old)
    const inside = within(await screen.findByRole('dialog', { name: 'Draw a use' }))
    expect(inside.getByText('Stará permanentka · Squash · 7 of 10 left')).toBeInTheDocument()
    await user.click(inside.getByRole('button', { name: 'Draw 1 use' }))
    await waitFor(() => {
      expect(seen.draws[0]).toMatchObject({ allowanceId: 'ab100000-0000-4000-8000-000000000092', uses: 1 })
    })
  })

  describe('with one kind of holding switched off, while the other keeps the section', () => {
    const off = (module: 'passes' | 'vouchers') => ({
      ...jihCentre,
      modules: { ...jihCentre.modules, [module]: false },
    })
    const printing = () => screen.queryByRole('button', { name: 'Print the voucher' })
    const menuOf = (name: string) => screen.queryByRole('button', { name: `More actions · ${name}` })

    it('Poukazy off: a voucher still with its balance says what is left and offers nothing', async () => {
      open({ role: 'centre_admin', canRefund: true, centre: off('vouchers') })

      expect(await screen.findByText(voucher1000.name)).toBeInTheDocument()
      expect(screen.getByText(/800/u)).toBeInTheDocument()
      expect(printing()).not.toBeInTheDocument()
      expect(menuOf(voucher1000.name)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Draw a use' })).toBeInTheDocument()
      expect(menuOf(mix8.name)).toBeInTheDocument()
      expect(menuOf(yearly.name)).toBeInTheDocument()
    })

    it('Permanentky off: a pass and a membership say what they hold and offer nothing', async () => {
      open({ role: 'centre_admin', canRefund: true, centre: off('passes') })

      expect(await screen.findByText('7 of 10 uses')).toBeInTheDocument()
      expect(screen.getByText(mix8.name)).toBeInTheDocument()
      expect(screen.getByText(yearly.name)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Draw a use' })).not.toBeInTheDocument()
      for (const { name } of [squash10, mix8, yearly]) expect(menuOf(name)).not.toBeInTheDocument()
      expect(printing()).toBeInTheDocument()
      expect(menuOf(voucher1000.name)).toBeInTheDocument()
    })

    it.each(['used_up', 'expired', 'void'] as const)(
      'Poukazy off: a %s voucher is history, no action',
      async (state) => {
        const { user } = open({
          role: 'centre_admin',
          canRefund: true,
          centre: off('vouchers'),
          holdings: () => ({ ...noHoldings, vouchers: [{ ...voucher1000, state }] }),
        })

        await user.click(await screen.findByRole('button', { name: /^Ended/u }))
        expect(await screen.findByText(voucher1000.name)).toBeInTheDocument()
        expect(printing()).not.toBeInTheDocument()
        expect(menuOf(voucher1000.name)).not.toBeInTheDocument()
      },
    )
  })

  describe('the void of something from the old system (G-V15)', () => {
    const imported = { ...squash10, refundable: false, importedVoidable: true }

    it('a pass: says no money comes back, asks only why, and writes nothing about money', async () => {
      const { seen, user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, passes: [imported] }),
        voidPreview: () => voidPreviewOf(0, 0),
      })
      await openMenu(user, 'Squash 10×')
      await user.click(await screen.findByRole('menuitem', { name: 'End with no refund' }))
      const inside = within(await screen.findByRole('dialog', { name: 'End with no refund' }))

      expect(
        await inside.findByText(
          'This ends the item and returns no money. Any money settlement is handled outside this system.',
        ),
      ).toBeInTheDocument()
      expect(inside.queryByRole('group', { name: 'Refund to' })).not.toBeInTheDocument()
      expect(inside.queryByText(/goes back/)).not.toBeInTheDocument()

      await user.click(inside.getByRole('button', { name: 'End with no refund' }))
      expect(await inside.findByText('Choose a reason for the refund.')).toBeInTheDocument()
      await user.click(inside.getByRole('button', { name: /^Reason/ }))
      await user.click(await screen.findByRole('option', { name: 'Other reason' }))
      expect(inside.queryByRole('textbox', { name: /Note/ })).not.toBeInTheDocument()
      await user.click(inside.getByRole('button', { name: 'End with no refund' }))
      await waitFor(() => {
        expect(seen.importedVoids).toEqual([{ reason: 'other' }])
      })
      expect(seen.voidPaths[0]).toBe(`/api/reception/passes/${squash10.id}/void/imported`)
      expect(seen.voids).toEqual([])
    })

    it('a membership: no amount to type', async () => {
      const { seen, user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, memberships: [{ ...yearly, importedVoidable: true }] }),
        voidPreview: () => voidPreviewOf(0, 0),
      })
      await openMenu(user, yearly.name)
      await user.click(await screen.findByRole('menuitem', { name: 'End with no refund' }))
      const inside = within(await screen.findByRole('dialog', { name: 'End with no refund' }))
      await inside.findByText(/returns no money/)
      expect(inside.queryByRole('textbox', { name: 'Refund' })).not.toBeInTheDocument()
      await user.click(inside.getByRole('button', { name: /^Reason/ }))
      await user.click(await screen.findByRole('option', { name: 'Customer request' }))
      await user.click(inside.getByRole('button', { name: 'End with no refund' }))
      await waitFor(() => {
        expect(seen.voidPaths[0]).toBe(`/api/reception/memberships/${yearly.id}/void/imported`)
      })
    })

    it('a pass with a use still to come reads as a sold one does', async () => {
      const { user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, passes: [imported] }),
        voidPreview: () => ({ status: 409, code: 'PASS_HAS_UPCOMING_USES', details: [BOOKING_ID] }),
      })
      await openMenu(user, 'Squash 10×')
      await user.click(await screen.findByRole('menuitem', { name: 'End with no refund' }))
      const inside = within(await screen.findByRole('dialog', { name: 'End with no refund' }))
      expect(await inside.findByText(/uses on bookings not yet played/)).toBeInTheDocument()
      expect(inside.queryByRole('button', { name: 'End with no refund' })).not.toBeInTheDocument()
    })
  })

  describe('the void (G-V9)', () => {
    it('without the permission refuses as refunds do: no preview read, no way to confirm', async () => {
      const { seen, user } = open({ holdings: () => ({ ...noHoldings, passes: [squash10] }) })
      await openMenu(user, 'Squash 10×')
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))

      expect(await inside.findByText(/someone with the Refund permission/)).toBeInTheDocument()
      expect(inside.queryByRole('button', { name: 'Refund and void' })).not.toBeInTheDocument()
      expect(seen.previews).toHaveLength(0)
    })

    it('a pass: the sentence carries the sum, the card its split, and a reason is required', async () => {
      const { seen, user } = open({ canRefund: true, holdings: () => ({ ...noHoldings, passes: [squash10] }) })
      await openMenu(user, 'Squash 10×')
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))

      expect(await inside.findByText(/CZK\s1,350 goes back and the remaining uses lapse\./u)).toBeInTheDocument()
      expect(inside.getByText(/CZK\s1,350 in cash/u)).toBeInTheDocument()
      expect(inside.getByText('Squash 10× · 7 of 10 uses')).toBeInTheDocument()

      await user.click(inside.getByRole('button', { name: 'Refund and void' }))
      expect(await inside.findByText('Choose a reason for the refund.')).toBeInTheDocument()
      await user.click(inside.getByRole('button', { name: /^Reason/ }))
      await user.click(await screen.findByRole('option', { name: 'Customer request' }))
      await user.click(inside.getByRole('button', { name: 'Refund and void' }))
      await waitFor(() => {
        expect(seen.voids[0]).toMatchObject({ target: 'original_method', reason: 'customer_request' })
      })
      expect(seen.voidPaths[0]).toContain(`/reception/passes/${squash10.id}/void`)
    })

    it('a voucher: its own sentence and route', async () => {
      const { user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, vouchers: [voucher1000] }),
        voidPreview: () => voidPreviewOf(80000),
      })
      await openMenu(user, voucher1000.name)
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))
      expect(await inside.findByText(/CZK\s800 goes back and the voucher stops being valid\./u)).toBeInTheDocument()
    })

    it('a membership: the amount is typed under its cap, the split asked for that amount', async () => {
      const { seen, user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, memberships: [yearly] }),
        voidPreview: () => voidPreviewOf(199000, 100000),
      })
      await openMenu(user, yearly.name)
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))

      expect(await inside.findByText('The membership ends today.')).toBeInTheDocument()
      expect(inside.getByText(/At most CZK\s1,990/u)).toBeInTheDocument()
      expect(inside.getByRole('button', { name: 'Refund and void' })).toBeDisabled()
      await user.type(inside.getByLabelText('Refund'), '1000')
      await inside.findByText(/CZK\s1,000 in cash/u)
      await waitFor(() => {
        expect(seen.previews.at(-1)).toContain('amountMinor=100000')
      })
      await user.click(inside.getByRole('button', { name: /^Reason/ }))
      await user.click(await screen.findByRole('option', { name: 'Customer request' }))
      await user.click(inside.getByRole('button', { name: 'Refund and void' }))
      await waitFor(() => {
        expect(seen.voids[0]).toMatchObject({ amountMinor: 100000 })
      })
    })

    it('PASS_HAS_UPCOMING_USES: the refusal with no submit, the bookings as links to their panel', async () => {
      const { user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, passes: [squash10] }),
        voidPreview: () => ({ status: 409, code: 'PASS_HAS_UPCOMING_USES', details: [BOOKING_ID] }),
      })
      server.use(
        http.get(`http://localhost/api/reception/bookings/${BOOKING_ID}`, () =>
          HttpResponse.json(panelBooking(BOOKING_ID)),
        ),
      )
      await openMenu(user, 'Squash 10×')
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))

      expect(await inside.findByText(/Cancel them or give their uses back first/)).toBeInTheDocument()
      const link = await inside.findByRole('link')
      expect(link.getAttribute('href')).toContain(`booking=${BOOKING_ID}`)
      expect(inside.queryByRole('button', { name: 'Refund and void' })).not.toBeInTheDocument()
    })

    it('HOLDING_NOT_REFUNDABLE: the drawn line and only the way out', async () => {
      const { user } = open({
        canRefund: true,
        holdings: () => ({ ...noHoldings, vouchers: [voucher1000] }),
        voidPreview: () => ({ status: 409, code: 'HOLDING_NOT_REFUNDABLE' }),
      })
      await openMenu(user, voucher1000.name)
      await user.click(await screen.findByRole('menuitem', { name: 'Refund and void' }))
      const inside = within(await screen.findByRole('dialog', { name: 'Refund and void' }))
      expect(await inside.findByText("This item can't be refunded.")).toBeInTheDocument()
      expect(inside.queryByRole('button', { name: 'Refund and void' })).not.toBeInTheDocument()
    })
  })

  it('a pass that has not started reads "Valid from", with no draw until then', async () => {
    open({
      holdings: () => ({
        ...noHoldings,
        passes: [{ ...mix8, state: 'upcoming', validFrom: '2030-01-10', validUntil: '2030-07-09' }],
      }),
    })

    expect(await screen.findByText('Valid from 10/01/2030')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Draw/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Ended/ })).not.toBeInTheDocument()
  })
})
