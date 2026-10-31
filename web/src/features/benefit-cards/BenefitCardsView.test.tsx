import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { benefitStore, multiSport, septemberReport, SQUASH, TENIS_ACTIVITY } from 'src/test/mocks/benefitCards.mock'
import { rulesWithCheckInOn } from 'src/test/mocks/bookingRules.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { BenefitCardsView } from './BenefitCardsView'

type User = ReturnType<typeof userEvent.setup>

const NOW = new Date('2026-10-20T10:00:00Z')

const renderScreen = (store = benefitStore(), role: 'centre_admin' | 'reception' = 'centre_admin') => {
  server.use(
    meHandler(() => staffMe(role)),
    rulesWithCheckInOn,
    ...store.handlers,
  )
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <BenefitCardsView />
    </RequireStaff>,
  )
  return { user, store }
}

const card = async (name: string) => within(await screen.findByRole('region', { name }))
const rowOf = (control: HTMLElement) => {
  const row = control.closest('.MuiInputBase-root')?.parentElement
  if (!row) throw new Error('The control is not in a row.')
  return within(row)
}
const statusOf = (control: HTMLElement) => rowOf(control).getByRole('status')
const retype = async (user: User, input: HTMLElement, text: string) => {
  await user.clear(input)
  if (text !== '') await user.type(input, text)
  await user.tab()
}

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

describe('BenefitCardsView', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('draws each provider with its toggle, name, mark and minutes; an uncovered sport reads "not covered"', async () => {
    renderScreen()

    expect(await screen.findByRole('heading', { name: 'Benefit cards', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    const provider = await card('MultiSport')
    expect(provider.getByRole('switch', { name: 'We accept: MultiSport' })).toBeChecked()
    expect(provider.getByRole('textbox', { name: 'Name' })).toHaveValue('MultiSport')
    expect(provider.getByRole('textbox', { name: 'Mark in the calendar' })).toHaveValue('MS')
    expect(provider.getByRole('textbox', { name: 'Squash: minutes per card' })).toHaveValue('30 min')
    const tenis = provider.getByRole('textbox', { name: 'Tenis: minutes per card' })
    expect(tenis).toHaveValue('')
    expect(tenis).toHaveAttribute('placeholder', 'not covered')
    expect(provider.getByText('Tenis')).toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
    expect(provider.getByText('Squash')).not.toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
    expect(await card('Studentská potvrzení')).toBeTruthy()
  })

  it('is not for reception', async () => {
    renderScreen(benefitStore(), 'reception')

    expect(await screen.findByRole('heading', { name: /permission|access/i })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Benefit cards', level: 1 })).not.toBeInTheDocument()
  })

  it('saves a coverage cell by itself with the loader, then the check, and clears the check after its hold', async () => {
    const { user, store } = renderScreen()
    let release: () => void = () => undefined
    store.state.hold = new Promise<void>((resolve) => {
      release = resolve
    })

    const provider = await card('MultiSport')
    const tenis = provider.getByRole('textbox', { name: 'Tenis: minutes per card' })
    await retype(user, tenis, '45')

    expect(tenis).toHaveValue('45 min')
    await waitFor(() => {
      expect(store.coverage).toEqual([{ activityId: TENIS_ACTIVITY.id, minutesPerCard: 45 }])
    })
    await advance(300)
    expect(statusOf(tenis)).toHaveTextContent('Saving…')

    release()
    await advance(400)
    await waitFor(() => {
      expect(statusOf(tenis)).toHaveTextContent('Saved')
    })
    await waitFor(() => {
      expect(provider.getByText('Tenis')).not.toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
    })
    await advance(3000)
    expect(statusOf(tenis)).toHaveTextContent('')
  })

  it('clears the coverage with an empty cell, and saves nothing for the same value retyped', async () => {
    const { user, store } = renderScreen()

    const provider = await card('MultiSport')
    const squash = provider.getByRole('textbox', { name: 'Squash: minutes per card' })
    await retype(user, squash, '30')
    expect(squash).toHaveValue('30 min')
    expect(store.coverage).toEqual([])

    await retype(user, squash, '')
    await waitFor(() => {
      expect(store.coverage).toEqual([{ activityId: SQUASH.id, minutesPerCard: null }])
    })
  })

  it('refuses minutes out of range in the cell, without a request; the X returns to the field', async () => {
    const { user, store } = renderScreen()

    const provider = await card('MultiSport')
    const squash = provider.getByRole('textbox', { name: 'Squash: minutes per card' })
    await retype(user, squash, '0')

    const fix = await rowOf(squash).findByRole('button', { name: 'Fix the value' })
    expect(store.coverage).toEqual([])
    expect(squash).toHaveValue('0')
    expect(squash).toHaveAttribute('aria-invalid', 'true')
    expect(statusOf(squash)).toHaveTextContent('Enter 1 to 480 minutes.')
    await user.click(fix)
    expect(squash).toHaveFocus()
  })

  it('keeps the value of a failed save; a click on the X saves it again', async () => {
    const { user, store } = renderScreen()
    store.state.failNext = { status: 0, code: 'VALIDATION_FAILED' }

    const provider = await card('MultiSport')
    const squash = provider.getByRole('textbox', { name: 'Squash: minutes per card' })
    await retype(user, squash, '60')

    const retry = await rowOf(squash).findByRole('button', { name: 'Try saving again' })
    expect(squash).toHaveValue('60 min')
    expect(statusOf(squash)).toHaveTextContent('Saving failed. Please try again.')

    await user.click(retry)
    await waitFor(() => {
      expect(statusOf(squash)).toHaveTextContent('Saved')
    })
    expect(store.coverage).toHaveLength(2)
  })

  it('shows a taken name at its field and keeps the card title at the saved name', async () => {
    const { user, store } = renderScreen()
    store.state.failNext = { status: 409, code: 'BENEFIT_PROVIDER_NAME_TAKEN' }

    const provider = await card('MultiSport')
    const name = provider.getByRole('textbox', { name: 'Name' })
    await retype(user, name, 'Studentská potvrzení')

    await waitFor(() => {
      expect(statusOf(name)).toHaveTextContent('You already use this name at this centre.')
    })
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(provider.getByRole('heading', { name: 'MultiSport' })).toBeInTheDocument()
  })

  it('renames the card once the name is saved', async () => {
    const { user, store } = renderScreen()

    const provider = await card('MultiSport')
    await retype(user, provider.getByRole('textbox', { name: 'Name' }), '  MultiSport Plus ')

    expect(await screen.findByRole('heading', { name: 'MultiSport Plus' })).toBeInTheDocument()
    expect(store.patched).toEqual([{ name: 'MultiSport Plus' }])
  })

  it('saves the toggle by itself', async () => {
    const { user, store } = renderScreen()

    const provider = await card('MultiSport')
    await user.click(provider.getByRole('switch', { name: 'We accept: MultiSport' }))

    await waitFor(() => {
      expect(store.patched).toEqual([{ enabled: false }])
    })
    expect(provider.getByRole('switch', { name: 'We accept: MultiSport' })).not.toBeChecked()
  })

  it('disables the toggle under check-in off, with its reason and the way to the rules', async () => {
    const off = { ...multiSport, enabled: false }
    renderScreen(benefitStore({ providers: [off], checkInOff: true }))

    const provider = await card('MultiSport')
    expect(provider.getByRole('switch', { name: 'We accept: MultiSport' })).toBeDisabled()
    expect(provider.getByText('Benefit cards need check-in turned on.')).toBeInTheDocument()
    expect(provider.getByRole('link', { name: 'Booking rules' })).toHaveAttribute('href', '/admin/booking-rules')
    expect(provider.getByRole('textbox', { name: 'Name' })).toBeEnabled()
  })

  it('turns the toggle back when check-in went off in another session, and explains it', async () => {
    const off = { ...multiSport, enabled: false }
    const { user, store } = renderScreen(benefitStore({ providers: [off] }))
    store.state.failNext = { status: 409, code: 'BENEFIT_NEEDS_CHECK_IN' }

    const provider = await card('MultiSport')
    const toggle = provider.getByRole('switch', { name: 'We accept: MultiSport' })
    await user.click(toggle)

    expect(await provider.findByText('Benefit cards need check-in turned on.')).toBeInTheDocument()
    await waitFor(() => {
      expect(toggle).not.toBeChecked()
    })
  })

  describe('adding a provider', () => {
    const open = async (user: User) => {
      await user.click(await screen.findByRole('button', { name: 'Add a provider' }))
      return within(await screen.findByRole('dialog', { name: 'Add a provider' }))
    }

    it('validates the name and the mark, then adds the provider turned off', async () => {
      const { user, store } = renderScreen()

      const dialog = await open(user)
      expect(dialog.getByText('The provider is added turned off.')).toBeInTheDocument()
      await user.click(dialog.getByRole('button', { name: 'Add' }))
      expect(await dialog.findAllByText('This field is required.')).toHaveLength(2)
      expect(store.created).toEqual([])

      await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Benefit Plus')
      await user.type(dialog.getByRole('textbox', { name: 'Mark in the calendar' }), 'BP')
      await user.click(dialog.getByRole('button', { name: 'Add' }))

      expect(await screen.findByText('Provider Benefit Plus is added.')).toBeInTheDocument()
      expect(store.created).toEqual([{ name: 'Benefit Plus', mark: 'BP' }])
      const added = await card('Benefit Plus')
      expect(added.getByRole('switch', { name: 'We accept: Benefit Plus' })).not.toBeChecked()
    })

    it('shows a taken name under its field and stays open', async () => {
      const { user, store } = renderScreen()
      store.state.failNext = { status: 409, code: 'BENEFIT_PROVIDER_NAME_TAKEN' }

      const dialog = await open(user)
      await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'MultiSport')
      await user.type(dialog.getByRole('textbox', { name: 'Mark in the calendar' }), 'MS')
      await user.click(dialog.getByRole('button', { name: 'Add' }))

      expect(await dialog.findByText('You already use this name at this centre.')).toBeInTheDocument()
      expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('MultiSport')
    })

    it('says so with a toast at the limit of providers', async () => {
      const { user, store } = renderScreen()
      store.state.failNext = { status: 409, code: 'BENEFIT_PROVIDER_LIMIT_REACHED' }

      const dialog = await open(user)
      await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Twenty-first')
      await user.type(dialog.getByRole('textbox', { name: 'Mark in the calendar' }), 'TF')
      await user.click(dialog.getByRole('button', { name: 'Add' }))

      expect(await screen.findByText('A centre can have at most 20 providers.')).toBeInTheDocument()
    })
  })

  it('shows the report of the last finished month under the cards', async () => {
    renderScreen(benefitStore(undefined, { '2026-09': septemberReport }))

    expect(await screen.findByRole('region', { name: 'Monthly visits report' })).toBeInTheDocument()
    expect(await screen.findByRole('cell', { name: '119' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /September 2026/ })).toBeInTheDocument()
  })
})
