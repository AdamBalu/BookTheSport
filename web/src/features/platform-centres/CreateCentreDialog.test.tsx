import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { createCentreFailsHandler, createCentreHandler, platformMeHandler } from 'src/test/mocks/platform.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CreateCentreDialog } from './CreateCentreDialog'

import type { CreateCentreDto } from 'src/api/model'

const renderCreate = () => {
  server.use(platformMeHandler({ centreBaseDomain: 'rezervace.example.cz' }))
  const onClose = vi.fn()
  const user = userEvent.setup()
  renderWithProviders(<CreateCentreDialog open onClose={onClose} />)
  const dialog = screen.getByRole('dialog', { name: 'New centre' })
  const field = (name: string) => within(dialog).getByRole('textbox', { name })
  const fill = async (values: Record<string, string>) => {
    for (const [name, value] of Object.entries(values)) await user.type(field(name), value)
  }
  const fillValid = () =>
    fill({
      'Centre name': 'Squash Club Ostrov',
      'Street and number': 'Ostrovní 12',
      Postcode: '602 00',
      Town: 'Brno',
      Subdomain: 'Ostrov',
      "First administrator's e-mail": 'spravce@squashostrov.cz',
    })
  const create = () => user.click(within(dialog).getByRole('button', { name: 'Create centre' }))
  return { user, dialog, field, fill, fillValid, create, onClose }
}

describe('CreateCentreDialog', () => {
  it('starts with the subdomain only, CZK, Czech and Prague, and shows the base domain from the api beside the subdomain', async () => {
    const { dialog } = renderCreate()

    expect(within(dialog).getByRole('radio', { name: 'Subdomain only' })).toBeChecked()
    expect(within(dialog).queryByRole('textbox', { name: 'Custom domain' })).not.toBeInTheDocument()
    expect(await within(dialog).findByText('.rezervace.example.cz')).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: 'CZK' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Language: Čeština' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Time zone: Europe/Prague' })).toBeInTheDocument()
    expect(within(dialog).getByText(/The centre gets the base look/)).toBeInTheDocument()
  })

  it('validates the required fields, the subdomain and the custom domain', async () => {
    const { user, dialog, fill, create, onClose } = renderCreate()

    await create()

    expect(await within(dialog).findAllByText('This field is required.')).toHaveLength(6)

    await fill({ Subdomain: '-ostrov' })
    await user.click(within(dialog).getByRole('radio', { name: 'Plus a custom domain' }))
    await create()

    expect(
      await within(dialog).findByText(
        'Lower-case letters without accents, digits and hyphens only, no hyphen at either end.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getAllByText('This field is required.')).toHaveLength(6)

    await fill({ 'Custom domain': 'localhost' })
    await create()

    expect(await within(dialog).findByText('Enter a domain, for example bookings.mycentre.com.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('creates the centre with the subdomain lower-cased and the custom domain beside it, then confirms', async () => {
    let body: CreateCentreDto | undefined
    server.use(
      createCentreHandler((received) => {
        body = received
      }),
    )
    const { user, dialog, fill, fillValid, create, onClose } = renderCreate()

    await fillValid()
    await user.click(within(dialog).getByRole('radio', { name: 'Plus a custom domain' }))
    await fill({ 'Custom domain': 'Rezervace.SquashOstrov.cz' })
    await user.click(within(dialog).getByRole('radio', { name: 'EUR' }))
    await create()

    expect(
      await screen.findByText('Squash Club Ostrov is created. We sent the invitation to spravce@squashostrov.cz.'),
    ).toBeInTheDocument()
    expect(body).toEqual({
      name: 'Squash Club Ostrov',
      slug: 'ostrov',
      customDomain: 'rezervace.squashostrov.cz',
      addressStreet: 'Ostrovní 12',
      addressPostalCode: '602 00',
      addressCity: 'Brno',
      firstAdminEmail: 'spravce@squashostrov.cz',
      currency: 'EUR',
      defaultLanguage: 'cs',
      timezone: 'Europe/Prague',
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('sends no custom domain with the subdomain only, and warns when the invitation could not be sent', async () => {
    let body: CreateCentreDto | undefined
    server.use(
      createCentreHandler((received) => {
        body = received
      }, false),
    )
    const { fillValid, create, onClose } = renderCreate()

    await fillValid()
    await create()

    expect(
      await screen.findByText(
        'The centre is created, but the invitation could not be sent. Try "Invite an administrator".',
      ),
    ).toBeInTheDocument()
    expect(body?.customDomain).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows a taken subdomain on the subdomain field', async () => {
    server.use(createCentreFailsHandler(409, 'CENTRE_SLUG_TAKEN'))
    const { dialog, fillValid, create, onClose } = renderCreate()

    await fillValid()
    await create()

    expect(await within(dialog).findByText('Another centre already has this subdomain.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows a refused custom domain on the custom domain field', async () => {
    server.use(createCentreFailsHandler(400, 'CENTRE_DOMAIN_NOT_ALLOWED'))
    const { user, dialog, fill, fillValid, create } = renderCreate()

    await fillValid()
    await user.click(within(dialog).getByRole('radio', { name: 'Plus a custom domain' }))
    await fill({ 'Custom domain': 'x.jih.bookthesport.test' })
    await create()

    expect(await within(dialog).findByText(/This domain cannot be used/)).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox', { name: 'Custom domain' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('marks the fields the api refused, and toasts any other failure', async () => {
    server.use(createCentreFailsHandler(400, 'VALIDATION_FAILED', ['addressCity must be shorter than 80 characters']))
    const { dialog, field, fillValid, create } = renderCreate()

    await fillValid()
    await create()

    expect(await within(dialog).findByText('Some values are not valid.')).toBeInTheDocument()
    expect(field('Town')).toHaveAttribute('aria-invalid', 'true')

    server.use(createCentreFailsHandler(503, 'IDENTITY_UNAVAILABLE'))
    await create()

    expect(
      await screen.findByText('The sign-in service is not responding. Please try again in a moment.'),
    ).toBeInTheDocument()
  })
})
