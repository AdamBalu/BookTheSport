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

import { BookingRulesView } from './BookingRulesView'

const BEACH = uuidOf(1, 5)
const PADEL = uuidOf(1, 3)

const renderRules = (store = rulesStore(jihRules([TENIS, BEACH], [clenove.id, vsLiga.id])), role = 'centre_admin') => {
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

const cell = (name: string, index = 0) => screen.getAllByRole('textbox', { name })[index] as HTMLInputElement
const threshold = (row: number) => screen.getByRole('textbox', { name: `Less than (hours), tier ${String(row)}` })
const fee = (row: number) => screen.getByRole('textbox', { name: `Fee, tier ${String(row)}` })
const thresholds = () => screen.getAllByRole('textbox', { name: /^Less than \(hours\), tier/ })
const saveButton = () => screen.getByRole('button', { name: 'Save changes' })
const card = (title: string) => within(screen.getByRole('region', { name: title }))

const retype = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) => {
  await user.clear(input)
  await user.click(input)
  await user.paste(text)
  await user.tab()
}

describe('BookingRulesView', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('shows the seeded rules as drawn, clean and saved', async () => {
    renderRules()

    expect(await screen.findByRole('heading', { name: 'Booking rules', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Apply to every sport')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(cell('Hold time')).toHaveValue('15 min')

    const payLater = card('Pay later')
    expect(payLater.getByText('Tenis')).toHaveStyle({ backgroundColor: 'var(--mui-palette-accentTint)' })
    expect(payLater.getByText('Beach volejbal')).toBeInTheDocument()
    expect(payLater.getByText('Členové')).toBeInTheDocument()
    expect(payLater.getByText('VŠ liga')).toBeInTheDocument()
    expect(payLater.getByText('Flag on the customer card · 23 customers')).toBeInTheDocument()
    expect(payLater.queryByRole('switch')).not.toBeInTheDocument()

    const refund = card('Where refunds go after a cancellation')
    expect(refund.getByRole('radio', { name: /To credit/ })).toBeChecked()
    expect(refund.getByRole('radio', { name: /Original payment method/ })).toBeDisabled()
    expect(refund.getByText('Available once online payments are on')).toBeInTheDocument()

    expect(thresholds().map((input) => input.getAttribute('value'))).toEqual(['24 h', '12 h', '6 h'])
    expect(screen.getAllByRole('textbox', { name: /^Fee, tier/ }).map((input) => input.getAttribute('value'))).toEqual([
      '25 %',
      '50 %',
      '75 %',
    ])
    expect(cell('No-show fee')).toHaveValue('100 %')
    expect(screen.getByText('Fee changes apply to new bookings. Existing ones keep their terms.')).toBeInTheDocument()
    expect(cell('Count')).toHaveValue('2')
    expect(cell('Period')).toHaveValue('90 days')
    expect(cell('Deposit')).toHaveValue('CZK 1,000')
    expect(
      screen.getByText(
        'A customer with a debt cannot book online until they pay it at reception. Credit never goes below zero.',
      ),
    ).toBeInTheDocument()
  })

  it('edits pay later by sport in its dialog and saves the whole form', async () => {
    const { user, store } = renderRules()
    await user.click(await screen.findByRole('button', { name: 'Edit pay later by sport' }))

    const dialog = within(screen.getByRole('dialog', { name: 'Pay later · by sport' }))
    expect(dialog.getByText('Tenis')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Sports: 2 selected' })).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Remove Tenis' }))
    await user.click(dialog.getByRole('button', { name: 'Sports: 1 selected' }))
    await user.click(screen.getByRole('option', { name: 'Padel' }))
    await user.keyboard('{Escape}')
    await user.click(dialog.getByRole('button', { name: 'Apply' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(store.saved).toHaveLength(0)
    expect(screen.getByText('Unsaved changes')).toHaveStyle({ color: 'var(--mui-palette-warning-main)' })
    expect(card('Pay later').queryByText('Tenis')).not.toBeInTheDocument()
    expect(card('Pay later').getByText('Padel')).toBeInTheDocument()

    await user.click(saveButton())
    expect(await screen.findByText('The booking rules are saved.')).toBeInTheDocument()
    expect(store.saved[0]?.payLater).toEqual({ activityIds: [PADEL, BEACH], groupIds: [clenove.id, vsLiga.id] })
    await waitFor(() => {
      expect(saveButton()).toBeDisabled()
    })
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
  })

  it('does not offer the default group for pay later', async () => {
    const { user } = renderRules()
    await user.click(await screen.findByRole('button', { name: 'Edit pay later by group' }))
    await user.click(screen.getByRole('button', { name: /^Groups:/ }))

    expect(screen.getByRole('option', { name: 'Studenti' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Všichni' })).not.toBeInTheDocument()
  })

  it('changes a tier fee and sends it in basis points', async () => {
    const { user, store } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, fee(2), '40')
    expect(fee(2)).toHaveValue('40 %')
    await user.click(saveButton())

    expect(await screen.findByText('The booking rules are saved.')).toBeInTheDocument()
    expect(store.saved[0]?.cancellation.tiers[1]).toEqual({
      beforeStart: 12,
      unit: 'hours',
      feeKind: 'percent',
      feeValue: 4000,
    })
  })

  it('adds a tier, refuses a duplicate threshold before saving, and shows the empty state', async () => {
    const { user, store } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await user.click(screen.getByRole('button', { name: 'Add tier' }))
    const added = threshold(4)
    expect(added).toHaveFocus()
    expect(added).toHaveAttribute('placeholder', 'h')
    await retype(user, added, '12')
    await user.paste('60')
    await user.click(saveButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('Two tiers have the same threshold.')
    const invalid = thresholds().filter((input) => input.getAttribute('aria-invalid') === 'true')
    expect(invalid.map((input) => input.getAttribute('value'))).toEqual(['12 h', '12 h'])
    expect(store.saved).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Remove tier 3 (12 h)' }))
    expect(threshold(3)).toHaveFocus()
    expect(threshold(3)).toHaveValue('6 h')
    for (const button of screen.getAllByRole('button', { name: /^Remove tier/ }).reverse()) {
      await user.click(button)
    }
    expect(screen.getByText('No tier · cancelling is free until the booking starts')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tier' })).toHaveFocus()
  })

  it('rings the tiers the api refuses, and the deposit of a rule switched on without one', async () => {
    const store = rulesStore(jihRules([TENIS, BEACH], [clenove.id, vsLiga.id]))
    store.state.failNext = { status: 400, code: 'INVALID_CANCELLATION_TIERS', details: ['0', '1'] }
    const { user } = renderRules(store)
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Hold time'), '20')
    await user.click(saveButton())
    expect(
      await screen.findByText(
        'The cancellation fees cannot be saved: two tiers share a threshold or a fee is over 100%.',
      ),
    ).toBeInTheDocument()
    expect(threshold(1)).toHaveAttribute('aria-invalid', 'true')
    expect(threshold(2)).toHaveAttribute('aria-invalid', 'true')
    expect(threshold(3)).toHaveAttribute('aria-invalid', 'false')
    expect(cell('Hold time')).toHaveValue('20 min')

    store.state.failNext = {
      status: 400,
      code: 'VALIDATION_FAILED',
      details: ['lateCancel.depositMinor must be greater than 0 while the rule is on'],
    }
    await user.click(saveButton())
    expect(await screen.findByText('A rule that is on needs a deposit above zero.')).toBeInTheDocument()
    expect(cell('Deposit')).toHaveAttribute('aria-invalid', 'true')

    store.state.failNext = { status: 400, code: 'INVALID_CANCELLATION_TIERS', details: ['noShow'] }
    await user.click(saveButton())
    expect(await screen.findByText('Enter a fee from 0 to 100%.')).toBeInTheDocument()
    expect(cell('No-show fee')).toHaveAttribute('aria-invalid', 'true')
  })

  it('asks for a deposit at once when the rule is on, and keeps an invalid value editable while it is off', async () => {
    const { user, store } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Deposit'), '0')
    await user.click(saveButton())
    expect(await screen.findByText('A rule that is on needs a deposit above zero.')).toBeInTheDocument()
    expect(store.saved).toHaveLength(0)

    await retype(user, cell('Period'), '400')
    await retype(user, cell('Count'), '0')
    await user.click(saveButton())
    expect(await screen.findByText('Enter 1 to 365 days.')).toBeInTheDocument()
    expect(cell('Period')).toBeEnabled()
    expect(store.saved).toHaveLength(0)
  })

  it('reads a unit only in its own words', async () => {
    const { user } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Hold time'), '10 h')
    expect(cell('Hold time')).toHaveValue('10 h')
    await retype(user, threshold(1), '30 min')
    await retype(user, cell('Period'), '2 dny')
    expect(cell('Period')).toHaveValue('2 days')
    await user.click(saveButton())

    expect(await screen.findByText('Enter 5 to 60 minutes.')).toBeInTheDocument()
    expect(cell('Hold time')).toHaveAttribute('aria-invalid', 'true')
    expect(threshold(1)).toHaveAttribute('aria-invalid', 'true')
    expect(cell('Period')).toHaveAttribute('aria-invalid', 'false')
  })

  it('re-sorts the tiers on blur, keeping each row and the focus', async () => {
    const { user } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    const moved = threshold(3)
    await retype(user, moved, '48')
    expect(thresholds().map((input) => input.getAttribute('value'))).toEqual(['48 h', '24 h', '12 h'])
    expect(threshold(1)).toBe(moved)
    expect(fee(1)).toHaveValue('75 %')
    expect(fee(1)).toHaveFocus()
  })

  it('shows a refusal without details as a toast only', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    store.state.failNext = { status: 409, code: 'CATALOGUE_ITEM_ARCHIVED' }
    const { user } = renderRules(store)
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Hold time'), '30')
    await user.click(saveButton())

    expect(await screen.findByText('The sport or court is archived. Restore it first.')).toBeInTheDocument()
    expect(cell('Hold time')).toHaveValue('30 min')
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
  })

  it('offers a reload when the rules were saved meanwhile, and keeps the edits until then', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    store.state.failNext = { status: 409, code: 'CONFLICT' }
    const { user } = renderRules(store)
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Hold time'), '30')
    await user.click(saveButton())
    const toast = await screen.findByRole('alert')
    expect(toast).toHaveTextContent('Someone else changed this in the meantime.')
    expect(cell('Hold time')).toHaveValue('30 min')

    store.state.rules = { ...store.state.rules, holdMinutes: 45 }
    await user.click(within(toast).getByRole('button', { name: 'Reload' }))
    await waitFor(() => {
      expect(cell('Hold time')).toHaveValue('45 min')
    })
    expect(saveButton()).toBeDisabled()
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('turns the repeat-canceller rule off at 0 and keeps its values', async () => {
    const { user } = renderRules()
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Count'), '0')

    const lateCancel = card('Repeat late cancellations')
    expect(lateCancel.getByText('Off')).toBeInTheDocument()
    expect(lateCancel.getByText('0 = the rule is not used')).toBeInTheDocument()
    expect(cell('Period')).toBeDisabled()
    expect(cell('Deposit')).toBeDisabled()
    expect(cell('Deposit')).toHaveValue('CZK 1,000')
  })

  it('reads "Saving…" while the save takes a moment', async () => {
    const store = rulesStore(jihRules([TENIS], []))
    const release = vi.fn()
    store.state.hold = new Promise<void>((resolve) => {
      release.mockImplementation(resolve)
    })
    const { user } = renderRules(store)
    await screen.findByRole('heading', { name: 'Booking rules', level: 1 })

    await retype(user, cell('Hold time'), '25')
    await user.click(saveButton())

    const saving = await screen.findByRole('button', { name: 'Saving…' })
    expect(saving).toBeDisabled()
    expect(saving).toHaveAttribute('aria-busy', 'true')
    release()
    expect(await screen.findByText('The booking rules are saved.')).toBeInTheDocument()
  })

  it('is for centre admins only: reception gets the forbidden page, an admin the rules', async () => {
    renderRules(undefined, 'reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Booking rules' })).not.toBeInTheDocument()

    renderRules()
    expect(await screen.findByRole('heading', { name: 'Booking rules', level: 1 })).toBeInTheDocument()
  })
})
