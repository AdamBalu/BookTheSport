import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import { restoringSquash, setEnabled } from '../support/benefit.ts'
import {
  blocksParam,
  bookUrl,
  day,
  freeCell,
  H,
  money,
  quoteOne,
  revealCourts,
  signInCustomerAt,
  SQUASH,
  squashKurt,
} from '../support/booking.ts'
import { centreClient, centreInstant, expectApiError, SEED } from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { quietWeekday } from '../support/reception.ts'

// The booking picker (spec §4.5 BKG-1, BKG-5, BKG-7, BKG-13–BKG-15; design §9, §18.7 and the owner's calendar
// redesign: one free block per court, each with its own time, one order, one day) on the real stack, real Keycloak
// sign-in, seeded jih. Every amount asserted is the api's own quote for the same caller (XC-8). Windows: D+8 and D+9
// (free in the seed); D+2 is the seed's sold-out Squash day, read only.

// A weekday with no squash booking yet (the shared pick): other specs and earlier tests take fixed courts and times.
const quietDay = async (request: APIRequestContext, from: number) =>
  quietWeekday(await centreClient(request, 'test-reception'), from)

const CUSTOMER = 'test-customer' // Studenti + Členové: group prices, pay later, court limit 4
const NO_GROUP = 'test-customer-watch' // no group: list price, no pay later on Squash, court limit 2 (jih default)

const options = { staff: false }

const SWIPE_STEPS = 12
const SWIPE_DISTANCE = 250
const SWIPE_SETTLE = 400
const SWIPE_EDGE = 24

test.describe('A time without a price', () => {
  // The seed's one on purpose: the winter clay list ends at 21:00 (until 30 April 2027, when the summer list takes over).
  test('the preview answers 200, the dock says "Bez ceny" and goes no further; the hold still refuses (BKG-5)', async ({
    page,
    request,
  }) => {
    const date = day(8)
    await signInCustomerAt(page, CUSTOMER, bookUrl(SEED.tenis, date, 'calendar'))
    const answer = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().endsWith('/api/booking/price'),
    )
    await freeCell(page, '21:00', 'Kurt 1').click()
    // A screen under 820 px folds the summary after a tap; open, it asks the price.
    await page.getByRole('button', { name: /1 kurt · zobrazit/ }).click()
    const response = await answer
    expect(response.status()).toBe(200)
    expect(await response.json()).toEqual({ priced: false, reason: 'no_price_row', date, minute: H(21) })

    const dock = page.getByRole('region', { name: 'Vaše rezervace' })
    await expect(dock.getByText('Bez ceny')).toBeVisible()
    await expect(dock.getByText('Tento termín zatím nemá cenu. Rezervujte ho na recepci.')).toBeVisible()
    await expect(dock.getByRole('button', { name: 'Pokračovat' })).toBeDisabled()

    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    await expectApiError(
      await customer.send('POST', '/bookings', {
        activityId: SEED.tenis,
        startsAt: centreInstant(date, H(21)),
        minutes: 60,
        resourceIds: [SEED.tenisKurt1],
      }),
      409,
      'PRICE_UNAVAILABLE',
    )
  })
})

test.describe('Prices per caller', () => {
  test('a guest sees the list price and a member the group price for the same chip (BKG-1, PRC-4)', async ({
    page,
    request,
  }) => {
    const date = day(8)
    const guestPrice = await quoteOne(await centreClient(request, null), squashKurt(1), date, H(18), 60)
    const memberPrice = await quoteOne(
      await centreClient(request, CUSTOMER, 'jih', options),
      squashKurt(1),
      date,
      H(18),
      60,
    )
    expect(memberPrice).toBeLessThan(guestPrice)

    const url = bookUrl(SQUASH, date, 'time_slots', '&minutes=60')
    await page.goto(url)
    await revealCourts(page, '18:00')
    await page
      .getByRole('button', { name: /^Kurt 1, 18:00/ })
      .first()
      .click()
    const summary = page.getByRole('region', { name: 'Vaše rezervace' })
    await expect(summary).toContainText('18:00–19:00')
    await expect(summary).toContainText('Kurt 1')
    await expect(summary).toContainText(money(guestPrice))
    await expect(page.getByRole('button', { name: 'Přihlásit se a pokračovat' })).toBeVisible()

    await signInCustomerAt(page, CUSTOMER, url)
    await revealCourts(page, '18:00')
    await page
      .getByRole('button', { name: /^Kurt 1, 18:00/ })
      .first()
      .click()
    await expect(summary).toContainText(money(memberPrice))
    const proceed = page.getByRole('button', { name: 'Pokračovat' })
    await expect(proceed).toBeVisible()
    await expectMinTarget(proceed)
  })

  test('the calendar and the courts with their free times fit a phone (BKG-14, XC-24)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(bookUrl(SQUASH, day(8), 'calendar'))
    await expect(page.getByRole('group', { name: 'Volné časy kurtů' })).toBeVisible()
    await expectNoHorizontalScroll(page)
    await page.goto(bookUrl(SQUASH, day(8), 'time_slots'))
    await expect(page.getByRole('button', { name: /volných kurtů,/ }).first()).toBeVisible()
    await revealCourts(page, '18:00')
    await expect(page.getByRole('button', { name: /^Kurt 6, / }).first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 2 })).toHaveCount(1)
    await expectNoHorizontalScroll(page)
    await page.setViewportSize({ width: 360, height: 800 })
    await expectNoHorizontalScroll(page)
  })
})

test.describe('A sold-out day', () => {
  for (const mode of ['time_slots', 'calendar'] as const) {
    test(`offers the nearest free times and another sport (${mode}, BKG-15)`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 }) // time slots: one column, the sold-out day alone
      await page.goto(bookUrl(SQUASH, day(2), mode))
      await expect(page.getByText('Nejbližší volné termíny')).toBeVisible()
      await expect(page.getByText('Badminton').first()).toBeVisible()
    })
  }
})

test.describe('Day columns in the time slots', () => {
  const dayName = (date: string) => {
    const [year = 0, month = 1, dayOfMonth = 1] = date.split('-').map(Number)
    const noon = new Date(Date.UTC(year, month - 1, dayOfMonth, 12))
    const weekday = new Intl.DateTimeFormat('cs', { weekday: 'short', timeZone: 'UTC' }).format(noon)
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${String(dayOfMonth)}. ${String(month)}.`
  }
  const column = (page: Page, date: string) => page.getByRole('region', { name: dayName(date) })
  const courtAt = (page: Page, date: string, kurt: number, time: string) =>
    column(page, date).getByRole('button', { name: new RegExp(`^Kurt ${String(kurt)}, ${time} `) })

  test('as many days as fit, the sold-out one a muted line beside usable ones (BKG-15)', async ({ page }) => {
    for (const [width, count] of [
      [1280, 3],
      [1440, 4],
      [2000, 5],
    ] as const) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(bookUrl(SQUASH, day(2), 'time_slots'))
      await expect(column(page, day(2)).getByText('Plno', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2 })).toHaveCount(count)
      await expect(column(page, day(3)).getByRole('button').first()).toBeVisible()
      await expectNoHorizontalScroll(page)
    }
  })

  test('Kurt 2 and Kurt 3 at 18:00 on a later column send the exact request', async ({ page, request }) => {
    const first = day(8)
    const date = day(9)
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, first, 'time_slots', '&minutes=60'))
    await revealCourts(column(page, date), '18:00')
    await courtAt(page, date, 2, '18:00').click()
    await courtAt(page, date, 3, '18:00').click()
    await expect(courtAt(page, date, 3, '18:00')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText(dayName(first))

    const hold = page.waitForRequest(
      (sent) => sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/bookings'),
    )
    await page.getByRole('button', { name: 'Pokračovat' }).click()
    const sent = (await hold).postDataJSON() as unknown
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    const orderId = page.url().split('/').pop() ?? ''
    expect((await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)).status()).toBe(204)
    expect(sent).toEqual({
      activityId: SQUASH,
      startsAt: centreInstant(date, H(18)),
      minutes: 60,
      resourceIds: [squashKurt(2), squashKurt(3)],
    })
  })

  test('a chip on another day replaces the selection, and the limit leaves other days open (§18.2)', async ({
    page,
  }) => {
    const first = day(8)
    const second = day(9)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signInCustomerAt(page, NO_GROUP, bookUrl(SQUASH, first, 'time_slots', '&minutes=60'))
    await revealCourts(column(page, first), '14:00')
    await courtAt(page, first, 1, '14:00').click()
    await revealCourts(column(page, first), '15:00')
    await courtAt(page, first, 2, '15:00').click()
    await revealCourts(column(page, first), '16:00')
    await expect(courtAt(page, first, 4, '16:00')).toBeDisabled()
    await revealCourts(column(page, second), '16:00')
    const other = courtAt(page, second, 4, '16:00')
    await expect(other).toBeEnabled()
    await other.click()
    await expect(other).toHaveAttribute('aria-pressed', 'true')
    await revealCourts(column(page, first), '16:00')
    await expect(courtAt(page, first, 4, '16:00')).toBeEnabled()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('[data-resource-id][aria-pressed="true"]')).toHaveCount(1)
    await expect(page).toHaveURL(new RegExp(`blocksDate=${second}`))
  })

  const mapOf = (page: Page) => page.getByRole('region', { name: 'Mapa kurtů' })
  const tile = (page: Page, kurt: number) =>
    mapOf(page).getByRole('button', { name: new RegExp(`^Kurt ${String(kurt)}`) })

  test('Kurt 2 and Kurt 3 picked on the map book together with the exact request (T22)', async ({ page, request }) => {
    const date = day(10)
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))

    await tile(page, 2).click()
    await tile(page, 3).click()
    await expect(tile(page, 3)).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(new RegExp(`pick=${squashKurt(2)}%2C${squashKurt(3)}`))
    const row = column(page, date).getByRole('group', { name: '18:00', exact: true })
    await expect(row.getByRole('button')).toHaveCount(2)
    await expect(row.getByRole('button', { expanded: false })).toHaveCount(0)
    await courtAt(page, date, 2, '18:00').click()
    await courtAt(page, date, 3, '18:00').click()

    const hold = page.waitForRequest(
      (sent) => sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/bookings'),
    )
    await page.getByRole('button', { name: 'Pokračovat' }).click()
    const sent = (await hold).postDataJSON() as unknown
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    const orderId = page.url().split('/').pop() ?? ''
    expect((await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)).status()).toBe(204)
    expect(sent).toEqual({
      activityId: SQUASH,
      startsAt: centreInstant(date, H(18)),
      minutes: 60,
      resourceIds: [squashKurt(2), squashKurt(3)],
    })
  })

  test('the picks survive a reload and a new length, and a court chosen outside them stays (T22)', async ({ page }) => {
    const date = day(10)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await revealCourts(column(page, date), '18:00')
    await courtAt(page, date, 5, '18:00').click()
    await tile(page, 2).click()
    const row = column(page, date).getByRole('group', { name: '18:00', exact: true })
    await expect(row.getByRole('button', { name: /^Kurt 5, / })).toHaveAttribute('aria-pressed', 'true')
    await expect(row.getByRole('button', { name: /^Kurt 2, / })).toBeVisible()
    await expect(row.getByRole('button', { name: /^Kurt 1, / })).toHaveCount(0)

    await page.reload()
    await expect(tile(page, 2)).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('radio', { name: '90 min' }).click()
    await expect(tile(page, 2)).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Zrušit výběr' }).click()
    await expect(tile(page, 2)).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', { name: /volných kurtů,/ }).first()).toBeVisible()
  })

  const FLOATING_WIDTHS = [1024, 1280, 1440, 1920, 2560]
  const boxOf = async (locator: Locator) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('Not on screen')
    return box
  }

  test('the window floats at the bottom right, and the last row of the rightmost column scrolls clear of it (T21)', async ({
    page,
  }) => {
    for (const width of FLOATING_WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(bookUrl(SQUASH, day(10), 'time_slots', '&minutes=60'))
      await expect(tile(page, 1)).toBeInViewport()
      const before = await boxOf(mapOf(page))
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
      })
      expect(await boxOf(mapOf(page))).toEqual(before)
      await expect(tile(page, 1)).toBeInViewport()
      const rows = page.locator('section:has(> [data-resource-ids]), [data-resource-ids]')
      const last = await boxOf(rows.last())
      expect(last.y + last.height).toBeLessThanOrEqual(before.y)
      await expectNoHorizontalScroll(page)
    }
  })

  test('the summary at its widest never touches the window, open or minimised (T22, T28)', async ({ page }) => {
    const date = day(10)
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    for (const kurt of [1, 2, 3, 4]) await tile(page, kurt).click()
    for (const kurt of [1, 2, 3, 4]) await courtAt(page, date, kurt, '18:00').click()
    const summary = page.getByRole('region', { name: 'Vaše rezervace' })
    await expect(summary).toBeVisible()

    const clear = async (width: number) => {
      await page.setViewportSize({ width, height: 900 })
      await expect
        .poll(async () => {
          // A resize can take either off screen for a moment: that is a poll to repeat, not a failure.
          const bar = await summary.boundingBox()
          const float = await page.locator('[data-open]').boundingBox()
          return bar !== null && float !== null && bar.x + bar.width <= float.x
        })
        .toBe(true)
    }
    for (const width of FLOATING_WIDTHS) await clear(width)
    await page.getByRole('button', { name: 'Minimalizovat mapu kurtů' }).click()
    await expectMinTarget(page.getByRole('button', { name: 'Mapa kurtů · 4' }))
    for (const width of FLOATING_WIDTHS) await clear(width)
  })

  test('one court is one band: the figure beside the button, no zones (both modes)', async ({ page, request }) => {
    await page.setViewportSize({ width: 1920, height: 1000 })
    const { date } = await quietDay(request, 11)
    const blocks = blocksParam([[squashKurt(2), H(18), 60]])
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'calendar', blocks))
    for (const mode of ['calendar', 'time_slots'] as const) {
      await page.goto(bookUrl(SQUASH, date, mode, blocks))
      const summary = page.getByRole('region', { name: 'Vaše rezervace' })
      const proceed = summary.getByRole('button', { name: 'Pokračovat' })
      const figure = summary.getByText(/^\d[\d\s]*Kč$/)
      await expect(figure).toBeVisible()
      await expect(summary.getByText('Celkem', { exact: true })).toHaveCount(0)
      await expectMinTarget(proceed)
      const [bar, button, price, corner] = await Promise.all([
        boxOf(summary),
        boxOf(proceed),
        boxOf(figure),
        boxOf(page.getByRole('button', { name: 'Sbalit' })),
      ])
      expect(bar.height).toBeCloseTo(116, 0)
      expect(price.x + price.width).toBeLessThanOrEqual(button.x)
      expect(price.y).toBeGreaterThanOrEqual(button.y)
      expect(price.y + price.height).toBeLessThanOrEqual(button.y + button.height)
      expect(button.y).toBeGreaterThanOrEqual(corner.y + corner.height)
    }
  })

  test('two courts have two zones: the rows, then the total over the button, clear of the minimise', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1000 })
    const blocks = blocksParam([
      [squashKurt(2), H(8), 60],
      [squashKurt(3), H(9), 60],
    ])
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, day(11), 'calendar', blocks))
    const summary = page.getByRole('region', { name: 'Vaše rezervace' })
    const proceed = summary.getByRole('button', { name: 'Pokračovat' })
    const hide = page.getByRole('button', { name: 'Sbalit' })
    await expectMinTarget(proceed)
    await expectMinTarget(hide)
    const [bar, button, corner, total, remove] = await Promise.all([
      boxOf(summary),
      boxOf(proceed),
      boxOf(hide),
      boxOf(summary.getByText('Celkem', { exact: true })),
      boxOf(summary.getByRole('button', { name: 'Odebrat Kurt 2' })),
    ])
    expect(total.y).toBeGreaterThanOrEqual(corner.y + corner.height)
    expect(button.y).toBeGreaterThanOrEqual(total.y + total.height)
    expect(button.x).toBeGreaterThan(remove.x + remove.width)
    expect(total.x).toBeCloseTo(button.x, 0)
    expect(bar.x + bar.width - (button.x + button.width)).toBeLessThanOrEqual(corner.width)
    expect(button.width).toBeLessThan(bar.width / 4)
  })

  test('minimised is remembered over a reload, the picks stay, and Escape works only inside (T21)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(bookUrl(SQUASH, day(10), 'time_slots', '&minutes=60'))
    await tile(page, 2).click()

    await page.locator('body').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('Escape')
    await expect(mapOf(page)).toBeVisible()

    await tile(page, 2).focus()
    await page.keyboard.press('Escape')
    const fab = page.getByRole('button', { name: 'Mapa kurtů · 1' })
    await expect(fab).toBeFocused()
    await expect(mapOf(page)).toHaveCount(0)

    await page.reload()
    await expect(fab).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`pick=${squashKurt(2)}`))
    await fab.click()
    await expect(tile(page, 2)).toHaveAttribute('aria-pressed', 'true')
  })

  test('below the window width the map stands in the page', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.goto(bookUrl(SQUASH, day(10), 'time_slots', '&minutes=60'))
    await expect(tile(page, 1)).toBeVisible()
    await page.evaluate(() => {
      window.scrollTo(0, 0)
    })
    await expect(page.locator('[data-open]')).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  })

  test('on a phone the day names scroll under the strip and the tab bar', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    const date = day(10)
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await expect(column(page, date).getByRole('button').first()).toBeVisible()
    const bar = page.getByRole('navigation').last()
    await expect(bar).toBeVisible()
    const coveredAt = await bar.evaluate(async (nav) => {
      const covered: number[] = []
      const end = document.documentElement.scrollHeight - window.innerHeight
      const onTop = (element: Element, x: number, y: number) => element.contains(document.elementFromPoint(x, y))
      for (let y = 0; y <= end; y += 12) {
        window.scrollTo(0, y)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const { width, top } = nav.getBoundingClientRect()
        if (!onTop(nav, width / 2, top + 2)) covered.push(y)
        const strip = document.querySelector('[data-shown="true"]')
        if (strip) {
          const box = strip.getBoundingClientRect()
          if (box.top === 0 && !onTop(strip, width / 2, box.height / 2)) covered.push(y)
        }
      }
      return covered
    })
    expect(coveredAt).toEqual([])
    await context.close()
  })

  test('on a phone the map becomes a strip past it and toggles the same (T24)', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    const date = day(10)
    await page.goto(bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await expect(tile(page, 1)).toBeVisible()
    await expect(column(page, date).getByRole('button').first()).toBeVisible()
    const strip = page.getByRole('group', { name: 'Mapa kurtů' })
    await expect(strip).toHaveCount(0)

    const top = await column(page, date).evaluate((section) => section.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => {
      window.scrollTo(0, y + 100)
    }, top)
    await expect(strip).toBeVisible()
    const toggle = strip.getByRole('button', { name: 'Kurt 2' })
    await expectMinTarget(toggle)
    // A finger, where the toggle is: Playwright's tap first asks the browser to scroll the sticky strip "into view", which
    // now and then scrolls the page back above the rows and so hides it.
    await expect.poll(async () => (await toggle.boundingBox())?.y).toBeGreaterThanOrEqual(0)
    const box = await toggle.boundingBox()
    await page.touchscreen.tap((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(new RegExp(`pick=${squashKurt(2)}`))
    await expectNoHorizontalScroll(page)
    await context.close()
  })

  // A real finger: CDP touch events go through the browser's own gesture recognition, as on a phone. Playwright's tap has no
  // swipe, and a synthesized scroll gesture moved nothing here, on or off the map.
  const swipeUp = async (page: Page, from: { x: number; y: number }) => {
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: from.x, y }] })
    await touch('touchStart', from.y)
    for (let step = 1; step <= SWIPE_STEPS; step += 1) {
      await touch('touchMove', from.y - (SWIPE_DISTANCE * step) / SWIPE_STEPS)
      await page.waitForTimeout(16)
    }
    await touch('touchEnd')
    await cdp.detach()
    // The fling after a finger lets go would undo a scroll made during it.
    await page.waitForTimeout(SWIPE_SETTLE)
  }
  const centreOf = async (locator: Locator) => {
    const { x, y, width, height } = await boxOf(locator)
    return { x: x + width / 2, y: y + height / 2 }
  }
  const pageScroll = (page: Page) => page.evaluate(() => window.scrollY)
  const backToTop = async (page: Page) => {
    await page.evaluate(() => {
      window.scrollTo(0, 0)
    })
    await expect.poll(() => pageScroll(page)).toBe(0)
  }

  test('on a phone a swipe from the map scrolls the page and picks nothing; a tap still picks (owner 2026-11-02)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })
    const page = await context.newPage()
    await page.goto(bookUrl(SQUASH, day(10), 'time_slots', '&minutes=60'))
    await expect(tile(page, 1)).toBeVisible()

    const starts = [tile(page, 1), tile(page, 2), mapOf(page).getByText('Mapa kurtů'), mapOf(page).locator('p').last()]
    for (const start of starts) {
      await backToTop(page)
      await swipeUp(page, await centreOf(start))
      await expect.poll(() => pageScroll(page)).toBeGreaterThan(100)
    }
    await expect(mapOf(page).locator('[aria-pressed="true"]')).toHaveCount(0)
    await expect(page).not.toHaveURL(/pick=/)

    await backToTop(page)
    const { x, y } = await centreOf(tile(page, 1))
    await page.touchscreen.tap(x, y)
    await expect(tile(page, 1)).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(new RegExp(`pick=${squashKurt(1)}`))
    await context.close()
  })

  test('on a touch screen the floating window scrolls itself and the page behind it stays put', async ({ browser }) => {
    const date = day(10)
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1100, height: 800 } })
    const page = await context.newPage()
    await page.goto(bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await expect(tile(page, 1)).toBeVisible()
    const row = column(page, date).getByRole('button').first()
    await expect(row).toBeVisible()

    await swipeUp(page, await centreOf(row))
    await expect.poll(() => pageScroll(page)).toBeGreaterThan(100)

    // With the whole list in view, and then on a screen too low for it: the list moves to its end, the page never.
    await backToTop(page)
    await swipeUp(page, await centreOf(tile(page, 1)))
    expect(await pageScroll(page)).toBe(0)

    await page.setViewportSize({ width: 1100, height: 420 })
    await expect(tile(page, 1)).toBeInViewport()
    const listScroll = () =>
      tile(page, 1).evaluate((element) => {
        let scroller: Element | null = element
        while (scroller && getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement
        return scroller?.scrollTop ?? -1
      })
    const { x, y, width, height } = await boxOf(mapOf(page))
    const inList = { x: x + width / 2, y: y + height - SWIPE_EDGE }
    await swipeUp(page, inList)
    await expect.poll(listScroll).toBeGreaterThan(0)
    await swipeUp(page, inList)
    expect(await pageScroll(page)).toBe(0)
    await context.close()
  })

  test('another sport starts without picks, and one court shows no map', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(bookUrl(SQUASH, day(10), 'time_slots', `&pick=${squashKurt(2)}`))
    await expect(tile(page, 2)).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Sport' }).click()
    await page.getByRole('option', { name: 'Nohejbal' }).click()
    await expect(page.getByRole('heading', { name: 'Nohejbal' })).toBeVisible()
    await expect(page).not.toHaveURL(/pick=/)
    await expect(mapOf(page)).toHaveCount(0)
  })

  test('on a phone the hour labels scroll under the tab bar, and the summary stays above it', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await signInCustomerAt(
      page,
      CUSTOMER,
      bookUrl(SQUASH, day(10), 'calendar', blocksParam([[squashKurt(2), H(18), 60]])),
    )
    const bar = page.getByRole('navigation').last()
    await expect(page.getByRole('button', { name: 'Pokračovat' })).toBeVisible()
    const coveredAt = await bar.evaluate(async (nav) => {
      const covered: number[] = []
      const end = document.documentElement.scrollHeight - window.innerHeight
      for (let y = 0; y <= end; y += 24) {
        window.scrollTo(0, y)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const { left, top, height } = nav.getBoundingClientRect()
        if (!nav.contains(document.elementFromPoint(left + 16, top + height / 2))) covered.push(y)
      }
      return covered
    })
    expect(coveredAt).toEqual([])
    await expect(page.getByRole('button', { name: 'Pokračovat' })).toBeVisible()
    await context.close()
  })

  test('a phone gets 52 px buttons in one column, three chips across, and the summary shows its action', async ({
    browser,
  }) => {
    for (const width of [360, 390]) {
      const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width, height: 844 } })
      const page = await context.newPage()
      await page.goto(bookUrl(SQUASH, day(8), 'time_slots'))
      await expect(page.getByRole('heading', { level: 2 })).toHaveCount(1)
      const height = (button: Locator) => button.evaluate((element) => (element as HTMLElement).offsetHeight)
      expect(await height(page.getByRole('button', { name: /volných kurtů,/ }).first())).toBe(52)
      await revealCourts(page, '18:00')
      const kurt = (n: number) => page.getByRole('button', { name: new RegExp(`^Kurt ${String(n)}, `) }).first()
      const [first, third, fourth] = await Promise.all([kurt(1), kurt(3), kurt(4)].map((chip) => chip.boundingBox()))
      expect(await height(kurt(1))).toBe(52)
      expect(third?.y).toBe(first?.y)
      expect(fourth?.y).toBeGreaterThan(first?.y ?? 0)
      await expectNoHorizontalScroll(page)

      await kurt(2).tap()
      await expect(page.getByRole('button', { name: 'Pokračovat' })).toBeVisible()
      await context.close()
    }
  })

  test('Badminton states no surface and still has its court map, with names alone (owner 2026-10-31)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.goto(bookUrl(SEED.badminton, day(8), 'time_slots'))
    const court = page.getByRole('region', { name: 'Mapa kurtů' }).getByRole('button', { name: 'Kurt 2', exact: true })
    await court.tap()
    await expect(court).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^Kurt 2, / }).first()).toBeVisible()
    await context.close()
  })
})

test.describe('Switching days', () => {
  for (const mode of ['time_slots', 'calendar'] as const) {
    test(`shows no skeleton for a fast answer (${mode})`, async ({ page }) => {
      await page.goto(bookUrl(SQUASH, day(7), mode))
      await expect(page.getByRole('group', { name: 'Den' }).getByRole('button').first()).toBeVisible()
      await page.waitForTimeout(800)
      await page.evaluate(() => {
        const state = { busy: 0 }
        Object.assign(window, { skeletonFrames: state })
        const tick = () => {
          const shown = [...document.querySelectorAll('[role="status"][aria-busy="true"]')].some(
            (element) => getComputedStyle(element).visibility === 'visible',
          )
          if (shown) state.busy += 1
          requestAnimationFrame(tick)
        }
        tick()
      })
      await page.getByRole('group', { name: 'Den' }).getByRole('button').nth(1).click()
      await page.waitForTimeout(600)
      const frames = await page.evaluate(
        () => (window as unknown as { skeletonFrames: { busy: number } }).skeletonFrames.busy,
      )
      expect(frames).toBe(0)
    })
  }
})

test.describe('Free blocks on several courts', () => {
  // The first column is the linked day.
  const kurtAt = (page: Page, kurt: number, time: string) =>
    page.getByRole('button', { name: new RegExp(`^Kurt ${String(kurt)}, ${time} `) }).first()

  test('Kurt 2 and Kurt 3 at 18:00 from the time slots make one order, and a time moves within its court', async ({
    page,
    request,
  }) => {
    const date = day(9)
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    const each = await quoteOne(customer, squashKurt(2), date, H(18), 60)
    const other = await quoteOne(customer, squashKurt(3), date, H(18), 60)
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await page.setViewportSize({ width: 1600, height: 1000 })

    await revealCourts(page, '17:00')
    await kurtAt(page, 2, '17:00').click()
    await revealCourts(page, '18:00')
    await kurtAt(page, 2, '18:00').click() // the same court: moves
    await expect(kurtAt(page, 2, '18:00')).toHaveAttribute('aria-pressed', 'true')
    await expect(kurtAt(page, 2, '17:00')).toHaveCount(0) // nothing chosen there any more: its row closed
    await kurtAt(page, 3, '18:00').click()
    await expect(page.getByText('Kurt 2 · 18:00–19:00', { exact: true })).toBeVisible()
    await expect(page.getByText('Kurt 3 · 18:00–19:00', { exact: true })).toBeVisible()
    await expect(page.getByText(money(each + other), { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Pokračovat' }).click()
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    const orderId = page.url().split('/').pop() ?? ''
    try {
      await expect(page.getByText('Squash · 2 kurty')).toBeVisible()
    } finally {
      expect((await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)).status()).toBe(204)
    }
  })

  test('at the limit of 2 the other courts are disabled and the summary says why (§18.2, jih default 2)', async ({
    page,
    request,
  }) => {
    const { date } = await quietDay(request, 9)
    await signInCustomerAt(page, NO_GROUP, bookUrl(SQUASH, date, 'time_slots', '&minutes=60'))
    await page.setViewportSize({ width: 1600, height: 1000 })
    await revealCourts(page, '14:00')
    await kurtAt(page, 1, '14:00').click()
    await revealCourts(page, '15:00')
    await kurtAt(page, 2, '15:00').click()
    await expect(page.getByText('Najednou můžete vybrat nejvýš 2 kurty.')).toBeVisible()
    await revealCourts(page, '16:00')
    await expect(kurtAt(page, 4, '16:00')).toBeDisabled()
    await expect(kurtAt(page, 1, '16:00')).toBeEnabled()
  })

  test('two courts at different times make one order and open one checkout (§18, owner redesign)', async ({
    page,
    request,
  }) => {
    const date = day(9)
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    const kurt1 = await quoteOne(customer, squashKurt(1), date, H(18), 60)
    const kurt3 = await quoteOne(customer, squashKurt(3), date, H(19), 30)
    await page.setViewportSize({ width: 1600, height: 1000 }) // see the floating-summary test below
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, date, 'calendar'))

    await freeCell(page, '18:00', 'Kurt 1').click() // a 30-min block
    await freeCell(page, '18:30', 'Kurt 1').click() // after it: extends to 19:00
    await freeCell(page, '19:00', 'Kurt 3').click() // another court, another time
    await expect(page.getByText('Kurt 1 · 18:00–19:00', { exact: true })).toBeVisible()
    await expect(page.getByText('Kurt 3 · 19:00–19:30', { exact: true })).toBeVisible()
    await expect(page.getByText(money(kurt1 + kurt3), { exact: true })).toBeVisible()
    await expect(page).toHaveURL(/blocks=/)

    await page.getByRole('button', { name: 'Pokračovat' }).click()
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    const orderId = page.url().split('/').pop() ?? ''
    try {
      await expect(page.getByText('Squash · 2 kurty')).toBeVisible()
      await expect(page.getByText('Kurt 1 · 18:00–19:00', { exact: true })).toBeVisible()
      await expect(page.getByText('Kurt 3 · 19:00–19:30', { exact: true })).toBeVisible()
    } finally {
      expect((await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)).status()).toBe(204)
    }
  })

  test('the floating summary leaves every free evening cell tappable on a 1280×720 desktop (e6e730f)', async ({
    page,
  }) => {
    // The floating summary keeps room under the page and, on a screen under 820 px, folds to a pill after a tap.
    test.setTimeout(20_000)
    await signInCustomerAt(
      page,
      CUSTOMER,
      bookUrl(SQUASH, day(9), 'calendar', blocksParam([[squashKurt(1), H(18), 60]])),
    )
    await freeCell(page, '19:00', 'Kurt 3').click({ timeout: 5_000 })
    await expect(freeCell(page, '19:00', 'Kurt 3')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /2 kurty · zobrazit/ }).click()
    await expect(page.getByText('Kurt 3 · 19:00–19:30', { exact: true })).toBeVisible()
    // Fixed at the viewport's bottom centre (owner 2026-10-31).
    const summary = page.getByRole('region', { name: 'Vaše rezervace' })
    const bar = await summary.locator('xpath=ancestor::*[@aria-live="polite"][1]/*[1]').boundingBox()
    expect(Math.abs((bar?.x ?? 0) + (bar?.width ?? 0) / 2 - 640)).toBeLessThanOrEqual(1)
  })

  test('a third court over the limit of 2 is refused with a toast (§18.2, jih default 2)', async ({ page }) => {
    const url = bookUrl(
      SQUASH,
      day(9),
      'calendar',
      blocksParam([
        [squashKurt(1), H(14), 60],
        [squashKurt(2), H(15), 60],
      ]),
    )
    await signInCustomerAt(page, NO_GROUP, url)
    await expect(page.getByText('Kurt 2 · 15:00–16:00', { exact: true })).toBeVisible()
    await freeCell(page, '16:00', 'Kurt 4').click()
    await expect(page.getByText('Najednou můžete vybrat nejvýš 2 kurty.')).toBeVisible()
    await expect(page.getByText(/^Kurt 4 ·/)).toHaveCount(0)
  })
})

test.describe('The calendar has no court map (owner 2026-11-01)', () => {
  const map = (page: Page) => page.getByRole('region', { name: 'Mapa kurtů' })

  test('the map stays in Časy, and its picks outlive the switch to Kalendář and back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(bookUrl(SQUASH, day(10), 'time_slots'))
    await map(page)
      .getByRole('button', { name: /^Kurt 2/ })
      .click()
    await expect(page).toHaveURL(/pick=/)

    await page.getByRole('radio', { name: 'Kalendář' }).click()
    await expect(map(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Mapa kurtů/ })).toHaveCount(0)

    await page.getByRole('radio', { name: 'Časy' }).click()
    await expect(map(page).getByRole('button', { name: /^Kurt 2/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('on a phone Kalendář has no map button either', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.goto(bookUrl(SQUASH, day(10), 'calendar'))
    await expect(page.getByRole('radio', { name: 'Kalendář' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Mapa kurtů/ })).toHaveCount(0)
    await context.close()
  })
})

test.describe('The calendar with a real mouse', () => {
  const centre = async (page: Page, time: string, court: string) => {
    const box = await freeCell(page, time, court).boundingBox()
    return { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 }
  }

  test('a plain left click selects on the first press after a drag and a right-click (owner 2026-10-31)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 })
    await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, day(9), 'calendar'))
    const from = await centre(page, '14:00', 'Kurt 1')
    const to = await centre(page, '15:00', 'Kurt 1')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 5 })
    await page.mouse.up()
    await expect(freeCell(page, '15:00', 'Kurt 1')).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/blocks=/)

    await freeCell(page, '14:30', 'Kurt 1').click({ button: 'right' })
    await expect(freeCell(page, '14:30', 'Kurt 1')).toHaveAttribute('aria-pressed', 'false')

    await freeCell(page, '10:00', 'Kurt 3').click()
    await expect(freeCell(page, '10:00', 'Kurt 3')).toHaveAttribute('aria-pressed', 'true')
  })
})

test.describe('Who cannot book online', () => {
  const blocked = async (request: Parameters<typeof centreClient>[0], user: string, status: number, code: string) => {
    const client = await centreClient(request, user, 'jih', options)
    await expectApiError(
      await client.send('POST', '/bookings', {
        activityId: SQUASH,
        items: [{ resourceId: squashKurt(5), startsAt: centreInstant(day(9), H(9)), minutes: 60 }],
      }),
      status,
      code,
    )
  }

  test('a customer in debt sees what they owe and the api refuses the hold (BKG-13)', async ({ page, request }) => {
    await signInCustomerAt(page, 'test-customer-debt', bookUrl(SQUASH, day(9), 'calendar'))
    await expect(page.getByText('Dlužíte 150 Kč. Online rezervovat můžete po zaplacení.')).toBeVisible()
    await blocked(request, 'test-customer-debt', 409, 'BOOKING_BLOCKED_DEBT')
  })

  test('a repeat late canceller is sent to the reception (BKG-7)', async ({ page, request }) => {
    await signInCustomerAt(page, 'test-customer-limited', bookUrl(SQUASH, day(9), 'time_slots'))
    await expect(page.getByText(/^Máte 2 pozdní storna\. Teď rezervujte na recepci\./)).toBeVisible()
    await blocked(request, 'test-customer-limited', 409, 'BOOKING_BLOCKED_LIMIT')
  })

  test('a sport without pay later or a card for this customer must be booked at the reception (BKG-5, prepay)', async ({
    page,
    request,
  }) => {
    // MultiSport covers Squash since the benefit-cards seed, and a card would let this customer finish (design §2.4).
    // jih takes online payment since Payments, so the sport goes offline for this too.
    await restoringSquash(request, async (admin, provider) => {
      await setEnabled(admin, provider.id, false)
      await admin.json('PATCH', `/catalogue/activities/${SEED.squash}`, 200, {
        paymentMethods: [],
      })
      try {
        await signInCustomerAt(page, NO_GROUP, bookUrl(SQUASH, day(9), 'time_slots', '&minutes=60'))
        await revealCourts(page, '9:00')
        await page
          .getByRole('button', { name: /^Kurt 1, 9:00/ })
          .first()
          .click()
        await expect(page.getByText(/potřeba zaplatit předem/)).toBeVisible()
        await blocked(request, NO_GROUP, 409, 'ONLINE_PAYMENT_UNAVAILABLE')
      } finally {
        await admin.json('PATCH', `/catalogue/activities/${SEED.squash}`, 200, {
          paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
        })
      }
    })
  })

  test('a customer blocked by staff is told to book at the reception, never shown late cancels (customers block)', async ({
    page,
    request,
  }) => {
    await signInCustomerAt(page, 'test-customer-blocked', bookUrl(SQUASH, day(9), 'calendar'))
    await expect(page.getByRole('status').filter({ hasText: /recepci/ })).toBeVisible()
    await expect(page.getByText(/pozdních storen|pozdní storn/)).toHaveCount(0)
    await blocked(request, 'test-customer-blocked', 409, 'BOOKING_BLOCKED')
  })
})
