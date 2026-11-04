import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { jihRules, rulesStore } from 'src/test/mocks/bookingRules.mock'
import { catalogueStore, TENIS, uuidOf } from 'src/test/mocks/catalogue.mock'
import { clenove, groupsStore, vsLiga } from 'src/test/mocks/customerGroups.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { formatLocalDate } from 'src/utils/localTime'

import { BookingRulesView } from './BookingRulesView'

import type { BookingRulesDto } from 'src/api/model'

const BEACH = uuidOf(1, 5)
const PADEL = uuidOf(1, 3)

type User = ReturnType<typeof userEvent.setup>

// "Další pravidla" open, as an admin who opened it once finds it (plan §3); the part itself is tested apart below.
const MORE_OPEN_KEY = 'bts-booking-rules-more'

const renderRules = (
  store = rulesStore(jihRules([TENIS, BEACH], [clenove.id, vsLiga.id])),
  role = 'centre_admin',
  more: 'open' | 'closed' = 'open',
) => {
  window.localStorage.setItem(MORE_OPEN_KEY, more)
  server.use(
    meHandler(() => staffMe(role as 'centre_admin' | 'reception')),
    ...store.handlers,
    ...catalogueStore().handlers,
    ...groupsStore().handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <BookingRulesView />
    </RequireStaff>,
  )
  return { user, store }
}

const page = () => screen.findByRole('heading', { name: 'Booking rules', level: 1 })
const cell = (name: string) => screen.getByRole('textbox', { name })
const threshold = (row: number) => screen.getByRole('textbox', { name: `Less than (hours), tier ${String(row)}` })
const fee = (row: number) => screen.getByRole('textbox', { name: `Fee, tier ${String(row)}` })
const thresholds = () => screen.getAllByRole('textbox', { name: /^Less than \(hours\), tier/ })
const card = (title: string) => within(screen.getByRole('region', { name: title }))
// The status slot of the row a control sits in (its live region).
const statusOf = (control: HTMLElement) => {
  const row = control.closest('.MuiInputBase-root')?.parentElement ?? control.parentElement
  if (!row) throw new Error('The control is not in a row.')
  return within(row).getByRole('status')
}

const retype = async (user: User, input: HTMLElement, text: string) => {
  await user.clear(input)
  await user.click(input)
  await user.paste(text)
  await user.tab()
}

describe('BookingRulesView', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('shows the seeded rules as drawn, with no page-wide save', async () => {
    renderRules()

    await page()
    expect(screen.getByText('Apply to every sport')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(cell('Hold time')).toHaveValue('15 min')

    const payLater = card('Pay later')
    expect(payLater.getByText('Tenis')).toHaveStyle({ backgroundColor: 'var(--mui-palette-accentTint)' })
    expect(payLater.getByText('Beach volejbal')).toBeInTheDocument()
    expect(payLater.getByText('Členové')).toBeInTheDocument()
    expect(payLater.getByText('Flag on the customer card · 23 customers')).toBeInTheDocument()

    const refund = card('Where refunds go after a cancellation')
    expect(refund.getByRole('radio', { name: /To credit/ })).toBeChecked()
    expect(refund.getByRole('radio', { name: /Original payment method/ })).toBeDisabled()

    expect(thresholds().map((input) => input.getAttribute('value'))).toEqual(['24 h', '12 h', '6 h'])
    expect(screen.getAllByRole('textbox', { name: /^Fee, tier/ }).map((input) => input.getAttribute('value'))).toEqual([
      '25 %',
      '50 %',
      '75 %',
    ])
    expect(screen.getByText('No-show')).toBeInTheDocument()
    expect(cell('No-show fee')).toHaveValue('100 %')
    expect(cell('Count')).toHaveValue('2')
    expect(cell('Period')).toHaveValue('90 days')
    expect(screen.getByText('Then books online only with a deposit on credit')).toBeInTheDocument()
    expect(screen.queryByText(/Until credit can be topped up/)).not.toBeInTheDocument()
    expect(cell('Deposit')).toHaveValue('CZK 1,000')
  })

  it('saves a cell when it is left or Enter is pressed, as the saved rules plus that value', async () => {
    const { user, store } = renderRules()
    await page()

    await user.click(cell('Hold time'))
    await user.tab()
    expect(store.saved).toHaveLength(0)

    await retype(user, cell('Hold time'), '20')
    expect(cell('Hold time')).toHaveValue('20 min')
    await waitFor(() => {
      expect(statusOf(cell('Hold time'))).toHaveTextContent('Saved')
    })
    expect(store.saved).toEqual([
      expect.objectContaining({
        holdMinutes: 20,
        payLater: { activityIds: [TENIS, BEACH], groupIds: [clenove.id, vsLiga.id] },
        lateCancel: { count: 2, periodDays: 90, depositMinor: 100_000 },
        courtLimit: { centre: 2, groups: [] },
      }),
    ])
    expect(screen.queryByText('The booking rules are saved.')).not.toBeInTheDocument()

    await user.clear(cell('Period'))
    await user.click(cell('Period'))
    await user.paste('60')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(store.saved).toHaveLength(2)
    })
    expect(store.saved[1]).toMatchObject({ holdMinutes: 20, lateCancel: { periodDays: 60 } })
  })

  it('runs saves one after another, each on top of the one before', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    const release = vi.fn()
    store.state.hold = new Promise<void>((resolve) => {
      release.mockImplementation(resolve)
    })
    const { user } = renderRules(store)
    await page()

    await retype(user, cell('Hold time'), '25')
    await retype(user, cell('Count'), '3')
    await waitFor(() => {
      expect(statusOf(cell('Hold time'))).toHaveTextContent('Saving…')
    })
    expect(store.saved).toHaveLength(1)
    release()
    await waitFor(() => {
      expect(store.saved).toHaveLength(2)
    })
    expect(store.saved[1]).toMatchObject({ holdMinutes: 25, lateCancel: { count: 3 } })
  })

  it('saves a pay-later list when its dialog applies, with the count on the trigger', async () => {
    const { user, store } = renderRules()
    await user.click(await screen.findByRole('button', { name: 'Edit pay later by sport' }))

    const dialog = within(screen.getByRole('dialog', { name: 'Pay later · by sport' }))
    expect(dialog.getByRole('button', { name: 'Sports: 2 selected' })).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Remove Tenis' }))
    await user.click(dialog.getByRole('button', { name: 'Sports: 1 selected' }))
    await user.click(screen.getByRole('option', { name: 'Padel' }))
    await user.keyboard('{Escape}')
    expect(store.saved).toHaveLength(0)
    await user.click(dialog.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(store.saved).toHaveLength(1)
    })
    expect(store.saved[0]?.payLater).toEqual({ activityIds: [PADEL, BEACH], groupIds: [clenove.id, vsLiga.id] })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(card('Pay later').getByText('Padel')).toBeInTheDocument()
  })

  it('does not offer the default group for pay later', async () => {
    const { user } = renderRules()
    await user.click(await screen.findByRole('button', { name: 'Edit pay later by group' }))
    await user.click(screen.getByRole('button', { name: /^Groups:/ }))

    expect(screen.getByRole('option', { name: 'Studenti' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Všichni' })).not.toBeInTheDocument()
  })

  it('saves a tier row as one, in basis points, when focus leaves the row', async () => {
    const { user, store } = renderRules()
    await page()

    await retype(user, fee(2), '40')
    await user.tab()
    await waitFor(() => {
      expect(store.saved).toHaveLength(1)
    })
    expect(store.saved[0]?.cancellation.tiers[1]).toEqual({
      beforeStart: 12,
      unit: 'hours',
      feeKind: 'percent',
      feeValue: 4000,
    })
  })

  it('saves a new tier only once both cells are valid, and never a duplicate', async () => {
    const { user, store } = renderRules()
    await page()

    await user.click(screen.getByRole('button', { name: 'Add tier' }))
    expect(threshold(4)).toHaveFocus()
    await user.paste('3')
    await user.keyboard('{Enter}')
    expect(store.saved).toHaveLength(0)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(fee(4))
    await user.paste('90')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(store.saved).toHaveLength(1)
    })
    expect(store.saved[0]?.cancellation.tiers.map((tier) => tier.beforeStart)).toEqual([24, 12, 6, 3])

    await retype(user, threshold(4), '12')
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Two tiers have the same threshold.')
    expect(store.saved).toHaveLength(1)
  })

  it('saves a removed tier away and moves focus to the next row', async () => {
    const { user, store } = renderRules()
    await page()

    await user.click(screen.getByRole('button', { name: 'Remove tier 2 (12 h)' }))
    expect(threshold(2)).toHaveFocus()
    expect(threshold(2)).toHaveValue('6')
    await waitFor(() => {
      expect(store.saved).toHaveLength(1)
    })
    expect(store.saved[0]?.cancellation.tiers.map((tier) => tier.beforeStart)).toEqual([24, 6])

    for (const button of screen.getAllByRole('button', { name: /^Remove tier/ }).reverse()) {
      await user.click(button)
    }
    expect(screen.getByText('No tier · cancelling is free until the booking starts')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tier' })).toHaveFocus()
  })

  it('shows a failed save as an X that saves again on click', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    store.state.failNext = { status: 0, code: 'INTERNAL' }
    const { user } = renderRules(store)
    await page()

    await retype(user, cell('Hold time'), '30')
    const retry = await screen.findByRole('button', { name: 'Try saving again' })
    expect(statusOf(cell('Hold time'))).toHaveTextContent('Saving failed. Please try again.')
    expect(cell('Hold time')).toHaveValue('30 min')
    await user.hover(retry)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Click to save again.')

    await user.click(retry)
    await waitFor(() => {
      expect(statusOf(cell('Hold time'))).toHaveTextContent('Saved')
    })
    expect(store.saved).toHaveLength(2)
  })

  it('sends a value the api refuses back to its field, and a concurrent change to a reload', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    store.state.failNext = {
      status: 400,
      code: 'VALIDATION_FAILED',
      details: ['lateCancel.depositMinor must be greater than 0 while the rule is on'],
    }
    const { user } = renderRules(store)
    await page()

    await retype(user, cell('Deposit'), '500')
    const fix = await screen.findByRole('button', { name: 'Fix the value' })
    expect(statusOf(cell('Deposit'))).toHaveTextContent('A rule that is on needs a deposit above zero.')
    await user.click(fix)
    expect(cell('Deposit')).toHaveFocus()

    store.state.failNext = { status: 409, code: 'CONFLICT' }
    await retype(user, cell('Period'), '30')
    expect(await screen.findByRole('button', { name: 'Reload the page' })).toBeInTheDocument()
    expect(statusOf(cell('Period'))).toHaveTextContent(
      'Someone else changed the rules in the meantime. Reload the page.',
    )
  })

  it('keeps what the client refuses inline and unsaved: a deposit of 0 while on, a value out of range', async () => {
    const { user, store } = renderRules()
    await page()

    await retype(user, cell('Deposit'), '0')
    expect(await screen.findByText('A rule that is on needs a deposit above zero.')).toBeInTheDocument()
    await retype(user, cell('Hold time'), '61')
    expect(await screen.findByText('Enter 5 to 60 minutes.')).toBeInTheDocument()
    expect(cell('Hold time')).toHaveAttribute('aria-invalid', 'true')
    expect(store.saved).toHaveLength(0)
  })

  describe('a number cell keeps letters out', () => {
    const LEAD = 'Reminder, hours before the start'

    it('edits the bare number and types only digits: "24 h" is 24', async () => {
      const { user, store } = renderRules()
      await page()

      const lead = cell(LEAD)
      expect(lead).toHaveAttribute('inputmode', 'numeric')
      await user.click(lead)
      expect(lead).toHaveValue('24')
      await user.clear(lead)
      await user.keyboard('36 h')
      expect(lead).toHaveValue('36')
      await user.tab()

      expect(lead).toHaveValue('36 h')
      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      expect(store.saved[0]).toMatchObject({ reminderLeadHours: 36 })
    })

    it('reads a paste with the unit of the cell: "24 h před začátkem" is 24', async () => {
      const { user } = renderRules()
      await page()

      const lead = cell(LEAD)
      await user.click(lead)
      await user.clear(lead)
      await user.paste('24 h před začátkem')

      expect(lead).toHaveValue('24')
    })

    it('refuses a paste with another unit or a decimal sign, and the cell stays as it was', async () => {
      const { user, store } = renderRules()
      await page()

      const lead = cell(LEAD)
      await user.click(lead)
      await user.keyboard('{Control>}a{/Control}')
      await user.paste('10 min')
      expect(lead).toHaveValue('24')
      await user.paste('12,5')
      expect(lead).toHaveValue('24')
      await user.tab()

      expect(lead).toHaveValue('24 h')
      expect(lead).toHaveAttribute('aria-invalid', 'false')
      expect(store.saved).toHaveLength(0)
    })

    it('ignores a letter typed or pasted over the selection, and takes no error for it', async () => {
      const { user, store } = renderRules()
      await page()

      const lead = cell(LEAD)
      await user.click(lead)
      await user.keyboard('{Control>}a{/Control}x')
      expect(lead).toHaveValue('24')
      await user.keyboard('{Control>}a{/Control}')
      await user.paste('abc')
      expect(lead).toHaveValue('24')
      await user.tab()

      expect(lead).toHaveValue('24 h')
      expect(lead).toHaveAttribute('aria-invalid', 'false')
      expect(store.saved).toHaveLength(0)
    })

    it('keeps the decimal sign of a percentage or an amount, and no minus sign', async () => {
      const { user } = renderRules()
      await page()

      const deposit = cell('Deposit')
      expect(deposit).toHaveAttribute('inputmode', 'decimal')
      await user.click(deposit)
      await user.clear(deposit)
      await user.keyboard('-12,50 Kč')
      expect(deposit).toHaveValue('12,50')
    })
  })

  describe('the reminder card (G-N1)', () => {
    const LEAD = 'Reminder, hours before the start'
    const FIX = 'Fix the value'

    it('shows the lead in "More rules", after the hold time, with its caption', async () => {
      renderRules()
      await page()

      expect(cell(LEAD)).toHaveValue('24 h')
      const more = card('More rules')
      expect(more.getByText('Remind before the start')).toBeInTheDocument()
      expect(more.getByText('0 = no reminder. Anyone can turn reminders off in their profile.')).toBeInTheDocument()
      const cells = more.getAllByRole('textbox').map((input) => input.getAttribute('aria-label'))
      expect(cells.slice(0, 2)).toEqual(['Hold time', LEAD])
    })

    it.each([
      ['0', 0, '0 h'],
      ['168', 168, '168 h'],
      ['48 h', 48, '48 h'],
      ['72 h', 72, '72 h'],
    ])('saves %s as the saved rules plus the lead', async (typed, hours, shown) => {
      const { user, store } = renderRules()
      await page()

      await retype(user, cell(LEAD), typed)

      await waitFor(() => {
        expect(statusOf(cell(LEAD))).toHaveTextContent('Saved')
      })
      expect(cell(LEAD)).toHaveValue(shown)
      expect(store.saved).toHaveLength(1)
      expect(store.saved[0]).toMatchObject({ reminderLeadHours: hours, holdMinutes: jihRules([], []).holdMinutes })
    })

    it.each(['169', '500'])('refuses %s with the X, unsaved, and the X returns to the field', async (typed) => {
      const { user, store } = renderRules()
      await page()

      await retype(user, cell(LEAD), typed)

      const fix = await screen.findByRole('button', { name: FIX })
      expect(statusOf(cell(LEAD))).toHaveTextContent('Enter 0 to 168 hours.')
      expect(cell(LEAD)).toHaveAttribute('aria-invalid', 'true')
      expect(store.saved).toHaveLength(0)

      await user.click(fix)
      expect(cell(LEAD)).toHaveFocus()
    })

    it('clears the X once the value is valid again', async () => {
      const { user, store } = renderRules()
      await page()

      await retype(user, cell(LEAD), '169')
      await screen.findByRole('button', { name: FIX })
      await retype(user, cell(LEAD), '48')

      await waitFor(() => {
        expect(statusOf(cell(LEAD))).toHaveTextContent('Saved')
      })
      expect(store.saved).toHaveLength(1)
    })

    it('shows a failed save as an X that saves again on click', async () => {
      const store = rulesStore(jihRules([TENIS], []))
      store.state.failNext = { status: 0, code: 'INTERNAL' }
      const { user } = renderRules(store)
      await page()

      await retype(user, cell(LEAD), '48')
      await user.click(await screen.findByRole('button', { name: 'Try saving again' }))

      await waitFor(() => {
        expect(statusOf(cell(LEAD))).toHaveTextContent('Saved')
      })
      expect(store.saved).toHaveLength(2)
    })
  })

  it('turns the repeat-canceller rule off at 0 and keeps its values', async () => {
    const { user, store } = renderRules()
    await page()

    await retype(user, cell('Count'), '0')

    const lateCancel = card('Repeat late cancellations')
    expect(lateCancel.getByText('Off')).toBeInTheDocument()
    expect(lateCancel.getByText('0 = the rule is not used')).toBeInTheDocument()
    expect(cell('Period')).toBeDisabled()
    expect(cell('Deposit')).toBeDisabled()
    await waitFor(() => {
      expect(store.saved[0]?.lateCancel).toEqual({ count: 0, periodDays: 90, depositMinor: 100_000 })
    })
  })

  it('re-sorts the tiers on blur, keeping each row and the focus', async () => {
    const { user } = renderRules()
    await page()

    const moved = threshold(3)
    await retype(user, moved, '48')
    expect(thresholds().map((input) => input.getAttribute('value'))).toEqual(['48 h', '24 h', '12 h'])
    expect(threshold(1)).toBe(moved)
    expect(fee(1)).toHaveFocus()
  })

  it('saves the courts a customer may hold on each press, and more for the groups the dialog applies', async () => {
    const store = rulesStore(jihRules([TENIS], [], [{ groupId: clenove.id, limit: 4 }]))
    const { user } = renderRules(store)
    await page()

    const courts = card('Several courts at once')
    expect(courts.getByText('Členové 4')).toBeInTheDocument()
    await user.click(courts.getByRole('button', { name: 'More · Courts at once' }))
    await waitFor(() => {
      expect(store.saved).toHaveLength(1)
    })
    expect(store.saved[0]?.courtLimit).toEqual({ centre: 3, groups: [{ groupId: clenove.id, limit: 4 }] })

    await user.click(courts.getByRole('button', { name: 'Edit several courts by group' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Several courts by group' }))
    expect(
      dialog.getByText(
        'Members of these groups can pick and hold more courts at once. The default is 3. Someone in several groups valid on the day of play gets the highest of their counts.',
      ),
    ).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: /^Add a group/ }))
    expect(screen.queryByRole('option', { name: 'Všichni' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Členové' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'VŠ liga' }))
    await user.click(dialog.getByRole('button', { name: 'Fewer · VŠ liga' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('Must be more than the default (3).')
    expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await user.click(dialog.getByRole('button', { name: 'More · VŠ liga' }))
    await user.click(dialog.getByRole('button', { name: 'More · VŠ liga' }))
    await user.click(dialog.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(store.saved).toHaveLength(2)
    })
    expect(store.saved[1]?.courtLimit).toEqual({
      centre: 3,
      groups: [
        { groupId: clenove.id, limit: 4 },
        { groupId: vsLiga.id, limit: 5 },
      ],
    })
  })

  it('is for centre admins only: reception gets the forbidden page, an admin the rules', async () => {
    renderRules(undefined, 'reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Booking rules' })).not.toBeInTheDocument()

    renderRules()
    expect(await page()).toBeInTheDocument()
  })

  describe('the check-in card (G-K20)', () => {
    const KIOSK_A = 'b00c0000-0000-4000-8000-000000090001'
    const KIOSK_B = 'b00c0000-0000-4000-8000-000000090002'
    const PAIRED_A = formatLocalDate('2026-10-30', 'en', true)
    const PAIRED_B = formatLocalDate('2026-10-12', 'en', true)
    const withCheckIn = (checkIn: Partial<BookingRulesDto['checkIn']>) => {
      const rules = jihRules([TENIS], [clenove.id])
      return rulesStore({ ...rules, checkIn: { ...rules.checkIn, ...checkIn } })
    }
    const mode = (name: RegExp) => card('Check-in').getByRole('radio', { name })
    const selfCheckIn = () => card('Check-in').getByRole('switch', { name: 'Self check-in' })

    it('shows the mode as drawn, without promises v1 does not keep', async () => {
      renderRules(withCheckIn({ mode: 'when_needed' }))
      await page()

      expect(mode(/Only when there is something to settle/)).toBeChecked()
      expect(card('Check-in').getByText('recommended')).toBeInTheDocument()
      expect(
        card('Check-in').getByText('Unpaid or a debt, an unverified or expired student, cards to verify'),
      ).toBeInTheDocument()
      expect(card('Check-in').getByText('Attendance of every booking')).toBeInTheDocument()
      expect(card('Check-in').queryByText(/MultiSport|turnstile/i)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    })

    it('saves the mode when it is chosen, keeping the toggle', async () => {
      const { user, store } = renderRules(withCheckIn({ mode: 'when_needed', selfCheckIn: true }))
      await page()

      await user.click(mode(/Everyone/))

      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      expect(store.saved[0]?.checkIn).toEqual({ mode: 'everyone', selfCheckIn: true })
      expect(mode(/Everyone/)).toBeChecked()
    })

    it('saves the toggle when it changes, and lists the tablets once it is on', async () => {
      const { user, store } = renderRules(withCheckIn({ mode: 'when_needed', selfCheckIn: false }))
      await page()
      expect(card('Check-in').queryByText('Paired tablets')).not.toBeInTheDocument()

      await user.click(selfCheckIn())

      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      expect(store.saved[0]?.checkIn).toEqual({ mode: 'when_needed', selfCheckIn: true })
      expect(card('Check-in').getByText('Paired tablets')).toBeInTheDocument()
      expect(card('Check-in').getByText('No paired tablet. Pair one on the tablet in Check-in.')).toBeInTheDocument()
    })

    it('disables "Off" with its reason while benefit cards need check-in', async () => {
      const { user, store } = renderRules(withCheckIn({ mode: 'when_needed', offBlockedByBenefit: true }))
      await page()

      expect(mode(/^Off/)).toBeDisabled()
      expect(card('Check-in').getByText('Benefit cards need check-in')).toBeInTheDocument()
      await user.click(mode(/^Everyone/))
      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      expect(store.saved[0]?.checkIn?.mode).toBe('everyone')
    })

    it('leaves "Off" enabled without the reason when nothing needs check-in', async () => {
      renderRules(withCheckIn({ mode: 'when_needed', offBlockedByBenefit: false }))
      await page()

      expect(mode(/^Off/)).toBeEnabled()
      expect(card('Check-in').queryByText('Benefit cards need check-in')).not.toBeInTheDocument()
    })

    it('returns to the saved mode with a toast when another session turned a provider on first', async () => {
      const store = withCheckIn({ mode: 'when_needed', selfCheckIn: true })
      const { user } = renderRules(store)
      await page()
      store.state.failNext = { status: 409, code: 'BENEFIT_NEEDS_CHECK_IN' }
      store.state.rules = {
        ...store.state.rules,
        checkIn: { ...store.state.rules.checkIn, offBlockedByBenefit: true },
      }

      await user.click(mode(/^Off/))

      expect(await screen.findByRole('alert', { name: '' })).toHaveTextContent(
        'Benefit cards need check-in. Turn them off first, or settle the cards waiting to be verified.',
      )
      expect(mode(/Only when there is something to settle/)).toBeChecked()
      expect(selfCheckIn()).toBeChecked()
      await waitFor(() => {
        expect(mode(/^Off/)).toBeDisabled()
      })
      expect(card('Check-in').getByText('Benefit cards need check-in')).toBeInTheDocument()
    })

    it('"Off" turns self check-in off with it, disables the toggle and keeps the tablets', async () => {
      const { user, store } = renderRules(
        withCheckIn({
          mode: 'when_needed',
          selfCheckIn: true,
          kiosks: [{ id: KIOSK_A, createdAt: '2026-10-30T17:00:00.000Z', createdByName: 'Petra K.', lastUsedAt: null }],
        }),
      )
      await page()

      await user.click(mode(/^Off/))

      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      expect(store.saved[0]?.checkIn).toEqual({ mode: 'off', selfCheckIn: false })
      expect(selfCheckIn()).toBeDisabled()
      expect(selfCheckIn()).not.toBeChecked()
      expect(card('Check-in').getByText(/Self check-in needs check-in turned on/)).toBeInTheDocument()
      expect(card('Check-in').getByText(`Paired ${PAIRED_A}`)).toBeInTheDocument()
    })

    it('turns the toggle back on after "Off" with a save of its own', async () => {
      const { user, store } = renderRules(withCheckIn({ mode: 'when_needed', selfCheckIn: true }))
      await page()

      await user.click(mode(/^Off/))
      await waitFor(() => {
        expect(store.saved).toHaveLength(1)
      })
      await user.click(mode(/Everyone/))
      await waitFor(() => {
        expect(store.saved).toHaveLength(2)
      })
      await user.click(selfCheckIn())

      await waitFor(() => {
        expect(store.saved).toHaveLength(3)
      })
      expect(store.saved[2]?.checkIn).toEqual({ mode: 'everyone', selfCheckIn: true })
    })

    it('shows a failed save as the X and keeps the choice', async () => {
      const store = withCheckIn({ mode: 'when_needed', selfCheckIn: true })
      store.state.failNext = { status: 0, code: 'INTERNAL' }
      const { user } = renderRules(store)
      await page()

      await user.click(selfCheckIn())

      expect(await card('Check-in').findByRole('button', { name: 'Try saving again' })).toBeInTheDocument()
      expect(selfCheckIn()).not.toBeChecked()
    })

    it('lists the paired tablets and disconnects one after asking', async () => {
      const { user, store } = renderRules(
        withCheckIn({
          selfCheckIn: true,
          kiosks: [
            {
              id: KIOSK_A,
              createdAt: '2026-10-30T17:00:00.000Z',
              createdByName: 'Petra K.',
              lastUsedAt: '2026-10-12T16:02:00.000Z',
            },
            { id: KIOSK_B, createdAt: '2026-10-12T10:00:00.000Z', createdByName: 'Martin S.', lastUsedAt: null },
          ],
        }),
      )
      await page()

      expect(card('Check-in').getByText(`Paired ${PAIRED_A}`)).toBeInTheDocument()
      expect(card('Check-in').getByText(/^Petra K\. · last used /)).toBeInTheDocument()
      expect(card('Check-in').getByText('Martin S. · not used yet')).toBeInTheDocument()

      await user.click(card('Check-in').getByRole('button', { name: `Disconnect the tablet paired ${PAIRED_A}` }))
      const dialog = within(await screen.findByRole('dialog', { name: 'Disconnect the tablet?' }))
      expect(dialog.getByText(/stops working/)).toHaveTextContent(`The tablet paired ${PAIRED_A} (Petra K.)`)
      expect(store.revoked).toEqual([])

      await user.click(dialog.getByRole('button', { name: 'Disconnect' }))

      await waitFor(() => {
        expect(store.revoked).toEqual([KIOSK_A])
      })
      expect(await screen.findByText('The tablet is disconnected.')).toBeInTheDocument()
      await waitFor(() => {
        expect(card('Check-in').queryByText(`Paired ${PAIRED_A}`)).not.toBeInTheDocument()
      })
      expect(card('Check-in').getByText(`Paired ${PAIRED_B}`)).toBeInTheDocument()
    })
  })

  describe('"More rules" (plan §3)', () => {
    const withTopUp = (topUpRule: BookingRulesDto['topUpRule']) => ({ ...jihRules([], []), topUpRule })

    it('is collapsed at first, names the optional rules that are on, and opens with every rule there', async () => {
      const { user } = renderRules(
        rulesStore(withTopUp({ mode: 'first_booking', amountMinor: 60_000, available: true })),
        'centre_admin',
        'closed',
      )
      await page()

      const toggle = screen.getByRole('button', { name: 'More rules' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByText('On: Credit before booking online, Repeat late cancellations')).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Hold time' })).not.toBeInTheDocument()
      // The essentials stay up front.
      expect(screen.getByRole('region', { name: 'Pay later' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Where refunds go after a cancellation' })).toBeInTheDocument()

      await user.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      for (const name of ['Hold time', 'Reminder, hours before the start', 'Amount', 'Count', 'Period', 'Deposit'])
        expect(cell(name)).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Several courts at once' })).toBeInTheDocument()
      expect(window.localStorage.getItem(MORE_OPEN_KEY)).toBe('open')
    })

    it('says nothing is on while the optional rules are off', async () => {
      renderRules(
        rulesStore({
          ...withTopUp({ mode: 'off', amountMinor: 0, available: true }),
          lateCancel: { count: 0, periodDays: 90, depositMinor: 0 },
        }),
        'centre_admin',
        'closed',
      )
      await page()
      expect(screen.getByRole('button', { name: 'More rules' })).toBeInTheDocument()
      expect(screen.queryByText(/^On:/)).not.toBeInTheDocument()
    })

    it('the top-up rule: a picked mode saves with the starting amount, the amount then saves on its own', async () => {
      const store = rulesStore(withTopUp({ mode: 'off', amountMinor: 0, available: true }))
      const { user } = renderRules(store)
      await page()

      expect(screen.getByText('Online booking needs no credit.')).toBeInTheDocument()
      expect(cell('Amount')).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'When: Off' }))
      await user.click(screen.getByRole('option', { name: 'Before the first booking' }))
      await waitFor(() => {
        expect(store.saved.at(-1)?.topUpRule).toEqual({ mode: 'first_booking', amountMinor: 50_000 })
      })
      expect((cell('Amount') as HTMLInputElement).value.replace(/\s/g, ' ')).toBe('CZK 500')
      expect(cell('Amount')).toBeEnabled()
      expect(screen.getByText(/Anyone who has not booked yet must top up at least this amount/)).toBeInTheDocument()

      await retype(user, cell('Amount'), '600')
      await waitFor(() => {
        expect(store.saved.at(-1)?.topUpRule).toEqual({ mode: 'first_booking', amountMinor: 60_000 })
      })
      expect(store.saved.at(-1)).toMatchObject({ holdMinutes: 15, lateCancel: { count: 2 } })
    })

    it('the top-up rule keeps 0 inline and unsaved while it is on', async () => {
      const store = rulesStore(withTopUp({ mode: 'every_booking', amountMinor: 30_000, available: true }))
      const { user } = renderRules(store)
      await page()

      await retype(user, cell('Amount'), '0')
      expect(screen.getByText('A rule that is on needs an amount above zero.')).toBeInTheDocument()
      expect(store.saved).toHaveLength(0)
    })

    it('has no top-up rule while Kredit is off', async () => {
      renderRules(rulesStore(withTopUp({ mode: 'off', amountMinor: 0, available: false })))
      await page()

      expect(cell('Hold time')).toBeInTheDocument()
      expect(screen.queryByText('Credit before booking online')).not.toBeInTheDocument()
    })
  })
})
