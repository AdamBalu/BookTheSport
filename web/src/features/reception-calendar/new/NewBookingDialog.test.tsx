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
import type { CreateDeskBookingDto, DeskQuoteRequestDto, ErrorCode } from 'src/api/model'

const czk = (minor: number) => formatMoney(minor, 'CZK', 'en')
const NINE = 540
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
  renderWithProviders(<NewBookingDialog target={target} onClose={onClose} onCreated={onCreated} />)
  return { user, seen, queries, onClose, onCreated }
}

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
        resourceId: KURT(2),
        startsAt: startsAt(NINE),
        minutes: 60,
        addOns: [],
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

  it('from the header asks for the start and the court, with taken and closed courts disabled', async () => {
    const { user } = renderDialog({ activityId: SQUASH, date: TOMORROW })

    await user.click(await screen.findByRole('button', { name: 'Start: Choose' }))
    await user.click(screen.getByRole('option', { name: '9:00' }))
    await user.click(screen.getByRole('button', { name: 'Court: Choose' }))

    expect(screen.getByRole('option', { name: /Kurt 1/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('option', { name: /Kurt 3/ })).toHaveTextContent('closed')
    await user.click(screen.getByRole('option', { name: 'Kurt 2' }))
    expect(screen.getByRole('button', { name: 'Court: Kurt 2' })).toBeInTheDocument()
    expect(length('60 min')).toHaveAttribute('aria-checked', 'true')
  })
})
