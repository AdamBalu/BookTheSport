import { getI18n } from 'react-i18next'
import { http, HttpResponse } from 'msw'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { motion } from 'src/app/motion'
import { severCentre } from 'src/test/fixtures/centre-context'
import {
  jihOpeningHours,
  publicOpeningHoursFailsHandler,
  publicOpeningHoursHandler,
  publicOpeningHoursPendingHandler,
  severOpeningHours,
} from 'src/test/mocks/publicOpeningHours.mock'
import { jihPublicSite, publicSiteHandler, severPublicSite } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { emotionCss } from 'src/test/viewport'

import { PublicHomeView } from './PublicHomeView'

import type { PublicOpeningHoursDto, PublicSiteDto } from 'src/api/model'

// Thursday 2026-10-29 in Prague (CET, UTC+1).
const NOON = '2026-10-29T11:00:00Z'
const LATE_EVENING = '2026-10-29T22:30:00Z'

const renderHome = (
  hours: PublicOpeningHoursDto,
  { site = jihPublicSite, ...options }: Parameters<typeof renderWithProviders>[1] & { site?: PublicSiteDto } = {},
) => {
  const authorization: (string | null)[] = []
  server.use(
    publicSiteHandler(site),
    publicOpeningHoursHandler(hours, (request) => {
      authorization.push(request.headers.get('Authorization'))
    }),
  )
  return { authorization, ...renderWithProviders(<PublicHomeView />, { signedIn: false, ...options }) }
}

// jsdom resolves no var() in a border shorthand: match the emitted rules that draw the divider hairline instead.
const hairlined = (element: Element) =>
  emotionCss()
    .split('}')
    .map((rule) => rule.split('{'))
    .some(([selector = '', declarations = '']) => {
      if (!declarations.includes('border-top:1px solid var(--mui-palette-divider)')) return false
      try {
        return element.matches(selector.trim())
      } catch {
        return false
      }
    })

const hoursCard = async (name = 'Opening hours') => within(await screen.findByRole('region', { name }))

describe('PublicOpeningHours', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOON))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows today's hours as open while the centre is open, as a guest without a token", async () => {
    const { authorization } = renderHome(jihOpeningHours)

    const card = await hoursCard()
    expect(card.getByText('Today 7:00–22:00')).toBeInTheDocument()
    const badge = card.getByText('Open')
    expect(badge).toHaveStyle({
      backgroundColor: 'var(--mui-palette-successSoft)',
      color: 'var(--mui-palette-success-main)',
    })
    expect(authorization).toEqual([null])
  })

  it("shows today's hours as closed once the centre has closed", async () => {
    vi.setSystemTime(new Date(LATE_EVENING))
    renderHome(jihOpeningHours)

    const card = await hoursCard()
    expect(card.getByText('Today 7:00–22:00')).toBeInTheDocument()
    expect(card.queryByText('Open')).not.toBeInTheDocument()
    expect(card.getByText('Closed', { selector: 'span' })).toHaveStyle({
      backgroundColor: 'var(--mui-palette-dangerTint)',
      color: 'var(--mui-palette-error-main)',
    })
  })

  it('says closed today when today has no hours', async () => {
    renderHome({ ...jihOpeningHours, today: { ...jihOpeningHours.today, ranges: [] } })

    const card = await hoursCard()
    expect(card.getByText('Closed today')).toBeInTheDocument()
    expect(card.getByText('Closed', { selector: 'span' })).toHaveStyle({
      backgroundColor: 'var(--mui-palette-dangerTint)',
    })
  })

  it('expands the whole week with today marked, then the exceptions', async () => {
    renderHome(jihOpeningHours)

    const card = await hoursCard()
    const toggle = card.getByRole('button', { name: 'Whole week' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(card.queryByRole('term')).not.toBeInTheDocument()

    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) }).click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const days = card.getAllByRole('term').map((term) => term.textContent)
    expect(days.slice(0, 7)).toEqual([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday Today',
      'Friday',
      'Saturday',
      'Sunday',
    ])
    expect(card.getByText('Today', { selector: 'span' })).toHaveStyle({
      backgroundColor: 'var(--mui-palette-accentTint)',
      color: 'var(--mui-palette-accentStrong)',
    })
    const times = card.getAllByRole('definition').map((value) => value.textContent)
    expect(times.slice(0, 7)).toEqual([...Array<string>(5).fill('7:00–22:00'), '8:00–22:00', '8:00–22:00'])
    expect(card.getByText('Exceptions')).toBeInTheDocument()
    expect(days.slice(7)).toEqual(['Tue 17/11 · Státní svátek', '24–26/12 · Vánoce'])
    expect(times.slice(7)).toEqual(['8:00–20:00', 'Closed'])
  })

  it('lets the week rise row by row on opening, fades it only under reduced motion, and closes it at once', async () => {
    renderHome(jihOpeningHours)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
    const card = await hoursCard()
    const toggle = card.getByRole('button', { name: 'Whole week' })

    await user.click(toggle)

    expect(toggle).toHaveAccessibleName('Hide')
    const row = (index: number) => card.getAllByRole('term')[index]?.parentElement ?? document.body
    const animation = (element: Element) => getComputedStyle(element).animation
    const delay = (step: number) => `${motion.ease} ${(step * motion.stagger).toString()}ms backwards`
    expect(animation(row(0))).toContain(`${motion.enter.toString()}ms ${delay(0)}`)
    expect(animation(row(1))).toContain(delay(1))
    expect(animation(card.getByText('Exceptions'))).toContain(delay(7))
    expect(animation(row(8))).toContain(delay(motion.staggerCap - 1))
    expect(hairlined(row(0))).toBe(false)
    expect([1, 2, 6, 8].map((index) => hairlined(row(index)))).toEqual([true, true, true, true])

    const css = emotionCss()
    const rowClass = Array.from(row(1).classList).find((name) => css.includes(`.${name}{`)) ?? ''
    const marker = `@media (prefers-reduced-motion: reduce){.${rowClass}{`
    expect(css).toContain(marker)
    const reduced = css.slice(css.indexOf(marker)).split('}}')[0] ?? ''
    const [fadeName = '', ...timing] = reduced.split(';animation:')[1]?.split(';')[0]?.split(' ') ?? []
    expect(timing.join(' ')).toBe(
      `${(motion.enter / 2).toString()}ms linear ${(motion.stagger / 2).toString()}ms backwards`,
    )
    const fade = css.slice(css.indexOf(`@keyframes ${fadeName}{`)).split('}}')[0] ?? ''
    expect(fade).toContain('opacity:0')
    expect(fade).not.toContain('transform')

    await user.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAccessibleName('Whole week')
    expect(card.queryByRole('term')).not.toBeInTheDocument()
  })

  it('draws the mockup copy in Czech: today, the week and the exceptions', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    renderHome(jihOpeningHours)

    const card = await hoursCard('Otevírací doba')
    expect(card.getByText('Dnes 7:00–22:00')).toBeInTheDocument()
    expect(card.getByText('Otevřeno')).toBeInTheDocument()
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
      .click(card.getByRole('button', { name: 'Celý týden' }))
    const days = card.getAllByRole('term').map((term) => term.textContent)
    expect(days).toEqual([
      'Pondělí',
      'Úterý',
      'Středa',
      'Čtvrtek Dnes',
      'Pátek',
      'Sobota',
      'Neděle',
      'Út 17. 11. · Státní svátek',
      '24.–26. 12. · Vánoce',
    ])
    expect(card.getByText('Výjimky')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Skrýt' })).toHaveAttribute('aria-expanded', 'true')
    expect(card.getByText('Zavřeno')).toBeInTheDocument()
  })

  it("shows another centre's own hours on its own clock, in English", async () => {
    vi.setSystemTime(new Date('2026-10-29T19:30:00Z'))
    renderHome(severOpeningHours, { site: severPublicSite, centre: severCentre })

    const card = await hoursCard()
    expect(card.getByText('Today 8:00–21:00')).toBeInTheDocument()
    expect(card.getByText('Open')).toBeInTheDocument()
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
      .click(card.getByRole('button', { name: 'Whole week' }))
    expect(card.getAllByText('8:00–21:00')).toHaveLength(7)
    expect(card.queryByText('Exceptions')).not.toBeInTheDocument()
  })

  it('comes first among the details, before the address card', async () => {
    renderHome(jihOpeningHours)

    const hours = await screen.findByRole('region', { name: 'Opening hours' })
    const place = screen.getByRole('region', { name: 'Address' })
    expect(hours.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('hides the card when the centre has no weekly hours', async () => {
    renderHome({ ...jihOpeningHours, week: [] })

    expect(await screen.findByText('Jižní 1234/5')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Opening hours' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  it('is open from the first minute of the range and closed from its last instant', async () => {
    const [range] = jihOpeningHours.today.ranges
    vi.setSystemTime(new Date(range?.startsAt ?? ''))
    const { unmount } = renderHome(jihOpeningHours)
    expect((await hoursCard()).getByText('Open')).toBeInTheDocument()
    unmount()

    vi.setSystemTime(new Date(range?.endsAt ?? ''))
    renderHome(jihOpeningHours)
    const card = await hoursCard()
    expect(card.getByText('Closed', { selector: 'span' })).toBeInTheDocument()
    expect(card.queryByText('Open')).not.toBeInTheDocument()
  })

  it("fetches the hours again once the centre's calendar passes midnight", async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-10-29T22:59:50Z'))
    const friday: PublicOpeningHoursDto = {
      ...jihOpeningHours,
      today: {
        date: '2026-10-30',
        ranges: [{ startsAt: '2026-10-30T07:00:00.000Z', endsAt: '2026-10-30T20:00:00.000Z' }],
        exception: null,
      },
    }
    let requests = 0
    server.use(
      publicSiteHandler(jihPublicSite),
      http.get('http://localhost/api/opening-hours/public', () => {
        requests += 1
        return HttpResponse.json(requests === 1 ? jihOpeningHours : friday)
      }),
    )
    renderWithProviders(<PublicHomeView />, { signedIn: false })
    const card = await hoursCard()
    expect(card.getByText('Today 7:00–22:00')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(30_000))

    expect(await card.findByText('Today 8:00–21:00')).toBeInTheDocument()
    expect(requests).toBe(2)
  })

  it('keeps the address and contacts when the hours cannot be loaded', async () => {
    server.use(publicSiteHandler(jihPublicSite), publicOpeningHoursFailsHandler)
    renderWithProviders(<PublicHomeView />, { signedIn: false })

    expect(await screen.findByText('Jižní 1234/5')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '+420 500 100 200' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Opening hours' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  it('shows the hours skeleton beside the loaded address while the hours load', async () => {
    server.use(publicSiteHandler(jihPublicSite), publicOpeningHoursPendingHandler)
    renderWithProviders(<PublicHomeView />, { signedIn: false })

    expect(await screen.findByText('Jižní 1234/5')).toBeInTheDocument()
    expect(await screen.findByRole('status', { name: 'Opening hours' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('region', { name: 'Opening hours' })).not.toBeInTheDocument()
  })
})
