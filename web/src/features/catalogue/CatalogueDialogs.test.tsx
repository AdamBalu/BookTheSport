import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { pickDayMonth } from 'src/test/dayMonth'
import { catalogueStore, HRISTE, NOHEJBAL, SQUASH, TENIS, uuidOf } from 'src/test/mocks/catalogue.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ResourcesView } from './ResourcesView'

const RACKET = uuidOf(3, 1)
const BALLS = uuidOf(3, 2)

const renderResources = async (store = catalogueStore()) => {
  server.use(
    meHandler(() => staffMe('centre_admin')),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(<ResourcesView />)
  await screen.findByRole('heading', { name: 'Sports and courts', level: 1 })
  return { user, store }
}

const card = (title: string) => within(screen.getByRole('region', { name: title }))
const dialogClosed = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

describe('the court dialog', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  beforeEach(() => {
    mockViewport('desktop')
  })

  const openAddCourt = async () => {
    const { user, store } = await renderResources()
    await user.click(screen.getByRole('radio', { name: /^Tenis/ }))
    await user.click(card('Courts for tenis').getByRole('button', { name: 'Add court' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add court' }))
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Kurt 6' } })
    return { user, store, dialog }
  }

  it('adds a court serving two sports on a chosen surface', async () => {
    const { user, store, dialog } = await openAddCourt()
    await user.click(dialog.getByRole('button', { name: 'Sports: Tenis' }))
    const sports = screen.getByRole('listbox', { name: 'Sports' })
    expect(sports).toHaveAttribute('aria-multiselectable', 'true')
    expect(screen.getByText('A court can serve several sports')).toBeInTheDocument()
    await user.click(within(sports).getByRole('option', { name: 'Nohejbal' }))
    expect(within(sports).getByRole('option', { name: 'Tenis' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Escape}')
    expect(dialog.getByRole('button', { name: 'Sports: Tenis, Nohejbal' })).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Surface: Not stated' }))
    await user.click(screen.getByRole('option', { name: 'Sand' }))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Kurt 6 is added.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/catalogue/resources')).toEqual([
      {
        name: 'Kurt 6',
        activityIds: [TENIS, NOHEJBAL],
        surface: 'sand',
        indoor: false,
        floodlights: false,
        season: null,
      },
    ])
  })

  it('adds a court open only in its season', async () => {
    const { user, store, dialog } = await openAddCourt()
    await user.click(dialog.getByRole('switch', { name: /Only in season/ }))
    await pickDayMonth(user, 'Season from', 'May', '1 May')
    await pickDayMonth(user, 'Season to', 'September', '30 September')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Tenis · Kurt 6 is added.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/catalogue/resources')).toMatchObject([
      { name: 'Kurt 6', activityIds: [TENIS], season: { startMmdd: 501, endMmdd: 930 } },
    ])
  })

  it('edits the multi-purpose court and checks its season before saving', async () => {
    const { user, store } = await renderResources()
    await user.click(screen.getByRole('radio', { name: /^Tenis/ }))

    await user.click(card('Courts for tenis').getByRole('button', { name: /^Kurt 5/ }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit court · Kurt 5' }))
    expect(dialog.getByLabelText('Name')).toHaveValue('Kurt 5')
    expect(dialog.getByRole('button', { name: 'Sports: Tenis, Nohejbal' })).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Surface: Concrete' })).toBeInTheDocument()
    expect(dialog.getByRole('radio', { name: 'Outdoor' })).toBeChecked()
    expect(dialog.getByRole('button', { name: 'Archive' })).toBeInTheDocument()

    await user.click(dialog.getByRole('switch', { name: /Only in season/ }))
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findAllByText('Choose a day and month.')).toHaveLength(2)

    await pickDayMonth(user, 'Season from', 'March', '1 March')
    await pickDayMonth(user, 'Season to', 'March', '1 March')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(
      await dialog.findByText('The season needs a valid start and end that are not the same day.'),
    ).toBeInTheDocument()
    expect(store.writes('PATCH', `/api/catalogue/resources/${HRISTE}`)).toEqual([])
  })

  it('maps the api’s name and season rules to their fields', async () => {
    const { user, store } = await renderResources()

    await user.click(card('Courts for squash').getByRole('button', { name: /^Kurt 1/ }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit court · Kurt 1' }))
    store.fail.next = { status: 409, code: 'RESOURCE_NAME_TAKEN' }
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByText('One of the chosen sports already has a court with this name.')).toBeInTheDocument()

    await user.click(dialog.getByRole('switch', { name: /Only in season/ }))
    await pickDayMonth(user, 'Season from', 'October', '1 October')
    await pickDayMonth(user, 'Season to', 'April', '30 April')
    store.fail.next = { status: 400, code: 'INVALID_SEASON' }
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(
      await dialog.findByText('The season needs a valid start and end that are not the same day.'),
    ).toBeInTheDocument()
  })

  it('archives a court into the archived tail and restores it from there', async () => {
    const { user, store } = await renderResources()
    const kurt1 = uuidOf(2, 1)

    await user.click(card('Courts for squash').getByRole('button', { name: /^Kurt 1/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('Squash · Kurt 1 is archived.')).toBeInTheDocument()
    await dialogClosed()
    expect(store.writes('POST', `/api/catalogue/resources/${kurt1}/archive`)).toHaveLength(1)
    await user.click(await card('Courts for squash').findByRole('button', { name: 'Archived (1)' }))
    expect(screen.getByText('6 sports · 18 courts')).toBeInTheDocument()
    await user.click(card('Courts for squash').getByRole('button', { name: /^Kurt 1 .*Archived/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }))

    expect(await screen.findByText('Squash · Kurt 1 is restored.')).toBeInTheDocument()
    expect(store.writes('POST', `/api/catalogue/resources/${kurt1}/restore`)).toHaveLength(1)
    expect(await screen.findByText('6 sports · 19 courts')).toBeInTheDocument()
  })
})

describe('the add-ons', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  beforeEach(() => {
    mockViewport('desktop')
  })

  it.each(['100000.01', '480022323', '12345678901234'])('names the limit of the add-on price %s', async (typed) => {
    const { user, store } = await renderResources()

    await user.click(card('Add-ons').getByRole('button', { name: 'Add add-on' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add add-on · Squash' }))
    await user.type(dialog.getByLabelText('Name'), 'Ručník')
    await user.type(dialog.getByLabelText('Price'), typed)
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByText('The price can be at most CZK 100,000.')).toBeInTheDocument()
    expect(store.writes('POST', `/api/catalogue/activities/${SQUASH}/add-ons`)).toEqual([])
  })

  it('adds an add-on offered at reception only', async () => {
    const { user, store } = await renderResources()

    await user.click(card('Add-ons').getByRole('button', { name: 'Add add-on' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add add-on · Squash' }))
    await user.type(dialog.getByLabelText('Name'), 'Ručník')
    await user.type(dialog.getByLabelText('Price'), 'třicet')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByText('Enter a price, e.g. 50 or 12.50.')).toBeInTheDocument()

    await user.clear(dialog.getByLabelText('Price'))
    await user.type(dialog.getByLabelText('Price'), '30')
    await user.click(dialog.getByRole('switch', { name: /Offer online/ }))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Ručník is added.')).toBeInTheDocument()
    await dialogClosed()
    expect(store.writes('POST', `/api/catalogue/activities/${SQUASH}/add-ons`)).toEqual([
      { name: 'Ručník', priceMinor: 3000, unit: 'per_booking', onlineEnabled: false, vatRateBp: null },
    ])
    expect(
      await card('Add-ons').findByRole('button', { name: /^Ručník At reception only CZK\s?30/ }),
    ).toBeInTheDocument()
  })

  it('edits an add-on to be charged per hour and shows it in the caption', async () => {
    const { user, store } = await renderResources()

    await user.click(await card('Add-ons').findByRole('button', { name: /^Zapůjčení rakety/ }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit add-on · Squash' }))
    expect(dialog.getByLabelText('Price')).toHaveValue('50')
    await user.click(dialog.getByRole('radio', { name: 'Per hour' }))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Zapůjčení rakety is saved.')).toBeInTheDocument()
    await dialogClosed()
    expect(store.writes('PATCH', `/api/catalogue/add-ons/${RACKET}`)).toEqual([
      { name: 'Zapůjčení rakety', priceMinor: 5000, unit: 'per_hour', onlineEnabled: true, vatRateBp: null },
    ])
    expect(await card('Add-ons').findByText('Online and at reception · per hour')).toBeInTheDocument()
  })

  it('takes the rate of the price list by default and saves a chosen one with the dialog', async () => {
    const { user, store } = await renderResources()

    await user.click(await card('Add-ons').findByRole('button', { name: /^Zapůjčení rakety/ }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit add-on · Squash' }))
    const rate = dialog.getByRole('button', { name: /^VAT rate/ })
    expect(rate).toHaveTextContent('As the price list')

    await user.click(rate)
    expect(await screen.findByRole('option', { name: '12%' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '21%' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '0%' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: '21%' }))
    expect(store.writes('PATCH', `/api/catalogue/add-ons/${RACKET}`)).toEqual([])
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await dialogClosed()
    expect(store.writes('PATCH', `/api/catalogue/add-ons/${RACKET}`)).toEqual([
      expect.objectContaining({ vatRateBp: 2100 }),
    ])
  })

  it('maps a taken add-on name to the name field', async () => {
    const { user, store } = await renderResources()

    await user.click(await card('Add-ons').findByRole('button', { name: /^Míče/ }))
    const dialog = within(screen.getByRole('dialog'))
    store.fail.next = { status: 409, code: 'ADD_ON_NAME_TAKEN' }
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByText('This sport already has an add-on with this name.')).toBeInTheDocument()
  })

  it('offers an add-on online or at reception only on the tap', async () => {
    const { user, store } = await renderResources()
    const toggle = await card('Add-ons').findByRole('switch', { name: 'Offer online: Míče' })

    await user.click(toggle)

    expect(toggle).not.toBeChecked()
    expect(card('Add-ons').getByRole('button', { name: /^Míče At reception only/ })).toBeInTheDocument()
    await waitFor(() => {
      expect(store.writes('PATCH', `/api/catalogue/add-ons/${BALLS}`)).toEqual([{ onlineEnabled: false }])
    })
    expect(store.db.addOns.find((addOn) => addOn.id === BALLS)?.onlineEnabled).toBe(false)
  })

  it('returns the toggle when the api refuses it', async () => {
    const store = catalogueStore()
    const { user } = await renderResources(store)
    const toggle = await card('Add-ons').findByRole('switch', { name: 'Offer online: Míče' })

    store.fail.next = { status: 409, code: 'CATALOGUE_ITEM_ARCHIVED' }
    await user.click(toggle)

    expect(await screen.findByText('The sport or court is archived. Restore it first.')).toBeInTheDocument()
    await waitFor(() => {
      expect(toggle).toBeChecked()
    })
  })

  it('archives an add-on into the archived tail', async () => {
    const { user, store } = await renderResources()

    await user.click(await card('Add-ons').findByRole('button', { name: /^Míče/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('Míče is archived.')).toBeInTheDocument()
    await dialogClosed()
    expect(store.writes('POST', `/api/catalogue/add-ons/${BALLS}/archive`)).toHaveLength(1)
    await user.click(await card('Add-ons').findByRole('button', { name: 'Archived (1)' }))
    expect(card('Add-ons').getByRole('button', { name: /^Míče .*CZK\s?30.*Archived/ })).toBeInTheDocument()
    expect(card('Add-ons').queryByRole('switch', { name: 'Offer online: Míče' })).not.toBeInTheDocument()
    expect(card('Add-ons').getByText('Archived')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-background-default)',
      color: 'var(--mui-palette-text-secondary)',
    })
  })
})
