import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import {
  blocksParam,
  bookUrl,
  cancelBookings,
  confirmOrder,
  day,
  H,
  holdOrder,
  signInCustomerAt,
  SQUASH,
  squashKurt,
} from '../support/booking.ts'
import { type CentreClient, centreClient } from '../support/catalogue.ts'
import { usesToken } from '../support/css-token.ts'
import { psql } from '../support/db.ts'
import { centreUrl } from '../support/stack.ts'

// Credit at checkout, on bookings and on a debt (credit design §11, G-KC3), on the seeded figures. Money moves on the
// running stack, so each case asserts what changed from what the api said first, and cancels what it made. Windows:
// Squash D+13 and D+14 in the evening. A stack whose test-customer-debt has spent the seeded credit skips that case, the
// limited customer tops up only once, and a refund of the card part lands on credit, so credit + card skips once the
// balance covers its four courts: reseed for a clean run.

const customer = { staff: false }
const FOUR_COURTS_MINOR = 240000

type Wallet = { balanceMinor: number; availableMinor: number; debtMinor: number; depositMinor: number | null }
type Detail = {
  id: string
  orderId: string
  status: string
  totalMinor: number
  creditMinor: number
  gatewayMinor: number
}
type Quote = { totalMinor: number; checkout: { credit: { drawMinor: number; spendableMinor: number } | null } }
type Held = { holdExpiresAt: string; pendingPayment: { paymentId: string; creditDrawMinor: number } | null }

const figure = (minor: number) => `${new Intl.NumberFormat('cs-CZ').format(minor / 100).replace(/\s/g, '\\s')}\\sKč`
const exact = (text: string) => new RegExp(`^${text}$`)

const client = (request: APIRequestContext, user: string) => centreClient(request, user, 'jih', customer)
const walletOf = (api: CentreClient) => api.json<Wallet>('GET', '/me/wallet', 200)

const orderIdOf = (page: Page) => page.url().split('/').pop() ?? ''

// Squash books 14 days ahead, and a later day in the URL lands on the last one. Two courts of 120 min from 19:00 need the
// centre open to 21:00, which a seeded holiday is not (17. 11. closes at 20:00): step back to the nearest day that is.
const SQUASH_HORIZON_DAYS = 14
const EVENING_END_MINUTE = 21 * 60
const eveningDay = (days: number) => {
  for (let back = 0; back < 7; back += 1) {
    const date = day(Math.min(days, SQUASH_HORIZON_DAYS) - back)
    const short = psql(`SELECT count(*) FROM catalogue_opening_exception e JOIN centre c ON c.id = e.centre_id
      WHERE c.slug = 'jih' AND e.resource_id IS NULL AND e.deleted_at IS NULL AND '${date}' BETWEEN e.date_from AND e.date_to
      AND (e.closes_minute IS NULL OR e.closes_minute < ${String(EVENING_END_MINUTE)})`)
    if (short === '0') return date
  }
  throw new Error('No evening open to 21:00 in the last week of the horizon.')
}

// Opens the checkout of these courts from the picker's own URL, through the sign-in on the first visit.
const openCheckout = async (
  page: Page,
  user: string,
  date: string,
  courts: number[],
  minutes: number,
  signIn = true,
) => {
  const url = bookUrl(SQUASH, date, 'calendar', blocksParam(courts.map((n) => [squashKurt(n), H(19), minutes])))
  if (signIn) await signInCustomerAt(page, user, url)
  else await page.goto(url)
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
}

const bookingsOfOrder = async (api: CentreClient, orderId: string) =>
  (await api.json<{ bookings: Detail[] }>('GET', `/me/orders/${orderId}`, 200)).bookings

const tile = (page: Page) => page.getByRole('checkbox', { name: /^Kredit/ })

test.describe('credit at checkout', () => {
  test('paid wholly from credit: no other method, the button says so, the detail reads one line', async ({
    page,
    request,
  }) => {
    const api = await client(request, 'test-customer')
    const before = await walletOf(api)
    await page.setViewportSize({ width: 375, height: 800 })
    await openCheckout(page, 'test-customer', day(13), [1], 60)
    const orderId = orderIdOf(page)
    const { price } = await api.json<{ price: Quote }>('GET', `/bookings/orders/${orderId}`, 200)
    expect(price.checkout.credit?.drawMinor).toBe(price.totalMinor)

    await expect(tile(page)).toBeChecked()
    await expect(page.getByText(exact(`Kredit · zůstatek ${figure(before.balanceMinor)}`))).toBeVisible()
    await expect(page.getByText(exact(`Použije ${figure(price.totalMinor)}`))).toBeVisible()
    await expect(page.getByRole('radio', { name: /Karta nebo převod|Na recepci/ })).toHaveCount(0)
    const box = await page.locator('label', { has: tile(page) }).boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect
        .poll(() => usesToken(page, 'button[type=submit]', 'backgroundColor', '--mui-palette-primary-main'))
        .toBe(true)
      await expect
        .poll(() =>
          usesToken(page, 'label:has(input[type=checkbox]:checked)', 'backgroundColor', '--mui-palette-accentTint'),
        )
        .toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }

    await tile(page).uncheck({ force: true })
    await expect(page.getByRole('radio', { name: /Karta nebo převod/ })).toBeVisible()
    await expect(page.getByRole('button', { name: exact(`Zaplatit ${figure(price.totalMinor)}`) })).toBeVisible()
    await tile(page).check({ force: true })

    await page.getByRole('button', { name: exact(`Zaplatit kreditem ${figure(price.totalMinor)}`) }).click()
    await page.waitForURL(/\/book\/confirmed\//)
    const [booking] = await bookingsOfOrder(api, orderId)
    if (!booking) throw new Error('The order has no booking.')
    try {
      expect(booking).toMatchObject({ status: 'confirmed_paid', creditMinor: price.totalMinor, gatewayMinor: 0 })
      expect((await walletOf(api)).balanceMinor).toBe(before.balanceMinor - price.totalMinor)
      await page.goto(centreUrl('jih', `/bookings/${booking.id}`))
      await expect(page.getByText(exact(`Zaplaceno kreditem · ${figure(price.totalMinor)}`))).toBeVisible()
    } finally {
      await cancelBookings(api, [booking.id])
    }
    expect((await walletOf(api)).balanceMinor).toBe(before.balanceMinor)
  })

  test('credit + card on the gateway: the hold stands past 30 s, resume says the draw, both lines on the detail', async ({
    page,
    request,
  }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    test.setTimeout(180_000)
    const api = await client(request, 'test-customer')
    const before = await walletOf(api)
    test.skip(before.availableMinor >= FOUR_COURTS_MINOR, 'the balance covers the four courts: reseed the stack')
    await openCheckout(page, 'test-customer', eveningDay(14), [1, 2, 3, 4], 120)
    const orderId = orderIdOf(page)
    const held = await api.json<Held & { price: Quote }>('GET', `/bookings/orders/${orderId}`, 200)
    const draw = held.price.checkout.credit?.drawMinor ?? 0
    const rest = held.price.totalMinor - draw
    expect(draw).toBe(before.availableMinor)
    expect(rest).toBeGreaterThan(0)

    await expect(page.getByText(exact(`Použije ${figure(draw)}`))).toBeVisible()
    await expect(page.getByText(exact(`−${figure(draw)}`))).toBeVisible()
    await expect(page.getByText('Zbývá doplatit')).toBeVisible()
    await page.getByRole('button', { name: exact(`Zaplatit ${figure(rest)}`) }).click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).waitFor()

    // The customer sits on the gateway's page: the courts stay held, and the credit stays reserved, not spent.
    await page.waitForTimeout(31_000)
    const waiting = await api.json<Held>('GET', `/bookings/orders/${orderId}`, 200)
    expect(waiting.pendingPayment?.creditDrawMinor).toBe(draw)
    expect(Date.parse(waiting.holdExpiresAt)).toBeGreaterThanOrEqual(Date.parse(held.holdExpiresAt))
    const reserved = await walletOf(api)
    expect(reserved.balanceMinor).toBe(before.balanceMinor)
    expect(reserved.availableMinor).toBe(before.availableMinor - draw)

    await page.goto(centreUrl('jih', `/book/checkout/${orderId}`))
    await expect(page.getByText('Platba už probíhá')).toBeVisible()
    await expect(page.getByText(new RegExp(`Kredit ${figure(draw)} použijeme, až platba proběhne\\.`))).toBeVisible()
    await expect(page.getByText(exact(`−${figure(draw)}`))).toBeVisible()
    await page.getByRole('button', { name: 'Pokračovat v platbě' }).click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
    await page.waitForURL(/\/payment\/return\//)
    await expect
      .poll(async () => (await bookingsOfOrder(api, orderId))[0]?.status, { timeout: 20_000 })
      .toBe('confirmed_paid')

    const courts = await bookingsOfOrder(api, orderId)
    try {
      expect(courts.reduce((sum, court) => sum + court.creditMinor, 0)).toBe(draw)
      expect(courts.reduce((sum, court) => sum + court.gatewayMinor, 0)).toBe(rest)
      expect((await walletOf(api)).balanceMinor).toBe(before.balanceMinor - draw)
      const mixed = courts.find((court) => court.creditMinor > 0 && court.gatewayMinor > 0) ?? courts[0]
      if (!mixed) throw new Error('The order has no booking.')
      await page.goto(centreUrl('jih', `/bookings/${mixed.id}`))
      await expect(page.getByText(exact(`Zaplaceno kreditem · ${figure(mixed.creditMinor)}`))).toBeVisible()
      if (mixed.gatewayMinor > 0)
        await expect(page.getByText(exact(`Zaplaceno online · ${figure(mixed.gatewayMinor)}`))).toBeVisible()
    } finally {
      await cancelBookings(
        api,
        courts.map(({ id }) => id),
      )
    }
  })

  test('the seeded 400 Kč Padel reads both lines', async ({ page, request }) => {
    const api = await client(request, 'test-customer')
    const { data } = await api.json<{ data: { id: string; activity: { name: string }; totalMinor: number }[] }>(
      'GET',
      '/me/bookings?scope=upcoming&pageSize=100',
      200,
    )
    const padel = data.find(({ activity, totalMinor }) => activity.name === 'Padel' && totalMinor === 40000)
    test.skip(!padel, 'a reseed puts it back')
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', `/bookings/${padel?.id ?? ''}`))
    await expect(page.getByText(exact(`Zaplaceno kreditem · ${figure(30000)}`))).toBeVisible()
    await expect(page.getByText(exact(`Zaplaceno online · ${figure(10000)}`))).toBeVisible()
  })

  test('an unpaid booking pays from credit on its detail, by a tap with its figure', async ({ page, request }) => {
    const api = await client(request, 'test-customer')
    const before = await walletOf(api)
    const date = day(13)
    const held = await holdOrder(api, SQUASH, [{ resourceId: squashKurt(3), date, minute: H(19), minutes: 60 }])
    await confirmOrder(api, held)
    const [booking] = await bookingsOfOrder(api, held.orderId)
    if (!booking) throw new Error('The order has no booking.')
    try {
      await signInCustomerAt(page, 'test-customer', centreUrl('jih', `/bookings/${booking.id}`))
      const draw = Math.min(before.availableMinor, booking.totalMinor)
      await page.getByRole('button', { name: exact(`Zaplatit z kreditu ${figure(draw)}`) }).click()
      await expect(page.getByText(exact(`Zaplaceno kreditem · ${figure(draw)}`))).toBeVisible()
      await expect(page.getByRole('button', { name: /^Zaplatit z kreditu/ })).toHaveCount(0)
      expect((await walletOf(api)).balanceMinor).toBe(before.balanceMinor - draw)
    } finally {
      await cancelBookings(api, [booking.id])
    }
  })
})

test.describe('the notices', () => {
  test('the limited customer reads what to hold, tops up, and the tile keeps the deposit back', async ({
    page,
    request,
  }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    const api = await client(request, 'test-customer-limited')
    const before = await walletOf(api)
    const deposit = before.depositMinor ?? 100000
    const date = day(14)
    if (before.balanceMinor < deposit) {
      await signInCustomerAt(page, 'test-customer-limited', bookUrl(SQUASH, date, 'calendar'))
      await expect(
        page.getByText(new RegExp(`Pro rezervaci online držte na kreditu aspoň ${figure(deposit)}\\.`)),
      ).toBeVisible()
      await page.getByRole('link', { name: 'Dobít kredit' }).click()
      await page.waitForURL(/\/credit$/)
      await expect(page.getByText(new RegExp(`aspoň ${figure(deposit)}`))).toBeVisible()
      await page.getByLabel('Jiná částka').fill('1500')
      await page
        .getByRole('button', { name: /^Dobít/ })
        .last()
        .click()
      await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Kredit je dobitý' })).toBeVisible()
      await expect.poll(async () => (await walletOf(api)).balanceMinor).toBe(before.balanceMinor + 150000)
    }
    const after = await walletOf(api)
    await openCheckout(page, 'test-customer-limited', date, [5], 60, before.balanceMinor >= deposit)
    const spendable = after.availableMinor - deposit
    await expect(page.getByText(exact(`Kredit · k použití ${figure(spendable)}`))).toBeVisible()
    await expect(page.getByText(new RegExp(`Záloha ${figure(deposit)} zůstává na kreditu$`))).toBeVisible()
    await page.getByRole('link', { name: 'Zpět' }).first().click()
  })

  test('a debt: the figure credit covers beside the online payment, and only the tap draws it', async ({
    page,
    request,
  }) => {
    const api = await client(request, 'test-customer-debt')
    const before = await walletOf(api)
    test.skip(before.availableMinor === 0 || before.debtMinor === 0, 'the seeded credit is spent: reseed the stack')
    const draw = Math.min(before.availableMinor, before.debtMinor)
    await signInCustomerAt(page, 'test-customer-debt', bookUrl(SQUASH, day(13), 'calendar'))
    const notice = page.getByRole('status').filter({ hasText: 'Dlužíte' })
    await expect(notice.getByRole('button', { name: 'Zaplatit online' })).toBeVisible()
    await expect.poll(async () => (await walletOf(api)).balanceMinor).toBe(before.balanceMinor)
    await notice.getByRole('button', { name: exact(`Zaplatit z kreditu ${figure(draw)}`) }).click()
    await expect(page.getByText(new RegExp(`Z kreditu jsme zaplatili ${figure(draw)}`))).toBeVisible()
    await expect.poll(async () => (await walletOf(api)).debtMinor).toBe(before.debtMinor - draw)
    await expect(page.getByRole('button', { name: /^Zaplatit z kreditu/ })).toHaveCount(0)
    await expect(notice.getByRole('button', { name: 'Zaplatit online' })).toBeVisible()
  })
})

// Either side of the xl breakpoint too, where form fields stop at their own cap and a tile group must not.
const TILE_WIDTHS = [375, 768, 900, 1024, 1100, 1200, 1280, 1366, 1440, 1535, 1536, 1600, 1920]
const MIX_8 = 'ab100000-0000-4000-8000-000000000001'

const tiles = (page: Page, heading: string) =>
  page.locator(`section:has(> h2:text-matches("^${heading}")) label:has(input)`)

const edgesOf = (blocks: Locator) =>
  blocks.evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right } = element.getBoundingClientRect()
      return { left: Math.round(left * 100) / 100, right: Math.round(right * 100) / 100 }
    }),
  )

// At every width, every block has the left and the right edge of the first.
const expectSharedEdges = async (page: Page, blocks: Locator, count: number) => {
  for (const width of TILE_WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await expect(blocks.nth(count - 1)).toBeVisible()
    const [first, ...others] = await edgesOf(blocks)
    for (const other of others) expect(other, `at ${String(width)} px`).toEqual(first)
  }
}

test('credit pays the add-on with the court: the sum drawn includes it (CRD-2)', async ({ page, request }) => {
  const api = await client(request, 'test-customer')
  const before = await api.json<Wallet>('GET', '/me/wallet', 200)
  await openCheckout(page, 'test-customer', day(16), [5], 60)
  const orderId = orderIdOf(page)
  const pay = page.getByRole('button', { name: /^Zaplatit kreditem/ })
  const crowns = async () => Number((await pay.innerText()).replace(/\D/g, ''))
  await expect(pay).toBeVisible()
  const court = await crowns()
  await page.getByText('Míče', { exact: true }).first().click()
  await expect.poll(crowns).toBe(court + 30)
  const shown = await crowns()
  await pay.click()
  await page.waitForURL(/\/book\/confirmed\//)
  const { bookings } = await api.json<{ bookings: Detail[] }>('GET', `/me/orders/${orderId}`, 200)
  try {
    expect(bookings[0]?.status).toBe('confirmed_paid')
    expect(bookings[0]?.creditMinor).toBe(shown * 100)
    expect(bookings[0]?.gatewayMinor).toBe(0)
    const after = await api.json<Wallet>('GET', '/me/wallet', 200)
    expect(before.balanceMinor - after.balanceMinor).toBe(shown * 100)
  } finally {
    await cancelBookings(
      api,
      bookings.map(({ id }) => id),
    )
  }
})

test.describe('the payment tiles', () => {
  test('a booking: credit, the methods, a lone benefit tile, its card and the remainder share both edges', async ({
    page,
    request,
  }) => {
    const api = await client(request, 'test-customer')
    await openCheckout(page, 'test-customer', eveningDay(15), [1, 2, 3, 4], 120)
    const orderId = orderIdOf(page)
    try {
      await expect(tile(page)).toBeVisible()
      await expectSharedEdges(page, tiles(page, 'Platba'), 2)
      await page.getByText('MultiSport', { exact: true }).click()
      const howMany = page.locator('.MuiCard-root', { hasText: 'Kolik karet přinesete?' })
      await expect(howMany).toBeVisible()
      // With credit off a remainder stands whatever other specs on the stack did to the balance.
      await page.getByRole('checkbox', { name: /^Kredit/ }).uncheck({ force: true })
      await expect(page.getByRole('heading', { name: /^Doplatek / })).toBeVisible()
      const blocks = tiles(page, 'Platba').or(howMany).or(tiles(page, 'Doplatek'))
      await expectSharedEdges(page, blocks, 4)
    } finally {
      await api.send('DELETE', `/bookings/orders/${orderId}/hold`)
    }
  })

  test('a product: credit and the methods share both edges', async ({ page }) => {
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', `/credit/passes/buy/${MIX_8}`))
    await expect(tile(page)).toBeVisible()
    // Credit that covers the price leaves no other method on screen; off, the gateway's tile stands beside it.
    await page.getByRole('checkbox', { name: /^Kredit/ }).uncheck({ force: true })
    await expectSharedEdges(page, tiles(page, 'Platba'), 2)
  })
})
