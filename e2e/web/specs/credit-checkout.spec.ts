import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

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
    await expect(page.getByRole('radio', { name: /Karta nebo bankovní převod|Na recepci/ })).toHaveCount(0)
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
    await expect(page.getByRole('radio', { name: /Karta nebo bankovní převod/ })).toBeVisible()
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
    await openCheckout(page, 'test-customer', day(14), [1, 2, 3, 4], 120)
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
