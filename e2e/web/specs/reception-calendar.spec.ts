import { expect, type Page, test } from '@playwright/test'

import {
  addDays,
  centreClient,
  centreInstant,
  centreToday,
  expectApiError,
  expectThemeColour,
  QE_PREFIX,
  SEED,
} from '../support/catalogue.ts'
import { ADMIN, evaCourtStillAhead, PEOPLE, RECEPTION, reseed } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { platformApi } from '../support/platform.ts'
import {
  block,
  bookingPanel,
  calendarUrl,
  cancelDesk,
  dataAccessRows,
  type Day,
  dayGrid,
  dayOf,
  deskBook,
  freeSlot,
  H,
  newBookingDialog,
  openCalendar,
  panelOf,
  quietWeekday,
  setStatus,
  SEVER_RECEPTION,
  slotAt,
  squash,
} from '../support/reception.ts'
import { centreUrl, hostApi, signInStaff } from '../support/stack.ts'

// The reception day and week (spec §4.6 CAL-1, CAL-2, CAL-4 to CAL-7, BKG-17, RES-7, XC-3, XC-16, NFR-2, NFR-5; design
// §2.1, §2.2, §2.6 to §2.8, §11; mockups screen-reception-calendar, -calendar-full, -week, G-R1 to G-R11), as the real
// desk user on seeded jih. The seed restores today's bookings; every QE booking sits on a quiet weekday well ahead.

test.beforeAll(reseed)
test.afterAll(reseed)

const FULL_DAY_BOOKED = 15

const stubClockAt = async (page: Page, today: string, minute: number) => {
  const instant = centreInstant(today, minute)
  await page.route(/\/reception\/calendar\/day\?/, async (route) => {
    // Node cannot resolve *.localhost: the real answer goes through the proxy's address with the centre's host.
    const asked = new URL(route.request().url())
    const { url, headers } = hostApi('jih.localhost', `${asked.pathname.replace('/api', '')}${asked.search}`)
    const response = await route.fetch({ url, headers: { ...route.request().headers(), ...headers } })
    const day = (await response.json()) as Day
    await route.fulfill({
      response,
      json: { ...day, serverNow: instant, nowMinute: day.date === today ? minute : null },
    })
  })
}

test('today shows every booking of the day, colour only where reception acts (CAL-1, CAL-7, BKG-17, strict)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const day = await dayOf(client, centreToday())
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  const grid = dayGrid(page)
  await expect(grid.locator('button.bk')).toHaveCount(day.bookings.length)

  // The composition: the six courts as columns, half-hour rows over the span, the seeded busy afternoon.
  for (const resource of day.resources) await expect(grid.getByText(resource.name, { exact: true })).toBeVisible()
  const span = day.span
  if (!span) throw new Error('Squash is open today')
  await expect(grid.locator('.tl')).toHaveCount((span.endMinute - span.startMinute) / 30)
  expect(day.bookings.filter((b) => b.startMinute >= H(FULL_DAY_BOOKED)).length).toBeGreaterThanOrEqual(36)

  // Colour and a mark only where reception must act; a name is all a block says (CAL-7, D9).
  const unpaid = day.bookings.filter((b) => b.attention === 'unpaid')
  await expect(grid.locator('button.bk.unpaid')).toHaveCount(unpaid.length)
  await expect(grid.locator('button.bk.unpaid .mk.kc')).toHaveCount(unpaid.length)
  const held = day.bookings.filter((b) => b.status === 'held')
  await expect(grid.locator('button.bk.held')).toHaveCount(held.length)
  await expect(grid.locator('button.bk .sub')).toHaveCount(held.length)

  // The legend, without the MultiSport entry until benefit-cards (D3).
  const legend = page.getByRole('list', { name: 'Legenda' })
  for (const entry of [
    'Zaplaceno',
    'Nezaplaceno',
    'Na místě',
    'Nedostavení',
    'Rezervuje online',
    'Proběhlo',
    'Zavřeno',
  ])
    await expect(legend.getByText(entry, { exact: false }).first()).toBeVisible()
  await expect(legend.getByText('MultiSport')).toHaveCount(0)

  // The seed's online checkout: today while a slot is free, else tomorrow morning (reception.seed.ts, holdSeed).
  if (held.length === 0) await page.getByRole('button', { name: 'Další den' }).click()
  await expect(grid.locator('button.bk.held .sub').first()).toHaveText('Rezervuje online')
})

test('the now line and the faded past follow the server clock at any hour of the run (§2.2, simulated clock)', async ({
  page,
}) => {
  // The dev stack cannot be at a chosen hour, so the day answer's clock is rewritten in the browser only: the real
  // bookings and grid stay, and the rendering of "16:15" is what is checked.
  const today = centreToday()
  await stubClockAt(page, today, 16 * 60 + 15)
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  const grid = dayGrid(page)
  await expect(grid.locator('button.bk').first()).toBeVisible()

  const line = grid.locator('.now')
  await expect(line).toHaveCount(1)
  const hour = grid.locator('.tl').filter({ hasText: /^16:00$/ })
  const [lineBox, hourBox] = [await line.boundingBox(), await hour.boundingBox()]
  // A quarter past is half a 28 px row below the 16:00 line.
  expect(Math.abs((lineBox?.y ?? 0) - ((hourBox?.y ?? 0) + 14))).toBeLessThanOrEqual(2)

  const faded = grid.locator('button.bk.past')
  await expect(faded.first()).toBeVisible()
  await expect(faded.first()).toHaveCSS('opacity', '0.45')
  // Past free time has no "+": the slots of the morning are gone, the current half hour stays.
  await expect(freeSlot(grid, '12:00', 'Kurt 6')).toHaveCount(0)
})

test('morning states carry their marks and theme tokens, light and dark (CAL-7, fidelity 4, 5, 8)', async ({
  page,
}) => {
  // By id (api/prisma/seed/reception.seed.ts, MORNING): the first court and the morning's own no-show. Their status now
  // depends on the hour of the seed and on the completion sweep; a status alone is enough for the look.
  setStatus('bec00000-0000-4000-8000-000000060000', 'checked_in')
  setStatus('bec00000-0000-4000-8000-000000060002', 'no_show')

  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  const grid = dayGrid(page)
  await expect(grid.locator('button.bk.noshow')).toHaveCount(1)

  const check = async () => {
    await expectThemeColour(grid.locator('button.bk.unpaid').first(), 'backgroundColor', 'palette-warningTint')
    await expectThemeColour(grid.locator('button.bk.unpaid .mk.kc').first(), 'backgroundColor', 'palette-warning-main')
    await expectThemeColour(grid.locator('button.bk.noshow'), 'backgroundColor', 'palette-dangerTint')
    await expectThemeColour(grid.locator('button.bk.noshow .mk.ns'), 'backgroundColor', 'palette-error-main')
    await expectThemeColour(grid.locator('button.bk .mk.ok').first(), 'color', 'palette-success-main')
    await expectThemeColour(grid.locator('.tl').first(), 'color', 'palette-text-secondary')
    await expectThemeColour(grid.locator('.ch .name').first(), 'color', 'palette-text-primary')
    // The seed's online checkout: today while a slot is free, else tomorrow morning (reception.seed.ts, holdSeed).
    const today = (await grid.locator('button.bk.held').count()) > 0
    if (!today) await page.getByRole('button', { name: 'Další den' }).click()
    await expectThemeColour(grid.locator('button.bk.held'), 'backgroundColor', 'palette-background-paper')
    await expect(grid.locator('button.bk.held')).toHaveCSS('border-top-style', 'dashed')
    if (!today) await page.getByRole('button', { name: 'Dnes' }).click()
  }
  await check()
  // Typography per the mockup: 13 px semi-bold names, 12 px tabular times.
  const name = grid.locator('button.bk.unpaid .nm').first()
  await expect(name).toHaveCSS('font-size', '13px')
  await expect(grid.locator('.tl').first()).toHaveCSS('font-size', '12px')
  // A mouse keeps the whole day on one screen: 28 px rows (D8).
  expect(Math.round((await grid.locator('.ln').first().boundingBox())?.height ?? 0)).toBe(28)

  // Dark mode: the same tokens resolve to the dark palette and the page changes with them.
  const light = await grid.evaluate((element) => getComputedStyle(element).backgroundColor)
  await page.evaluate(() => {
    localStorage.setItem('mui-mode', 'dark')
  })
  await page.reload()
  await expect(grid.locator('button.bk.noshow')).toHaveCount(1)
  await check()
  await expect.poll(async () => grid.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(light)
  await page.evaluate(() => {
    localStorage.removeItem('mui-mode')
  })
  await expectMinTarget(page.getByRole('button', { name: 'Nová rezervace' }))
  await expectMinTarget(page.getByRole('button', { name: 'Další den' }))
})

test('days move without a load, the title picks a day, the sport is remembered per device (CAL-4, G-R7)', async ({
  page,
}) => {
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  const today = centreToday()
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()

  await expect(page.getByRole('button', { name: 'Dnes' })).toBeDisabled()
  await page.getByRole('button', { name: 'Další den' }).hover()
  await page.getByRole('button', { name: 'Další den' }).click()
  await expect(page).toHaveURL(new RegExp(`date=${addDays(today, 1)}`))
  await expect(dayGrid(page).locator('.sk')).toHaveCount(0)
  await page.getByRole('button', { name: 'Předchozí den' }).click()
  await expect(page).toHaveURL(new RegExp(`date=${today}`))
  await expect(page.getByRole('button', { name: 'Dnes' })).toBeDisabled()

  // The first paint of the grid: under the 1 s of NFR-2 once the shell is up, measured with a cold query cache.
  const measured = Date.now()
  await page.goto(calendarUrl({ activity: SEED.squash, date: addDays(today, 2) }))
  await expect(dayGrid(page).locator('button.bk, button.plus').first()).toBeVisible()
  const firstPaint = Date.now() - measured
  test.info().annotations.push({ type: 'first paint incl. page load', description: `${String(firstPaint)} ms` })

  await page.getByRole('button', { name: /^Sport:/ }).click()
  await page.getByRole('option', { name: 'Tenis' }).click()
  await expect(dayGrid(page, 'Tenis')).toBeVisible()
  await page.goto(centreUrl('jih', '/calendar'))
  await expect(dayGrid(page, 'Tenis')).toBeVisible()
})

test('the idle page only polls the stamp, and does not reread the unchanged day (ADR draft B)', async ({ page }) => {
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  await page.waitForTimeout(1500)

  const asked = { stamp: 0, day: 0, summary: 0, panel: 0 }
  page.on('request', (sent) => {
    const url = sent.url()
    if (url.includes('/reception/calendar/day/stamp')) asked.stamp += 1
    else if (url.includes('/reception/calendar/day?')) asked.day += 1
    else if (url.includes('/summary')) asked.summary += 1
  })
  await page.waitForTimeout(13_000)
  expect(asked.stamp, 'every 4 s').toBeGreaterThanOrEqual(3)
  expect(asked.stamp).toBeLessThanOrEqual(4)
  expect(asked.day, 'the unchanged day is not read again').toBe(0)
  expect(asked.summary).toBe(0)
})

test('week: seven days of one court, today marked, the court dropdown (CAL-5, G-R10)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const today = centreToday()
  const week = await client.json<{ bookings: { id: string }[]; days: { date: string }[]; weekStart: string }>(
    'GET',
    `/reception/calendar/week?activityId=${SEED.tenis}&resourceId=${SEED.tenisKurt1}&date=${today}`,
    200,
  )
  expect(week.days).toHaveLength(7)
  expect(week.bookings, 'the seeded Tenis Kurt 1 week').toHaveLength(12)

  await openCalendar(page, RECEPTION, {
    activity: SEED.tenis,
    resource: SEED.tenisKurt1,
    view: 'week',
    date: today,
  })
  const grid = page.getByRole('group', { name: 'Rozpis týdne: Kurt 1' })
  await expect(grid.locator('button.bk')).toHaveCount(12)
  await expect(grid.locator('.ch')).toHaveCount(8)
  await expect(grid.locator('.ch.today')).toHaveCount(1)
  await expectThemeColour(grid.locator('.ch.today'), 'backgroundColor', 'palette-accentTint')

  await page.getByRole('button', { name: /^Kurt:/ }).click()
  await page.getByRole('option', { name: /^Kurt 2/ }).click()
  await expect(page.getByRole('group', { name: 'Rozpis týdne: Kurt 2' })).toBeVisible()
  await expect(page).toHaveURL(/resource=/)
  await page.getByRole('button', { name: 'Další týden' }).click()
  await expect(page).toHaveURL(new RegExp(`date=${addDays(week.weekStart, 7)}|date=${addDays(today, 7)}`))
  await page.getByRole('radio', { name: 'Den', exact: true }).click()
  await expect(dayGrid(page, 'Tenis')).toBeVisible()
})

test('a closed day with nothing on it says so and links on (G-R2)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  // The seeded public holiday, New Year's Day.
  const year = Number(centreToday().slice(0, 4)) + 1
  const date = `${String(year)}-01-01`
  const day = await dayOf(client, date)
  expect(day.state).toBe('closed')

  await openCalendar(page, RECEPTION, { activity: SEED.squash, date })
  await expect(page.getByText(/^V .* 1. 1. má Squash zavřeno.$/)).toBeVisible()
  await expect(dayGrid(page)).toHaveCount(0)
  await page.getByRole('button', { name: /^Přejít na / }).click()
  await expect(page).toHaveURL(new RegExp(`date=${String(year)}-01-0[2-9]`))
  await expect(dayGrid(page)).toBeVisible()
})

test.describe('a day shortened or closed after bookings exist (P1, §2.6, RES-7, Review Focus 1)', () => {
  type Exception = { id: string }
  const exception = (date: string, range: { opensMinute: number; closesMinute: number } | null) => ({
    resourceId: null,
    kind: range ? 'changed_hours' : 'closed_day',
    dateFrom: date,
    dateTo: date,
    range,
    reason: `${QE_PREFIX}zkrácení kalendáře`,
  })

  test('closed: the grid stays, the booking is flagged and cancels free', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 30)
    const booking = await deskBook(client, { day: quiet, minute: H(18), courts: [squash(3)] })
    const made = await admin.json<Exception>('POST', '/opening-hours/exceptions', 201, exception(quiet.date, null))
    try {
      const day = await dayOf(client, quiet.date)
      expect(day.state).toBe('closed')
      expect(day.bookings.map((b) => [b.id, b.attention])).toEqual([[booking.id, 'outside_hours']])
      expect(day.span?.startMinute).toBeLessThanOrEqual(H(18))
      expect(day.span?.endMinute).toBeGreaterThanOrEqual(H(19))

      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      const grid = dayGrid(page)
      const flagged = block(grid, booking.customer.name)
      await expect(flagged).toBeVisible()
      await expect(flagged).toHaveClass(/flag/)
      await expect(flagged.locator('.mk.fl')).toBeVisible()
      await expect(page.getByText('má Squash zavřeno')).toHaveCount(0)
      await expect(grid.locator('button.plus')).toHaveCount(0)

      await flagged.hover()
      const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
      await expect(card.getByText(/tento den zavřeno/)).toBeVisible()
      await card.getByRole('button', { name: 'Otevřít' }).click()

      const shown = bookingPanel(page)
      await expect(shown.getByText('Rezervace je mimo otevírací dobu kurtu.', { exact: false })).toBeVisible()
      await shown.getByRole('button', { name: /^Zrušit rezervaci/ }).click()
      const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
      await expect(dialog.getByText('Nezapočítá se jako přestupek', { exact: false })).toBeVisible()
      await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
      await expect(shown.getByText('Zrušeno', { exact: true })).toBeVisible()
      const cancelled = await panelOf(client, booking.id)
      expect(cancelled.status).toBe('cancelled')
      expect(cancelled.customerDebtMinor).toBe(0)
    } finally {
      await admin.send('DELETE', `/opening-hours/exceptions/${made.id}`)
      await cancelDesk(client, [booking.id])
    }
  })

  test('shortened: the span still covers the booking outside the new hours', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 30)
    const booking = await deskBook(client, { day: quiet, minute: H(20), courts: [squash(2)] })
    const made = await admin.json<Exception>(
      'POST',
      '/opening-hours/exceptions',
      201,
      exception(quiet.date, { opensMinute: H(9), closesMinute: H(12) }),
    )
    try {
      const day = await dayOf(client, quiet.date)
      expect(day.state).toBe('open')
      expect(day.bookings[0]?.attention).toBe('outside_hours')
      expect(day.span?.endMinute).toBeGreaterThanOrEqual(H(21))

      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      const grid = dayGrid(page)
      await expect(block(grid, booking.customer.name)).toHaveClass(/flag/)
      // Striped closed time, with "+" only inside the new hours.
      await expect(grid.locator('.ln.off').first()).toBeAttached()
      await expect(freeSlot(grid, '10:00', 'Kurt 1')).toBeAttached()
      await expect(freeSlot(grid, '15:00', 'Kurt 1')).toHaveCount(0)
    } finally {
      await admin.send('DELETE', `/opening-hours/exceptions/${made.id}`)
      await cancelDesk(client, [booking.id])
    }
  })
})

test('a closure shows beside its bookings, flagged (RES-7, G-R4)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const closureDay = await (async () => {
    for (let offset = 1; offset < 9; offset += 1) {
      const day = await dayOf(client, addDays(centreToday(), offset))
      if (day.resources.some((resource) => resource.closures.length > 0)) return day
    }
    throw new Error('The seed keeps a Squash Kurt 4 closure next Wednesday')
  })()
  const flagged = closureDay.bookings.filter((b) => b.attention === 'closure')
  expect(flagged).toHaveLength(2)

  await openCalendar(page, RECEPTION, { activity: SEED.squash, date: closureDay.date })
  const grid = dayGrid(page)
  await expect(grid.locator('.closure')).toHaveCount(1)
  await expect(grid.locator('button.bk.flag')).toHaveCount(2)
  await expect(grid.locator('button.bk.flag .mk.fl')).toHaveCount(2)
  await expect(grid.locator('button.bk.flag').first()).toHaveAccessibleName(/v zavřeném čase$/)
})

test('DST days: the grid follows the instants, a day stays whole (design §8.1)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const wallClock = (iso: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(
      new Date(iso),
    )
  for (const [date, before, after] of [
    ['2026-10-25', '+02:00', '+01:00'],
    ['2027-03-28', '+01:00', '+02:00'],
  ] as const) {
    const day = await dayOf(client, date)
    const previous = await dayOf(client, addDays(date, -1))
    // Every grid row names its own wall-clock minute, on both sides of the change.
    for (const row of [...day.grid, ...previous.grid]) {
      const [hour, minute] = wallClock(row.startsAt).split(':').map(Number)
      expect((hour ?? 0) * 60 + (minute ?? 0)).toBe(row.minute)
    }
    const dayHour = new Date(slotAt(day, H(10))).getTime() - new Date(slotAt(previous, H(10))).getTime()
    expect(dayHour / 3_600_000, `${date}: ${before} → ${after}`).toBe(date === '2026-10-25' ? 25 : 23)
  }

  // A desk booking written on the spring day reads back at the wall-clock hour it was asked for.
  const spring = await dayOf(client, '2027-03-28')
  const booking = await deskBook(client, { day: spring, minute: H(10), courts: [squash(6)] })
  try {
    expect([booking.startMinute, booking.endMinute, booking.date]).toEqual([H(10), H(11), '2027-03-28'])
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: '2027-03-28' })
    await expect(block(dayGrid(page), booking.customer.name)).toHaveAccessibleName(/10:00–11:00, Kurt 6/)
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test.describe('live updates (CAL-4, NFR-2, Review Focus 2)', () => {
  test('a booking made elsewhere appears within 5 s, entering once, without touching what reception is doing', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 40)
    const first = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    const made = [first.id]
    try {
      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      const grid = dayGrid(page)

      // Mid-action: the focus on a free cell, then a hover card open, then the panel of another booking.
      const cell = freeSlot(grid, '14:00', 'Kurt 3')
      await cell.focus()
      await expect(cell).toBeFocused()
      const arrivedOne = await deskBook(client, { day: quiet, minute: H(10), courts: [squash(2)] })
      made.push(arrivedOne.id)
      const started = Date.now()
      const arrived = block(grid, arrivedOne.customer.name)
      await expect(arrived).toBeVisible({ timeout: 5_000 })
      test.info().annotations.push({ type: 'live arrival', description: `${String(Date.now() - started)} ms` })
      await expect(arrived).toHaveClass(/arrive/)
      await expect(cell, 'the focus stays on the same cell').toBeFocused()
      await expect(block(grid, first.customer.name)).not.toHaveClass(/arrive/)

      await block(grid, first.customer.name).hover()
      const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
      await expect(card.getByText(first.customer.name)).toBeVisible()
      const nextOne = await deskBook(client, { day: quiet, minute: H(11), courts: [squash(2)] })
      made.push(nextOne.id)
      await expect(block(grid, nextOne.customer.name)).toBeVisible({ timeout: 5_000 })
      await expect(card, 'the hover card stays open').toBeVisible()
      await expect(card.getByText(first.customer.name)).toBeVisible()

      await page.mouse.move(0, 0)
      await block(grid, first.customer.name).click()
      await expect(bookingPanel(page).getByText(first.customer.name)).toBeVisible()
      const lastOne = await deskBook(client, { day: quiet, minute: H(12), courts: [squash(2)] })
      made.push(lastOne.id)
      await expect(block(grid, lastOne.customer.name)).toBeVisible({ timeout: 5_000 })
      await expect(bookingPanel(page).getByText(first.customer.name), 'the panel stays open').toBeVisible()
    } finally {
      await cancelDesk(client, made)
    }
  })

  test('an online hold appears dashed and read-only; failed polls show the quiet stale line (G-R3, G-R8)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    // Within the online horizon, unlike the other QE days: a customer holds it.
    const quiet = await quietWeekday(client, 9)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    await expect(freeSlot(grid, '9:00', 'Kurt 1')).toBeAttached()

    const customer = await centreClient(request, 'test-customer', 'jih', { staff: false })
    const held = await customer.json<{ orderId: string; bookings: { id: string }[] }>('POST', '/bookings', 201, {
      activityId: SEED.squash,
      items: [{ resourceId: squash(1), startsAt: slotAt(quiet, H(9)), minutes: 60 }],
    })
    try {
      const shown = grid.locator('button.bk.held')
      await expect(shown).toBeVisible({ timeout: 5_000 })
      await expect(shown).toContainText('Rezervuje online')
      await shown.click()
      const opened = bookingPanel(page)
      await expect(opened.getByText('Zákazník právě dokončuje rezervaci online', { exact: false })).toBeVisible()
      await expect(opened.getByRole('button', { name: 'Přesunout' })).toHaveCount(0)
    } finally {
      await customer.send('DELETE', `/bookings/orders/${held.orderId}/hold`)
    }
    await page.getByRole('button', { name: 'Zavřít panel' }).click()

    await page.route(/\/reception\/calendar\/day\/stamp/, (route) => route.abort())
    await expect(page.getByRole('status').filter({ hasText: 'Neaktuální' })).toBeVisible({ timeout: 20_000 })
    await page.unroute(/\/reception\/calendar\/day\/stamp/)
    await expect(page.getByRole('status').filter({ hasText: 'Neaktuální' })).toHaveCount(0, { timeout: 10_000 })
  })
})

test.describe('hover card and its audit rows (CAL-2, XC-16, §2.8, G-R11)', () => {
  test("Eva's card: groups valid on the day, debt, notes; the booking's money, opens the panel", async ({
    page,
    request,
  }) => {
    evaCourtStillAhead()
    const client = await centreClient(request, RECEPTION)
    const day = await dayOf(client, centreToday())
    const eva = day.bookings.find((b) => b.customerName === 'Eva Svobodová')
    if (!eva) throw new Error('The seed keeps Eva on Squash today')
    await openCalendar(page, RECEPTION, { activity: SEED.squash })
    await block(dayGrid(page), 'Eva Svobodová').hover()
    const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
    await expect(card.getByText('Studenti do 31. 12. 2026')).toBeVisible()
    await expect(card.getByText('Dluh 150 Kč')).toBeVisible()
    await expect(card.getByText('Platí vždy hotově')).toBeVisible()
    await expect(card.getByText('Preferuje kurt 6')).toBeVisible()
    await expect(card.getByText('Zbývá zaplatit')).toBeVisible()
    await expect(card.getByRole('link', { name: /^\+420/ })).toHaveAttribute('href', /^tel:/)
    await expect(card.getByText(/MultiSport|Kredit|Permanentka/)).toHaveCount(0)
    expect(Math.round((await card.boundingBox())?.width ?? 0)).toBe(290)
    await expectMinTarget(card.getByRole('button', { name: 'Otevřít' }))
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
  })

  test('one logged view per first hover and first panel, none for a sweep or the grid', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 45)
    const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    const swept = await deskBook(client, { day: quiet, minute: H(11), courts: [squash(1)] })
    const profile = booking.customer.id
    try {
      const summaries: string[] = []
      page.on('request', (sent) => {
        if (sent.url().endsWith('/summary')) summaries.push(sent.url())
      })
      // The idle prefetch caches the blocks on screen, and is not a logged view of anybody.
      const prefetched = page.waitForResponse(
        (answer) => answer.url().endsWith('/reception/bookings/summaries') && answer.status() === 200,
      )
      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      const grid = dayGrid(page)
      await expect(block(grid, booking.customer.name)).toBeVisible()
      await prefetched

      // The grid and a quick sweep: names only, nothing asked, nothing logged.
      const centres = await Promise.all(
        [booking, swept].map(async ({ customer }) => {
          const box = await block(grid, customer.name).boundingBox()
          if (!box) throw new Error('The block is on screen')
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        }),
      )
      for (let round = 0; round < 3; round += 1) {
        for (const { x, y } of centres) {
          await page.mouse.move(x, y)
          await page.waitForTimeout(40)
        }
      }
      await page.mouse.move(0, 0)
      await page.waitForTimeout(700)
      expect(summaries).toEqual([])
      expect(dataAccessRows(profile, 'hover_view')).toBe(0)
      expect(dataAccessRows(profile, 'booking_view')).toBe(0)

      // The first hover logs one view; again within 5 minutes, still one.
      await block(grid, booking.customer.name).hover()
      const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
      await expect(card.getByText(booking.customer.name)).toBeVisible()
      await expect(card.getByRole('link', { name: /^\+420/ })).toBeVisible()
      await expect.poll(() => dataAccessRows(profile, 'hover_view')).toBe(1)
      await page.mouse.move(0, 0)
      await expect(card).toHaveCount(0)
      await block(grid, booking.customer.name).hover()
      await expect(card.getByText(booking.customer.name)).toBeVisible()
      expect(dataAccessRows(profile, 'hover_view')).toBe(1)
      await page.mouse.move(0, 0)

      await block(grid, booking.customer.name).click()
      await expect(bookingPanel(page).getByText(booking.customer.name)).toBeVisible()
      await expect.poll(() => dataAccessRows(profile, 'booking_view')).toBe(1)
      await page.reload()
      await expect(bookingPanel(page).getByText(booking.customer.name)).toBeVisible()
      expect(dataAccessRows(profile, 'booking_view')).toBe(1)
      await expect(page).toHaveURL(/booking=/)
      expect(page.url()).not.toContain(encodeURIComponent(booking.customer.name))
    } finally {
      await cancelDesk(client, [booking.id, swept.id])
    }
  })
})

test('the keyboard reaches everything: arrows, Enter on a block and a cell, Esc (NFR-5)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 45)
  const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
  try {
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const shown = block(grid, booking.customer.name)
    await expect(shown).toBeVisible()
    await expect(grid.locator('[tabindex="0"]')).toHaveCount(1)
    await grid.locator('[tabindex="0"]').focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    const focused = page.locator(':focus')
    await expect(focused).toHaveAttribute('data-nav', /^s:/)
    await expect(grid.locator('[tabindex="0"]')).toHaveCount(1)

    await shown.focus()
    await page.keyboard.press('Enter')
    await expect(bookingPanel(page).getByText(booking.customer.name)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bookingPanel(page)).toHaveCount(0)

    await freeSlot(grid, '16:00', 'Kurt 2').focus()
    await page.keyboard.press('Enter')
    await expect(newBookingDialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(newBookingDialog(page)).toHaveCount(0)
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test('tablet: 44 px rows, the panel as a drawer, no sideways page scroll (CAL-6, D8, G-R9)', async ({
  browser,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 45)
  const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
  const context = await browser.newContext({
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
    isMobile: true,
    locale: 'cs-CZ',
    timezoneId: 'Europe/Prague',
  })
  const page = await context.newPage()
  try {
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const shown = block(grid, booking.customer.name)
    await expect(shown).toBeVisible()
    expect(Math.round((await grid.locator('.ln').first().boundingBox())?.height ?? 0)).toBe(44)
    await expectMinTarget(freeSlot(grid, '12:00', 'Kurt 2'))
    await expectMinTarget(shown)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)

    await shown.tap()
    const drawer = page.locator('.MuiDrawer-root').getByLabel('Rezervace', { exact: true })
    await expect(drawer.getByText(booking.customer.name)).toBeVisible()
    await expectMinTarget(drawer.getByRole('button', { name: 'Přesunout' }))
    await drawer.getByRole('button', { name: 'Zavřít panel' }).tap()
    await expect(drawer).toHaveCount(0)
  } finally {
    await context.close()
    await cancelDesk(client, [booking.id])
  }
})

test.describe('who may see it (XC-3, XC-20, §12.1)', () => {
  const routes = (booking: string, day: Day) => {
    const date = day.date
    const startsAt = slotAt(day, H(9))
    const version = { expectedVersion: 0, expectedFeeMinor: 0 }
    return [
      ['GET', '/reception/calendar/activities', undefined],
      ['GET', `/reception/calendar/day?activityId=${SEED.squash}&date=${date}`, undefined],
      ['GET', `/reception/calendar/day/stamp?activityId=${SEED.squash}&date=${date}`, undefined],
      ['GET', `/reception/calendar/week?activityId=${SEED.squash}&resourceId=${squash(1)}&date=${date}`, undefined],
      [
        'GET',
        `/reception/calendar/week/stamp?activityId=${SEED.squash}&resourceId=${squash(1)}&date=${date}`,
        undefined,
      ],
      ['GET', `/reception/bookings/pay-later?activityId=${SEED.squash}&date=${date}`, undefined],
      ['GET', `/reception/bookings/${booking}`, undefined],
      ['GET', `/reception/bookings/${booking}/summary`, undefined],
      ['POST', `/reception/bookings/${booking}/move-preview`, { resourceId: squash(2), startsAt }],
      ['POST', `/reception/bookings/${booking}/no-show`, version],
      ['POST', `/reception/bookings/${booking}/cancel`, version],
    ] as const
  }

  test('sever staff on jih and a customer get 404; no token 401; sever staff sees only sever', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const day = await dayOf(client, addDays(centreToday(), 1))
    const booking = day.bookings[0]
    if (!booking) throw new Error('The seed fills tomorrow')

    const foreign = await centreClient(request, SEVER_RECEPTION)
    const customer = await centreClient(request, 'test-customer', 'jih', { staff: false })
    const nobody = await centreClient(request, null)
    for (const [method, path, body] of routes(booking.id, day)) {
      expect((await foreign.send(method, path, body)).status(), `foreign ${path}`).toBe(404)
      expect((await customer.send(method, path, body)).status(), `customer ${path}`).toBe(404)
      expect((await nobody.send(method, path, body)).status(), `no token ${path}`).toBe(401)
    }

    // On its own host: sever's sport only; a jih booking id and jih ids answer as unknown.
    const atSever = await centreClient(request, SEVER_RECEPTION, 'sever')
    const activities = await atSever.json<{ id: string; name: string }[]>('GET', '/reception/calendar/activities', 200)
    expect(activities.map((activity) => activity.name)).toEqual(['Tennis'])
    await expectApiError(await atSever.send('GET', `/reception/bookings/${booking.id}`), 404, 'NOT_FOUND')
    await expectApiError(
      await atSever.send('GET', `/reception/calendar/day?activityId=${SEED.squash}&date=${day.date}`),
      404,
      'NOT_FOUND',
    )

    await page.goto(calendarUrl({ booking: booking.id }, 'sever'))
    await signInStaff(page, SEVER_RECEPTION)
    // Sever's language is English.
    await expect(page.getByRole('group', { name: 'Day schedule: Tennis', exact: true })).toBeVisible()
    await expect(page.getByLabel('Booking', { exact: true }).getByText(/could not be loaded/)).toBeVisible()
    await expect(page.getByText(booking.customerName)).toHaveCount(0)
  })

  test('a platform admin holding an approved support grant is refused every reception route', async ({ request }) => {
    test.setTimeout(120_000)
    const admin = await centreClient(request, ADMIN)
    const client = await centreClient(request, RECEPTION)
    const day = await dayOf(client, addDays(centreToday(), 1))
    const booking = day.bookings[0]
    if (!booking) throw new Error('The seed fills tomorrow')

    const open = async () => {
      const grants = await admin.json<{ id: string; state: string }[]>('GET', '/support-grants', 200)
      for (const grant of grants) {
        if (grant.state === 'pending') await admin.json('POST', `/support-grants/${grant.id}/decline`, 200)
        if (grant.state === 'active') await admin.json('POST', `/support-grants/${grant.id}/revoke`, 200)
      }
    }
    await open()
    const platform = await platformApi(request)
    const centre = await platform.centre('jih')
    const created = await platform.send('POST', `/platform/centres/${centre.id}/support-requests`, {
      reason: `${QE_PREFIX}ověřuje, že podpora nevidí kalendář recepce.`,
    })
    expect(created.status()).toBe(201)
    const { id } = (await created.json()) as { id: string }
    await admin.json('POST', `/support-grants/${id}/approve`, 200, { hours: 24 })
    try {
      const support = await centreClient(request, 'test-platform-admin')
      // The grant is live: a read the grant allows answers.
      expect((await support.send('GET', `/customers/${PEOPLE.eva}/card`)).status()).toBe(200)
      for (const [method, path, body] of routes(booking.id, day))
        expect((await support.send(method, path, body)).status(), `support ${path}`).toBe(404)
    } finally {
      await open()
    }
  })
})

test('a stale hold leaves the grid without a write and its time can be booked; a closure arrives live (§2.7, §6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const admin = await centreClient(request, ADMIN)
  const quiet = await quietWeekday(client, 9)
  const customer = await centreClient(request, 'test-customer', 'jih', { staff: false })
  const held = await customer.json<{ orderId: string; bookings: { id: string }[] }>('POST', '/bookings', 201, {
    activityId: SEED.squash,
    items: [{ resourceId: squash(2), startsAt: slotAt(quiet, H(9)), minutes: 60 }],
  })
  const id = held.bookings[0]?.id ?? ''
  await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
  const grid = dayGrid(page)
  await expect(grid.locator('button.bk.held')).toBeVisible()

  // Only the hold's deadline passes: nothing writes the row, and the stamp still changes.
  psql(`UPDATE booking SET hold_expires_at = now() - interval '1 minute' WHERE id = '${id}'`)
  await expect(grid.locator('button.bk.held')).toHaveCount(0, { timeout: 5_000 })
  await expect(freeSlot(grid, '9:00', 'Kurt 2')).toBeAttached()
  const taken = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(2)] })
  await expect(block(grid, taken.customer.name)).toBeVisible({ timeout: 5_000 })

  // A closure over that booking: the closure block and the flag arrive through the stamp too.
  const closure = await admin.json<{ id: string }>('POST', '/resource-closures', 201, {
    resourceId: squash(2),
    startsOn: quiet.date,
    startsAtMinute: H(8),
    endsOn: quiet.date,
    endsAtMinute: H(11),
    reasonKind: 'other',
    reason: `${QE_PREFIX}živá uzavírka`,
  })
  try {
    await expect(grid.locator('.closure')).toHaveCount(1, { timeout: 5_000 })
    await expect(block(grid, taken.customer.name)).toHaveClass(/flag/)
  } finally {
    await admin.send('DELETE', `/resource-closures/${closure.id}`)
    await cancelDesk(client, [taken.id])
  }
  await expect(grid.locator('.closure')).toHaveCount(0, { timeout: 5_000 })
})

test('the week view books, updates live and moves across days (CAL-5, §2.7, G-R10)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 50)
  const first = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(5)] })
  const made = [first.id]
  try {
    await openCalendar(page, RECEPTION, {
      activity: SEED.squash,
      resource: squash(5),
      view: 'week',
      date: quiet.date,
    })
    const grid = page.getByRole('group', { name: 'Rozpis týdne: Kurt 5' })
    await expect(block(grid, first.customer.name)).toBeVisible()

    const later = await deskBook(client, { day: quiet, minute: H(11), courts: [squash(5)] })
    made.push(later.id)
    await expect(block(grid, later.customer.name)).toBeVisible({ timeout: 5_000 })
    await expect(block(grid, later.customer.name)).toHaveClass(/arrive/)

    // A slot of the week opens the dialog on that day and court.
    await grid.locator('button.plus').first().click()
    await expect(newBookingDialog(page).getByText('Squash · Kurt 5')).toBeVisible()
    await page.keyboard.press('Escape')

    // Move mode tints the week; a cell on another day is the target.
    await block(grid, first.customer.name).click()
    await bookingPanel(page).getByRole('button', { name: 'Přesunout' }).click()
    const target = grid.locator('button.plus.fit').last()
    await target.click()
    const dialog = page.getByRole('dialog', { name: 'Přesunout rezervaci' })
    await expect(dialog.getByText('Na', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Zpět' }).click()
    await bookingPanel(page).getByRole('button', { name: 'Zrušit přesun' }).click()
  } finally {
    await cancelDesk(client, made)
  }
})

test("another sport's booking on a shared court shows its name, and moves only within its sport (G-R5, §2.1, §2.4)", async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 50)
  const nohejbal = await dayOf(client, quiet.date, SEED.nohejbal)
  const booking = await deskBook(client, {
    activityId: SEED.nohejbal,
    day: nohejbal,
    minute: H(10),
    courts: [SEED.hriste],
  })
  try {
    const tenis = await dayOf(client, quiet.date, SEED.tenis)
    expect(tenis.bookings.map((b) => b.id)).toContain(booking.id)
    await openCalendar(page, RECEPTION, { activity: SEED.tenis, date: quiet.date })
    const grid = dayGrid(page, 'Tenis')
    const shown = block(grid, booking.customer.name)
    await expect(shown).toContainText('Nohejbal')
    await shown.click()
    await bookingPanel(page).getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Vyberte nový termín')).toBeVisible()
    await expect(grid.locator('button.plus.fit'), 'no Tenis court takes a Nohejbal booking').toHaveCount(0)
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/move-preview`, {
        resourceId: SEED.tenisKurt1,
        startsAt: slotAt(tenis, H(14)),
      }),
      400,
      'RESOURCE_NOT_FOR_ACTIVITY',
    )
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test('a change made elsewhere shows in the next hover card, not a cached one (CAL-2)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 50)
  const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
  try {
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
    await block(grid, booking.customer.name).hover()
    await expect(card.getByText(/9:00–10:00/)).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(card).toHaveCount(0)

    const startsAt = slotAt(quiet, H(11))
    const preview = await client.json<{ fingerprint: string }>(
      'POST',
      `/reception/bookings/${booking.id}/move-preview`,
      200,
      { resourceId: squash(1), startsAt },
    )
    await client.json('POST', `/reception/bookings/${booking.id}/move`, 200, {
      resourceId: squash(1),
      startsAt,
      expectedFingerprint: preview.fingerprint,
      expectedVersion: booking.version,
    })
    const moved = block(grid, booking.customer.name)
    await expect(moved).toHaveAccessibleName(/11:00–12:00/, { timeout: 5_000 })
    await moved.hover()
    await expect(card).toBeVisible()
    await expect(card.getByText(/11:00–12:00/)).toBeVisible({ timeout: 5_000 })
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test('the staff home is the calendar, the search has its key, answers are not cached, switching stays under 1 s (§11, NFR-2)', async ({
  page,
  request,
}) => {
  await page.goto(centreUrl('jih', '/admin'))
  await signInStaff(page, RECEPTION)
  await expect(page).toHaveURL(/\/calendar/)
  const nav = page.getByRole('navigation', { name: 'Recepce' }).getByRole('link')
  await expect(nav.first()).toHaveText('Kalendář')

  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('/')
  await expect(page.getByRole('combobox', { name: 'Hledat zákazníka' })).toBeFocused()
  await page.keyboard.press('Escape')

  const client = await centreClient(request, RECEPTION)
  const today = centreToday()
  const dayAnswer = await client.send('GET', `/reception/calendar/day?activityId=${SEED.squash}&date=${today}`)
  expect(dayAnswer.headers()['cache-control']).toContain('no-store')
  const answered = (await dayAnswer.json()) as Day
  const someone = answered.bookings[0]?.id ?? ''
  for (const path of [`/reception/bookings/${someone}`, `/reception/bookings/${someone}/summary`])
    expect((await client.send('GET', path)).headers()['cache-control']).toContain('no-store')

  // A day that was not prefetched: from the click until its answer is on screen.
  await page.goto(centreUrl('jih', `/calendar?activity=${SEED.squash}`))
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  const target = addDays(today, 1)
  const started = Date.now()
  await page.getByRole('button', { name: 'Další den' }).click()
  await expect(page).toHaveURL(new RegExp(`date=${target}`))
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  const switched = Date.now() - started
  expect(switched).toBeLessThan(1000)
})

test('the first paint stays under 1 s on a production build (§11, NFR-2)', async ({ page }) => {
  const url = centreUrl('jih', `/calendar?activity=${SEED.squash}`)
  await page.goto(url)
  await signInStaff(page, RECEPTION)
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  // A signed-in open, without the way through Keycloak.
  await page.goto(url)
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  const devServer = await page.evaluate(() => document.querySelector('script[src*="/@vite/client"]') !== null)
  test.skip(devServer, 'The 1 s budget is for a production build (owner, 2026-10-31): run with test-stack --preview.')
  const paint = await page.evaluate(
    () =>
      performance.getEntriesByType('paint').find((entry) => entry.name === 'first-contentful-paint')?.startTime ?? 0,
  )
  expect(paint).toBeGreaterThan(0)
  expect(paint).toBeLessThan(1000)
})

test("the unpaid mark names the centre's currency: sever is in euro (CAL-7)", async ({ page }) => {
  await page.goto(calendarUrl({}, 'sever'))
  await signInStaff(page, SEVER_RECEPTION)
  const legend = page.getByRole('list', { name: 'Legend' })
  await expect(legend.getByText('Unpaid')).toBeVisible()
  await expect(legend.getByText('€', { exact: true })).toBeVisible()
  await expect(legend.getByText('CZK')).toHaveCount(0)
})

test('loading and failure of the day: the skeleton, the error with a retry that works (G-R1)', async ({ page }) => {
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  await expect(dayGrid(page).locator('button.bk').first()).toBeVisible()
  const later = addDays(centreToday(), 20)
  let fail = true
  await page.route(/\/reception\/calendar\/day\?/, async (route) => {
    if (fail) await route.abort()
    else await route.continue()
  })
  await page.goto(calendarUrl({ activity: SEED.squash, date: later }))
  await expect(page.getByRole('alert').filter({ hasText: 'Kalendář se nepodařilo načíst.' })).toBeVisible({
    timeout: 15_000,
  })
  fail = false
  await page.getByRole('button', { name: 'Zkusit znovu' }).click()
  await expect(dayGrid(page)).toBeVisible()
})

test('below 1100 px with a mouse the panel is a drawer; "+" shows on hover; closed weekend mornings say so (G-R9, G-R6, fidelity 1, 6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 50)
  const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(1)] })
  try {
    await page.setViewportSize({ width: 1024, height: 800 })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const slot = freeSlot(grid, '12:00', 'Kurt 2')
    const plusOpacity = () => slot.evaluate((element) => getComputedStyle(element, '::after').opacity)
    await expect.poll(plusOpacity).toBe('0')
    await slot.hover()
    await expect.poll(plusOpacity).toBe('1')

    await block(grid, booking.customer.name).click()
    const drawer = page.locator('.MuiDrawer-root').getByLabel('Rezervace', { exact: true })
    await expect(drawer.getByText(booking.customer.name)).toBeVisible()
    await drawer.getByRole('button', { name: 'Zavřít panel' }).click()
    await expect(drawer).toHaveCount(0)

    // The page is usable again behind the closed drawer.
    await freeSlot(grid, '14:00', 'Kurt 3').click()
    await expect(newBookingDialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(newBookingDialog(page)).toHaveCount(0)
    await expect(page.getByText(/receptionCalendar\.|receptionBooking\./)).toHaveCount(0)

    await page.getByRole('radio', { name: 'Týden', exact: true }).click()
    const week = page.getByRole('group', { name: /^Rozpis týdne/ })
    await expect(week.locator('.ln.off').first()).toBeAttached()
    // The weekend's two mornings; a holiday in that week adds its own.
    await expect.poll(() => week.getByText('Zavřeno').count(), { timeout: 3_000 }).toBeGreaterThanOrEqual(2)
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test('at 1280 px the panel beside the grid keeps the clicked booking in view (G-R9, CAL-6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 50)
  const booking = await deskBook(client, { day: quiet, minute: H(20), courts: [squash(1)] })
  try {
    await page.setViewportSize({ width: 1280, height: 720 })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const shown = block(grid, booking.customer.name)
    await shown.click()
    await expect(bookingPanel(page).getByText(booking.customer.name)).toBeVisible()
    await page.waitForTimeout(500)
    await expect(shown).toBeInViewport({ ratio: 0.9, timeout: 2_000 })
  } finally {
    await cancelDesk(client, [booking.id])
  }
})

test('a 2560 px window: the calendar takes all the width and height beside the sidebar, other staff pages keep their cap', async ({
  page,
}) => {
  const today = centreToday()
  await stubClockAt(page, today, H(12) + 15)
  await page.setViewportSize({ width: 2560, height: 1440 })
  await openCalendar(page, RECEPTION, { activity: SEED.squash, date: today })
  const grid = dayGrid(page)
  await expect(grid.locator('.ln').first()).toBeAttached()

  // The sidebar's 232 px and the page's 24 px a side are all that is left out.
  const page2560 = 2560 - 232 - 24 * 2
  expect(Math.round((await grid.boundingBox())?.width ?? 0)).toBe(page2560)
  const row = (await grid.locator('.ln').first().boundingBox())?.height ?? 0
  expect(row).toBeGreaterThan(28)
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  expect(pageHeight).toBeLessThanOrEqual(1440)

  // A quarter of an hour into 12:00: the now line sits half a row below the 12:00 line.
  const noon = await grid.locator('.tl', { hasText: '12:00' }).boundingBox()
  const now = await grid.locator('.now').first().boundingBox()
  expect(Math.abs((now?.y ?? 0) - (noon?.y ?? 0) - row / 2)).toBeLessThanOrEqual(2)

  await block(grid, 'Lucie Horáková').first().click()
  await expect(bookingPanel(page).getByRole('button', { name: 'Zavřít panel' })).toBeVisible()
  await expect.poll(async () => Math.round((await grid.boundingBox())?.width ?? 0)).toBe(page2560 - 360 - 20)

  await page.getByRole('radio', { name: 'Týden', exact: true }).click()
  const week = page.getByRole('group', { name: /^Rozpis týdne/ })
  await expect(week.locator('.ln').first()).toBeAttached()
  await page.goto(centreUrl('jih', '/customers'))
  await expect(page.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()
  expect(Math.round((await page.locator('main').boundingBox())?.width ?? 0)).toBe(1640)
})

test('a phone-wide window with a mouse: the grid scrolls in its own box, the page never sideways (G-R9)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openCalendar(page, RECEPTION, { activity: SEED.squash })
  const grid = dayGrid(page)
  await expect(grid.locator('.ln').first()).toBeAttached()
  await expect
    .poll(() => grid.evaluate((element) => getComputedStyle(element.parentElement as Element).overflowX))
    .toBe('auto')
  await expectNoHorizontalScroll(page)

  await page.getByRole('radio', { name: 'Týden', exact: true }).click()
  await expect(
    page
      .getByRole('group', { name: /^Rozpis týdne/ })
      .locator('.ln')
      .first(),
  ).toBeAttached()
  await expectNoHorizontalScroll(page)
})
