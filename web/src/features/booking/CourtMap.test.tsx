import { Route, Routes, useLocation } from 'react-router'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { badminton, BADMINTON_ID, bookingHandlers, KURT, slotsOf, squash, SQUASH_ID } from 'src/test/mocks/booking.mock'
import { customerMe, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { pickerPath } from 'src/utils/bookingPaths'

import { applyChange, readParams } from './booking.params'
import { BookingView } from './BookingView'
import { courtGroups, courtRule, courtsUnder, picksRule } from './courtHighlight'
import { columnsFrom } from './dayColumns.model'

import type { BookingResourceRefDto } from 'src/api/model'

const Search = () => <output aria-label="search">{useLocation().search}</output>
const FILL = 'F'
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
      ...slotsOf(date, minutes, [
        { resourceIds: [KURT(1), KURT(2)], startsAt: `${date}T18:00:00.000+01:00` }, // 18:00
        { resourceIds: [KURT(3)], startsAt: `${date}T18:30:00.000+01:00` }, // 18:30: free, but not Kurt 1 or 2
        { state: 'taken', startsAt: null }, // 19:00: nothing free
      ]),
      resources,
    }),
  })

const TIMES = 'Times'
const CALENDAR = 'Calendar'
const THREE = [court(1), court(2), court(3)]

const renderPicker = ({
  activityId = SQUASH_ID,
  mode = 'time_slots',
  extra = '',
}: { activityId?: string; mode?: 'calendar' | 'time_slots'; extra?: string } = {}) =>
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
    { route: `${pickerPath(activityId, undefined, { mode })}${extra}`, signedIn: true },
  )

const search = () => screen.getByRole('status', { name: 'search', hidden: true }).textContent
const tileOf = (n: number) => screen.findByRole('button', { name: new RegExp(`^Kurt ${String(n)}Clay`) })
const firstRow = async (time: string) => {
  const rows = await screen.findAllByRole('group', { name: time })
  const [row] = rows
  if (!row) throw new Error(`No row at ${time}`)
  return row
}
const litRule = () =>
  [...document.querySelectorAll('style')].map(({ textContent }) => textContent).find((css) => css.startsWith('[data-'))

describe('The court map in time slots (screen-booking-timeslots T21-T25)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(meHandler(() => customerMe))
    mockViewport('desktop')
  })

  it('shows today’s count buttons with nothing picked, and no map button or dialog', async () => {
    server.use(...handlers(THREE))
    renderPicker()

    expect(await tileOf(1)).toHaveAttribute('aria-pressed', 'false')
    expect(await firstRow('18:00')).toHaveTextContent('2 free courts')
    expect(screen.queryByRole('button', { name: 'Court map' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear selection' })).not.toBeInTheDocument()
  })

  it('narrows each row by the picks: chips directly, "taken" when none of them is free, "Full" when nothing is', async () => {
    server.use(...handlers(THREE))
    renderPicker()

    await userEvent.click(await tileOf(1))
    await userEvent.click(await tileOf(2))

    await waitFor(() => {
      expect(search()).toContain(`pick=${KURT(1)}%2C${KURT(2)}`)
    })
    const at1800 = await firstRow('18:00')
    expect(
      within(at1800)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Kurt 1', 'Kurt 2'])
    expect(within(at1800).queryByRole('button', { expanded: false })).not.toBeInTheDocument()
    const at1830 = await firstRow('18:30')
    expect(at1830).toHaveTextContent('Selected courts are taken')
    expect(within(at1830).queryByRole('button')).not.toBeInTheDocument()
    expect(await firstRow('19:00')).toHaveTextContent('Full')
    expect(await tileOf(1)).toHaveAttribute('aria-pressed', 'true')
  })

  it('says "court" for one pick and toggles off again to the count', async () => {
    server.use(...handlers(THREE))
    renderPicker()

    await userEvent.click(await tileOf(1))
    expect(await screen.findAllByText('Selected court is taken')).not.toHaveLength(0)

    await userEvent.click(await tileOf(1))
    await waitFor(() => {
      expect(search()).not.toContain('pick=')
    })
    expect(await firstRow('18:00')).toHaveTextContent('2 free courts')
  })

  it('keeps a court chosen for the booking in its row although it is not picked', async () => {
    server.use(...handlers(THREE))
    const day = new Date().toISOString().slice(0, 10)
    renderPicker({ extra: `&date=${day}&blocks=${KURT(2)}~1080~60&minutes=60&pick=${KURT(3)}` })

    const row = await firstRow('18:00')
    const chip = await within(row).findByRole('button', { name: /^Kurt 2, 18:00/ })
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(within(row).getAllByRole('button')).toHaveLength(1)
    expect(await firstRow('18:30')).toHaveTextContent('Kurt 3')
  })

  it('clears with one control that is only there while something is picked', async () => {
    server.use(...handlers(THREE))
    renderPicker({ extra: `&pick=${KURT(1)},${KURT(3)}` })
    expect(await tileOf(1)).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }))

    await waitFor(() => {
      expect(search()).not.toContain('pick=')
    })
    expect(await tileOf(1)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: 'Clear selection' })).not.toBeInTheDocument()
  })

  it('keeps the picks in the link through a change of length and clears them with another sport', async () => {
    server.use(...handlers(THREE))
    renderPicker({ extra: `&pick=${KURT(1)}` })
    expect(await tileOf(1)).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('radio', { name: '90 min' }))
    await waitFor(() => {
      expect(search()).toContain('minutes=90')
    })
    expect(search()).toContain(`pick=${KURT(1)}`)

    await userEvent.click(screen.getByRole('button', { name: /Squash/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Badminton' }))
    await waitFor(() => {
      expect(search()).not.toContain('pick=')
    })
  })

  it('ignores a pick the surface filter hides, without losing it from the link', async () => {
    server.use(
      ...bookingHandlers({
        activities: [{ ...squash, surfaces: ['clay', 'hard'] }, badminton],
        slots: (date, minutes) => ({
          ...slotsOf(date, minutes, [{ resourceIds: [KURT(1), KURT(3)] }]),
          resources: [court(1), court(3)],
        }),
      }),
    )
    renderPicker({ extra: `&surface=clay&pick=${KURT(2)}` })

    expect(await tileOf(1)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kurt 2/ })).not.toBeInTheDocument()
    expect((await firstRow('18:00')).textContent).toContain('2 free courts')
    expect(search()).toContain(`pick=${KURT(2)}`)
  })

  it('previews with the pointer only while nothing is picked, and marks a chip from its row either way', async () => {
    server.use(...handlers(THREE))
    renderPicker()
    const tile = await tileOf(1)

    fireEvent.pointerOver(tile)
    await waitFor(() => {
      expect(litRule()).toContain(`[data-resource-id="${KURT(1)}"]`)
    })

    await userEvent.click(tile)
    await waitFor(() => {
      expect(search()).toContain('pick=')
    })
    fireEvent.pointerOver(tile)
    expect(litRule()).toBeUndefined()

    fireEvent.pointerOver(await firstRow('18:00'))
    expect(litRule()).toContain(`[data-court-tile="${KURT(1)}"]`)
  })

  it('eases in only what a pick adds to a row, and leaves what stays in place alone', async () => {
    server.use(...handlers(THREE))
    renderPicker()
    await firstRow('18:00')
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 100, 40))
    const animate = vi.spyOn(HTMLElement.prototype, 'animate')

    await userEvent.click(await tileOf(1))
    await waitFor(() => {
      expect(animate).toHaveBeenCalled()
    })
    const animated = () => animate.mock.contexts as HTMLElement[]
    expect(animated().map((element) => element.getAttribute('data-resource-id'))).not.toContain(KURT(2))
    expect(animated().map((element) => element.getAttribute('data-resource-id'))).toContain(KURT(1))

    animate.mockClear()
    await userEvent.click(await tileOf(2))
    await waitFor(() => {
      expect(animate).toHaveBeenCalled()
    })
    expect(animated().every((element) => element.getAttribute('data-resource-id') === KURT(2))).toBe(true)
  })

  it('holds a court through the gap to the next tile and lets go a moment after the pointer left', async () => {
    server.use(...handlers(THREE))
    renderPicker()
    const tile = await tileOf(1)
    fireEvent.pointerOver(tile)
    await waitFor(() => {
      expect(litRule()).toContain(`[data-court-tile="${KURT(1)}"]`)
    })

    fireEvent.pointerOver(document.body)
    expect(litRule()).toContain(`[data-court-tile="${KURT(1)}"]`)

    fireEvent.pointerOver(await tileOf(2))
    expect(litRule()).toContain(`[data-court-tile="${KURT(2)}"]`)

    fireEvent.pointerOver(document.body)
    await waitFor(() => {
      expect(litRule()).toBeUndefined()
    })
  })

  it('hides an empty group, drops the heading with one group and shows names alone without surfaces', async () => {
    server.use(...handlers([court(1, { surface: null }), court(2, { surface: null })]))
    renderPicker({ activityId: BADMINTON_ID })

    const tile = await screen.findByRole('button', { name: 'Kurt 1' })
    expect(tile).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText('Not stated')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Indoors' })).not.toBeInTheDocument()
  })

  it('groups the courts with their surfaces in words, "not stated" among others', async () => {
    server.use(...handlers([court(1), court(2, { surface: 'hard' }), court(3, { indoor: false, surface: null })]))
    renderPicker()

    expect(await screen.findByRole('heading', { name: 'Indoors' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Outdoors' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kurt 2.*Hard/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kurt 3.*Not stated/ })).toBeInTheDocument()
  })

  it('shows no map for one court', async () => {
    server.use(...bookingHandlers({ activities: [{ ...badminton, resourceCount: 1, surfaces: ['wood'] }] }))
    renderPicker({ activityId: BADMINTON_ID })

    expect(await screen.findByRole('heading', { name: 'Badminton' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Court map' })).not.toBeInTheDocument()
    expect(document.querySelector('[data-court-tile]')).toBeNull()
  })

  describe('on a phone, past the map', () => {
    const stubScroll = () => {
      const seen: IntersectionObserverCallback[] = []
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(callback: IntersectionObserverCallback) {
            seen.push(callback)
          }
          observe = () => undefined
          disconnect = () => undefined
        },
      )
      return (top: number) => {
        for (const callback of seen)
          callback(
            [{ boundingClientRect: { top } } as IntersectionObserverEntry],
            {} as unknown as IntersectionObserver,
          )
      }
    }

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('offers the same toggles in a strip only once the rows have reached the top', async () => {
      vi.restoreAllMocks()
      const scroll = stubScroll()
      mockViewport('phone')
      server.use(...handlers(THREE))
      renderPicker()
      await tileOf(1)

      expect(screen.queryByRole('group', { name: 'Court map' })).not.toBeInTheDocument()

      scroll(-10)
      const strip = await screen.findByRole('group', { name: 'Court map' })
      await userEvent.click(within(strip).getByRole('button', { name: 'Kurt 2' }))
      await waitFor(() => {
        expect(search()).toContain(`pick=${KURT(2)}`)
      })
      expect(await within(strip).findByRole('button', { name: 'Kurt 2' })).toHaveAttribute('aria-pressed', 'true')
      expect(await tileOf(2)).toHaveAttribute('aria-pressed', 'true')

      await userEvent.click(within(strip).getByRole('button', { name: 'Clear selection' }))
      await waitFor(() => {
        expect(search()).not.toContain('pick=')
      })

      scroll(10)
      await waitFor(() => {
        expect(screen.queryByRole('group', { name: 'Court map' })).not.toBeInTheDocument()
      })
    })
  })
})

// Under the window's width and over a phone's: every other query answers as a desktop.
const mockTablet = () => {
  const base = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    Object.assign(base(query), {
      matches:
        !query.includes('prefers-reduced-motion') && !query.includes(`${String(mockupTokens.courtMap.windowFrom)}px`),
    }),
  )
}

describe('The floating window (screen-booking-timeslots T21, T26, T28)', () => {
  const MAP_KEY = 'bts-court-map-open-time_slots'
  const fab = (name: string | RegExp = /^Court map/) => screen.findByRole('button', { name })
  const minimise = () => screen.findByRole('button', { name: 'Minimise the court map' })

  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      meHandler(() => customerMe),
      ...handlers(THREE),
    )
    mockViewport('desktop')
  })

  it('stands open in time slots and takes no focus on load, and minimised it keeps the picks and counts them', async () => {
    renderPicker({ extra: `&pick=${KURT(2)}` })

    expect(await tileOf(2)).toHaveAttribute('aria-pressed', 'true')
    expect(document.activeElement).toBe(document.body)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(await minimise())

    expect(await fab('Court map · 1')).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Court map' })).not.toBeInTheDocument()
    expect(search()).toContain(`pick=${KURT(2)}`)

    await userEvent.click(await fab('Court map · 1'))
    expect(await minimise()).toHaveFocus()
    expect(await tileOf(2)).toHaveAttribute('aria-pressed', 'true')
  })

  it('minimises on Escape only while focus is inside it', async () => {
    renderPicker()
    await tileOf(1)

    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('region', { name: 'Court map' })).toBeInTheDocument()

    await userEvent.click(await tileOf(1))
    await userEvent.keyboard('{Escape}')

    expect(await fab('Court map · 1')).toHaveFocus()
  })

  it('remembers open or minimised per device and per mode', async () => {
    const first = renderPicker()
    await userEvent.click(await minimise())
    expect(window.localStorage.getItem(MAP_KEY)).toBe('minimised')
    first.unmount()

    const second = renderPicker()
    expect(await fab()).toBeInTheDocument()
    second.unmount()

    renderPicker({ mode: 'calendar' })
    await userEvent.click(await fab())
    expect(await minimise()).toBeInTheDocument()
    expect(window.localStorage.getItem('bts-court-map-open-calendar')).toBe('open')
    expect(window.localStorage.getItem(MAP_KEY)).toBe('minimised')
  })

  it('renders from its default when the storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    renderPicker()

    await userEvent.click(await minimise())

    expect(await fab()).toBeInTheDocument()
  })

  it('stays minimised in the calendar, where it opens to the same tiles and clears inside', async () => {
    renderPicker({ mode: 'calendar', extra: `&pick=${KURT(2)}` })

    await userEvent.click(await fab('Court map · 1'))
    expect(await tileOf(2)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(litRule()).toContain(`[data-resource-id="${KURT(2)}"]`)

    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }))

    await waitFor(() => {
      expect(search()).not.toContain('pick=')
    })
    expect(litRule()).toBeUndefined()
  })
})

describe('The court map in the calendar (T12, T26, T27)', () => {
  const openMap = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Court map/ }))
    return screen.findByRole('dialog', { name: 'Court map' })
  }
  const pickKurt2 = async (map: HTMLElement) => {
    await userEvent.click(await within(map).findByRole('button', { name: /^Kurt 2/ }))
    await waitFor(() => {
      expect(search()).toContain(`pick=${KURT(2)}`)
    })
  }
  const kept = () => `[data-resource-id="${KURT(2)}"]`

  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      meHandler(() => customerMe),
      ...handlers(THREE),
    )
    mockTablet()
  })

  it('picks several courts, and the button counts them', async () => {
    renderPicker({ mode: 'calendar' })
    const map = await openMap()

    await pickKurt2(map)
    await userEvent.click(await within(map).findByRole('button', { name: /^Kurt 3/ }))

    expect(await screen.findByRole('button', { name: 'Court map · 2' })).toBeInTheDocument()
    expect(litRule()).toContain(kept())
    expect(litRule()).toContain(`[data-resource-id="${KURT(3)}"]`)
    expect(screen.queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument()
  })

  it.each([
    [
      'the X',
      async (map: HTMLElement) => {
        await userEvent.click(within(map).getByRole('button', { name: 'Close' }))
      },
    ],
    [
      'Escape',
      async () => {
        await userEvent.keyboard('{Escape}')
      },
    ],
    [
      'the button',
      async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Court map · 1' }))
      },
    ],
  ])('keeps the pick and its mark when %s closes the map', async (_, close) => {
    renderPicker({ mode: 'calendar' })
    const map = await openMap()
    await pickKurt2(map)
    await screen.findByRole('button', { name: 'Court map · 1' })

    await close(map)

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    expect(litRule()).toContain(kept())
    expect(search()).toContain(`pick=${KURT(2)}`)
  })

  it('on a phone the sheet stays open on a tap and closing it keeps the mark, also past the next tap anywhere', async () => {
    vi.restoreAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    mockViewport('phone')
    renderPicker({ mode: 'calendar' })
    const map = await openMap()

    await pickKurt2(map)
    await userEvent.click(await within(map).findByRole('button', { name: /^Kurt 3/ }))
    expect(screen.getByRole('dialog', { name: 'Court map' })).toBeInTheDocument()

    await userEvent.click(within(map).getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    await userEvent.click(document.body)

    expect(litRule()).toContain(kept())
    expect(await screen.findByRole('button', { name: 'Court map · 2' })).toBeInTheDocument()
  })

  it('on a phone scrolls to the last court picked only after the sheet has given focus back', async () => {
    vi.restoreAllMocks()
    const focusAtScroll: (Element | null)[] = []
    Element.prototype.scrollIntoView = vi.fn(() => {
      focusAtScroll.push(document.activeElement)
    })
    mockViewport('phone')
    renderPicker({ mode: 'calendar' })
    const map = await openMap()
    await pickKurt2(map)
    await userEvent.click(within(map).getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Court map' })).not.toBeInTheDocument()
    })
    expect(focusAtScroll).toHaveLength(1)
    expect(focusAtScroll[0]?.textContent).toContain('Court map')
  })

  it('clears from beside the button without opening the map, and by toggling a tile off', async () => {
    renderPicker({ mode: 'calendar', extra: `&pick=${KURT(2)}` })
    await screen.findByRole('button', { name: 'Court map · 1' })

    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }))

    await waitFor(() => {
      expect(litRule()).toBeUndefined()
    })
    expect(await screen.findByRole('button', { name: 'Court map' })).toBeInTheDocument()
    expect(search()).not.toContain('pick=')

    const map = await openMap()
    await pickKurt2(map)
    await userEvent.click(await within(map).findByRole('button', { name: /^Kurt 2/ }))
    await waitFor(() => {
      expect(search()).not.toContain('pick=')
    })
    expect(litRule()).toBeUndefined()
  })

  it('carries the picks across the switch to time slots and back', async () => {
    renderPicker({ mode: 'calendar', extra: `&pick=${KURT(2)}` })
    await screen.findByRole('button', { name: 'Court map · 1' })

    await userEvent.click(screen.getByRole('radio', { name: TIMES }))

    expect(await screen.findByRole('button', { name: /^Kurt 2Clay/ })).toHaveAttribute('aria-pressed', 'true')
    expect(search()).toContain(`pick=${KURT(2)}`)

    await userEvent.click(screen.getByRole('radio', { name: CALENDAR }))

    expect(await screen.findByRole('button', { name: 'Court map · 1' })).toBeInTheDocument()
  })

  it('previews with the pointer from a tile and from a chip while it is open, over the picks', async () => {
    renderPicker({ mode: 'calendar', extra: `&pick=${KURT(2)}` })
    const map = await openMap()
    const tile = await within(map).findByRole('button', { name: /^Kurt 1/ })

    fireEvent.pointerOver(tile)
    await waitFor(() => {
      expect(litRule()).toContain(`[data-resource-id="${KURT(1)}"]`)
    })
    expect(litRule()).toContain(kept())
  })
})

describe('The highlight rule', () => {
  it('quietens the rows without the court and draws nothing on those with it', () => {
    const rule = courtRule(KURT(2), FILL)

    expect(rule).not.toContain('aria-expanded')
    expect(rule).not.toContain(`[data-resource-ids~="${KURT(2)}"]{`)
    expect(rule).toContain(`[data-resource-ids]:not([data-resource-ids~="${KURT(2)}"]){opacity:`)
  })

  it('marks the picked courts and quietens nothing', () => {
    expect(picksRule([], FILL)).toBe('')
    const rule = picksRule([KURT(1), KURT(2)], FILL)
    expect(rule).toContain(`[data-resource-id="${KURT(1)}"],[data-resource-id="${KURT(2)}"]{--court-lit-fill:F`)
    expect(rule).not.toContain('opacity')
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

describe('The picks in the link', () => {
  it('reads them, drops what is no id, and writes them without touching the rest', () => {
    const from = new URLSearchParams(`pick=${KURT(1)},nonsense,${KURT(1)},${KURT(2)}&date=2026-11-08`)

    expect(readParams(from).picks).toEqual([KURT(1), KURT(2)])

    const none = applyChange(from, { picks: [] })
    expect(none.has('pick')).toBe(false)
    expect(none.get('date')).toBe('2026-11-08')
    expect(applyChange(none, { picks: [KURT(3)] }).get('pick')).toBe(KURT(3))
    expect(readParams(new URLSearchParams('date=2026-11-08')).picks).toEqual([])
  })

  it('leaves an old link’s `courts` to be dropped, never reading it as picks', () => {
    const old = new URLSearchParams(`courts=${KURT(1)}`)

    expect(readParams(old).picks).toEqual([])
    expect(applyChange(old, {}).has('courts')).toBe(false)
  })
})

describe('The column rule', () => {
  it('gives the columns the whole width: four at 1440 px, five from 1712 px', () => {
    expect(columnsFrom(3)).toBeLessThanOrEqual(1280)
    expect(columnsFrom(4)).toBeGreaterThan(1280)
    expect(columnsFrom(4)).toBeLessThanOrEqual(1440)
    expect(columnsFrom(5)).toBe(1712)
  })
})
