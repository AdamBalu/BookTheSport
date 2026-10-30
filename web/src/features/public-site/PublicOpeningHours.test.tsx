import { getI18n } from 'react-i18next'
import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { severCentre } from 'src/test/fixtures/centre-context'
import { jihOpeningHours, publicOpeningHoursHandler, severOpeningHours } from 'src/test/mocks/publicOpeningHours.mock'
import { jihPublicSite, publicSiteHandler, severPublicSite } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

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
      'ThursdayToday',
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
    expect(card.getByRole('heading', { name: 'Exceptions' })).toBeInTheDocument()
    expect(days.slice(7)).toEqual(['Tue 17/11 · Státní svátek', '24–26/12 · Vánoce'])
    expect(times.slice(7)).toEqual(['8:00–20:00', 'Closed'])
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
      'ČtvrtekDnes',
      'Pátek',
      'Sobota',
      'Neděle',
      'Út 17. 11. · Státní svátek',
      '24.–26. 12. · Vánoce',
    ])
    expect(card.getByRole('heading', { name: 'Výjimky' })).toBeInTheDocument()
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
    expect(card.queryByRole('heading', { name: 'Exceptions' })).not.toBeInTheDocument()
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
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
