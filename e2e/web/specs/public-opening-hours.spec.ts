import { expect, type Page, test } from '@playwright/test'

import { centreClient, expectThemeColour, localRange } from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { centreUrl } from '../support/stack.ts'

// The public home's opening-hours card (screen-public-home, "Dnes 7:00–22:00 · Celý týden · Výjimky";
// docs/superpowers/plans/2026-10-30-resources-opening-hours.md T7 and QE) signed out on the real stack, against what
// GET /opening-hours/public answers at the same moment: today's hours with Otevřeno/Zavřeno by the clock, the week
// with today marked, the centre's exceptions (RES-2), sever in English, a suspended centre without the card, and the
// public route's shape and cache headers (design §10.1).

type Minutes = { opensMinute: number; closesMinute: number }
type PublicHours = {
  today: { date: string; ranges: { startsAt: string; endsAt: string }[]; exception: unknown }
  week: { weekday: number; ranges: Minutes[] }[]
  exceptions: { dateFrom: string; dateTo: string; kind: string; reason: string; range: Minutes | null }[]
}

const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'desktop', width: 1280, height: 900 },
] as const

const COPY = {
  cs: {
    region: 'Otevírací doba',
    today: 'Dnes',
    closedToday: 'Dnes zavřeno',
    open: 'Otevřeno',
    closed: 'Zavřeno',
    week: 'Celý týden',
    hideWeek: 'Skrýt',
    days: ['Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota', 'Neděle'],
    short: ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'],
  },
  en: {
    region: 'Opening hours',
    today: 'Today',
    closedToday: 'Closed today',
    open: 'Open',
    closed: 'Closed',
    week: 'Whole week',
    hideWeek: 'Hide',
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    short: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  },
} as const

const publicHours = async (page: Page, slug: string) => {
  const guest = await centreClient(page.request, null, slug)
  return guest.json<PublicHours>('GET', '/opening-hours/public', 200)
}

const hhmm = (minute: number) => `${String(Math.floor(minute / 60))}:${String(minute % 60).padStart(2, '0')}`

// "Út 17. 11." for one day, "24.–26. 12." within a month, "30. 12.–2. 1." across months (deviation T7).
const exceptionDates = (from: string, to: string, short: readonly string[]) => {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number]
  const [, tm, td] = to.split('-').map(Number) as [number, number, number]
  if (from === to) {
    const weekday = (new Date(Date.UTC(fy, fm - 1, fd)).getUTCDay() + 6) % 7
    return `${short[weekday] ?? ''} ${String(fd)}. ${String(fm)}.`
  }
  if (fm === tm) return `${String(fd)}.–${String(td)}. ${String(tm)}.`
  return `${String(fd)}. ${String(fm)}.–${String(td)}. ${String(tm)}.`
}

const expectCard = async (page: Page, slug: string, language: keyof typeof COPY) => {
  const copy = COPY[language]
  const hours = await publicHours(page, slug)
  const card = page.getByRole('region', { name: copy.region })
  await expect(card).toBeVisible()

  // Today: the ranges in the centre's zone, and open or closed against the clock right now.
  const now = Date.now()
  const first = hours.today.ranges[0]
  const last = hours.today.ranges.at(-1)
  if (first && last)
    await expect(card.getByText(`${copy.today} ${localRange(first.startsAt, last.endsAt)}`)).toBeVisible()
  else await expect(card.getByText(copy.closedToday)).toBeVisible()
  const isOpen = hours.today.ranges.some((r) => Date.parse(r.startsAt) <= now && now < Date.parse(r.endsAt))
  const badge = card.getByText(isOpen ? copy.open : copy.closed, { exact: true }).first()
  await expect(badge).toBeVisible()
  await expectThemeColour(badge, 'color', isOpen ? 'palette-success-main' : 'palette-error-main')

  // The whole week, today marked; then the exceptions.
  const toggle = card.getByRole('button', { name: copy.week })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expectMinTarget(toggle)
  await toggle.click()
  // Open, the same button reads "Skrýt" (the mockup's [data-expand]).
  const hide = card.getByRole('button', { name: copy.hideWeek, exact: true })
  await expect(hide).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle).toHaveCount(0)
  const todayIndex = (new Date(`${hours.today.date}T12:00:00Z`).getUTCDay() + 6) % 7
  const terms = card.getByRole('term')
  const definitions = card.getByRole('definition')
  await expect(terms).toHaveCount(7 + hours.exceptions.length)
  for (const [index, day] of copy.days.entries()) {
    const ranges = hours.week.find((d) => d.weekday === index + 1)?.ranges ?? []
    await expect(terms.nth(index)).toHaveText(index === todayIndex ? `${day} ${copy.today}` : day)
    await expect(definitions.nth(index)).toHaveText(
      ranges.map((r) => `${hhmm(r.opensMinute)}–${hhmm(r.closesMinute)}`).join(', ') || copy.closed,
    )
  }
  for (const [index, exception] of hours.exceptions.entries()) {
    await expect(terms.nth(7 + index)).toHaveText(
      `${exceptionDates(exception.dateFrom, exception.dateTo, copy.short)} · ${exception.reason}`,
    )
    await expect(definitions.nth(7 + index)).toHaveText(
      exception.range ? `${hhmm(exception.range.opensMinute)}–${hhmm(exception.range.closesMinute)}` : copy.closed,
    )
  }
  return hours
}

test.describe('public opening hours, signed out', () => {
  for (const viewport of VIEWPORTS)
    test(`jih at ${viewport.name} width shows today, the week and the exceptions (RES-2)`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.goto(centreUrl('jih', '/'))
      await expect(page.getByRole('button', { name: 'Přihlásit se' })).toBeVisible()
      const hours = await expectCard(page, 'jih', 'cs')
      // The seeded holidays (design §9) while they lie ahead.
      if (hours.today.date <= '2026-11-17')
        await expect(page.getByRole('term').filter({ hasText: '17. 11. · Státní svátek' })).toBeVisible()
      if (hours.today.date <= '2026-12-26')
        await expect(page.getByRole('term').filter({ hasText: '24.–26. 12. · Vánoce' })).toBeVisible()
      // Closing turns "Skrýt" back into "Celý týden".
      const card = page.getByRole('region', { name: COPY.cs.region })
      await card.getByRole('button', { name: COPY.cs.hideWeek, exact: true }).click()
      await expect(card.getByRole('button', { name: COPY.cs.week })).toHaveAttribute('aria-expanded', 'false')
      await expectNoHorizontalScroll(page)
    })

  test('sever shows its own hours in English', async ({ page }) => {
    await page.goto(centreUrl('sever', '/'))
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    const hours = await expectCard(page, 'sever', 'en')
    expect(hours.week.every((d) => d.ranges[0]?.opensMinute === 480 && d.ranges[0].closesMinute === 1260)).toBe(true)
  })

  test('a suspended centre shows its suspended page without hours', async ({ page }) => {
    await page.goto(centreUrl('zapad', '/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Sportcentrum Západ' })).toBeVisible()
    await expect(page.getByText('Rezervace v tomto centru jsou nyní nedostupné.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Otevírací doba' })).toHaveCount(0)
    const guest = await centreClient(page.request, null, 'zapad')
    expect((await guest.send('GET', '/opening-hours/public')).status()).toBe(503)
  })
})

test.describe('GET /opening-hours/public (design §10.1)', () => {
  test('answers without a token with centre-level keys only and private, per-host caching', async ({ request }) => {
    const jih = await centreClient(request, null, 'jih')
    const response = await jih.send('GET', '/opening-hours/public')
    expect(response.status()).toBe(200)
    expect(response.headers()['cache-control']).toBe('private, no-cache')
    expect(response.headers().vary).toContain('Host')
    expect(response.headers().vary).toContain('X-Forwarded-Host')

    const body = (await response.json()) as PublicHours
    expect(Object.keys(body).sort()).toEqual(['exceptions', 'today', 'week'])
    expect(Object.keys(body.today).sort()).toEqual(['date', 'exception', 'ranges'])
    for (const range of body.today.ranges) expect(Object.keys(range).sort()).toEqual(['endsAt', 'startsAt'])
    for (const day of body.week) expect(Object.keys(day).sort()).toEqual(['ranges', 'weekday'])
    expect(body.exceptions.length).toBeLessThanOrEqual(10)
    for (const exception of body.exceptions)
      expect(Object.keys(exception).sort()).toEqual(['dateFrom', 'dateTo', 'kind', 'range', 'reason'])
    // No resource, closure, staff or audit data anywhere in the answer.
    expect(JSON.stringify(body)).not.toMatch(/resource|closure|centreId|updatedBy|createdAt|"id"/i)

    const sever = await centreClient(request, null, 'sever')
    const other = await sever.json<PublicHours>('GET', '/opening-hours/public', 200)
    expect(other.week).not.toEqual(body.week)
  })
})
