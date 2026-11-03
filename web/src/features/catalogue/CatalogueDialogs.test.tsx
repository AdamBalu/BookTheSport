import { getI18n } from 'react-i18next'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { pickDayMonth } from 'src/test/dayMonth'
import { severCentre } from 'src/test/fixtures/centre-context'
import { catalogueStore, HRISTE, NOHEJBAL, SQUASH, TENIS, uuidOf } from 'src/test/mocks/catalogue.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ResourcesView } from './ResourcesView'

import type { UserEvent } from '@testing-library/user-event'
import type { CentreContextDto } from 'src/api/model'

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
    await user.click(await screen.findByRole('radio', { name: /^Tenis/ }))
    await user.click(card('Courts for Tenis').getByRole('button', { name: 'Add court' }))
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
        surfaceName: null,
        indoor: false,
        floodlights: false,
        season: null,
      },
    ])
  })

  describe('the surface', () => {
    const KURT_5 = 'Edit court · Kurt 5'
    const storeWithKurt5 = (fields: { surface: 'other'; surfaceName: string | null }) => {
      const store = catalogueStore()
      const kurt5 = store.db.resources.find((resource) => resource.id === HRISTE)
      if (kurt5) Object.assign(kurt5, fields)
      return store
    }
    const openKurt5 = async (store = catalogueStore()) => {
      const { user } = await renderResources(store)
      await user.click(await screen.findByRole('radio', { name: /^Tenis/ }))
      await user.click(card('Courts for Tenis').getByRole('button', { name: /^Kurt 5/ }))
      return { user, store, dialog: within(screen.getByRole('dialog', { name: KURT_5 })) }
    }
    const pickSurface = async (user: ReturnType<typeof userEvent.setup>, from: string, to: string) => {
      await user.click(screen.getByRole('button', { name: `Surface: ${from}` }))
      await user.click(screen.getByRole('option', { name: to }))
    }
    const KURT_5_WRITES = `/api/catalogue/resources/${HRISTE}`

    it('offers nine surfaces with no search, each with its icon but Not stated', async () => {
      const { user } = await openKurt5()
      await user.click(screen.getByRole('button', { name: 'Surface: Concrete' }))

      const options = within(screen.getByRole('listbox', { name: 'Surface' })).getAllByRole('option')
      expect(options.map((option) => option.textContent)).toEqual([
        'Not stated',
        'Clay',
        'Carpet',
        'Concrete',
        'Hard court',
        'Artificial grass',
        'Wood',
        'Sand',
        'Other',
      ])
      expect(options.map((option) => option.querySelector('.lead svg') !== null)).toEqual([
        false,
        ...Array.from({ length: 8 }, () => true),
      ])
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
      expect(screen.getByRole('listbox', { name: 'Surface' })).toHaveStyle({ maxHeight: 'none' })
    })

    it('names an other surface, and sends null when the name is left empty', async () => {
      const { user, store, dialog } = await openKurt5()
      expect(dialog.queryByLabelText('Surface name')).not.toBeInTheDocument()

      await pickSurface(user, 'Concrete', 'Other')
      expect(dialog.getByText('Optional. Customers see it beside the court.')).toBeInTheDocument()
      fireEvent.change(dialog.getByLabelText('Surface name'), { target: { value: '  Tartan ' } })
      await user.click(dialog.getByRole('button', { name: 'Save' }))

      await dialogClosed()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([
        expect.objectContaining({ surface: 'other', surfaceName: 'Tartan' }),
      ])
      expect(card('Courts for Tenis').getByRole('button', { name: /^Kurt 5.*Tartan/ })).toBeInTheDocument()
    })

    it('sends null for a blank name', async () => {
      const { user, store, dialog } = await openKurt5()
      await pickSurface(user, 'Concrete', 'Other')
      fireEvent.change(dialog.getByLabelText('Surface name'), { target: { value: '   ' } })
      await user.click(dialog.getByRole('button', { name: 'Save' }))

      await dialogClosed()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([
        expect.objectContaining({ surface: 'other', surfaceName: null }),
      ])
    })

    it('drops the field and the name on a move off other, even a name it would refuse', async () => {
      const { user, store, dialog } = await openKurt5(storeWithKurt5({ surface: 'other', surfaceName: 'Tartan' }))
      expect(dialog.getByLabelText('Surface name')).toHaveValue('Tartan')

      fireEvent.change(dialog.getByLabelText('Surface name'), { target: { value: '<b>' } })
      await user.click(dialog.getByRole('button', { name: 'Save' }))
      expect(await dialog.findByText('A surface name cannot contain < or >.')).toBeInTheDocument()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([])

      await pickSurface(user, 'Other', 'Clay')
      expect(dialog.queryByLabelText('Surface name')).not.toBeInTheDocument()
      await user.click(dialog.getByRole('button', { name: 'Save' }))

      await dialogClosed()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([
        expect.objectContaining({ surface: 'clay', surfaceName: null }),
      ])
    })

    it('refuses a name over the limit', async () => {
      const { user, store, dialog } = await openKurt5()
      await pickSurface(user, 'Concrete', 'Other')
      fireEvent.change(dialog.getByLabelText('Surface name'), { target: { value: 'x'.repeat(41) } })
      await user.click(dialog.getByRole('button', { name: 'Save' }))

      expect(await dialog.findByText('The text is too long.')).toBeInTheDocument()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([])
    })

    it('opens an unnamed other court with an empty field and saves it unchanged', async () => {
      const { user, store, dialog } = await openKurt5(storeWithKurt5({ surface: 'other', surfaceName: null }))
      expect(dialog.getByLabelText('Surface name')).toHaveValue('')

      await user.click(dialog.getByRole('button', { name: 'Save' }))

      await dialogClosed()
      expect(store.writes('PATCH', KURT_5_WRITES)).toEqual([
        expect.objectContaining({ surface: 'other', surfaceName: null }),
      ])
      expect(card('Courts for Tenis').getByRole('button', { name: /^Kurt 5.*· other ·/ })).toBeInTheDocument()
    })

    it('puts the api refusing the name on the field', async () => {
      const { user, store, dialog } = await openKurt5(storeWithKurt5({ surface: 'other', surfaceName: 'Tartan' }))
      store.fail.next = { status: 400, code: 'SURFACE_NAME_NOT_OTHER' }
      await user.click(dialog.getByRole('button', { name: 'Save' }))

      expect(await dialog.findByText('A surface name goes with the surface Other only.')).toBeInTheDocument()
    })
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
    await user.click(await screen.findByRole('radio', { name: /^Tenis/ }))

    await user.click(card('Courts for Tenis').getByRole('button', { name: /^Kurt 5/ }))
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

    await user.click(card('Courts for Squash').getByRole('button', { name: /^Kurt 1/ }))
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

  it('keeps a court with bookings still to come, saying how many (breaker S1)', async () => {
    const { user, store } = await renderResources()

    await user.click(card('Courts for Squash').getByRole('button', { name: /^Kurt 1/ }))
    store.fail.next = { status: 409, code: 'CATALOGUE_ITEM_HAS_BOOKINGS', details: ['3'] }
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Archive' }))

    expect(
      await screen.findByText(
        'There are still 3 upcoming bookings. You can archive once they have taken place or been cancelled.',
      ),
    ).toBeInTheDocument()
  })

  it('archives a court into the archived tail and restores it from there', async () => {
    const { user, store } = await renderResources()
    const kurt1 = uuidOf(2, 1)

    await user.click(card('Courts for Squash').getByRole('button', { name: /^Kurt 1/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('Squash · Kurt 1 is archived.')).toBeInTheDocument()
    await dialogClosed()
    expect(store.writes('POST', `/api/catalogue/resources/${kurt1}/archive`)).toHaveLength(1)
    await user.click(await card('Courts for Squash').findByRole('button', { name: 'Archived (1)' }))
    expect(screen.getByText('6 sports · 18 courts')).toBeInTheDocument()
    await user.click(card('Courts for Squash').getByRole('button', { name: /^Kurt 1 .*Archived/ }))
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

describe('the sport dialog', () => {
  const ACTIVITIES = '/api/catalogue/activities'

  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  beforeEach(() => {
    mockViewport('desktop')
  })
  afterEach(async () => {
    await act(() => getI18n().changeLanguage('en'))
  })

  const pick = async (user: UserEvent, option: string) => {
    await user.click(screen.getByRole('button', { name: /^Sport: / }))
    await user.click(screen.getByRole('option', { name: option }))
  }
  const openNew = async () => {
    const { user, store } = await renderResources()
    await user.click(screen.getByRole('button', { name: 'New sport' }))
    const dialog = within(screen.getByRole('dialog', { name: 'New sport' }))
    return { user, store, dialog, name: dialog.getByLabelText<HTMLInputElement>('Name') }
  }
  const openNewInCzech = async (centre?: CentreContextDto) => {
    await act(() => getI18n().changeLanguage('cs'))
    server.use(
      meHandler(() => staffMe('centre_admin')),
      ...catalogueStore().handlers,
    )
    const user = userEvent.setup()
    renderWithProviders(<ResourcesView />, { centre })
    await screen.findByRole('heading', { name: 'Sporty a kurty', level: 1 })
    await user.click(screen.getByRole('button', { name: 'Nový sport' }))
    return user
  }
  const openEdit = async (sport: string, setUp?: (store: ReturnType<typeof catalogueStore>) => void) => {
    const store = catalogueStore()
    setUp?.(store)
    const { user } = await renderResources(store)
    await user.click(await screen.findByRole('radio', { name: new RegExp(`^${sport}`) }))
    await user.click(screen.getByRole('button', { name: `More actions: ${sport}` }))
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit sport' }))
    return { user, store, dialog, name: dialog.getByLabelText<HTMLInputElement>('Name') }
  }

  it('lists the presets in the order of the language read, each with an icon, the custom sport last', async () => {
    const user = await openNewInCzech()
    await user.click(screen.getByRole('button', { name: 'Sport: Vyberte sport' }))

    const options = within(screen.getByRole('listbox', { name: 'Sport' })).getAllByRole('option')
    const labels = options.map((option) => option.textContent)
    expect(labels).toHaveLength(25)
    expect(labels.slice(0, 5)).toEqual(['Badminton', 'Basketbal', 'Beach volejbal', 'Bowling', 'Bruslení'])
    expect(labels.indexOf('Dětský koutek')).toBeLessThan(labels.indexOf('Fitness'))
    expect(labels.at(-1)).toBe('Jiný sport')
    for (const option of options) expect(option.querySelector('svg')).not.toBeNull()
  })

  it('asks for the sport before it sends anything', async () => {
    const { user, store, dialog, name } = await openNew()
    fireEvent.change(name, { target: { value: 'Kurt 1' } })
    await user.click(dialog.getByRole('button', { name: 'Create sport' }))

    expect(await dialog.findByText('Choose a sport.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Sport: Choose a sport' })).toHaveAttribute('aria-invalid', 'true')
    expect(store.writes('POST', ACTIVITIES)).toEqual([])

    await pick(user, 'Table tennis')
    expect(dialog.queryByText('Choose a sport.')).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Sport: Table tennis' })).not.toHaveAttribute('aria-invalid')
  })

  it('creates a preset sport, the name filled in the language of the centre and no racket sent', async () => {
    const { user, store, dialog, name } = await openNew()
    await pick(user, 'Table tennis')
    expect(name.value).toBe('Stolní tenis')
    expect(dialog.queryByRole('switch')).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Create sport' }))

    expect(await screen.findByText('Stolní tenis is created.')).toBeInTheDocument()
    expect(store.writes('POST', ACTIVITIES)).toEqual([
      { name: 'Stolní tenis', slotMinutes: 30, sportPreset: 'table_tennis' },
    ])
  })

  it('reads the list in the language of the admin and fills the name in the language of the centre', async () => {
    const user = await openNewInCzech(severCentre)
    const dialog = within(screen.getByRole('dialog', { name: 'Nový sport' }))
    await pick(user, 'Stolní tenis')

    expect(dialog.getByRole('button', { name: 'Sport: Stolní tenis' })).toBeInTheDocument()
    expect(dialog.getByLabelText<HTMLInputElement>('Název').value).toBe('Table tennis')
  })

  it('replaces an untouched name on a later pick and keeps a typed one', async () => {
    const { user, name } = await openNew()
    await pick(user, 'Squash')
    expect(name.value).toBe('Squash')
    await pick(user, 'Padel')
    expect(name.value).toBe('Padel')

    await user.clear(name)
    await user.type(name, 'Kurt na squash')
    await pick(user, 'Squash')
    expect(name.value).toBe('Kurt na squash')
  })

  it('clears an untouched name for the custom sport and puts the caret there, and keeps a typed one', async () => {
    const { user, name } = await openNew()
    await pick(user, 'Squash')
    await pick(user, 'Another sport')
    expect(name.value).toBe('')
    await waitFor(() => {
      expect(name).toHaveFocus()
    })

    await user.type(name, 'Minigolf')
    await pick(user, 'Squash')
    await pick(user, 'Another sport')
    expect(name.value).toBe('Minigolf')
  })

  it('shows the racket switch only for the custom sport and sends it', async () => {
    const { user, store, dialog, name } = await openNew()
    await pick(user, 'Padel')
    expect(dialog.queryByRole('switch')).not.toBeInTheDocument()
    await pick(user, 'Another sport')
    const racket = dialog.getByRole('switch', { name: /Racket sport/ })
    expect(racket).not.toBeChecked()
    await user.click(racket)
    fireEvent.change(name, { target: { value: 'Speedminton' } })
    await user.click(dialog.getByRole('button', { name: 'Create sport' }))

    expect(await screen.findByText('Speedminton is created.')).toBeInTheDocument()
    expect(store.writes('POST', ACTIVITIES)).toEqual([
      { name: 'Speedminton', slotMinutes: 30, sportPreset: null, racket: true },
    ])
  })

  it('opens an edit on the sport of the row and sends only a new name', async () => {
    const { user, store, dialog, name } = await openEdit('Tenis')
    expect(dialog.getByRole('button', { name: 'Sport: Tennis' })).toBeInTheDocument()
    expect(dialog.queryByRole('switch')).not.toBeInTheDocument()
    expect(dialog.queryByText('Slot length')).not.toBeInTheDocument()
    await user.clear(name)
    await user.type(name, 'Tenis hala')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('The settings of Tenis hala are saved.')).toBeInTheDocument()
    expect(store.writes('PATCH', `${ACTIVITIES}/${TENIS}`)).toEqual([{ name: 'Tenis hala' }])
  })

  it('sends nothing when an edit changed nothing', async () => {
    const { user, store, dialog } = await openEdit('Tenis')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await dialogClosed()
    expect(store.writes('PATCH', `${ACTIVITIES}/${TENIS}`)).toEqual([])
  })

  it('applies the untouched name rule against the current preset in an edit', async () => {
    const { user, store, dialog, name } = await openEdit('Squash')
    await pick(user, 'Padel')
    expect(name.value).toBe('Padel')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await dialogClosed()
    expect(store.writes('PATCH', `${ACTIVITIES}/${SQUASH}`)).toEqual([{ name: 'Padel', sportPreset: 'padel' }])
  })

  it('opens a custom sport on the custom choice with its racket value, and a preset clears it', async () => {
    const { user, store, dialog, name } = await openEdit('Minigolf', (seeded) => {
      const row = seeded.db.activities.find((activity) => activity.id === NOHEJBAL)
      Object.assign(row ?? {}, { sportPreset: null, racket: true, name: 'Minigolf' })
    })
    expect(dialog.getByRole('button', { name: 'Sport: Another sport' })).toBeInTheDocument()
    expect(dialog.getByRole('switch', { name: /Racket sport/ })).toBeChecked()
    expect(name.value).toBe('Minigolf')

    await pick(user, 'Tennis')
    expect(name.value).toBe('Minigolf')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await dialogClosed()
    expect(store.writes('PATCH', `${ACTIVITIES}/${NOHEJBAL}`)).toEqual([{ sportPreset: 'tennis' }])
  })

  it('names the taken name on the field', async () => {
    const { user, store, dialog, name } = await openEdit('Tenis')
    await user.clear(name)
    await user.type(name, 'Squash')
    store.fail.next = { status: 409, code: 'ACTIVITY_NAME_TAKEN' }
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByText('The centre already has a sport with this name.')).toBeInTheDocument()
  })

  it('offers the sports of a court with their own icons in the court dialog', async () => {
    const { user } = await renderResources()
    await user.click(await screen.findByRole('radio', { name: /^Tenis/ }))
    await user.click(card('Courts for Tenis').getByRole('button', { name: 'Add court' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add court' }))
    await user.click(dialog.getByRole('button', { name: 'Sports: Tenis' }))

    for (const option of within(screen.getByRole('listbox', { name: 'Sports' })).getAllByRole('option')) {
      expect(option.querySelector('svg')).not.toBeNull()
    }
  })
})
