import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { archivedFlorbal, catalogueStore, SQUASH, TENIS } from 'src/test/mocks/catalogue.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ResourcesView } from './ResourcesView'

type Store = ReturnType<typeof catalogueStore>

const renderResources = ({
  role = 'centre_admin',
  store = catalogueStore(),
}: { role?: 'centre_admin' | 'reception'; store?: Store } = {}) => {
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <ResourcesView />
    </RequireStaff>,
  )
  return { user, store }
}

const page = () => screen.findByRole('heading', { name: 'Sports and courts', level: 1 })
const sport = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name} `) })
const card = (title: string) => screen.getByRole('region', { name: title })
const saveButton = () => screen.getByRole('button', { name: 'Save changes' })
const pick = async (user: ReturnType<typeof userEvent.setup>, trigger: RegExp, option: string) => {
  await user.click(screen.getByRole('button', { name: trigger }))
  await user.click(await screen.findByRole('option', { name: option }))
  await waitFor(() => {
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
}

describe('ResourcesView', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('lists the sports with their captions and the selected sport’s courts, lengths, modes and add-ons', async () => {
    const { user } = renderResources()

    await page()
    expect(await screen.findByText('6 sports · 19 courts')).toBeInTheDocument()
    expect(sport('Squash')).toBeChecked()
    expect(sport('Squash')).toHaveAccessibleName('Squash 6 courts · slot 30 min')
    expect(sport('Beach volejbal')).toHaveAccessibleName('Beach volejbal 2 courts · season 1. 5.–30. 9.')
    expect(screen.getByRole('heading', { name: 'Squash', level: 2 })).toBeInTheDocument()
    expect(
      within(card('Courts for Squash')).getAllByRole('button', { name: /^Kurt \d Indoor · wood · all year/ }),
    ).toHaveLength(6)
    const lengths = within(card('Booking length and horizon'))
    expect(lengths.getByRole('button', { name: 'Slot length: 30 min' })).toBeInTheDocument()
    expect(lengths.getByRole('button', { name: 'Book ahead: 14 days' })).toBeInTheDocument()
    for (const length of ['30 min', '60 min', '90 min', '120 min']) {
      expect(lengths.getByRole('button', { name: length })).toHaveAttribute('aria-pressed', 'true')
    }
    expect(within(card('How customers pick a time')).getByRole('radio', { name: 'Calendar' })).toBeChecked()
    const addOns = within(card('Add-ons'))
    expect(
      await addOns.findByRole('button', { name: /Zapůjčení rakety Online and at reception CZK\s?50/ }),
    ).toBeInTheDocument()
    expect(addOns.getByText('No stock is kept.')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()

    await user.click(sport('Tenis'))

    const tenis = within(card('Courts for Tenis'))
    expect(tenis.getAllByRole('button')).toHaveLength(6)
    expect(tenis.getByRole('button', { name: /^Kurt 1 Outdoor · clay · floodlights · all year/ })).toBeInTheDocument()
    expect(tenis.getByRole('button', { name: /^Kurt 3 Indoor · carpet · all year/ })).toBeInTheDocument()
    expect(
      tenis.getByRole('button', { name: /^Kurt 5 Multi-purpose · concrete · all year Tenis Nohejbal/ }),
    ).toBeInTheDocument()
    expect(tenis.getByText(/A multi-purpose court belongs to several sports/)).toBeInTheDocument()
  })

  it('paints the badges, the pressed lengths and the online toggle from the theme’s variables', async () => {
    const { user } = renderResources()
    await page()

    expect(within(card('Booking length and horizon')).getByRole('button', { name: '30 min' })).toHaveStyle({
      backgroundColor: 'var(--mui-palette-primary-main)',
      color: 'var(--mui-palette-primary-contrastText)',
    })
    const toggle = await within(card('Add-ons')).findByRole('switch', { name: 'Offer online: Míče' })
    expect(toggle).toBeChecked()
    expect(toggle.closest('.MuiSwitch-root')?.querySelector('.MuiSwitch-track')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-primary-main)',
    })

    await user.click(sport('Tenis'))
    expect(within(card('Courts for Tenis')).getByText('Nohejbal')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-accentTint)',
      color: 'var(--mui-palette-accentStrong)',
    })
    await user.click(sport('Beach volejbal'))
    expect(within(card('Courts for Beach volejbal')).getAllByText('Seasonal')[0]).toHaveStyle({
      backgroundColor: 'var(--mui-palette-background-default)',
      color: 'var(--mui-palette-text-secondary)',
    })
  })

  it('asks before archiving the default-selected sport with unsaved changes and keeps it selected', async () => {
    const { user, store } = renderResources()
    await page()
    await pick(user, /^Book ahead: 14 days/, '21 days')

    await user.click(screen.getByRole('button', { name: 'More actions: Squash' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).getByRole('button', { name: 'Cancel' }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(store.writes('POST', `/api/catalogue/activities/${SQUASH}/archive`)).toEqual([])
    expect(screen.getByRole('button', { name: 'Book ahead: 21 days' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More actions: Squash' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }))

    expect(await screen.findByText('Squash is archived.')).toBeInTheDocument()
    expect(store.writes('POST', `/api/catalogue/activities/${SQUASH}/archive`)).toHaveLength(1)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Archived (1)' })).toHaveAttribute('aria-expanded', 'true')
    })
    expect(sport('Squash')).toBeChecked()
    expect(sport('Squash')).toHaveAccessibleName(/Archived$/)
    expect(screen.getByRole('heading', { name: 'Squash', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Book ahead: 14 days' })).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('is for centre admins only: reception gets the forbidden page, an admin the editor', async () => {
    renderResources({ role: 'reception' })
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sports and courts' })).not.toBeInTheDocument()

    renderResources({ role: 'centre_admin' })
    expect(await page()).toBeInTheDocument()
  })

  it('saves a changed horizon and offered lengths with the Authorization header', async () => {
    const { user, store } = renderResources()
    await page()

    await pick(user, /^Book ahead: 14 days/, '21 days')
    await user.click(within(card('Booking length and horizon')).getByRole('button', { name: '90 min' }))
    await user.click(saveButton())

    expect(await screen.findByText('The settings of Squash are saved.')).toBeInTheDocument()
    expect(store.writes('PATCH', `/api/catalogue/activities/${SQUASH}`)).toEqual([
      expect.objectContaining({ horizonDays: 21, offeredMinutes: [30, 60, 120], slotMinutes: 30 }),
    ])
    await waitFor(() => {
      expect(saveButton()).toBeDisabled()
    })
  })

  it('snaps the lengths to a new slot and offers only its multiples', async () => {
    const { user } = renderResources()
    await page()

    await pick(user, /^Slot length: 30 min/, '60 min')

    const lengths = within(card('Booking length and horizon'))
    expect(lengths.getByRole('button', { name: 'Shortest booking: 60 min' })).toBeInTheDocument()
    expect(lengths.queryByRole('button', { name: '90 min' })).not.toBeInTheDocument()
    expect(lengths.getByRole('button', { name: '60 min' })).toHaveAttribute('aria-pressed', 'true')
    expect(lengths.getByRole('button', { name: '120 min' })).toHaveAttribute('aria-pressed', 'true')
    expect(saveButton()).toBeEnabled()
  })

  it('validates the lengths and the default view before saving', async () => {
    const { user, store } = renderResources()
    await page()

    await pick(user, /^Shortest booking: 30 min/, '120 min')
    await pick(user, /^Longest booking: 120 min/, '60 min')
    await user.click(within(card('How customers pick a time')).getByRole('switch', { name: /Allow the Calendar mode/ }))
    await user.click(saveButton())

    expect(await screen.findByText('The shortest booking cannot be longer than the longest.')).toBeInTheDocument()
    expect(screen.getByText('Mark at least one length.')).toBeInTheDocument()
    expect(screen.getByText('The default view must be allowed.')).toBeInTheDocument()
    expect(store.writes('PATCH', `/api/catalogue/activities/${SQUASH}`)).toEqual([])
  })

  it('shows the api’s length and pick-mode rules at the fields and as a toast', async () => {
    const store = catalogueStore()
    const { user } = renderResources({ store })
    await page()
    await pick(user, /^Book ahead: 14 days/, '21 days')

    store.fail.next = { status: 400, code: 'INVALID_BOOKING_LENGTHS' }
    await user.click(saveButton())
    const copy =
      'Booking lengths must be multiples of the slot, and the offered lengths must lie between the shortest and the longest.'
    expect(await screen.findAllByText(copy)).toHaveLength(2)

    store.fail.next = { status: 400, code: 'PICK_MODE_DISABLED' }
    await user.click(saveButton())
    expect(
      await within(card('How customers pick a time')).findByText('The default view must be allowed.'),
    ).toBeInTheDocument()
  })

  it('asks before switching sports with unsaved changes (D6)', async () => {
    const { user } = renderResources()
    await page()
    await pick(user, /^Book ahead: 14 days/, '21 days')

    await user.click(sport('Tenis'))
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(sport('Squash')).toBeChecked()
    expect(screen.getByRole('button', { name: 'Book ahead: 21 days' })).toBeInTheDocument()

    await user.click(sport('Tenis'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    expect(sport('Tenis')).toBeChecked()
    expect(screen.getByRole('heading', { name: 'Tenis', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Book ahead: 14 days' })).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('switches without asking while nothing changed', async () => {
    const { user } = renderResources()
    await page()

    await user.click(sport('Tenis'))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(sport('Tenis')).toBeChecked()
  })

  it('keeps archived sports behind "Archived (N)" and restores one from its menu', async () => {
    const store = catalogueStore()
    store.db.activities.push({ ...archivedFlorbal })
    const { user } = renderResources({ store })
    await page()

    expect(screen.queryByRole('radio', { name: /^Florbal/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Archived (1)' }))
    await user.click(sport('Florbal'))
    expect(sport('Florbal')).toHaveAccessibleName(/Archived$/)
    expect(screen.queryByRole('button', { name: 'Add court' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More actions: Florbal' }))
    await user.click(screen.getByRole('menuitem', { name: 'Restore' }))

    expect(await screen.findByText('Florbal is restored.')).toBeInTheDocument()
    expect(store.writes('POST', `/api/catalogue/activities/${archivedFlorbal.id}/restore`)).toHaveLength(1)
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Archived (1)' })).not.toBeInTheDocument()
    })
  })

  it('archives the selected sport from its menu', async () => {
    const { user, store } = renderResources()
    await page()
    await user.click(sport('Tenis'))

    await user.click(screen.getByRole('button', { name: 'More actions: Tenis' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))

    expect(await screen.findByText('Tenis is archived.')).toBeInTheDocument()
    expect(store.writes('POST', `/api/catalogue/activities/${TENIS}/archive`)).toHaveLength(1)
    expect(await screen.findByRole('button', { name: 'Archived (1)' })).toBeInTheDocument()
  })

  it('keeps a sport with one booking still to come, saying so (breaker S1)', async () => {
    const { user, store } = renderResources()
    await page()
    await user.click(sport('Tenis'))

    store.fail.next = { status: 409, code: 'CATALOGUE_ITEM_HAS_BOOKINGS', details: ['1'] }
    await user.click(screen.getByRole('button', { name: 'More actions: Tenis' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))

    expect(
      await screen.findByText(
        'There is still 1 upcoming booking. You can archive once it has taken place or been cancelled.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Archived (1)' })).not.toBeInTheDocument()
  })

  it('shows the empty centre with only "New sport", then creates the first sport and selects it', async () => {
    const store = catalogueStore({ activities: [], resources: [], addOns: [] })
    const { user } = renderResources({ store })
    await page()

    expect(screen.getByText('No sport yet')).toBeInTheDocument()
    expect(screen.getByText('There is no sport here yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'New sport' }))
    const dialog = screen.getByRole('dialog', { name: 'New sport' })
    await user.click(within(dialog).getByRole('button', { name: 'Create sport' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Sport: Choose a sport' }))
    await user.click(screen.getByRole('option', { name: 'Another sport' }))
    await user.type(within(dialog).getByLabelText('Name'), 'Pickleball')
    await user.click(within(dialog).getByRole('button', { name: 'Create sport' }))

    expect(await screen.findByText('Pickleball is created.')).toBeInTheDocument()
    expect(store.writes('POST', '/api/catalogue/activities')).toEqual([
      { name: 'Pickleball', slotMinutes: 30, sportPreset: null, racket: false },
    ])
    expect(await screen.findByRole('heading', { name: 'Pickleball', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('This sport has no court yet.')).toBeInTheDocument()
    expect(await screen.findByText('No add-ons yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '60 min' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '30 min' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('maps a taken name to the name field when editing', async () => {
    const store = catalogueStore()
    const { user } = renderResources({ store })
    await page()

    await user.click(screen.getByRole('button', { name: 'More actions: Squash' }))
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit sport' })
    await user.clear(within(dialog).getByLabelText('Name'))
    await user.type(within(dialog).getByLabelText('Name'), 'Tenis')
    store.fail.next = { status: 409, code: 'ACTIVITY_NAME_TAKEN' }
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(await within(dialog).findByText('The centre already has a sport with this name.')).toBeInTheDocument()
  })

  it('offers a retry when the catalogue cannot be loaded', async () => {
    const store = catalogueStore()
    store.fail.activityReads = 1
    const { user } = renderResources({ store })

    await user.click(await screen.findByRole('button', { name: 'Reload' }))

    expect(await page()).toBeInTheDocument()
  })
})
