import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import cs from 'src/i18n/locales/cs/translation.json'
import en from 'src/i18n/locales/en/translation.json'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { gate, jihDetails, saveDetailsFailsHandler, siteStore } from 'src/test/mocks/siteDetails.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { SiteDetailsView } from './SiteDetailsView'

const renderDetails = (role: 'centre_admin' | 'reception' = 'centre_admin', details = jihDetails) => {
  const store = siteStore(details)
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <SiteDetailsView />
    </RequireStaff>,
  )
  return { user, store }
}

const editor = () => screen.findByRole('heading', { name: 'Public centre details', level: 1 })
const field = (label: string) => screen.getByLabelText(label)
const saveButton = () => screen.getByRole('button', { name: 'Save changes' })
// One change event per field: typing long values key by key is slow under a loaded full run.
const setField = (label: string, value: string) => {
  fireEvent.change(field(label), { target: { value } })
}
const setText = (dialog: HTMLElement, value: string) => {
  fireEvent.change(within(dialog).getByLabelText('Text'), { target: { value } })
}

describe('SiteDetailsView', () => {
  it("shows the centre's saved details, the map, the photo count and the texts with the terms version", async () => {
    renderDetails()

    expect(await editor()).toBeInTheDocument()
    expect(field('Tagline')).toHaveValue('Squash, badminton, padel a tenis v Brně-Jihu')
    expect(field('About the centre text')).toHaveAccessibleDescription('59 / 600')
    expect(field('Postcode')).toHaveValue('639 00')
    expect(field('Latitude')).toHaveValue('49.1659')
    expect(field('Phone')).toHaveValue('+420 500 100 200')
    expect(field('E-mail')).toHaveValue('recepce@sportcentrum-jih.cz')
    expect(screen.getByRole('img', { name: "Map with the centre's location" })).toHaveAttribute(
      'src',
      '/api/files/d0c00000-0000-4000-8000-000000000021',
    )
    expect(screen.getByText('© OpenStreetMap contributors · the map image is drawn when you save')).toBeInTheDocument()
    expect(screen.getByText('3 of 12')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Terms and cancellation rules Version 3 · edited 01\/11\/2026/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /House rules Filled in/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Privacy notice Not filled in yet/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the look' })).toHaveAttribute('href', '/admin/look')
    expect(saveButton()).toBeDisabled()
  })

  it('shows a tiny coordinate as a plain decimal, never in exponent notation', async () => {
    renderDetails('centre_admin', { ...jihDetails, latitude: 0.0000001, longitude: -0.5 })
    await editor()

    expect(field('Latitude')).toHaveValue('0.0000001')
    expect(field('Longitude')).toHaveValue('-0.5')
  })

  it('is for centre admins only: reception gets the forbidden page instead of the editor', async () => {
    renderDetails('reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Public centre details' })).not.toBeInTheDocument()
  })

  it('validates lengths, the phone, the e-mail and both-or-neither coordinates before saving', async () => {
    const { user, store } = renderDetails()
    await editor()

    setField('Tagline', 'x'.repeat(121))
    setField('Postcode', '1234567890123')
    setField('Phone', 'call us')
    setField('E-mail', 'recepce@')
    setField('Longitude', '')
    await user.click(saveButton())

    expect(await screen.findAllByText('The text is too long.')).toHaveLength(2)
    expect(screen.getByText('The phone number is not valid.')).toBeInTheDocument()
    expect(screen.getByText('Enter a valid e-mail.')).toBeInTheDocument()
    expect(screen.getByText('Fill in both latitude and longitude, or neither.')).toBeInTheDocument()

    setField('Longitude', 'east')
    await user.click(saveButton())
    expect(await screen.findByText('Enter a number, for example 49.1712.')).toBeInTheDocument()

    setField('Latitude', '91')
    setField('Longitude', '-181')
    await user.click(saveButton())
    expect(await screen.findByText('Latitude is a number from −90 to 90.')).toBeInTheDocument()
    expect(screen.getByText('Longitude is a number from −180 to 180.')).toBeInTheDocument()
    expect(store.requests.details).toEqual([])
  })

  it('refuses an address that would break out of a mailto link and invisible control characters', async () => {
    const { user, store } = renderDetails()
    await editor()

    setField('E-mail', "o'brien@sportcentrum-jih.cz")
    setField('About the centre text', 'Kurty\u0001 a kavárna')
    await user.click(saveButton())

    expect(
      await screen.findByText(
        'Before the @ only letters without accents, digits, dot, hyphen, underscore and plus are allowed.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('The text contains invisible control characters. Please paste it again as plain text.'),
    ).toBeInTheDocument()
    expect(store.requests.details).toEqual([])
  })

  it('saves the changed fields with the texts kept as they are, and the new map comes back', async () => {
    const { user, store } = renderDetails()
    await editor()

    setField('Tagline', '  Kurty v Brně  ')
    setField('About the centre text', 'Osm kurtů.\fKavárna.')
    setField('Note', '')
    setField('Phone', '+420 500.100.200')
    setField('Latitude', '49,1712')
    setField('Longitude', '16.6211')
    await user.click(saveButton())

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(store.requests.details).toEqual([
      {
        tagline: 'Kurty v Brně',
        description: 'Osm kurtů.\nKavárna.',
        addressStreet: 'Jižní 1234/5',
        addressPostalCode: '639 00',
        addressCity: 'Brno',
        addressNote: null,
        latitude: 49.1712,
        longitude: 16.6211,
        contactPhone: '+420 500.100.200',
        contactEmail: 'recepce@sportcentrum-jih.cz',
        termsText: '1. Rezervace\nRezervace je platná po zaplacení.',
        rulesText: 'Na kurty jen v sálové obuvi.',
        privacyText: null,
      },
    ])
    await waitFor(() => {
      expect(saveButton()).toBeDisabled()
    })
    expect(field('Tagline')).toHaveValue('Kurty v Brně')
  })

  it('keeps the texts closed while the page saves, and a text saved after it keeps the page change', async () => {
    const { user, store } = renderDetails()
    await editor()
    const pageSave = gate()
    store.holds.details = pageSave.promise

    setField('Tagline', 'Kurty v Brně')
    await user.click(saveButton())

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /House rules/ })).toBeDisabled()
    })
    pageSave.open()
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    store.holds.details = undefined

    const rules = screen.getByRole('button', { name: /House rules/ })
    await waitFor(() => {
      expect(rules).toBeEnabled()
    })
    await user.click(rules)
    const dialog = await screen.findByRole('dialog', { name: 'House rules' })
    setText(dialog, 'Na kurty jen v čisté sálové obuvi.')
    await user.click(within(dialog).getByRole('button', { name: 'Save text' }))

    expect(await screen.findByText('The text is saved')).toBeInTheDocument()
    expect(store.requests.details[1]).toMatchObject({
      tagline: 'Kurty v Brně',
      rulesText: 'Na kurty jen v čisté sálové obuvi.',
    })
  })

  it('marks the phone the api refuses and says why', async () => {
    const { user } = renderDetails()
    await editor()
    server.use(saveDetailsFailsHandler('INVALID_PHONE'))

    setField('Phone', '+420 1')
    await user.click(saveButton())

    expect(await screen.findAllByText('The phone number is not valid.')).toHaveLength(2)
    expect(field('Phone')).toHaveAttribute('aria-invalid', 'true')
  })

  it('surfaces the api error for an incomplete location as a toast and on the field', async () => {
    const { user } = renderDetails()
    await editor()
    server.use(saveDetailsFailsHandler('MAP_LOCATION_INCOMPLETE'))

    setField('Tagline', 'Nový popis')
    await user.click(saveButton())

    expect(await screen.findAllByText('Fill in both latitude and longitude, or neither.')).toHaveLength(2)
  })

  it('edits the terms in their dialog and shows the new version after saving', async () => {
    const { user, store } = renderDetails()
    await user.click(await screen.findByRole('button', { name: /Terms and cancellation rules/ }))

    const dialog = await screen.findByRole('dialog', { name: 'Terms and cancellation rules' })
    const text = within(dialog).getByLabelText('Text')
    expect(text).toHaveValue('1. Rezervace\nRezervace je platná po zaplacení.')
    expect(text).toHaveAccessibleDescription('46 / 50,000')
    expect(
      within(dialog).getByText(
        'Saving creates version 4. Customers who agreed to an earlier version keep that version on their consent.',
      ),
    ).toBeInTheDocument()

    setText(dialog, '1. Rezervace\nRezervace je platná po zaplacení.\n\n2. Storno\nZrušení 24 hodin předem je zdarma.')
    await user.click(within(dialog).getByRole('button', { name: 'Save text' }))

    expect(await screen.findByText('Saved as version 4')).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: /Terms and cancellation rules Version 4 · edited 02\/11\/2026/ }),
    ).toBeInTheDocument()
    expect(store.requests.details).toHaveLength(1)
    expect(store.requests.details[0]).toMatchObject({
      tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
      contactPhone: '+420500100200',
      termsText: '1. Rezervace\nRezervace je platná po zaplacení.\n\n2. Storno\nZrušení 24 hodin předem je zdarma.',
    })
  })

  it('fills in an empty text without a version note and refuses one over 50 000 characters', async () => {
    const { user, store } = renderDetails()
    await user.click(await screen.findByRole('button', { name: /Privacy notice/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Privacy notice' })
    expect(within(dialog).queryByText(/Saving creates version/)).not.toBeInTheDocument()

    setText(dialog, 'x'.repeat(50_001))
    await user.click(within(dialog).getByRole('button', { name: 'Save text' }))
    expect(await within(dialog).findByText('The text is too long.')).toBeInTheDocument()
    expect(store.requests.details).toEqual([])

    setText(dialog, 'Osobní údaje zpracováváme jen pro rezervace.')
    await user.click(within(dialog).getByRole('button', { name: 'Save text' }))

    expect(await screen.findByText('The text is saved')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Privacy notice Filled in/ })).toBeInTheDocument()
    expect(store.requests.details[0]?.privacyText).toBe('Osobní údaje zpracováváme jen pro rezervace.')
  })

  it('has Czech and English copy for every error code of the details and photos', () => {
    const codes = [
      'INVALID_PHONE',
      'MAP_LOCATION_INCOMPLETE',
      'PHOTO_LIMIT_REACHED',
      'PHOTO_ORDER_MISMATCH',
      'FILE_TYPE_NOT_ALLOWED',
      'FILE_TOO_LARGE',
      'IMAGE_TOO_SMALL',
      'IMAGE_UNREADABLE',
    ]
    for (const [lng, copy] of [
      ['cs', cs],
      ['en', en],
    ] as const) {
      expect(Object.keys(copy.errors), lng).toEqual(expect.arrayContaining(codes))
      expect(Object.keys(copy.siteDetails.photos.error), lng).toEqual(
        expect.arrayContaining(['FILE_TYPE_NOT_ALLOWED', 'FILE_TOO_LARGE', 'IMAGE_TOO_SMALL', 'PHOTO_ORDER_MISMATCH']),
      )
    }
  })
})
