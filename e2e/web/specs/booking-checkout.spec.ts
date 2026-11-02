import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

import { releaseHold } from '../support/benefit.ts'
import {
  blocksParam,
  bookUrl,
  cancelBookings,
  day,
  H,
  money,
  quoteOne,
  signInCustomerAt,
  SQUASH,
  squashKurt,
} from '../support/booking.ts'
import { type CentreClient, centreClient, centreInstant, SEED } from '../support/catalogue.ts'
import { psql } from '../support/db.ts'

// Checkout and confirmation of a two-court order (spec §4.5 BKG-2–BKG-5, BKG-10; design §18.3–§18.6 and the owner's
// per-court blocks): per-court lines with each court's own time, an add-on on one court, one confirmation with one
// QR per court, the browser's back button releasing the hold (plan T7 fix HIGH 1), and XC-7 parallel holds through the
// api. Windows: Squash D+10, Tenis Kurt 3 D+11 (free in the seed); everything made is cancelled or released.

const CUSTOMER = 'test-customer'
const options = { staff: false }

type Order = { bookings: { id: string; status: string; qrToken: string | null; lines: { kind: string }[] }[] }

test('two courts at their own times, an add-on on one, one QR per court (§18.5, §18.6, BKG-10)', async ({
  page,
  request,
}) => {
  const date = day(10)
  const customer = await centreClient(request, CUSTOMER, 'jih', options)
  const kurt1 = await quoteOne(customer, squashKurt(1), date, H(18), 60)
  const kurt3 = await quoteOne(customer, squashKurt(3), date, H(19), 90)
  await signInCustomerAt(
    page,
    CUSTOMER,
    bookUrl(
      SQUASH,
      date,
      'calendar',
      blocksParam([
        [squashKurt(1), H(18), 60],
        [squashKurt(3), H(19), 90],
      ]),
    ),
  )
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop() ?? ''
  let bookingIds: string[] = []
  try {
    await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
    await expect(page.getByText('Squash · 2 kurty')).toBeVisible()
    await expect(page.getByText(/^Kurty držíme ještě \d+:\d\d$/)).toBeVisible()
    await expect(page.getByText('Kurt 1 · 18:00–19:00', { exact: true })).toBeVisible()
    await expect(page.getByText('Kurt 3 · 19:00–20:30', { exact: true })).toBeVisible()
    await expect(page.getByText('Doplňky · Kurt 1')).toBeVisible()
    await expect(page.getByText('Doplňky · Kurt 3')).toBeVisible()
    await expect(page.getByText(money(kurt1 + kurt3), { exact: true })).toBeVisible()

    // Balls (Míče, 30 Kč) on Kurt 1 only: the first "Míče" row is Kurt 1's section.
    await page.getByText('Míče', { exact: true }).first().click()
    await expect(page.getByText(money(kurt1 + kurt3 + 3000), { exact: true })).toBeVisible()
    // Credit is on by default and would cover this; with it off the desk comes back (G-KC3).
    await page.getByRole('checkbox', { name: /^Kredit/ }).uncheck({ force: true })
    await expect(page.getByText('Na recepci při příchodu', { exact: true })).toBeVisible()

    await page.getByText('Na recepci při příchodu', { exact: true }).click()
    await page.getByRole('button', { name: 'Potvrdit rezervaci' }).click()
    await page.waitForURL(new RegExp(`/book/confirmed/${orderId}$`))
    await expect(page.getByRole('heading', { name: 'Rezervováno' })).toBeVisible()
    await expect(page.getByTestId('order-mark')).toHaveAttribute('data-moment', 'play')
    await expect(page.getByRole('img', { name: 'Kód pro recepci' })).toHaveCount(2)
    await expect(page.getByRole('heading', { name: 'Kurt 1 · 18:00–19:00' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Kurt 3 · 19:00–20:30' })).toBeVisible()
    await expect(page.getByText('Každý kurt má na recepci svůj kód.')).toBeVisible()

    const order = await customer.json<Order>('GET', `/me/orders/${orderId}`, 200)
    bookingIds = order.bookings.map((booking) => booking.id)
    expect(order.bookings.map((booking) => booking.status)).toEqual(['confirmed_unpaid', 'confirmed_unpaid'])
    expect(new Set(order.bookings.map((booking) => booking.qrToken)).size).toBe(2)
    expect(order.bookings.map((booking) => booking.lines.some((line) => line.kind === 'add_on'))).toEqual([true, false])
  } finally {
    if (bookingIds.length > 0) await cancelBookings(customer, bookingIds)
    else await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)
  }
})

test("the browser's back button from checkout releases the held courts (T7 fix HIGH 1, XC-12)", async ({
  page,
  request,
}) => {
  const url = bookUrl(
    SQUASH,
    day(10),
    'calendar',
    blocksParam([
      [squashKurt(2), H(10), 60],
      [squashKurt(4), H(11), 30],
    ]),
  )
  await signInCustomerAt(page, CUSTOMER, url)
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop() ?? ''
  const statuses = () =>
    psql(`SELECT string_agg(status::text, ',' ORDER BY status) FROM booking WHERE order_id = '${orderId}'`)
  try {
    expect(statuses()).toBe('held,held')
    await page.goBack()
    await expect(page).toHaveURL(/\/book\//)
    await expect.poll(statuses).toBe('expired,expired')
  } finally {
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)
  }
})

test("the order card's first line is not clipped by a card corner on the desktop", async ({ page, request }) => {
  const blocks = blocksParam([[squashKurt(2), H(10), 60]])
  await signInCustomerAt(page, CUSTOMER, bookUrl(SQUASH, day(10), 'calendar', blocks))
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop() ?? ''
  try {
    const clippedBy = await page.getByText(/^Kurt 2 · 60 min$/).evaluate((line) => {
      const clips: string[] = []
      for (let box = line.parentElement; box; box = box.parentElement) {
        const style = getComputedStyle(box)
        const reaches = box.getBoundingClientRect().left === line.getBoundingClientRect().left
        if (reaches && style.overflow !== 'visible' && style.borderTopLeftRadius !== '0px') clips.push(box.tagName)
      }
      return clips
    })
    expect(clippedBy).toEqual([])
  } finally {
    await releaseHold(request, CUSTOMER, orderId)
  }
})

test.describe('A reload is not leaving checkout', () => {
  const HELD = /^Kurt držíme ještě (\d+):(\d\d)$/
  // A little past the api's delay of a deferred release (DEFERRED_RELEASE_MS).
  const PAST_THE_DELAY_MS = 32_000
  // Longer than the service worker this replaced waited, which lost the hold here.
  const SLOW_DOCUMENT_MS = 6000

  const open = async (page: Page, kurt: number) => {
    await signInCustomerAt(
      page,
      CUSTOMER,
      bookUrl(SQUASH, day(10), 'calendar', blocksParam([[squashKurt(kurt), H(12), 60]])),
    )
    await page.getByRole('button', { name: 'Pokračovat' }).click()
    await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
    await expect(page.getByText(HELD)).toBeVisible()
    return page.url().split('/').pop() ?? ''
  }
  const statusOf = (orderId: string) => psql(`SELECT status FROM booking WHERE order_id = '${orderId}'`)
  const secondsLeft = async (page: Page) => {
    const [, minutes = '0', seconds = '0'] = HELD.exec((await page.getByText(HELD).textContent()) ?? '') ?? []
    return Number(minutes) * 60 + Number(seconds)
  }
  const release = async (request: APIRequestContext, orderId: string) => {
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    await customer.send('DELETE', `/bookings/orders/${orderId}/hold`)
  }
  const expiryOf = (orderId: string) =>
    psql(`SELECT hold_expires_at, original_hold_expires_at FROM booking WHERE order_id = '${orderId}'`)
  // The page went away: the hold ends with the delay, the time is free for a new hold, which ends the old row.
  const expectFreedAfterTheDelay = async (request: APIRequestContext, orderId: string, kurt: number) => {
    await expect
      .poll(() => psql(`SELECT original_hold_expires_at IS NOT NULL FROM booking WHERE order_id = '${orderId}'`))
      .toBe('t')
    expect(statusOf(orderId)).toBe('held')
    const customer = await centreClient(request, CUSTOMER, 'jih', options)
    const body = {
      activityId: SQUASH,
      items: [{ resourceId: squashKurt(kurt), startsAt: centreInstant(day(10), H(12)), minutes: 60 }],
    }
    await new Promise((resolve) => setTimeout(resolve, PAST_THE_DELAY_MS))
    const { orderId: next } = await customer.json<{ orderId: string }>('POST', '/bookings', 201, body)
    expect(statusOf(orderId)).toBe('expired')
    await customer.send('DELETE', `/bookings/orders/${next}/hold`)
  }

  test('a reload keeps the hold and the countdown, also when the page comes back slowly (XC-12)', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)
    const orderId = await open(page, 5)
    try {
      const before = psql(`SELECT hold_expires_at FROM booking WHERE order_id = '${orderId}'`)
      await page.reload()
      await expect(page.getByText(HELD)).toBeVisible()
      const left = await secondsLeft(page)
      expect(left).toBeGreaterThan(60)
      expect(expiryOf(orderId)).toBe(`${before}|`)
      await page.waitForTimeout(PAST_THE_DELAY_MS)
      expect(statusOf(orderId)).toBe('held')
      await expect(page.getByRole('heading', { name: 'Čas na dokončení vypršel' })).toHaveCount(0)
      expect(await secondsLeft(page)).toBeLessThan(left)

      // The document itself comes back slowly, as on a bad connection.
      await page.route(`**/book/checkout/${orderId}`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, SLOW_DOCUMENT_MS))
        await route.continue()
      })
      await page.reload()
      await expect(page.getByText(HELD)).toBeVisible()
      expect(expiryOf(orderId)).toBe(`${before}|`)
      expect(statusOf(orderId)).toBe('held')
    } finally {
      await release(request, orderId)
    }
  })

  test('closing the tab still releases, a moment later', async ({ page, request }) => {
    test.setTimeout(120_000)
    const orderId = await open(page, 6)
    // The context stays open without the tab, as the browser does when one tab of many closes.
    const other = await page.context().newPage()
    try {
      await page.close({ runBeforeUnload: true })
      await expectFreedAfterTheDelay(request, orderId, 6)
    } finally {
      await other.close()
      await release(request, orderId)
    }
  })

  test('navigating away to another page of the site still releases', async ({ page, request }) => {
    test.setTimeout(120_000)
    const orderId = await open(page, 5)
    try {
      await page.goto(new URL('/', page.url()).href)
      await expectFreedAfterTheDelay(request, orderId, 5)
    } finally {
      await release(request, orderId)
    }
  })

  test('a hold that really was released still says so after a reload', async ({ page, request }) => {
    const orderId = await open(page, 6)
    await release(request, orderId)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Čas na dokončení vypršel' })).toBeVisible()
  })
})

test('ten parallel holds of one court and time end with one winner (XC-7)', async ({ request }) => {
  // Tenis: pay later for everyone. test-customer-trusted owes a played booking from the seed (payments design §9).
  const users = ['test-customer', 'test-customer-watch']
  const clients: CentreClient[] = []
  for (const user of users) clients.push(await centreClient(request, user, 'jih', options))
  const body = {
    activityId: SEED.tenis,
    items: [{ resourceId: SEED.tenisKurt3, startsAt: centreInstant(day(11), H(17)), minutes: 60 }],
  }
  const senders = Array.from({ length: 10 }, (_, i) => clients[i % clients.length]).filter(
    (client): client is CentreClient => client !== undefined,
  )
  const answers = await Promise.all(senders.map((client) => client.send('POST', '/bookings', body)))
  const winners = answers.flatMap((answer, i) => (answer.status() === 201 ? [{ answer, client: senders[i] }] : []))
  try {
    expect(winners).toHaveLength(1)
    for (const answer of answers.filter((each) => each.status() !== 201)) {
      expect(answer.status()).toBe(409)
      expect(['SLOT_TAKEN', 'HOLD_LIMIT_REACHED']).toContain(((await answer.json()) as { code: string }).code)
    }
  } finally {
    for (const { answer, client } of winners) {
      const { orderId } = (await answer.json()) as { orderId: string }
      await client?.send('DELETE', `/bookings/orders/${orderId}/hold`)
    }
  }
})
