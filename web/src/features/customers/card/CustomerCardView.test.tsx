import { getI18n } from 'react-i18next'
import { generatePath, Route, Routes, useLocation } from 'react-router'
import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import {
  blockHandler,
  cardFailsHandler,
  cardHandler,
  createNoteFailsHandler,
  createNoteHandler,
  EVA_ID,
  evaCard,
  liftHandler,
  unblockHandler,
} from 'src/test/mocks/customerCard.mock'
import { holdingsHandlers, shopMembership, shopMix8, shopVoucher } from 'src/test/mocks/holdings.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerCardView } from './CustomerCardView'

import type { CustomerCardDto } from 'src/api/model'

const SURVIVOR_ID = 'c2000000-0000-4000-8000-000000000108'

const renderCard = (id = EVA_ID) => {
  const user = userEvent.setup()
  const view = renderWithProviders(
    <Routes>
      <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
      <Route path={CUSTOMERS_ROUTE} element={<p>Customer list page</p>} />
    </Routes>,
    { route: generatePath(CUSTOMER_ROUTE, { customerId: id }) },
  )
  return { user, unmount: view.unmount }
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'More actions' }))
  return screen.getByRole('menu')
}

describe('CustomerCardView', () => {
  freezeDate('2026-10-30T10:00:00.000Z')

  describe('an imported profile (G-M5)', () => {
    it('says since when on one caption line', async () => {
      server.use(cardHandler(() => evaCard('reception', { importedAt: '2026-03-22T23:30:00.000Z' })))
      renderCard()

      expect(await screen.findByText(/^Imported profile · since .*2026$/)).toBeInTheDocument()
    })

    it('reads in Czech', async () => {
      await act(() => getI18n().changeLanguage('cs'))
      server.use(cardHandler(() => evaCard('reception', { importedAt: '2026-03-22T23:30:00.000Z' })))
      renderCard()

      expect(await screen.findByText('Importovaný profil · od 23. 3. 2026')).toBeInTheDocument()
      await act(() => getI18n().changeLanguage('en'))
    })

    it('has no caption on a profile with no import', async () => {
      server.use(cardHandler(() => evaCard()))
      renderCard()

      await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })
      expect(screen.queryByText(/^Imported profile/)).not.toBeInTheDocument()
    })

    it("titles a debt by the source's label when it has one", async () => {
      const card = evaCard()
      const [first] = card.debt.items
      if (!first) throw new Error('The seeded card has a debt')
      server.use(
        cardHandler(() => ({ ...card, debt: { ...card.debt, items: [{ ...first, label: 'Dluh ze zdroje' }] } })),
      )
      renderCard()

      expect(await screen.findByText('Dluh ze zdroje')).toBeInTheDocument()
      expect(screen.queryByText('Cancellation fee 75 %')).not.toBeInTheDocument()
    })
  })

  it('shows the seeded card as drawn: header, debt, bookings, groups, the BKG-7 limit and the notes', async () => {
    server.use(cardHandler(() => evaCard()))
    renderCard()

    expect(await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('+420 605 987 654')).toBeInTheDocument()
    expect(screen.getByText('no. 100172')).toBeInTheDocument()
    expect(screen.getByText(/^No account · created at the desk on/)).toBeInTheDocument()
    expect(screen.getByText(/^Studenti until/)).toBeInTheDocument()
    expect(screen.getByText(/^Owes/)).toBeInTheDocument()

    const debt = screen.getByRole('region', { name: 'Unpaid' })
    expect(within(debt).getByText('Cancellation fee 75 %')).toBeInTheDocument()
    expect(within(debt).getByText(/^Late cancellation · .* · 18:00 Kurt 6 · pay at the centre$/)).toBeInTheDocument()

    const bookings = screen.getByRole('region', { name: 'Bookings' })
    expect(within(bookings).getByText('Today')).toBeInTheDocument()
    expect(within(bookings).getByText('Squash · Kurt 2 · 60 min')).toBeInTheDocument()
    expect(within(bookings).getByText(/^At the desk ·/)).toBeInTheDocument()
    expect(within(bookings).getByText('Paid')).toBeInTheDocument()
    expect(within(bookings).getByRole('button', { name: 'Booking history (46)' })).toBeInTheDocument()

    expect(screen.getByText(/^until .* · verified .* · Petra\sK\.$/)).toBeInTheDocument()
    expect(screen.getByText(/^permanent · added .* · Martin\sS\.$/)).toBeInTheDocument()

    const limit = screen.getByRole('region', { name: 'Late cancellations and no-shows' })
    expect(within(limit).getByText('2 of 2')).toBeInTheDocument()
    expect(within(limit).getByText(/^Booking only with a deposit of CZK\s1,000$/u)).toBeInTheDocument()
    expect(within(limit).getByText('In the last 90 days. Can book online only with a deposit.')).toBeInTheDocument()

    expect(screen.getByText('Preferuje kurt 6')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Check-in/ })).not.toBeInTheDocument()
  })

  it('offers pay later and the manual group revoke to a centre admin only', async () => {
    server.use(cardHandler(() => evaCard('reception')))
    const reception = renderCard()
    expect(await screen.findByRole('button', { name: 'More actions · Studenti' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More actions · Členové' })).not.toBeInTheDocument()
    let menu = await openMenu(reception.user)
    expect(within(menu).getByRole('menuitem', { name: 'Block online booking' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: 'Allow pay later' })).not.toBeInTheDocument()
    await reception.user.keyboard('{Escape}')
    reception.unmount()

    server.use(cardHandler(() => evaCard('centre_admin')))
    const admin = renderCard()
    expect(await screen.findByRole('button', { name: 'More actions · Členové' })).toBeInTheDocument()
    menu = await openMenu(admin.user)
    expect(within(menu).getByRole('menuitem', { name: 'Allow pay later' })).toBeInTheDocument()
  })

  it('validates a note, saves it with a toast and shows a refusal as a toast', async () => {
    let card = evaCard()
    const bodies: { text: string }[] = []
    server.use(
      cardHandler(() => card),
      createNoteHandler((body) => {
        bodies.push(body)
        card = evaCard('reception', {
          notes: [
            {
              id: 'n2',
              text: body.text,
              authorName: 'Martin Svoboda',
              createdAt: '2026-10-30T10:00:00.000Z',
              deletable: true,
            },
            ...card.notes,
          ],
          noteCount: 2,
        })
      }),
    )
    const { user } = renderCard()
    await user.click(await screen.findByRole('button', { name: 'Add' }))
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('This field is required.')).toBeInTheDocument()

    await user.type(screen.getByRole('textbox', { name: 'New note' }), '  Volal kvůli dluhu ')
    await user.click(screen.getByRole('button', { name: 'Save note' }))

    expect(await screen.findByText('The note is saved.')).toBeInTheDocument()
    expect(await screen.findByText('Volal kvůli dluhu')).toBeInTheDocument()
    expect(screen.getByText(/^Martin\sS\. · /)).toBeInTheDocument()
    expect(bodies).toEqual([{ text: 'Volal kvůli dluhu' }])

    server.use(createNoteFailsHandler('CUSTOMER_NOTE_LIMIT'))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.type(screen.getByRole('textbox', { name: 'New note' }), 'Další')
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    expect(
      await screen.findByText('The customer already has as many notes as allowed. Delete one first.'),
    ).toBeInTheDocument()
  })

  it('blocks with a reason, shows the banner and unblocks from it', async () => {
    let card: CustomerCardDto = evaCard()
    const reasons: string[] = []
    let unblocked = 0
    server.use(
      cardHandler(() => card),
      blockHandler(({ reason }) => {
        reasons.push(reason)
        card = evaCard('reception', {
          blocked: { since: '2026-10-30T10:00:00.000Z', reason, byName: 'Martin Svoboda' },
        })
      }),
      unblockHandler(() => {
        unblocked += 1
        card = evaCard()
      }),
    )
    const { user } = renderCard()
    const menu = await openMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'Block online booking' }))
    const dialog = await screen.findByRole('dialog', { name: 'Block online booking' })
    expect(within(dialog).getByText('Only the centre staff see the reason.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Block' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()

    await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Opakované neplacení')
    await user.click(within(dialog).getByRole('button', { name: 'Block' }))

    expect(await screen.findByText('Online booking is blocked.')).toBeInTheDocument()
    const banner = await screen.findByRole('status', { name: 'Online booking is blocked' })
    expect(within(banner).getByText(/^Opakované neplacení · Martin\sS\. · /)).toBeInTheDocument()
    expect(screen.getByText('Bookings blocked')).toBeInTheDocument()
    expect(reasons).toEqual(['Opakované neplacení'])

    await user.click(within(banner).getByRole('button', { name: 'Unblock' }))
    expect(await screen.findByText('Online booking is allowed again.')).toBeInTheDocument()
    expect(unblocked).toBe(1)
    expect(screen.queryByText('Bookings blocked')).not.toBeInTheDocument()
  })

  describe('the top-up rule (plan §1)', () => {
    const TITLE = 'Credit before booking online'

    it('shows what the first online booking still needs, and that the desk books anyway', async () => {
      server.use(
        cardHandler(() =>
          evaCard('reception', {
            topUpRule: { mode: 'first_booking', requiredMinor: 60000, currentMinor: 15000, missingMinor: 45000 },
          }),
        ),
      )
      renderCard()
      const rule = await screen.findByRole('region', { name: TITLE })
      expect(
        within(rule).getByText(/^Top up at least CZK\s600 before the first online booking · topped up CZK\s150$/u),
      ).toBeInTheDocument()
      expect(within(rule).getByText(/^CZK\s450 short online$/u)).toBeInTheDocument()
      expect(within(rule).getByText('The front desk can always book.')).toBeInTheDocument()
    })

    it('says the rule does not apply to a customer who has booked, and is gone while it is off', async () => {
      server.use(
        cardHandler(() =>
          evaCard('reception', {
            topUpRule: { mode: 'first_booking', requiredMinor: 60000, currentMinor: null, missingMinor: 0 },
          }),
        ),
      )
      const { unmount } = renderCard()
      const rule = await screen.findByRole('region', { name: TITLE })
      expect(within(rule).getByText('Has booked before, so the rule does not apply.')).toBeInTheDocument()
      expect(within(rule).getByText('No limit online')).toBeInTheDocument()
      unmount()

      server.use(cardHandler(() => evaCard('reception', { topUpRule: null })))
      renderCard()
      await screen.findByRole('region', { name: 'Late cancellations and no-shows' })
      expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument()
    })
  })

  it('lifts the BKG-7 limit and says when', async () => {
    let card = evaCard()
    let lifts = 0
    server.use(
      cardHandler(() => card),
      liftHandler(() => {
        lifts += 1
        card = evaCard('reception', {
          limit: { ...card.limit, strikes: 0, lateCancels: 0, limited: false, liftedAt: '2026-10-30T10:00:00.000Z' },
        })
      }),
    )
    const { user } = renderCard()
    await user.click(await screen.findByRole('button', { name: 'Lift the limit' }))

    expect(await screen.findByText('The limit is lifted.')).toBeInTheDocument()
    expect(await screen.findByText(/^Limit lifted/)).toBeInTheDocument()
    expect(screen.getByText('Booking without limits')).toBeInTheDocument()
    expect(lifts).toBe(1)
  })

  it('opens the survivor of a merged profile with a toast that names it', async () => {
    server.use(
      cardFailsHandler(409, 'CUSTOMER_MERGED', [SURVIVOR_ID]),
      cardHandler(() => evaCard('reception', { id: SURVIVOR_ID, firstName: 'Tomas', lastName: 'Cerny' })),
    )
    renderCard()

    expect(await screen.findByRole('heading', { name: 'Tomas Cerny', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('The profile was merged into Tomas Cerny')).toBeInTheDocument()
  })

  it('says when the customer is not found and links the list', async () => {
    server.use(cardHandler(() => evaCard()))
    const { user } = renderCard('c2000000-0000-4000-8000-000000000999')

    expect(await screen.findByText('We could not find this customer.')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Customer list' }))
    expect(await screen.findByText('Customer list page')).toBeInTheDocument()
  })

  it('words the document check after the group: the row and its dialog', async () => {
    server.use(cardHandler(() => evaCard()))
    const { user } = renderCard()

    await user.click(await screen.findByRole('button', { name: 'Verify: Studenti' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Verify: Studenti' }))
    expect(dialog.getByText('Check the photo and the name on the document')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Save the check' })).toBeInTheDocument()
    expect(dialog.getByText(/^The Studenti price applies at once/)).toBeInTheDocument()
  })

  it('shows support a read-only card', async () => {
    server.use(cardHandler(() => evaCard('reception', { viewer: { support: true, role: null }, grantableGroups: [] })))
    renderCard()

    expect(await screen.findByRole('heading', { name: 'Eva Svobodová', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Preferuje kurt 6')).toBeInTheDocument()
    for (const name of ['Edit contact', 'More actions', 'Add to group', 'Add', 'Lift the limit', 'Verify: Studenti']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Booking history (46)' })).toBeInTheDocument()
  })
})

describe('the action row (G-R26)', () => {
  it('sends reception to the calendar with the customer preselected, not in the URL', async () => {
    let state: unknown = null
    const CalendarProbe = () => {
      state = (useLocation() as { state: unknown }).state
      return <p>Calendar page</p>
    }
    server.use(cardHandler(() => evaCard()))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route path={CUSTOMER_ROUTE} element={<CustomerCardView />} />
        <Route path={RECEPTION_CALENDAR_ROUTE} element={<CalendarProbe />} />
      </Routes>,
      { route: generatePath(CUSTOMER_ROUTE, { customerId: EVA_ID }) },
    )

    await user.click(await screen.findByRole('button', { name: 'New booking' }))

    expect(await screen.findByText('Calendar page')).toBeInTheDocument()
    expect(state).toEqual({ pickCustomerId: EVA_ID })
  })

  it('sells every kind through one button, with nothing chosen, and the menu sells nothing', async () => {
    server.use(
      cardHandler(() => evaCard()),
      ...holdingsHandlers(),
    )
    const { user } = renderCard()

    expect(within(await openMenu(user)).queryByRole('menuitem', { name: /^Sell/ })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Sell a product' }))
    const sale = within(await screen.findByRole('dialog', { name: 'Sell a product' }))
    const product = await sale.findByRole('button', { name: /^Product/ })
    expect(product).toHaveTextContent('Choose a product')

    await user.click(product)
    expect(await screen.findByRole('option', { name: new RegExp(shopMix8.name) })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: new RegExp(shopMembership.name) })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: new RegExp(shopVoucher.name) })).toBeInTheDocument()
    for (const group of ['Passes', 'Memberships', 'Vouchers']) expect(screen.getByText(group)).toBeInTheDocument()
  })
})
