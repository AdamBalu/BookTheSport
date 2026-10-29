import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import cs from 'src/i18n/locales/cs/translation.json'
import en from 'src/i18n/locales/en/translation.json'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { saveDetailsFailsHandler, siteStore } from 'src/test/mocks/siteDetails.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { SiteDetailsView } from './SiteDetailsView'

const renderDetails = (role: 'centre_admin' | 'reception' = 'centre_admin') => {
  const store = siteStore()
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

const field = (label: string) => screen.getByLabelText(label)
const saveButton = () => screen.getByRole('button', { name: 'Save changes' })

const replace = async (user: ReturnType<typeof userEvent.setup>, label: string, value: string) => {
  await user.clear(field(label))
  if (value !== '') await user.type(field(label), value)
}

describe('SiteDetailsView', () => {
  it("shows the centre's saved details, the map, the photo count and the texts with the terms version", async () => {
    renderDetails()

    expect(await screen.findByRole('heading', { name: 'Public centre details', level: 1 })).toBeInTheDocument()
    expect(field('Tagline')).toHaveValue('Squash, badminton, padel a tenis v Brně-Jihu')
    expect(screen.getByText('59 / 600')).toBeInTheDocument()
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

  it('is for centre admins only: reception gets the forbidden page instead of the editor', async () => {
    renderDetails('reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Public centre details' })).not.toBeInTheDocument()
  })

  it('validates lengths, the phone, the e-mail and both-or-neither coordinates before saving', async () => {
    const { user, store } = renderDetails()
    await screen.findByRole('heading', { name: 'Public centre details' })

    await replace(user, 'Tagline', 'x'.repeat(121))
    await replace(user, 'Postcode', '1234567890123')
    await replace(user, 'Phone', 'call us')
    await replace(user, 'E-mail', 'recepce@')
    await replace(user, 'Longitude', '')
    await user.click(saveButton())

    expect(await screen.findAllByText('The text is too long.')).toHaveLength(2)
    expect(screen.getByText('The phone number is not valid.')).toBeInTheDocument()
    expect(screen.getByText('Enter a valid e-mail.')).toBeInTheDocument()
    expect(screen.getByText('Fill in both latitude and longitude, or neither.')).toBeInTheDocument()

    await replace(user, 'Longitude', 'east')
    await user.click(saveButton())
    expect(await screen.findByText('Enter a number, for example 49.1712.')).toBeInTheDocument()
    expect(store.requests.details).toEqual([])
  })

  it('saves the changed fields with the texts kept as they are, and the new map comes back', async () => {
    const { user, store } = renderDetails()
    await screen.findByRole('heading', { name: 'Public centre details' })

    await replace(user, 'Tagline', '  Kurty v Brně  ')
    await replace(user, 'Note', '')
    await replace(user, 'Latitude', '49,1712')
    await replace(user, 'Longitude', '16.6211')
    await user.click(saveButton())

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(store.requests.details).toEqual([
      {
        tagline: 'Kurty v Brně',
        description: 'Osm kurtů pod jednou střechou, půjčovna vybavení a kavárna.',
        addressStreet: 'Jižní 1234/5',
        addressPostalCode: '639 00',
        addressCity: 'Brno',
        addressNote: null,
        latitude: 49.1712,
        longitude: 16.6211,
        contactPhone: '+420 500 100 200',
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

  it('marks the phone the api refuses and says why', async () => {
    const { user } = renderDetails()
    await screen.findByRole('heading', { name: 'Public centre details' })
    server.use(saveDetailsFailsHandler('INVALID_PHONE'))

    await replace(user, 'Phone', '+420 1')
    await user.click(saveButton())

    expect(await screen.findAllByText('The phone number is not valid.')).toHaveLength(2)
    expect(field('Phone')).toHaveAttribute('aria-invalid', 'true')
  })

  it('surfaces the api error for an incomplete location as a toast and on the field', async () => {
    const { user } = renderDetails()
    await screen.findByRole('heading', { name: 'Public centre details' })
    server.use(saveDetailsFailsHandler('MAP_LOCATION_INCOMPLETE'))

    await replace(user, 'Tagline', 'Nový popis')
    await user.click(saveButton())

    expect(await screen.findAllByText('Fill in both latitude and longitude, or neither.')).toHaveLength(2)
  })

  it('edits the terms in their dialog and shows the new version after saving', async () => {
    const { user, store } = renderDetails()
    await user.click(await screen.findByRole('button', { name: /Terms and cancellation rules/ }))

    const dialog = await screen.findByRole('dialog', { name: 'Terms and cancellation rules' })
    const text = within(dialog).getByLabelText('Text')
    expect(text).toHaveValue('1. Rezervace\nRezervace je platná po zaplacení.')
    expect(within(dialog).getByText('46 / 50,000')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'Saving creates version 4. Customers who agreed to an earlier version keep that version on their consent.',
      ),
    ).toBeInTheDocument()

    await user.type(text, '\n\n2. Storno\nZrušení 24 hodin předem je zdarma.')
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

    await user.click(within(dialog).getByLabelText('Text'))
    await user.paste('x'.repeat(50_001))
    await user.click(within(dialog).getByRole('button', { name: 'Save text' }))
    expect(await within(dialog).findByText('The text is too long.')).toBeInTheDocument()
    expect(store.requests.details).toEqual([])

    await user.clear(within(dialog).getByLabelText('Text'))
    await user.type(within(dialog).getByLabelText('Text'), 'Osobní údaje zpracováváme jen pro rezervace.')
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
        expect.arrayContaining(['FILE_TYPE_NOT_ALLOWED', 'FILE_TOO_LARGE', 'IMAGE_TOO_SMALL']),
      )
    }
  })
})
