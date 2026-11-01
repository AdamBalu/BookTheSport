import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

import { releaseHold } from '../support/benefit.ts'
import {
  blocksParam,
  bookUrl,
  cancelBookings,
  day,
  H,
  signInCustomerAt,
  SQUASH,
  squashKurt,
} from '../support/booking.ts'
import { type CentreClient, centreClient } from '../support/catalogue.ts'
import { usesToken } from '../support/css-token.ts'
import { psqlOwner } from '../support/db.ts'
import { centreUrl } from '../support/stack.ts'

// A pass, a discount code and a voucher at checkout, and what a cancel says of them (passes design §13, G-V8, G-V11), on
// the seeded figures: test-customer holds Mix 8 (Squash 3 of 5, valid to March) and a voucher with 600 Kč on it. Money moves
// on the running stack through the Comgate simulator, so each case asserts what changed from what the api said first, and
// cancels what it made. Windows: Squash D+10 in the evening. A stack that has spent the seeded money skips the case that
// needs it: reseed for a clean run. The ten wrong codes run last and clear their attempts, which block by account and
// address.

const VOUCHER = 'TEST-2026-DEV0-1000'
const DISCOUNT = 'LETO-4FX9M2KQ7T3H'
const EXPIRED = 'JARO20-7KQ4M2XP9T3H'
const FIELD = 'Slevový kód nebo dárkový poukaz'
const WRONG_TRIES = 10

type Allowance = { activityName: string; remaining: number }
type Holdings = {
  passes: { name: string; state: string; allowances: Allowance[] }[]
  vouchers: { last4: string | null; remainingMinor: number }[]
}
type Booking = { id: string; status: string; voucherMinor: number; gatewayMinor: number; creditMinor: number }

const figure = (minor: number) => `${new Intl.NumberFormat('cs-CZ').format(minor / 100).replace(/\s/g, '\\s')}\\sKč`
const exact = (text: string) => new RegExp(`^${text}$`)

const customer = (request: APIRequestContext) => centreClient(request, 'test-customer', 'jih', { staff: false })
const holdingsOf = (api: CentreClient) => api.json<Holdings>('GET', '/me/holdings', 200)
const squashUses = (holdings: Holdings) =>
  holdings.passes
    .find(({ name, state }) => name === 'Mix 8' && state === 'usable')
    ?.allowances.find(({ activityName }) => activityName === 'Squash')?.remaining ?? 0
const voucherLeft = (holdings: Holdings) => holdings.vouchers.find(({ last4 }) => last4 === '1000')?.remainingMinor ?? 0

const orderIdOf = (page: Page) => page.url().split('/').pop() ?? ''

const openCheckout = async (page: Page, courts: number[], minutes: number) => {
  await page.goto(bookUrl(SQUASH, day(10), 'calendar', blocksParam(courts.map((n) => [squashKurt(n), H(19), minutes]))))
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
}

const applyCode = async (page: Page, code: string) => {
  const field = page.getByRole('textbox', { name: FIELD })
  await field.fill(code)
  await page.getByRole('button', { name: 'Použít' }).click()
}

const creditOff = (page: Page) => page.getByRole('checkbox', { name: /^Kredit/ }).uncheck()

const payOnFake = async (page: Page) => {
  await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
  await page.waitForURL(/\/payment\/return\//)
}

const courtsOf = async (api: CentreClient, orderId: string) =>
  (await api.json<{ bookings: Booking[] }>('GET', `/me/orders/${orderId}`, 200)).bookings

test.describe('passes, codes and vouchers at checkout', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async ({ page }) => {
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/bookings'))
  })

  test('a 90 minute Squash by pass: uses fall by 2, the detail names them, a free cancel gives them back', async ({
    page,
    request,
  }) => {
    const api = await customer(request)
    const before = squashUses(await holdingsOf(api))
    test.skip(before < 2, 'the seeded pass is spent: reseed the stack')

    await openCheckout(page, [1], 90)
    const tile = page.getByRole('checkbox', { name: /Permanentka Mix 8/ })
    await expect(tile).not.toBeChecked()
    await expect(page.getByText(`zbývá ${String(before)} z 5 vstupů · použije 2`)).toBeVisible()
    await expect(page.getByRole('textbox', { name: FIELD })).toBeVisible()

    await tile.check()
    await expect(page.getByText(exact('Permanentka · 2 vstupy'))).toBeVisible()
    await expect(page.getByText(exact('Doplatit'))).toBeVisible()
    await expect(page.getByRole('textbox', { name: FIELD })).toBeHidden()
    await expect(page.getByRole('radio', { name: /Karta nebo bankovní převod/ })).toBeHidden()
    await expect
      .poll(() => usesToken(page, 'label:has(input:checked)', 'backgroundColor', '--mui-palette-accentTint'))
      .toBe(true)

    await page.getByRole('button', { name: 'Potvrdit rezervaci' }).click()
    await page.waitForURL(/\/book\/confirmed\//)
    const [court] = await courtsOf(api, orderIdOf(page))
    if (!court) throw new Error('the order has its court')
    try {
      expect(court.status).toBe('confirmed_paid')
      expect(squashUses(await holdingsOf(api))).toBe(before - 2)

      await page.goto(centreUrl('jih', `/bookings/${court.id}`))
      await expect(page.getByText(exact('Permanentka Mix 8'))).toBeVisible()
      await expect(page.getByText(exact('2 vstupy'))).toBeVisible()

      await page.getByRole('button', { name: 'Zrušit rezervaci' }).click()
      await expect(page.getByText('Vstupy z permanentky (2) se vrátí.')).toBeVisible()
      await page.getByRole('dialog').getByRole('button', { name: 'Zrušit rezervaci' }).click()
      await expect.poll(async () => squashUses(await holdingsOf(api)), { timeout: 10_000 }).toBe(before)
    } finally {
      await cancelBookings(api, [court.id])
    }
  })

  test('a discount code and a card: the row, the lower price, and the gateway takes that', async ({
    page,
    request,
  }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    const api = await customer(request)

    await openCheckout(page, [2], 60)
    await creditOff(page)
    const orderId = orderIdOf(page)
    await applyCode(page, DISCOUNT)
    await expect(page.getByText(/^Sleva 10 %, −/)).toBeVisible()
    await expect(page.getByText(exact('Sleva 10 %'))).toBeVisible()
    const pay = page.getByRole('button', { name: /^Zaplatit \d/ })
    await expect(pay).toBeEnabled()
    await expect(page).not.toHaveURL(new RegExp(DISCOUNT))

    await pay.click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).waitFor()
    await payOnFake(page)
    await expect.poll(async () => (await courtsOf(api, orderId))[0]?.status, { timeout: 20_000 }).toBe('confirmed_paid')
    const courts = await courtsOf(api, orderId)
    try {
      const paid = courts[0]?.gatewayMinor ?? 0
      expect(paid).toBeGreaterThan(0)
      const payments = await api.json<{ data: { amountMinor: number; tender: string }[] }>(
        'GET',
        '/me/payments?pageSize=5',
        200,
      )
      expect(payments.data[0]).toMatchObject({ amountMinor: paid, tender: 'gateway' })
    } finally {
      await cancelBookings(
        api,
        courts.map(({ id }) => id),
      )
    }
  })

  test('voucher, credit and a card, in that order: each figure from the quote, each posted, and the cancel says where it goes', async ({
    page,
    request,
  }) => {
    test.skip(!process.env.E2E_FAKE_COMGATE_URL, 'needs the stack to run the Comgate simulator')
    test.setTimeout(120_000)
    const api = await customer(request)
    const voucherBefore = voucherLeft(await holdingsOf(api))
    test.skip(voucherBefore === 0, 'the seeded voucher is spent: reseed the stack')

    await openCheckout(page, [3, 4, 5, 6], 120)
    const orderId = orderIdOf(page)
    await applyCode(page, VOUCHER)
    await expect(page.getByText(new RegExp(`^Poukaz ••••1000, použije se ${figure(voucherBefore)}$`))).toBeVisible()
    await expect(page.getByText(exact('Poukaz'))).toBeVisible()
    await expect(page.getByText(exact('Z kreditu'))).toBeVisible()
    await expect(page.getByText(exact('Zbývá doplatit'))).toBeVisible()
    await expect(page.getByText(exact(`−${figure(voucherBefore)}`))).toBeVisible()

    const pay = page.getByRole('button', { name: /^Zaplatit \d/ })
    test.skip((await pay.count()) === 0, 'the credit covers it all: reseed the stack')
    await pay.click()
    await page.getByRole('button', { name: 'Zaplatit', exact: true }).waitFor()
    await payOnFake(page)
    await expect.poll(async () => (await courtsOf(api, orderId))[0]?.status, { timeout: 20_000 }).toBe('confirmed_paid')

    const courts = await courtsOf(api, orderId)
    try {
      const sum = (read: (court: Booking) => number) => courts.reduce((total, court) => total + read(court), 0)
      expect(sum(({ voucherMinor }) => voucherMinor)).toBe(voucherBefore)
      expect(sum(({ creditMinor }) => creditMinor)).toBeGreaterThan(0)
      expect(sum(({ gatewayMinor }) => gatewayMinor)).toBeGreaterThan(0)
      expect(voucherLeft(await holdingsOf(api))).toBe(0)

      const voucherCourt = courts.find(({ voucherMinor }) => voucherMinor > 0)
      if (!voucherCourt) throw new Error('the voucher settled a court')
      await page.goto(centreUrl('jih', `/bookings/${voucherCourt.id}`))
      await expect(page.getByText(exact('Poukaz'))).toBeVisible()
      await page.getByRole('button', { name: 'Zrušit rezervaci' }).click()
      await expect(page.getByText(/se vrátí na poukaz\.$/)).toBeVisible()
    } finally {
      await cancelBookings(
        api,
        courts.map(({ id }) => id),
      )
    }
    expect(voucherLeft(await holdingsOf(api))).toBe(voucherBefore)
  })

  test('a voucher that covers it: no method, "Potvrdit rezervaci", and the rest stays on it', async ({
    page,
    request,
  }) => {
    const api = await customer(request)
    const before = voucherLeft(await holdingsOf(api))
    test.skip(before < 30000, 'the seeded voucher is spent: reseed the stack')

    await openCheckout(page, [2], 30)
    await applyCode(page, VOUCHER)
    await expect(page.getByText(/^Zbude /)).toBeVisible()
    await expect(page.getByText(exact('Doplatit'))).toBeVisible()
    await expect(page.getByRole('radio', { name: /Karta nebo bankovní převod/ })).toBeHidden()
    const confirm = page.getByRole('button', { name: 'Potvrdit rezervaci' })
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await page.waitForURL(/\/book\/confirmed\//)
    const courts = await courtsOf(api, orderIdOf(page))
    try {
      expect(courts[0]).toMatchObject({ status: 'confirmed_paid' })
      expect(courts[0]?.voucherMinor).toBeGreaterThan(0)
      expect(voucherLeft(await holdingsOf(api))).toBe(before - (courts[0]?.voucherMinor ?? 0))
    } finally {
      await cancelBookings(
        api,
        courts.map(({ id }) => id),
      )
    }
    expect(voucherLeft(await holdingsOf(api))).toBe(before)
  })

  test('the refusals read in the field, the code never in the address or in storage', async ({ page, request }) => {
    await openCheckout(page, [2], 60)
    const orderId = orderIdOf(page)

    await applyCode(page, EXPIRED)
    await expect(page.getByRole('alert')).toHaveText('Platnost tohoto kódu skončila.')
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue(EXPIRED)

    await applyCode(page, VOUCHER)
    await expect(page.getByText(/^Poukaz ••••1000/)).toBeVisible()
    await applyCode(page, VOUCHER)
    await expect(page.getByRole('alert')).toHaveText('Jeden poukaz už je použitý. Nejdřív ho odeberte.')
    await page.getByRole('button', { name: 'Odebrat poukaz' }).click()
    await expect(page.getByText(/^Poukaz ••••1000/)).toBeHidden()

    await applyCode(page, DISCOUNT)
    await expect(page.getByText(/^Sleva 10 %, −/)).toBeVisible()
    await page.getByRole('checkbox', { name: /Permanentka Mix 8/ }).click()
    await expect(page.getByRole('alert')).toHaveText('Slevový kód nejde použít spolu s permanentkou.')
    await expect(page.getByRole('checkbox', { name: /Permanentka Mix 8/ })).not.toBeChecked()

    const leaks = await page.evaluate(
      ({ discount, voucher }) => {
        const stored = [window.localStorage, window.sessionStorage].flatMap((storage) =>
          Object.keys(storage).map((key) => `${key}=${String(storage.getItem(key))}`),
        )
        return [window.location.href, ...stored].filter((text) => text.includes(discount) || text.includes(voucher))
      },
      { discount: DISCOUNT, voucher: VOUCHER },
    )
    expect(leaks).toEqual([])
    await releaseHold(request, 'test-customer', orderId)
  })

  test('ten wrong codes: blocked, in the field', async ({ page, request }) => {
    await openCheckout(page, [2], 60)
    const orderId = orderIdOf(page)
    try {
      for (let attempt = 1; attempt <= WRONG_TRIES; attempt += 1) {
        await applyCode(page, `WRONG-CODE-${String(attempt)}`)
        await expect(page.getByRole('alert')).toHaveText(/./)
      }
      await applyCode(page, 'WRONG-CODE-LAST')
      await expect(page.getByRole('alert')).toHaveText('Příliš mnoho pokusů. Zkuste to prosím za chvíli.')
      await applyCode(page, VOUCHER)
      await expect(page.getByRole('alert')).toHaveText('Příliš mnoho pokusů. Zkuste to prosím za chvíli.')
    } finally {
      psqlOwner('DELETE FROM product_code_attempt;')
      await releaseHold(request, 'test-customer', orderId)
    }
  })
})
