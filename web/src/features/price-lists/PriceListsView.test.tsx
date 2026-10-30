import { screen, within } from '@testing-library/react'

import { clenove, studenti, vsichni, vsLiga } from 'src/test/mocks/customerGroups.mock'
import { priceListsStore, squash2026, squash2027 } from 'src/test/mocks/priceLists.mock'
import { renderPriceLists, setUpPriceListsSuite } from 'src/test/renderPriceLists'

import type { userEvent } from '@testing-library/user-event'
import type { CreatePriceListDto as CreateBody, SavePriceListDto } from 'src/api/model'

type User = ReturnType<typeof userEvent.setup>

const LISTS = '/api/pricing/price-lists'
const cell = (name: string) => screen.getByRole('textbox', { name })

const pickOption = async (user: User, trigger: RegExp, option: string) => {
  await user.click(await screen.findByRole('button', { name: trigger }))
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }))
}

describe('PriceListsView', () => {
  setUpPriceListsSuite()

  it('shows the published list in force with its bands, groups and a server-priced preview', async () => {
    renderPriceLists()

    expect(await screen.findByRole('heading', { name: 'Price lists', level: 1 })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Price list \(period\): Squash 2026\/27/ })).toBeInTheDocument()
    expect(screen.getByText('Published')).toHaveStyle({ backgroundColor: 'var(--mui-palette-accentTint)' })
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled()
    for (const group of [vsichni, studenti, clenove, vsLiga]) {
      expect(screen.getByRole('columnheader', { name: group.name })).toBeInTheDocument()
    }
    expect(cell('Mon–Fri 7–15, Studenti')).toHaveValue('220')
    expect(cell('Mon–Fri 15–22, Studenti')).toHaveValue('')
    expect(cell('Mon–Fri 15–22, Studenti')).toHaveAttribute('placeholder', '—')
    expect(cell('Public holidays, Všichni')).toHaveValue('400')
    expect(screen.getByText('all day')).toBeInTheDocument()
    expect(screen.getByText(/^CZK per hour · an empty cell = the price of the group “Všichni”$/)).toBeInTheDocument()
    expect(
      screen.getByText(
        'This price list has no surcharges. For example, floodlights +CZK 50 per hour after 18:00 on outdoor courts.',
      ),
    ).toBeInTheDocument()

    expect(await screen.findByText(/^CZK\s300$/)).toBeInTheDocument()
    expect(screen.getByText('60 min · band Mon–Fri 7–15 · incl. VAT 21%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Slot: Mon 02\/11 · 7:00–8:00 · Kurt 1/ })).toBeInTheDocument()
  })

  it('previews the price of another group', async () => {
    const { user, store } = renderPriceLists()
    await screen.findByText(/^CZK\s300$/)

    await pickOption(user, /^Customer group: Všichni/, 'Studenti')

    expect(await screen.findByText(/^CZK\s220$/)).toBeInTheDocument()
    const last = store.sent('POST', `${LISTS}/preview`).at(-1) as { groupId: string; list: { name: string } }
    expect(last.groupId).toBe(studenti.id)
    expect(last.list.name).toBe('Squash 2026/27')
  })

  it('turns an edited published list into a superseding draft from today and saves it', async () => {
    const { user, store } = renderPriceLists()
    const price = await screen.findByRole('textbox', { name: 'Mon–Fri 15–22, Všichni' })

    await user.clear(price)
    await user.type(price, '420')

    expect(screen.getByText('Draft · unsaved changes')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-warningTint)',
    })
    expect(screen.getByText('Previously: 01/09/2026')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText('The draft Squash 2026/27 is saved.')).toBeInTheDocument()
    const [body] = store.sent('POST', LISTS) as CreateBody[]
    expect(body).toMatchObject({ supersedesId: squash2026.id, validFrom: '2026-10-30', validTo: '2027-08-31' })
    expect(body?.rows[1]?.cells).toContainEqual({ groupId: vsichni.id, amountMinor: 42000 })
    expect(await screen.findByText('Draft')).toBeInTheDocument()
  })

  it('refuses to publish a band without the default price and sends nothing', async () => {
    const { user, store } = renderPriceLists(priceListsStore([squash2026, squash2027]))
    await pickOption(user, /^Price list \(period\)/, 'Squash 2027/28')
    const price = await screen.findByRole('textbox', { name: 'Mon–Fri 7–15, Všichni' })

    await user.clear(price)
    await user.click(screen.getByRole('button', { name: 'Publish changes' }))

    expect(await screen.findByText('Every time band needs a price for the default group.')).toBeInTheDocument()
    expect(price).toHaveAttribute('aria-invalid', 'true')
    expect(store.sent('POST', `${LISTS}/${squash2027.id}/publish`)).toHaveLength(0)
  })

  it('shows invalid prices as copy and saves nothing', async () => {
    const { user, store } = renderPriceLists(priceListsStore([squash2027]))
    const price = await screen.findByRole('textbox', { name: 'Mon–Fri 7–15, Studenti' })

    await user.clear(price)
    await user.type(price, 'abc')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(price).toHaveAttribute('aria-invalid', 'true')
    expect(store.sent('PUT', `${LISTS}/${squash2027.id}`)).toHaveLength(0)
  })

  it('publishes a draft after the dialog', async () => {
    const { user, store } = renderPriceLists(priceListsStore([squash2027]))
    await screen.findByText('Draft')

    await user.click(screen.getByRole('button', { name: 'Publish changes' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Publish price list · Squash 2027/28' }))
    expect(
      dialog.getByText('The price list applies from 01/09/2027. Existing bookings keep their price.'),
    ).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Publish' }))

    expect(await screen.findByText('The price list Squash 2027/28 is published.')).toBeInTheDocument()
    expect(store.sent('POST', `${LISTS}/${squash2027.id}/publish`)).toHaveLength(1)
  })

  it('names the end a superseding list must keep when its publish ends too early', async () => {
    const draft = { ...squash2027, supersedesId: squash2026.id, validFrom: '2026-11-01', validTo: '2027-06-30' }
    const store = priceListsStore([squash2026, draft])
    store.state.failNext = {
      status: 409,
      code: 'PRICE_LIST_SUPERSEDED',
      details: ['ends_early', '2027-07-01', '2027-08-31'],
    }
    const { user } = renderPriceLists(store)
    await pickOption(user, /^Price list \(period\)/, 'Squash 2027/28')

    await user.click(await screen.findByRole('button', { name: 'Publish changes' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('The price list Squash 2026/27 ends on 31/10/2026.')).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Publish' }))

    const copy = 'The new price list must apply at least until 31/08/2027, like the price list it replaces.'
    expect(await screen.findAllByText(copy)).not.toHaveLength(0)
  })

  it('adds a surcharge on public holidays only', async () => {
    const { user, store } = renderPriceLists(priceListsStore([squash2027]))
    await screen.findByText('Draft')

    await user.click(screen.getByRole('button', { name: 'Add surcharge' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add surcharge' }))
    expect(
      dialog.getByText(
        'It applies on the chosen days, holidays included. With Public holidays it also applies on every holiday.',
      ),
    ).toBeVisible()
    await user.type(dialog.getByLabelText('Name'), 'Svátek')
    await user.type(dialog.getByLabelText('Amount'), '80')
    await user.click(dialog.getByRole('button', { name: 'Public holidays' }))
    await user.type(dialog.getByLabelText('From'), '8:00')
    await user.type(dialog.getByLabelText('To'), '22:00')
    await user.click(dialog.getByRole('button', { name: 'Apply' }))

    expect(await screen.findByText(/^Svátek · \+CZK\s80\/h$/)).toBeInTheDocument()
    expect(screen.getByText('Public holidays 8:00–22:00')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Save draft' }))

    await screen.findByText('The draft Squash 2027/28 is saved.')
    const [body] = store.sent('PUT', `${LISTS}/${squash2027.id}`) as SavePriceListDto[]
    expect(body?.surcharges).toEqual([
      {
        name: 'Svátek',
        amountMinor: 8000,
        unit: 'per_hour',
        weekdays: [],
        publicHoliday: true,
        fromMinute: 480,
        toMinute: 1320,
        appliesIndoor: null,
        appliesFloodlit: null,
        appliesSurface: null,
      },
    ])
  })

  it('adds a band to a day set in day-set order', async () => {
    const { user } = renderPriceLists(priceListsStore([squash2027]))
    await screen.findByText('Draft')

    await user.click(screen.getByRole('button', { name: 'Add day set' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add day set' }))
    await user.click(dialog.getByRole('button', { name: 'Saturday' }))
    await user.click(dialog.getByRole('button', { name: 'Sunday' }))
    expect(dialog.getByText('Creates a new day set Sat–Sun.')).toBeVisible()
    await user.type(dialog.getByLabelText('From'), '8:00')
    await user.type(dialog.getByLabelText('To'), '8:10')
    await user.click(dialog.getByRole('button', { name: 'Add' }))
    expect(await dialog.findByText('Enter a time like 7:00, in quarter-hours.')).toBeVisible()
    await user.clear(dialog.getByLabelText('To'))
    await user.type(dialog.getByLabelText('To'), '22:00')
    await user.click(dialog.getByRole('button', { name: 'Add' }))

    expect(await screen.findByRole('textbox', { name: 'Sat–Sun 8–22, Všichni' })).toHaveValue('')
    expect(screen.getByText('Draft · unsaved changes')).toBeInTheDocument()
  })

  it('deletes a draft after confirming', async () => {
    const { user, store } = renderPriceLists(priceListsStore([squash2026, squash2027]))
    await pickOption(user, /^Price list \(period\)/, 'Squash 2027/28')

    await user.click(await screen.findByRole('button', { name: 'More price list actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete draft' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete draft' }))

    expect(await screen.findByText('The draft Squash 2027/28 is deleted.')).toBeInTheDocument()
    expect(store.sent('DELETE', `${LISTS}/${squash2027.id}`)).toHaveLength(1)
  })

  it('shows a sport without a list as the empty state', async () => {
    const { user } = renderPriceLists()
    await screen.findByText(/^CZK\s300$/)

    await pickOption(user, /^Sport: Squash/, 'Badminton')

    expect(await screen.findByText('Badminton has no price list yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New price list' })).toBeInTheDocument()
  })

  it('is for centre admins only: reception gets the forbidden page, an admin the price lists', async () => {
    renderPriceLists(priceListsStore(), 'reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Price lists' })).not.toBeInTheDocument()

    renderPriceLists()
    expect(await screen.findByRole('heading', { name: 'Price lists', level: 1 })).toBeInTheDocument()
  })
})
