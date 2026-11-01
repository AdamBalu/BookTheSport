import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { ADMIN_PRODUCTS_ROUTE } from 'src/app/routes'
import { RequireStaff } from 'src/auth/RequireStaff'
import { catalogueStore, SQUASH } from 'src/test/mocks/catalogue.mock'
import { clenove, groupsStore, membershipGroup, vsichni } from 'src/test/mocks/customerGroups.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { jaro, leto, mix8, productsStore, yearly } from 'src/test/mocks/products.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ProductsView } from './ProductsView'

type Options = {
  tab?: string
  store?: ReturnType<typeof productsStore>
  groups?: Parameters<typeof groupsStore>[0]
  role?: 'centre_admin' | 'reception'
}

const renderProducts = ({
  tab = 'passes',
  store = productsStore(),
  groups = [vsichni, clenove, membershipGroup],
  role = 'centre_admin',
}: Options = {}) => {
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
    ...catalogueStore().handlers,
    ...groupsStore(groups).handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route
        path={ADMIN_PRODUCTS_ROUTE}
        element={
          <RequireStaff minRole="centre_admin">
            <ProductsView />
          </RequireStaff>
        }
      />
    </Routes>,
    { route: `/admin/products/${tab}` },
  )
  return { user, store }
}

const PRODUCT = (id: string) => `/api/products/${id}`

describe('ProductsView', () => {
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-30T10:00:00.000Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists the passes with what they hold and the sold count; there is no save button', async () => {
    renderProducts()

    const list = within(await screen.findByRole('radiogroup', { name: 'Products' }))
    expect(list.getByText('5× squash, 1× sauna')).toBeInTheDocument()
    expect(list.getByText('10× squash · 6 months')).toBeInTheDocument()
    expect(list.getByText('Reception only · 3 months')).toBeInTheDocument()
    expect(list.getByText(/3,200/)).toBeInTheDocument()

    expect(screen.getByText('On sale · 41 sold')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Passes' })).toHaveAttribute('aria-current', 'page')
  })

  it('is not shown to reception', async () => {
    renderProducts({ role: 'reception' })

    expect(await screen.findByText(/You do not have access/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Products' })).not.toBeInTheDocument()
  })

  it('saves one field at a time, with the check beside it', async () => {
    const { user, store } = renderProducts()
    const price = await screen.findByRole('textbox', { name: 'Price' })

    await user.clear(price)
    await user.type(price, '1800')
    await user.tab()

    await waitFor(() => {
      expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([{ priceMinor: 180_000 }])
    })
    expect(price).toHaveValue('1 800')
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  it('takes nothing but digits in a price and in the uses', async () => {
    const { user } = renderProducts()
    const uses = await screen.findByRole('textbox', { name: 'Uses of Squash' })

    await user.type(uses, 'x-')

    expect(uses).toHaveValue('5')
    expect(uses).toHaveAttribute('inputmode', 'numeric')
    expect(screen.getByRole('textbox', { name: 'Price' })).toHaveAttribute('inputmode', 'decimal')
    expect(screen.getByText('CZK')).toBeInTheDocument()
  })

  it('keeps a refused value in the field, with the reason on the X, and returns to it', async () => {
    const { user, store } = renderProducts()
    const name = await screen.findByRole('textbox', { name: 'Name' })

    store.fail.next = { status: 400, code: 'PRODUCT_INVALID' }
    await user.clear(name)
    await user.type(name, 'Jiný')
    await user.tab()

    const fix = await screen.findByRole('button', { name: 'Fix the value' })
    expect(name).toHaveValue('Jiný')
    expect(name).toBeInvalid()
    await user.hover(fix)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('These details do not fit this product.')
    await user.click(fix)
    expect(name).toHaveFocus()
  })

  it.each([
    ['480022323', 'The price can be at most CZK 100,000.'],
    ['12345678901234', 'The price can be at most CZK 100,000.'],
    ['100000.01', 'The price can be at most CZK 100,000.'],
    ['0', 'Enter a price above 0.'],
    ['1.2.3', 'Enter the price as a number, e.g. 50 or 12.50.'],
  ])('says what is wrong with the price %s', async (typed, message) => {
    const { user, store } = renderProducts()
    const price = await screen.findByRole('textbox', { name: 'Price' })

    await user.clear(price)
    await user.type(price, typed)
    await user.tab()

    await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(message)
    expect(price).toHaveValue(typed)
    expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([])
  })

  it('takes a price right at the limit, and asks for an emptied one', async () => {
    const { user, store } = renderProducts()
    const price = await screen.findByRole('textbox', { name: 'Price' })

    await user.clear(price)
    await user.tab()
    await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Enter the price.')

    await user.type(price, '100000')
    await user.tab()
    await waitFor(() => {
      expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([{ priceMinor: 10_000_000 }])
    })
  })

  it('calls a voucher’s price its value when refusing it, in the editor and the dialog', async () => {
    const { user } = renderProducts({ tab: 'vouchers' })
    const value = await screen.findByRole('textbox', { name: 'Value' })

    await user.clear(value)
    await user.type(value, '480022323')
    await user.tab()
    await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('The value can be at most CZK 100,000.')
    await user.unhover(screen.getByRole('button', { name: 'Fix the value' }))

    await user.click(screen.getByRole('button', { name: 'New voucher' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New voucher' }))
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    expect(await dialog.findByText('Enter the value.')).toBeInTheDocument()
    await user.type(dialog.getByRole('textbox', { name: 'Value' }), '0')
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    expect(await dialog.findByText('Enter a value above 0.')).toBeInTheDocument()
  })

  it('names the limit of a too large price and of too many uses in the new pass dialog', async () => {
    const { user, store } = renderProducts()

    await user.click(await screen.findByRole('button', { name: 'New pass' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New pass' }))
    await user.type(dialog.getByRole('textbox', { name: 'Price' }), '480022323')
    await user.type(dialog.getByRole('textbox', { name: /^Uses of/ }), '1000')
    await user.click(dialog.getByRole('button', { name: 'Create' }))

    expect(await dialog.findByText('The price can be at most CZK 100,000.')).toBeInTheDocument()
    expect(dialog.getByText('Enter a number of uses from 1 to 999.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/products')).toEqual([])
  })

  it.each([
    ['1667', 'The number of hours can be at most 1,666.'],
    ['480022323', 'The number of hours can be at most 1,666.'],
    ['0', 'Enter a number of hours above 0.'],
    ['1.2.3', 'Enter the hours as a number, e.g. 2 or 1.5.'],
  ])('says what is wrong with the free hours %s', async (typed, message) => {
    const { user, store } = renderProducts({ tab: 'memberships' })
    const hours = await screen.findByRole('textbox', { name: 'Per period' })

    await user.clear(hours)
    await user.type(hours, typed)
    await user.tab()

    await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(message)
    expect(store.writes('PATCH', PRODUCT(yearly.id))).toEqual([])
  })

  it('offers a failed save again on the X', async () => {
    const { user, store } = renderProducts()
    const online = await screen.findByRole('switch', { name: 'Sell online' })

    store.fail.next = { status: 500, code: 'INTERNAL' }
    await user.click(online)

    await user.click(await screen.findByRole('button', { name: 'Try saving again' }))

    await waitFor(() => {
      expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([{ soldOnline: false }, { soldOnline: false }])
    })
  })

  it('saves the whole list of services once a new row is finished, and a removed row at once', async () => {
    const { user, store } = renderProducts()
    const url = `${PRODUCT(mix8.id)}/items`

    await user.click(await screen.findByRole('button', { name: 'Add a service' }))
    await user.click(screen.getByRole('button', { name: /Choose a service/ }))
    await user.click(await screen.findByRole('option', { name: 'Padel' }))
    expect(store.writes('PUT', url)).toEqual([])

    await user.type(screen.getByRole('textbox', { name: 'Uses of Padel' }), '2')
    await user.tab()
    await waitFor(() => {
      expect(store.writes('PUT', url)).toHaveLength(1)
    })
    const saved = store.writes('PUT', url)[0] as { items: { uses: number }[] }
    expect(saved.items.map((row) => row.uses)).toEqual([5, 1, 2])

    await user.click(screen.getByRole('button', { name: 'Remove Padel' }))
    await waitFor(() => {
      expect(store.writes('PUT', url)).toHaveLength(2)
    })
  })

  it('has no way to remove the last service', async () => {
    const { user } = renderProducts()

    await user.click(await screen.findByRole('radio', { name: /Squash 10×/ }))

    await screen.findByRole('textbox', { name: 'Uses of Squash' })
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument()
  })

  it('reads the validity from a dropdown, and a date saves only once picked', async () => {
    const { user, store } = renderProducts()
    const url = PRODUCT(mix8.id)

    await user.click(await screen.findByRole('button', { name: /^Valid from purchase/ }))
    await user.click(await screen.findByRole('option', { name: 'No limit' }))
    await waitFor(() => {
      expect(store.writes('PATCH', url)).toEqual([{ validityMonths: null, validUntilDate: null }])
    })

    await user.click(screen.getByRole('button', { name: /^Valid from purchase/ }))
    await user.click(await screen.findByRole('option', { name: 'Until a date' }))
    expect(await screen.findByRole('button', { name: /^Valid until/ })).toBeInTheDocument()
    expect(store.writes('PATCH', url)).toHaveLength(1)
  })

  it('archives after asking once, and the tail restores it', async () => {
    const { user, store } = renderProducts()

    await user.click(await screen.findByRole('button', { name: 'Archive' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Archive Mix 8?' }))
    expect(dialog.getByText('It stops being sold. What customers have already bought stays valid.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Archive' }))

    await waitFor(() => {
      expect(store.calls.some((call) => call.path === `${PRODUCT(mix8.id)}/archive`)).toBe(true)
    })
    await user.click(await screen.findByRole('button', { name: 'Archived (2)' }))
    expect(screen.getByText('5× squash · 12 sold')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Restore Zima 5×' }))
    await waitFor(() => {
      expect(store.calls.some((call) => call.path.endsWith('/restore'))).toBe(true)
    })
  })

  it('creates a pass through the dialog; VAT has nothing preselected and missing fields say so', async () => {
    const { user, store } = renderProducts()

    await user.click(await screen.findByRole('button', { name: 'New pass' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New pass' }))
    expect(dialog.getByRole('button', { name: /^VAT/ })).toHaveTextContent('Choose a rate')

    await user.click(dialog.getByRole('button', { name: 'Create' }))
    expect(await dialog.findByText('Enter the name.')).toBeInTheDocument()
    expect(dialog.getByText('Enter the price.')).toBeInTheDocument()
    expect(dialog.getByText('Choose the VAT rate.')).toBeInTheDocument()
    expect(dialog.getByText('Choose a service.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/products')).toEqual([])

    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Mix 8')
    await user.click(dialog.getByRole('button', { name: /^Service/ }))
    await user.click(await screen.findByRole('option', { name: 'Squash' }))
    await user.type(dialog.getByRole('textbox', { name: /^Uses of/ }), '5')
    await user.type(dialog.getByRole('textbox', { name: 'Price' }), '1800')
    await user.click(dialog.getByRole('button', { name: /^VAT/ }))
    await user.click(await screen.findByRole('option', { name: '12%' }))
    await user.click(dialog.getByRole('button', { name: 'Create' }))

    await waitFor(() => {
      expect(store.writes('POST', '/api/products')).toEqual([
        {
          kind: 'pass',
          name: 'Mix 8',
          priceMinor: 180_000,
          soldOnline: true,
          soldAtDesk: true,
          vatRateBp: 1200,
          items: [{ activityId: SQUASH, uses: 5 }],
        },
      ])
    })
    expect(await screen.findByText('Created: Mix 8')).toBeInTheDocument()
  })

  it('surfaces a refused creation as a toast and keeps the dialog', async () => {
    const { user, store } = renderProducts({ tab: 'vouchers' })

    await user.click(await screen.findByRole('button', { name: 'New voucher' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New voucher' }))
    expect(dialog.queryByRole('button', { name: /^VAT/ })).not.toBeInTheDocument()
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Poukaz')
    await user.type(dialog.getByRole('textbox', { name: 'Value' }), '500')

    store.fail.next = { status: 400, code: 'PRODUCT_INVALID' }
    await user.click(dialog.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText('These details do not fit this product.')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'New voucher' })).toBeInTheDocument()
  })

  it('saves a membership’s free hours as a pair, and only with both', async () => {
    const { user, store } = renderProducts({ tab: 'memberships' })
    const url = PRODUCT(yearly.id)

    expect(await screen.findByRole('textbox', { name: 'Book ahead' })).toHaveValue('21')
    const hours = screen.getByRole('textbox', { name: 'Per period' })
    expect(hours).toHaveValue('2')

    await user.clear(hours)
    await user.type(hours, '1,5')
    await user.tab()
    await waitFor(() => {
      expect(store.writes('PATCH', url)).toEqual([
        { freeTimeActivityId: yearly.freeTimeActivityId, freeMinutesPerPeriod: 90 },
      ])
    })

    await user.click(screen.getByRole('button', { name: /^Free hours/ }))
    await user.click(await screen.findByRole('option', { name: 'None' }))
    await waitFor(() => {
      expect(store.writes('PATCH', url)).toHaveLength(2)
    })
    expect(store.writes('PATCH', url)[1]).toEqual({ freeTimeActivityId: null, freeMinutesPerPeriod: null })
    expect(screen.queryByRole('textbox', { name: 'Per period' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Free hours/ }))
    await user.click(await screen.findByRole('option', { name: 'Badminton' }))
    expect(await screen.findByRole('textbox', { name: 'Per period' })).toHaveValue('')
    expect(store.writes('PATCH', url)).toHaveLength(2)
  })

  it('saves a membership’s period as a number of months, and refuses one outside 1 to 36', async () => {
    const { user, store } = renderProducts({ tab: 'memberships' })
    const url = PRODUCT(yearly.id)

    const period = await screen.findByRole('textbox', { name: 'Period' })
    expect(period).toHaveValue('12')
    expect(period).toHaveAttribute('inputmode', 'numeric')

    await user.clear(period)
    await user.type(period, '3x7')
    expect(period).toHaveValue('37')
    await user.tab()
    expect(period).toBeInvalid()
    await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
    expect(await screen.findByText('Enter a number of months from 1 to 36.')).toBeInTheDocument()
    expect(store.writes('PATCH', url)).toEqual([])

    await user.clear(period)
    await user.type(period, '6')
    await user.tab()
    await waitFor(() => {
      expect(store.writes('PATCH', url)).toEqual([{ periodMonths: 6 }])
    })
    const list = within(screen.getByRole('radiogroup', { name: 'Products' }))
    expect(await list.findByText(/^6 months/)).toBeInTheDocument()
  })

  it('creates a membership with the months typed, and refuses a number outside 1 to 36', async () => {
    const { user, store } = renderProducts({ tab: 'memberships' })

    await user.click(await screen.findByRole('button', { name: 'New membership' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New membership' }))
    const period = dialog.getByRole('textbox', { name: 'Period' })
    expect(period).toHaveValue('12')
    expect(dialog.getByText('months')).toBeInTheDocument()

    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Půlroční')
    await user.type(dialog.getByRole('textbox', { name: 'Price' }), '3000')
    await user.click(dialog.getByRole('button', { name: /^Group/ }))
    await user.click(await screen.findByRole('option', { name: membershipGroup.name }))
    await user.click(dialog.getByRole('button', { name: /^VAT/ }))
    await user.click(await screen.findByRole('option', { name: '21%' }))

    await user.clear(period)
    await user.type(period, '37')
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    expect(await dialog.findByText('Enter a number of months from 1 to 36.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/products')).toEqual([])

    await user.clear(period)
    await user.type(period, '6')
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    await waitFor(() => {
      expect(store.writes('POST', '/api/products')).toEqual([expect.objectContaining({ periodMonths: 6 })])
    })
  })

  it('offers only the groups with the rule, and with none "Create" stays off and links to the groups', async () => {
    const { user } = renderProducts({ tab: 'memberships', groups: [vsichni, clenove] })

    await user.click(await screen.findByRole('button', { name: 'New membership' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New membership' }))

    expect(dialog.getByRole('button', { name: /^Group/ })).toBeDisabled()
    expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled()
    expect(dialog.getByRole('link', { name: 'Customer groups' })).toHaveAttribute('href', '/admin/customer-groups')
  })

  it('shows a loading list, then the failed state with a retry', async () => {
    const store = productsStore()
    store.fail.reads = 1
    const { user } = renderProducts({ store })

    expect(await screen.findByText('The products could not be loaded.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('radiogroup', { name: 'Products' })).toBeInTheDocument()
  })

  it('says nothing is there yet, with the one action', async () => {
    renderProducts({ store: productsStore([], []) })

    expect(await screen.findByText('No pass yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New pass' })).toBeInTheDocument()
  })

  it('opens the editor as its own view on a phone, with the way back to the tab', async () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    const { user } = renderProducts()

    await user.click(await screen.findByRole('radio', { name: /Mix 8/ }))

    expect(await screen.findByRole('textbox', { name: 'Name' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Products', level: 1 })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Passes' }))
    expect(await screen.findByRole('heading', { name: 'Products', level: 1 })).toBeInTheDocument()
  })

  describe('discount codes', () => {
    it('lists each code with what it gives and its uses; only two fields can change', async () => {
      const { user, store } = renderProducts({ tab: 'codes' })

      const list = within(await screen.findByRole('radiogroup', { name: 'Discount codes' }))
      expect(list.getByText(leto.code)).toBeInTheDocument()
      expect(list.getByText('10 % · Squash')).toBeInTheDocument()
      expect(list.getByText('Used 12×')).toBeInTheDocument()
      expect(list.getByText('Used 49 of 50')).toBeInTheDocument()
      expect(screen.getAllByRole('textbox')).toHaveLength(1)

      const limit = screen.getByRole('textbox', { name: 'Usage limit' })
      await user.type(limit, '100')
      await user.tab()
      await waitFor(() => {
        expect(store.writes('PATCH', `/api/discount-codes/${leto.id}`)).toEqual([{ maxUses: 100 }])
      })
    })

    it('refuses a limit below the uses so far, in the field', async () => {
      const { user, store } = renderProducts({ tab: 'codes' })

      await user.click(await screen.findByRole('radio', { name: new RegExp(jaro.code) }))
      const limit = await screen.findByRole('textbox', { name: 'Usage limit' })
      await user.clear(limit)
      await user.type(limit, '10')
      await user.tab()

      await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent('The limit cannot be lower than the uses so far.')
      expect(store.writes('PATCH', `/api/discount-codes/${jaro.id}`)).toEqual([])
    })

    it('names the range of a limit that is out of it', async () => {
      const { user } = renderProducts({ tab: 'codes' })

      await user.click(await screen.findByRole('radio', { name: new RegExp(jaro.code) }))
      const limit = await screen.findByRole('textbox', { name: 'Usage limit' })
      await user.clear(limit)
      await user.type(limit, '1000001')
      await user.tab()

      await user.hover(await screen.findByRole('button', { name: 'Fix the value' }))
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Enter a number from 1 to 1,000,000, or leave the field empty.',
      )
    })

    it('says what is wrong with a discount, by its kind', async () => {
      const { user, store } = renderProducts({ tab: 'codes' })

      await user.click(await screen.findByRole('button', { name: 'New code' }))
      const form = within(await screen.findByRole('dialog', { name: 'New code' }))
      const submitWith = async (text: string) => {
        const value = form.getByRole('textbox', { name: 'Discount' })
        await user.clear(value)
        await user.type(value, text)
        await user.click(form.getByRole('button', { name: 'Create code' }))
      }

      await submitWith('101')
      expect(await form.findByText('The discount can be at most 100%.')).toBeInTheDocument()
      await submitWith('0')
      expect(await form.findByText('Enter a discount above 0.')).toBeInTheDocument()
      await submitWith('1.2.3')
      expect(await form.findByText('Enter the discount as a number, e.g. 10 or 12.50.')).toBeInTheDocument()

      await user.click(form.getByRole('radio', { name: 'CZK' }))
      await submitWith('100001')
      expect(await form.findByText('The discount can be at most CZK 100,000.')).toBeInTheDocument()
      expect(store.writes('POST', '/api/discount-codes')).toEqual([])
    })

    it('shows the code once created, copyable', async () => {
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      const { user, store } = renderProducts({ tab: 'codes' })

      await user.click(await screen.findByRole('button', { name: 'New code' }))
      const form = within(await screen.findByRole('dialog', { name: 'New code' }))
      await user.type(form.getByRole('textbox', { name: 'Prefix' }), 'leto')
      expect(form.getByRole('textbox', { name: 'Prefix' })).toHaveValue('LETO')
      await user.click(form.getByRole('button', { name: 'Create code' }))
      expect(await form.findByText('Enter the discount.')).toBeInTheDocument()

      await user.type(form.getByRole('textbox', { name: 'Discount' }), '10')
      await user.click(form.getByRole('button', { name: 'Create code' }))

      const created = within(await screen.findByRole('dialog', { name: 'The code is created' }))
      expect(store.writes('POST', '/api/discount-codes')).toEqual([{ prefix: 'LETO', kind: 'percent', value: 1000 }])
      expect(created.getByText('LETO-7KQ4M2XP9T3H')).toBeInTheDocument()
      await user.click(created.getByRole('button', { name: 'Copy' }))
      expect(writeText).toHaveBeenCalledWith('LETO-7KQ4M2XP9T3H')
      expect(await created.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
      await user.click(created.getByRole('button', { name: 'Done' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'The code is created' })).not.toBeInTheDocument()
      })
    })

    it('holds an archived code in the tail with no way back', async () => {
      const { user } = renderProducts({ tab: 'codes' })

      await user.click(await screen.findByRole('button', { name: 'Archived (1)' }))

      expect(screen.getByText('ZIMA-8PG3D5YQ2N7J')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument()
    })
  })

  describe('choosing the start', () => {
    const LABEL = 'Customers can choose when it starts'

    it('off by default; on, it saves, and then asks how far ahead', async () => {
      const { user, store } = renderProducts()
      const toggle = await screen.findByRole('switch', { name: LABEL })
      expect(toggle).not.toBeChecked()
      expect(screen.queryByRole('textbox', { name: 'How far ahead' })).not.toBeInTheDocument()

      await user.click(toggle)
      await waitFor(() => {
        expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([{ startChoice: true }])
      })
      const days = await screen.findByRole('textbox', { name: 'How far ahead' })
      expect(days).toHaveValue('90')
      await user.clear(days)
      await user.type(days, '30')
      await user.tab()
      await waitFor(() => {
        expect(store.writes('PATCH', PRODUCT(mix8.id))).toEqual([{ startChoice: true }, { startChoiceDays: 30 }])
      })
    })

    it('a voucher has neither', async () => {
      renderProducts({ tab: 'vouchers' })
      await screen.findByRole('switch', { name: 'Sell online' })
      expect(screen.queryByRole('switch', { name: LABEL })).not.toBeInTheDocument()
    })
  })
})
