import { fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { ADMIN_CREDIT_ROUTE } from 'src/app/routes'
import { creditSettingsStore } from 'src/test/mocks/creditSettings.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CreditSettingsView } from './CreditSettingsView'

import type { CreditSettingsDto } from 'src/api/model'

const open = async (settings: Partial<CreditSettingsDto> = {}) => {
  const store = creditSettingsStore(settings)
  server.use(
    meHandler(() => staffMe('centre_admin')),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(<CreditSettingsView />)
  await screen.findByRole('region', { name: 'Credit top-up' })
  return { store, user }
}

const amounts = () => screen.getAllByRole('textbox', { name: 'Amount' })

const replace = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) => {
  await user.clear(input)
  await user.type(input, text)
  await user.tab()
}

describe('Produkty · Kredit (G-KC7)', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('shows the seeded rules with no save button, under the tabs of "Produkty"', async () => {
    await open()
    expect(screen.getByRole('heading', { name: 'Products', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Credit' })).toHaveAttribute('href', ADMIN_CREDIT_ROUTE)
    expect(screen.getByRole('link', { name: 'Passes' })).toBeInTheDocument()
    expect(amounts().map((input) => (input as HTMLInputElement).value)).toEqual(['500', '1,000', '2,000', '5,000'])
    expect(screen.getByRole('textbox', { name: 'Lowest amount' })).toHaveValue('100')
    expect(screen.getByRole('textbox', { name: 'Highest amount' })).toHaveValue('20,000')
    expect(screen.getByRole('textbox', { name: 'Credit validity' })).toHaveValue('12')
    expect(screen.getByRole('switch', { name: 'Never expires' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Unused credit can be paid out' })).not.toBeChecked()
    expect(screen.getByText('Applies online and at reception.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/iu })).not.toBeInTheDocument()
  })

  it('saves an amount on blur, in the whole list, and reports it to the status', async () => {
    const { store, user } = await open()
    const [, second] = amounts()
    if (!second) throw new Error('no second amount')

    await replace(user, second, '1500')

    await waitFor(() => {
      expect(store.writes).toEqual([{ presetsMinor: [50000, 150000, 200000, 500000] }])
    })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(second).toHaveValue('1,500')
  })

  it('adds an amount only once it holds a valid one, and removes one', async () => {
    const { store, user } = await open()

    await user.click(screen.getByRole('button', { name: 'Add an amount' }))
    const added = amounts().at(-1)
    if (!added) throw new Error('no new row')
    expect(added).toHaveFocus()
    await user.tab()
    expect(store.writes).toEqual([])

    await replace(user, added, '750')
    await waitFor(() => {
      expect(store.writes).toEqual([{ presetsMinor: [50000, 100000, 200000, 500000, 75000] }])
    })

    await user.click(screen.getByRole('button', { name: /^Remove CZK.1,000$/u }))
    expect(amounts()).toHaveLength(4)
    await waitFor(() => {
      expect(store.writes.at(-1)).toEqual({ presetsMinor: [50000, 200000, 500000, 75000] })
    })
  })

  it('removes a row that holds nothing without saving, and stops at six amounts', async () => {
    const { store, user } = await open({ presetsMinor: [100, 200, 300, 400, 500] })

    await user.click(screen.getByRole('button', { name: 'Add an amount' }))
    expect(screen.queryByRole('button', { name: 'Add an amount' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove the empty amount' }))

    expect(screen.getByRole('button', { name: 'Add an amount' })).toHaveFocus()
    expect(store.writes).toEqual([])
  })

  it('refuses a repeated or an emptied amount with the X, keeping what was typed', async () => {
    const { store, user } = await open()
    const [first] = amounts()
    if (!first) throw new Error('no amount')

    await replace(user, first, '1000')
    expect(await screen.findByRole('button', { name: 'Fix the value' })).toBeInTheDocument()
    expect(first).toHaveValue('1000')
    expect(first).toHaveAttribute('aria-invalid', 'true')
    expect(await screen.findByText('You already offer this amount.')).toBeInTheDocument()
    expect(store.writes).toEqual([])
  })

  it('takes digits only, and a paste only as its number (numberInput)', async () => {
    const { user } = await open()
    const [first] = amounts()
    const lowest = screen.getByRole('textbox', { name: 'Lowest amount' })
    const months = screen.getByRole('textbox', { name: 'Credit validity' })
    if (!first) throw new Error('no amount')

    for (const input of [first, lowest, months]) {
      expect(input).toHaveAttribute('inputmode', 'numeric')
      await user.clear(input)
      await user.type(input, '1a2,')
      expect(input).toHaveValue('12')
      await user.clear(input)
      await user.paste('12,5')
      expect(input).toHaveValue('')
    }
    await user.click(first)
    await user.paste('300 CZK')
    expect(first).toHaveValue('300')
  })

  it('switching a custom amount off hides the limits and saves; on brings them back from the answer', async () => {
    const { store, user } = await open({ customAllowed: false, customMinMinor: null, customMaxMinor: null })
    const toggle = screen.getByRole('switch', { name: 'Customers can enter another amount' })
    expect(screen.queryByRole('textbox', { name: 'Lowest amount' })).not.toBeInTheDocument()

    await user.click(toggle)

    expect(await screen.findByRole('textbox', { name: 'Lowest amount' })).toHaveValue('100')
    expect(store.writes).toEqual([{ customAllowed: true }])

    await user.click(toggle)

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Lowest amount' })).not.toBeInTheDocument()
    })
    expect(store.writes.at(-1)).toEqual({ customAllowed: false })
  })

  it('a highest amount below the lowest shows the X with the reason, and goes through once the lowest moves', async () => {
    const { store, user } = await open()
    const lowest = screen.getByRole('textbox', { name: 'Lowest amount' })
    const highest = screen.getByRole('textbox', { name: 'Highest amount' })

    await replace(user, highest, '50')

    expect(await screen.findByText('The highest amount can’t be lower than the lowest.')).toBeInTheDocument()
    expect(highest).toHaveValue('50')
    expect(highest).toHaveAttribute('aria-invalid', 'true')
    expect(store.writes).toEqual([])

    await replace(user, lowest, '40')

    await waitFor(() => {
      expect(store.writes).toEqual([{ customMinMinor: 4000 }, { customMaxMinor: 5000 }])
    })
    await waitFor(() => {
      expect(highest).toHaveAttribute('aria-invalid', 'false')
    })
  })

  it('a value the api refuses keeps what was typed, and a failure offers a retry', async () => {
    const { store, user } = await open()
    const highest = screen.getByRole('textbox', { name: 'Highest amount' })
    store.fail.next = { status: 400, code: 'VALIDATION_FAILED' }

    await replace(user, highest, '30000')

    expect(await screen.findByRole('button', { name: 'Fix the value' })).toBeInTheDocument()
    expect(highest).toHaveAttribute('aria-invalid', 'true')

    store.fail.next = { status: 500, code: 'VALIDATION_FAILED' }
    await replace(user, highest, '31000')

    const retry = await screen.findByRole('button', { name: 'Try saving again' })
    fireEvent.click(retry)
    await waitFor(() => {
      expect(store.state.settings.customMaxMinor).toBe(3100000)
    })
  })

  it('says when an amount is zero or too large, and takes one right at the limit', async () => {
    const { store, user } = await open()
    const [first] = amounts()
    const highest = screen.getByRole('textbox', { name: 'Highest amount' })
    if (!first) throw new Error('no amount')

    await replace(user, first, '0')
    expect(await screen.findByText('Enter an amount above 0.')).toBeInTheDocument()

    await replace(user, first, '20000001')
    expect(await screen.findByText('The amount can be at most CZK 20,000,000.')).toBeInTheDocument()

    await replace(user, highest, '480022323')
    expect(await screen.findAllByText('The amount can be at most CZK 20,000,000.')).toHaveLength(2)
    expect(store.writes).toEqual([])

    await replace(user, highest, '20000000')
    await waitFor(() => {
      expect(store.writes).toEqual([{ customMaxMinor: 2_000_000_000 }])
    })
  })

  it('months: outside 3 to 120 is refused, "Never expires" saves null and hides the field', async () => {
    const { store, user } = await open()
    const months = screen.getByRole('textbox', { name: 'Credit validity' })

    await replace(user, months, '2')
    expect(await screen.findByText('Enter 3 to 120 months.')).toBeInTheDocument()
    expect(store.writes).toEqual([])

    await replace(user, months, '24')
    await waitFor(() => {
      expect(store.writes).toEqual([{ expiryMonths: 24 }])
    })

    await user.click(screen.getByRole('switch', { name: 'Never expires' }))

    expect(screen.queryByRole('textbox', { name: 'Credit validity' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(store.writes.at(-1)).toEqual({ expiryMonths: null })
    })
  })

  it('turning "Never expires" off starts no rule until the field holds the months', async () => {
    const { store, user } = await open({ expiryMonths: null })
    const never = screen.getByRole('switch', { name: 'Never expires' })
    expect(never).toBeChecked()

    await user.click(never)

    const months = screen.getByRole('textbox', { name: 'Credit validity' })
    expect(months).toHaveValue('')
    expect(store.writes).toEqual([])

    await user.click(never)
    expect(store.writes).toEqual([])
    await user.click(never)

    await replace(user, screen.getByRole('textbox', { name: 'Credit validity' }), '12')
    await waitFor(() => {
      expect(store.writes).toEqual([{ expiryMonths: 12 }])
    })

    await user.click(never)
    await waitFor(() => {
      expect(store.writes.at(-1)).toEqual({ expiryMonths: null })
    })
  })

  it('the payout switch saves both ways', async () => {
    const { store, user } = await open()
    const payout = screen.getByRole('switch', { name: 'Unused credit can be paid out' })

    await user.click(payout)
    await waitFor(() => {
      expect(store.writes).toEqual([{ payoutAllowed: true }])
    })
    await user.click(payout)
    await waitFor(() => {
      expect(store.writes.at(-1)).toEqual({ payoutAllowed: false })
    })
  })

  it('with nothing offered the caption says nobody can top up, and returns once an amount is saved', async () => {
    const { user } = await open({ presetsMinor: [], customAllowed: false })
    expect(screen.getByText('Neither customers nor reception can top up right now.')).toBeInTheDocument()
    expect(screen.queryByText('Applies online and at reception.')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add an amount' }))
    const added = amounts().at(-1)
    if (!added) throw new Error('no new row')
    await user.type(added, '500')
    await user.tab()

    expect(await screen.findByText('Applies online and at reception.')).toBeInTheDocument()
  })
})
