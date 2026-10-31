import { Route, Routes, useLocation } from 'react-router'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE } from 'src/app/routes'
import { badminton, BADMINTON_ID, bookingHandlers, KURT, slotsOf, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { customerMe, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { pickerPath } from 'src/utils/bookingPaths'

import { BookingView } from './BookingView'
import { courtGroups, courtRule, courtsUnder } from './courtHighlight'

import type { BookingResourceRefDto } from 'src/api/model'

const Search = () => <output aria-label="search">{useLocation().search}</output>
const COLORS = { ring: 'R', fill: 'F' }
const court = (n: number, overrides: Partial<BookingResourceRefDto> = {}): BookingResourceRefDto => ({
  id: KURT(n),
  name: `Kurt ${String(n)}`,
  surface: 'clay',
  indoor: true,
  ...overrides,
})

const handlers = (resources: BookingResourceRefDto[]) =>
  bookingHandlers({
    slots: (date, minutes) => ({
      ...slotsOf(date, minutes, [{ resourceIds: [KURT(1), KURT(2)], startsAt: `${date}T18:00:00.000+01:00` }]),
      resources,
    }),
  })

const renderPicker = (activityId = SQUASH_ID, mode: 'calendar' | 'time_slots' = 'time_slots') =>
  renderWithProviders(
    <Routes>
      <Route
        path={BOOK_ACTIVITY_ROUTE}
        element={
          <>
            <BookingView />
            <Search />
          </>
        }
      />
    </Routes>,
    { route: pickerPath(activityId, undefined, { mode }), signedIn: true },
  )

const openMap = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Court map' }))
  return screen.findByRole('dialog', { name: 'Court map' })
}
const litRule = () =>
  [...document.querySelectorAll('style')].map(({ textContent }) => textContent).find((css) => css.startsWith('[data-'))

describe('The court map (screen-booking-timeslots T11-T15)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(meHandler(() => customerMe))
    mockViewport('desktop')
  })

  it('on a phone a tap closes the sheet, keeps the court lit, and the next tap clears it', async () => {
    vi.restoreAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    mockViewport('phone')
    server.use(...handlers([court(1), court(2)]))
    renderPicker()
    const map = await openMap()

    await userEvent.click(await within(map).findByRole('button', { name: /Kurt 2/ }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    expect(litRule()).toContain(`[data-resource-id="${KURT(2)}"]`)

    await userEvent.click(document.body)

    expect(litRule()).toBeUndefined()
  })

  it('on a phone scrolls to the court only after the sheet has given focus back', async () => {
    vi.restoreAllMocks()
    const focusAtScroll: (Element | null)[] = []
    Element.prototype.scrollIntoView = vi.fn(() => {
      focusAtScroll.push(document.activeElement)
    })
    mockViewport('phone')
    server.use(...handlers([court(1), court(2)]))
    renderPicker()
    const button = await screen.findByRole('button', { name: 'Court map' })
    const map = await openMap()
    await userEvent.click(await within(map).findByRole('button', { name: /Kurt 2/ }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    expect(focusAtScroll[0]).toBe(button)
  })

  it('groups the courts with their surfaces in words and changes nothing in the booking', async () => {
    server.use(...handlers([court(1), court(2, { surface: 'hard' }), court(3, { indoor: false, surface: null })]))
    renderPicker()
    const map = await openMap()
    const search = screen.getByRole('status', { name: 'search' }).textContent

    expect(await within(map).findByRole('heading', { name: 'Indoors' })).toBeInTheDocument()
    expect(within(map).getByRole('heading', { name: 'Outdoors' })).toBeInTheDocument()
    expect(within(map).getByRole('button', { name: /Kurt 1.*Clay/ })).toBeInTheDocument()
    expect(within(map).getByRole('button', { name: /Kurt 2.*Hard/ })).toBeInTheDocument()
    expect(within(map).getByRole('button', { name: /Kurt 3.*Not stated/ })).toBeInTheDocument()

    await userEvent.click(within(map).getByRole('button', { name: /Kurt 1/ }))

    expect(within(map).getByRole('button', { name: /Kurt 1/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('status', { name: 'search' }).textContent).toBe(search)
    expect(screen.queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument()
  })

  it('shows no heading when the courts are all in one group', async () => {
    server.use(...handlers([court(1), court(2)]))
    renderPicker()
    const map = await openMap()

    expect(await within(map).findByRole('button', { name: /Kurt 1/ })).toBeInTheDocument()
    expect(within(map).queryByRole('heading', { name: 'Indoors' })).not.toBeInTheDocument()
  })

  it('leaves the page usable: the pointer lights a tile from a chip and the chips from a tile', async () => {
    server.use(...handlers([court(1), court(2)]))
    renderPicker()
    const map = await openMap()
    const tile = await within(map).findByRole('button', { name: /Kurt 1/ })
    const [count] = await screen.findAllByRole('button', { name: /^2 free courts, 18:00/ })
    if (!count) throw new Error('No count button')
    await userEvent.click(count)
    const chip = (await screen.findAllByRole('button', { name: /^Kurt 2, 18:00/ }))[0]
    if (!chip) throw new Error('No chip')

    fireEvent.pointerOver(tile)
    await waitFor(() => {
      expect(litRule()).toContain(`[data-resource-id="${KURT(1)}"]`)
    })

    fireEvent.pointerOver(chip)
    expect(litRule()).toContain(`[data-court-tile="${KURT(2)}"]`)
    expect(litRule()).not.toContain(`[data-resource-id="${KURT(2)}"]`)
  })

  it('closes on Escape and clears the highlight', async () => {
    server.use(...handlers([court(1)]))
    renderPicker()
    const map = await openMap()
    fireEvent.pointerOver(await within(map).findByRole('button', { name: /Kurt 1/ }))

    await userEvent.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    expect(litRule()).toBeUndefined()
  })

  it('offers several courts that state no surface, with just their names, and marks a court from its tile', async () => {
    server.use(...handlers([court(1, { surface: null }), court(2, { surface: null })]))
    renderPicker(BADMINTON_ID)
    const map = await openMap()

    const tile = await within(map).findByRole('button', { name: 'Kurt 1' })
    expect(within(map).queryByText('Not stated')).not.toBeInTheDocument()
    fireEvent.pointerOver(tile)

    expect(litRule()).toContain(`[data-resource-id="${KURT(1)}"]`)
  })

  it('is not offered for one court, even one that states its surface', async () => {
    server.use(...bookingHandlers({ activities: [{ ...badminton, resourceCount: 1, surfaces: ['wood'] }] }))
    renderPicker(BADMINTON_ID)

    expect(await screen.findByRole('heading', { name: 'Badminton' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Court map' })).not.toBeInTheDocument()
  })
})

describe('The highlight rule', () => {
  it('rings the count button of a closed row with the court free, and quietens the others', () => {
    const rule = courtRule(KURT(2), COLORS)

    expect(rule).toContain(`[data-resource-ids~="${KURT(2)}"] [aria-expanded]{--court-lit:R`)
    expect(rule).toContain(`[data-resource-ids]:not([data-resource-ids~="${KURT(2)}"]){opacity:`)
  })

  it('reads the courts under the pointer: a tile, a chip before its row, a row', () => {
    document.body.innerHTML = `<div data-court-tile="t"><i id="in-tile"></i></div>
      <div id="row" data-resource-ids="a b"><button id="chip" data-resource-id="a"></button></div>`
    const at = (id: string) => document.getElementById(id)

    expect(courtsUnder(at('in-tile'))).toEqual({ tile: 't', courts: [] })
    expect(courtsUnder(at('chip'))).toEqual({ tile: null, courts: ['a'] })
    expect(courtsUnder(at('row'))).toEqual({ tile: null, courts: ['a', 'b'] })
    expect(courtsUnder(document.body)).toEqual({ tile: null, courts: [] })
  })

  it('hides an empty group and keeps the display order', () => {
    expect(courtGroups([court(2), court(1)]).map(({ key, courts }) => [key, courts.map(({ id }) => id)])).toEqual([
      ['indoor', [KURT(2), KURT(1)]],
    ])
  })
})
