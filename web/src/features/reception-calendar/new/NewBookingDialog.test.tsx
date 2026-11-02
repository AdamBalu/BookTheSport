import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { exactly } from 'src/test/exactly'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { hit, janaHit, novaHits, searchHandler } from 'src/test/mocks/customers.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  createHandler,
  KURT,
  newBookingHandlers,
  SQUASH,
  startsAt,
  TOMORROW,
} from 'src/test/mocks/receptionBooking.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { formatMoney } from 'src/utils/money'

import { NewBookingDialog } from './NewBookingDialog'

import type { NewBookingTarget } from './newBooking.model'
import type { CreateDeskBookingDto, DeskQuoteRequestDto, ErrorCode, UnpricedQuoteDto } from 'src/api/model'

const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')
const UNPRICED_REASON = 'The price list has no price for this time. The centre admin adds it.'
const EIGHT = 480
const NINE = 540
const NOON = 720
const fromSlot: NewBookingTarget = { activityId: SQUASH, date: TOMORROW, resourceId: KURT(2), startsAt: startsAt(NINE) }
const petr = hit('1482', {
  firstName: 'Petr',
  lastName: 'Novák',
  phoneE164: '+420777123456',
  matchedBy: 'phone',
  exact: true,
})

const renderDialog = (target: NewBookingTarget = fromSlot, refusal?: { code: ErrorCode; details?: string[] }) => {
  const seen = { quotes: [] as DeskQuoteRequestDto[], creates: [] as CreateDeskBookingDto[] }
  const queries: string[] = []
  server.use(
    meHandler(() => staffMe('reception')),
    ...newBookingHandlers(seen),
    createHandler(seen, refusal),
    searchHandler(
      (q) => (q.includes('777') ? { total: 1, items: [petr] } : { total: novaHits.length, items: novaHits }),
      (q) => queries.push(q),
    ),
  )
  const onClose = vi.fn()
  const onCreated = vi.fn()
  const user = userEvent.setup()
  const { queryClient } = renderWithProviders(
    <NewBookingDialog target={target} onClose={onClose} onCreated={onCreated} />,
  )
  return { user, seen, queries, onClose, onCreated, queryClient }
}

// The debounce, the request and the figure's glide.
const GLIDE = { timeout: 3000 }
const submit = () => screen.getByRole('button', { name: 'Create booking' })
const length = (name: string) => screen.getByRole('radio', { name })
// The create waits for the desk quote of the current choice (its fingerprint).
const quoted = () =>
  waitFor(() => {
    expect(submit()).toBeEnabled()
  })

const pickJana = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(await screen.findByRole('combobox', { name: 'Search customers' }), 'nová')
  const listbox = await screen.findByRole('listbox', { name: 'Search results' })
  await user.click(within(listbox).getByRole('option', { name: /Jana Nováková/ }))
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe('NewBookingDialog', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop', { reducedMotion: true })
  })

  it('books a found customer from a slot at the desk price and pays later where the group allows it', async () => {
    const { user, seen, onCreated } = renderDialog()

    expect(await screen.findByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(screen.getByText(/from 9:00/)).toBeInTheDocument()
    expect(length('60 min')).toHaveAttribute('aria-checked', 'true')
    expect(length('120 min')).toHaveAttribute('aria-disabled', 'true')
    expect(length('120 min')).toHaveAttribute('title', 'Does not fit: another booking starts at 10:30')
    expect(length('90 min')).not.toHaveAttribute('aria-disabled')
    expect(await screen.findByText('Ručník')).toBeInTheDocument()
    expect(screen.getByText(exactly(`${czk(3000)} each · at the desk only`))).toBeInTheDocument()

    await pickJana(user)

    expect(screen.getByText('Jana Nováková')).toBeInTheDocument()
    expect(screen.getByText('This does not stop a booking at the desk.')).toBeInTheDocument()
    expect(await screen.findByText('Price · 9:00–10:00')).toBeInTheDocument()
    expect(await screen.findByText('Členové price, the lowest of Student and Členové')).toBeInTheDocument()
    expect(await screen.findByText(exactly(czk(30000)))).toBeInTheDocument()
    const later = await screen.findByRole('radio', { name: /Pay later/ })
    expect(screen.getByText('Allowed for the Členové group')).toBeInTheDocument()
    await user.click(later)
    await quoted()
    await user.click(submit())

    expect(await screen.findByText(/^Booking created: Kurt 2/)).toBeInTheDocument()
    expect(seen.creates).toEqual([
      {
        activityId: SQUASH,
        courts: [{ resourceId: KURT(2), addOns: [] }],
        startsAt: startsAt(NINE),
        minutes: 60,
        payment: 'pay_later',
        expectedFingerprint: 'a'.repeat(64),
        customerProfileId: janaHit.id,
      },
    ])
    expect(seen.quotes.at(-1)).toMatchObject({ customerProfileId: janaHit.id, minutes: 60 })
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed_unpaid' }), 'pay_later')
  })

  it('finds the profile of a walk-in phone typed in local form and books that customer instead', async () => {
    const { user, queries, seen } = renderDialog()

    await user.click(await screen.findByRole('button', { name: 'Walk-in without an account' }))
    expect(screen.getByRole('heading', { name: 'New booking · walk-in' })).toBeInTheDocument()
    expect(screen.getByText('Not allowed for a walk-in')).toBeInTheDocument()
    await user.type(screen.getByLabelText('First name'), 'Petr')
    await user.type(screen.getByLabelText('Last name'), 'Novák')
    await user.type(screen.getByLabelText('Phone'), '777 123 456')

    expect(await screen.findByText('This phone already belongs to Petr Novák')).toBeInTheDocument()
    expect(queries).toContain('777 123 456')
    await user.click(screen.getByRole('button', { name: 'Choose' }))

    expect(screen.getByRole('heading', { name: 'New booking' })).toBeInTheDocument()
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument()
    expect(screen.getByText('Petr Novák')).toBeInTheDocument()
    expect(await screen.findByText('Price · 9:00–10:00')).toBeInTheDocument()
    await quoted()
    await user.click(submit())
    await screen.findByText(/^Booking created/)
    expect(seen.creates[0]).toMatchObject({ customerProfileId: petr.id, payment: 'at_desk' })
    expect(seen.creates[0]).not.toHaveProperty('walkIn')
  })

  it('swaps a merged profile for its survivor and keeps the slot, length and add-ons', async () => {
    const { user, seen } = renderDialog(fromSlot, { code: 'CUSTOMER_MERGED', details: [EVA_ID] })
    server.use(cardHandler(() => evaCard()))

    await pickJana(user)
    await user.click(length('90 min'))
    await user.click(screen.getByRole('checkbox', { name: /Ručník/ }))
    expect(await screen.findByText('Price · 9:00–10:30')).toBeInTheDocument()
    await quoted()
    await user.click(submit())

    expect(
      await screen.findByText('The profile was merged; the booking will be for Eva Svobodová.'),
    ).toBeInTheDocument()
    expect(seen.creates[0]).toMatchObject({ customerProfileId: janaHit.id, minutes: 90 })
    expect(screen.getByText('Eva Svobodová')).toBeInTheDocument()
    expect(screen.queryByText('Jana Nováková')).not.toBeInTheDocument()
    expect(screen.getByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(length('90 min')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: /Ručník/ })).toBeChecked()
  })

  it('asks for a customer or a walk-in and checks the walk-in fields before creating anything', async () => {
    const { user, seen } = renderDialog()
    await screen.findByText('Squash · Kurt 2')
    await screen.findByText('Price · 9:00–10:00')

    await quoted()
    await user.click(submit())
    expect(await screen.findByText('Choose a customer or enter a walk-in.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Walk-in without an account' }))
    await quoted()
    await user.click(submit())
    expect(await screen.findAllByText('This field is required.')).toHaveLength(3)
    expect(seen.creates).toEqual([])
  })

  it('says when the time was just taken, marks the slot and holds the create until another time is chosen', async () => {
    const { user, seen } = renderDialog(fromSlot, { code: 'SLOT_TAKEN' })

    await pickJana(user)
    await screen.findByText(exactly(czk(30000)))
    await quoted()
    await user.click(submit())

    expect(
      await screen.findByText('Kurt 2 at 9:00 has been taken in the meantime. Choose another time.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/already taken/)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
    expect(seen.creates).toHaveLength(1)
  })

  it('reads a time without a price as "No price" with the reason, and creates nothing (G-R16)', async () => {
    const { user, seen } = renderDialog()
    server.use(
      http.post('http://localhost/api/pricing/desk-quotes', () =>
        HttpResponse.json<UnpricedQuoteDto>({ priced: false, reason: 'no_price_list', date: TOMORROW, minute: NINE }),
      ),
    )

    await pickJana(user)

    expect(await screen.findByText('No price')).toBeInTheDocument()
    expect(screen.getByText(UNPRICED_REASON)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
    expect(seen.creates).toEqual([])
  })

  it('asks again for a time without a price when it is picked again, so a new price list shows at once', async () => {
    const { user, queryClient } = renderDialog()
    // The test client has no staleTime; the app's default is what held "No price" for 30 s.
    queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } })
    let published = false
    server.use(
      // Once a list is published it falls through to the priced answer of the dialog's handlers.
      http.post('http://localhost/api/pricing/desk-quotes', () =>
        published
          ? undefined
          : HttpResponse.json<UnpricedQuoteDto>({
              priced: false,
              reason: 'no_price_list',
              date: TOMORROW,
              minute: NINE,
            }),
      ),
    )
    expect(await screen.findByText('No price')).toBeInTheDocument()

    published = true
    await user.click(length('90 min'))
    expect(await screen.findByText(exactly(czk(55500)), undefined, GLIDE)).toBeInTheDocument()
    await user.click(length('60 min'))

    expect(await screen.findByText(exactly(czk(37000)), undefined, GLIDE)).toBeInTheDocument()
    expect(screen.queryByText('No price')).not.toBeInTheDocument()
  })

  it('from the header asks for the start and the court, with taken and closed courts disabled', async () => {
    const { user } = renderDialog({ activityId: SQUASH, date: TOMORROW })

    await user.click(await screen.findByRole('button', { name: 'Start: Choose' }))
    await user.click(screen.getByRole('option', { name: '9:00' }))
    expect(screen.getByText('One or more courts at the same time.')).toBeInTheDocument()
    expect(submit()).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Courts: Choose' }))

    expect(screen.getByRole('option', { name: /Kurt 1/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('option', { name: /Kurt 3/ })).toHaveTextContent('closed')
    await user.click(screen.getByRole('option', { name: 'Kurt 2' }))
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Courts: Kurt 2' })).toBeInTheDocument()
    expect(length('60 min')).toHaveAttribute('aria-checked', 'true')
  })

  const addCourt = async (user: ReturnType<typeof userEvent.setup>, name: string, shown: string) => {
    await user.click(screen.getByRole('button', { name: `Courts: ${shown}` }))
    await user.click(screen.getByRole('option', { name }))
    await user.keyboard('{Escape}')
  }
  const changeSlot = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Change' }))
  }

  it('books two courts as one request, with the add-ons on each court and a price line per court', async () => {
    const { user, seen, onCreated } = renderDialog({ ...fromSlot, startsAt: startsAt(NOON) })

    await changeSlot(user)
    await addCourt(user, 'Kurt 1', 'Kurt 2')
    await user.click(screen.getByRole('button', { name: 'Done' }))

    expect(screen.getByText('Squash · Kurt 1 and Kurt 2')).toBeInTheDocument()
    await pickJana(user)
    expect(screen.getByRole('heading', { name: 'Add-ons · for each court' })).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /Ručník/ }))
    expect(await screen.findByText('Price · 12:00–13:00 · 2 courts')).toBeInTheDocument()
    expect(screen.getByText('Kurt 1 · 60 min')).toBeInTheDocument()
    expect(screen.getByText('Kurt 2 · 60 min')).toBeInTheDocument()
    expect(await screen.findAllByText(exactly(czk(33000)))).toHaveLength(2)
    expect(await screen.findByText(exactly(czk(66000)))).toBeInTheDocument()

    const create = screen.getByRole('button', { name: 'Create 2 bookings' })
    await waitFor(() => {
      expect(create).toBeEnabled()
    })
    await user.click(create)

    expect(await screen.findByText(/^Bookings created: Kurt 1, Kurt 2 · /)).toBeInTheDocument()
    const courts = [KURT(1), KURT(2)].map((resourceId) => ({
      resourceId,
      addOns: [{ addOnId: expect.any(String) as string, quantity: 1 }],
    }))
    expect(seen.quotes.at(-1)).toEqual({
      activityId: SQUASH,
      courts,
      startsAt: startsAt(NOON),
      minutes: 60,
      customerProfileId: janaHit.id,
    })
    expect(seen.creates).toEqual([
      {
        activityId: SQUASH,
        courts,
        startsAt: startsAt(NOON),
        minutes: 60,
        payment: 'at_desk',
        expectedFingerprint: 'a'.repeat(64),
        customerProfileId: janaHit.id,
      },
    ])
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ siblings: [expect.objectContaining({ resourceName: 'Kurt 2' })] }),
      'at_desk',
    )
  })

  it('marks the one court the api names as taken and holds the create until it is removed', async () => {
    const { user, seen } = renderDialog(
      { ...fromSlot, startsAt: startsAt(NOON) },
      {
        code: 'SLOT_TAKEN',
        details: [KURT(2)],
      },
    )

    await changeSlot(user)
    await addCourt(user, 'Kurt 1', 'Kurt 2')
    await pickJana(user)
    const create = screen.getByRole('button', { name: 'Create 2 bookings' })
    await waitFor(() => {
      expect(create).toBeEnabled()
    })
    await user.click(create)

    expect(
      await screen.findByText('Kurt 2 at 12:00 has been taken in the meantime. Choose another time.'),
    ).toBeInTheDocument()
    expect(create).toBeDisabled()
    expect(
      screen.getByText('Kurt 2: cannot be booked at this time. Change the selection or the time.'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Courts: Kurt 1, Kurt 2' }))
    expect(screen.getByRole('option', { name: /Kurt 2/ })).toHaveTextContent('taken')
    expect(screen.getByRole('option', { name: 'Kurt 1' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('option', { name: /Kurt 2/ }))
    expect(screen.getByRole('option', { name: /Kurt 2/ })).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Escape}')

    await quoted()
    expect(screen.queryByText(/cannot be booked at this time/)).not.toBeInTheDocument()
    expect(seen.quotes.at(-1)?.courts).toEqual([{ resourceId: KURT(1), addOns: [] }])
  })

  it('disables a length that does not fit one of the picked courts', async () => {
    const { user } = renderDialog({ ...fromSlot, startsAt: startsAt(EIGHT) })

    await screen.findByText('Squash · Kurt 2')
    expect(length('120 min')).not.toHaveAttribute('aria-disabled')
    await user.click(length('90 min'))
    await pickJana(user)
    await quoted()

    await changeSlot(user)
    await addCourt(user, 'Kurt 1', 'Kurt 2')

    expect(length('60 min')).not.toHaveAttribute('aria-disabled')
    expect(length('90 min')).toHaveAttribute('aria-disabled', 'true')
    expect(length('120 min')).toHaveAttribute('title', 'Does not fit: another booking starts at 9:00')
    expect(screen.getByRole('button', { name: 'Create 2 bookings' })).toBeDisabled()

    await user.click(length('60 min'))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create 2 bookings' })).toBeEnabled()
    })
  })
})
