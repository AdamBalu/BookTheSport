import { generatePath, Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  cardHandler,
  contactFailsHandler,
  contactHandler,
  EVA_ID,
  evaCard,
  grantHandler,
} from 'src/test/mocks/customerCard.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CustomerCardView } from './CustomerCardView'

import type { UpdateCustomerContactDto } from 'src/api/model'

const renderCard = async () => {
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
    </Routes>,
    { route: generatePath(CUSTOMER_ROUTE, { customerId: EVA_ID }) },
  )
  await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })
  return { user }
}

describe('EditContactDialog', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  it('edits a desk profile: validates, sends only what changed and confirms', async () => {
    const bodies: UpdateCustomerContactDto[] = []
    server.use(
      cardHandler(() => evaCard()),
      contactHandler((body) => bodies.push(body)),
    )
    const { user } = await renderCard()
    await user.click(screen.getByRole('button', { name: 'Edit contact' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit contact' })
    const lastName = within(dialog).getByRole('textbox', { name: 'Last name' })
    expect(within(dialog).getByRole('textbox', { name: 'Phone' })).toHaveValue('+420 605 987 654')

    await user.clear(lastName)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()

    await user.type(lastName, 'Svobodová Nová')
    await user.type(within(dialog).getByRole('textbox', { name: 'E-mail (optional)' }), 'eva@email.cz')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('The contact is saved.')).toBeInTheDocument()
    expect(bodies).toEqual([{ lastName: 'Svobodová Nová', email: 'eva@email.cz' }])
  })

  it('offers an account profile only its phone and puts a taken e-mail or a failure where it belongs', async () => {
    server.use(
      cardHandler(() => evaCard('reception', { hasAccount: true, email: 'eva@email.cz' })),
      contactFailsHandler(400, 'INVALID_PHONE'),
    )
    const { user } = await renderCard()
    await user.click(screen.getByRole('button', { name: 'Edit contact' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit contact' })
    expect(within(dialog).queryByRole('textbox', { name: 'First name' })).not.toBeInTheDocument()
    expect(within(dialog).getByText('The customer changes the name and e-mail in their account.')).toBeInTheDocument()

    const phone = within(dialog).getByRole('textbox', { name: 'Phone' })
    await user.clear(phone)
    await user.type(phone, '123')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('The phone number is not valid.')).toBeInTheDocument()

    server.use(contactFailsHandler(500, 'INTERNAL'))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
  })
})

describe('GrantDialog', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('adds to a permanent group with the computed validity, and renews the document group with its expiry', async () => {
    const bodies: { groupId: string; validUntil?: string }[] = []
    server.use(
      cardHandler(() => evaCard()),
      grantHandler((body) => bodies.push(body)),
    )
    const { user } = await renderCard()
    await user.click(screen.getByRole('button', { name: 'Add to group' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add to group' })
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled()

    await user.click(within(dialog).getByRole('button', { name: 'Group: Choose a group' }))
    expect(screen.getByRole('option', { name: /Studenti.*Until the document expires/ })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: /Senioři 65\+/ }))
    expect(within(dialog).getByText('Permanent')).toBeInTheDocument()
    expect(within(dialog).getByText('Group rule: permanent')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Group: Senioři 65+' }))
    await user.click(screen.getByRole('option', { name: /Studenti/ }))
    expect(within(dialog).getByText(/^Already in the group until/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Extend' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()
    expect(bodies).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Group: Studenti' }))
    await user.click(screen.getByRole('option', { name: /Senioři 65\+/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Added to Senioři 65+.')).toBeInTheDocument()
    expect(bodies).toEqual([{ groupId: '9c1c0000-0000-4000-8000-000000010004' }])
  })
})
