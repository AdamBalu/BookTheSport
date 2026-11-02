import { expect, type Page, test } from '@playwright/test'

import { bookUrl, day, H, signInCustomerAt, SQUASH } from '../support/booking.ts'
import { centreClient, centreInstant, expectApiError, SEED } from '../support/catalogue.ts'
import { reseed } from '../support/customers.ts'
import { psql, psqlOwner } from '../support/db.ts'
import {
  cancelOnGateway,
  CARD_TILE,
  fakeControl,
  fakePayment,
  openCheckout,
  payButton,
  paymentOfTrans,
  paymentPostings,
  paymentState,
  paymentsWork,
  payOnGateway,
  pushFrom,
  startCardPayment,
  transIdOf,
} from '../support/payments.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// PAY-1, XC-13, XC-9, PAY-6, §13.19, BKG-5, BKG-13 and G-P1, G-P2, on the stack's own Comgate simulator.

const CUSTOMER = 'test-customer'
const WATCH = 'test-customer-watch'
const TRUSTED = 'test-customer-trusted'
const customerOnly = { staff: false }

const holdRow = (orderId: string) =>
  psql(`SELECT hold_expires_at, original_hold_expires_at FROM booking WHERE order_id = '${orderId}'`)

// Leaving checkout gives the court back at once, so the customer's two-court limit never decides a later test.
const leaveCheckout = async (page: Page) => {
  await page.getByRole('link', { name: 'Zpět' }).click()
  await page.waitForURL(/\/book\//)
}

test.setTimeout(150_000)
test.afterAll(() => {
  reseed()
})

test.describe('Online checkout', () => {
  test('PAY-1, XC-13, §13.19: no card field here; the hold outlives the redirect; cancel, retry, resume, pay', async ({
    page,
  }) => {
    const released: string[] = []
    page.on('request', (request) => {
      if (/deferred-release|\/release$/.test(request.url())) released.push(request.url())
    })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    const orderId = await openCheckout(page, 2, day(11))

    await expect(page.getByRole('radio', { name: CARD_TILE })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Na recepci při příchodu' })).toBeVisible()
    await expect(page.locator('input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvv" i]')).toHaveCount(0)

    await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
    await expect(page.getByText('Údaje o kartě zadáte na zabezpečené stránce platební brány.')).toBeVisible()
    await page.getByRole('checkbox', { name: /^Zapůjčení rakety/ }).click()
    const pay = page.getByRole('button', { name: /^Zaplatit/ })
    await expect(pay).toBeEnabled({ timeout: 20_000 })
    await pay.click()
    await page.waitForURL(/\/pay\//)
    expect(new URL(page.url()).origin, 'the card page is not ours').not.toBe(new URL(centreUrl('jih', '/')).origin)

    const held = holdRow(orderId)
    await page.waitForTimeout(35_000)
    expect(holdRow(orderId), 'the hold survives past the deferred release window').toBe(held)
    expect(released).toEqual([])

    await cancelOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('timer')).toBeVisible()
    await page.getByRole('link', { name: 'Zpět k platbě' }).click()
    await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
    await expect(page.getByRole('radio', { name: CARD_TILE })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /^Zapůjčení rakety/ })).toBeChecked()

    await page.getByRole('button', { name: /^Zaplatit/ }).click()
    await page.waitForURL(/\/pay\//)
    await page.goBack()
    await expect(page.getByText('Platba už probíhá')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Platba už probíhá')).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(0)
    await page.getByRole('button', { name: 'Pokračovat v platbě' }).click()
    await page.waitForURL(/\/pay\//)

    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('img', { name: 'Kód pro recepci' })).toBeVisible()
    expect(psql(`SELECT status FROM booking WHERE order_id = '${orderId}'`), 'one Squash court, paid').toBe(
      'confirmed_paid',
    )
  })

  test('going back to a paid checkout says it is paid, not that time ran out', async ({ page }) => {
    await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
    const orderId = await openCheckout(page, 3, day(11))
    await startCardPayment(page)
    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('order-mark')).toHaveAttribute('data-moment', 'play')
    await page.goto(centreUrl('jih', `/book/checkout/${orderId}`))
    await expect(page.getByRole('heading', { name: 'Rezervováno' })).toBeVisible()
    await expect(page.getByTestId('order-mark')).toHaveAttribute('data-moment', 'still')
    await expect(page.getByText(/^Zaplaceno /)).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Moje rezervace' })).toBeVisible()
    await expect(page.getByText('Čas na dokončení vypršel')).toHaveCount(0)
  })

  test('PAY-1: a lost push: the return page asks, and the batch asks for a page that left', async ({ page }) => {
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    await openCheckout(page, 4, day(11))
    const first = await startCardPayment(page)
    await fakeControl('next-push?drop=true')
    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    expect((await fakePayment(first)).pushes.every(({ httpStatus }) => httpStatus === null)).toBe(true)

    await openCheckout(page, 5, day(11))
    const second = await startCardPayment(page)
    const paymentId = paymentOfTrans(second)
    await fakeControl('next-push?drop=true')
    await fakeControl(`pay/${second}`)
    expect(paymentState(paymentId)).toBe('pending')
    psqlOwner(
      `UPDATE payment SET created_at = now() - interval '10 minutes', updated_at = now() - interval '10 minutes' WHERE id = '${paymentId}'`,
    )
    paymentsWork()
    expect(paymentState(paymentId)).toBe('paid')
    expect(paymentPostings(paymentId)).toBe(1)
  })

  test('PAY-1: the gateway down keeps the hold and the choice, and the same button tries again', async ({ page }) => {
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    await openCheckout(page, 6, day(11))
    await fakeControl('next-create?mode=500')
    await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
    const pay = page.getByRole('button', { name: /^Zaplatit/ })
    await expect(pay).toBeEnabled({ timeout: 20_000 })
    await pay.click()
    await expect(page.getByText(/Platební brána teď neodpovídá/)).toBeVisible()
    await expect(page.getByRole('radio', { name: CARD_TILE })).toBeChecked()
    await pay.click()
    await page.waitForURL(/\/pay\//)
    await cancelOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Platba je zrušená' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('link', { name: 'Zpět k platbě' }).click()
    await leaveCheckout(page)
  })

  test('G-P2: failed reads as failed, a URL says nothing, and two minutes bring the long message', async ({ page }) => {
    await page.clock.install()
    await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
    await openCheckout(page, 1, day(12))
    const transId = await startCardPayment(page)
    const paymentId = paymentOfTrans(transId)

    await page.goto(centreUrl('jih', `/payment/return/${paymentId}?status=PAID`))
    await expect(page.getByRole('heading', { name: 'Čekáme na potvrzení platby' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toHaveCount(0)
    await expect(page.getByText('Stránku nemusíte obnovovat, výsledek se tu ukáže sám.')).toBeVisible()
    await page.clock.fastForward(121_000)
    await expect(page.getByText(/Trvá to déle než obvykle/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Moje platby' })).toBeVisible()

    // Only the reconcile step writes `failed`: a payment that never reached the gateway.
    psqlOwner(`UPDATE payment SET status = 'failed' WHERE id = '${paymentId}'`)
    await page.goto(centreUrl('jih', `/payment/return/${paymentId}`))
    await expect(page.getByRole('heading', { name: 'Platba se nepovedla' })).toBeVisible()
    await page.getByRole('link', { name: 'Zkusit znovu' }).click()
    await expect(page.getByRole('heading', { name: 'Shrnutí a platba' })).toBeVisible()
    await leaveCheckout(page)
  })

  test('G-P2, XC-3: late money is returned, and a foreign customer reads nothing', async ({ page, request }) => {
    await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
    const orderId = await openCheckout(page, 2, day(12))
    const transId = await startCardPayment(page)
    const paymentId = paymentOfTrans(transId)
    const stranger = await centreClient(request, TRUSTED, 'jih', customerOnly)
    const read = await stranger.send('GET', `/me/payments/${paymentId}`)
    expect(read.status()).toBe(404)
    expect(await read.text()).not.toContain('/pay/')

    psqlOwner(`UPDATE booking SET status = 'expired', hold_expires_at = NULL WHERE order_id = '${orderId}'`)
    await page.goto(centreUrl('jih', `/payment/return/${paymentId}`))
    await fakeControl(`pay/${transId}`)
    await expect(page.getByRole('heading', { name: 'Platbu vracíme' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Platba dorazila po vypršení rezervace/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Rezervovat znovu' })).toBeVisible()

    paymentsWork()
    expect((await fakePayment(transId)).refunds).toHaveLength(1)
    await page.goto(centreUrl('jih', '/profile/payments'))
    await expect(page.getByText('Platba dorazila po vypršení rezervace').first()).toBeVisible()
    await expect(page.getByText('Vracíme', { exact: true }).first()).toBeVisible()

    // Money on its way back is no sale: no invoice, on the row or at the route.
    const row = page.getByText('Platba dorazila po vypršení rezervace').first().locator('..')
    await expect(row.getByRole('button', { name: 'Vystavit fakturu' })).toHaveCount(0)
    const owner = await centreClient(request, WATCH, 'jih', customerOnly)
    await expectApiError(
      await owner.send('POST', `/me/payments/${paymentId}/invoice`, {
        companyName: 'QE Firma s.r.o.',
        ico: '12345678',
        addressLines: ['Dlouhá 12'],
      }),
      409,
      'INVOICE_NOT_AVAILABLE',
    )
  })
})

test.describe('PAY-6: which tiles a device gets', () => {
  const wallets = [
    {
      name: 'Android Chrome: Google Pay',
      agent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      apple: false,
      shows: 'Google Pay',
      hides: 'Apple Pay',
    },
    {
      name: 'an iPhone: Apple Pay',
      agent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      apple: true,
      shows: 'Apple Pay',
      hides: 'Google Pay',
    },
  ] as const
  for (const device of wallets) {
    test(device.name, async ({ browser }) => {
      const context = await browser.newContext({
        locale: 'cs-CZ',
        timezoneId: 'Europe/Prague',
        userAgent: device.agent,
        viewport: { width: 390, height: 844 },
      })
      const page = await context.newPage()
      if (device.apple)
        await page.addInitScript(() => {
          Object.assign(window, { ApplePaySession: { canMakePayments: () => true } })
        })
      await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
      const orderId = await openCheckout(page, 3, day(13), device.apple ? H(9) : H(10))
      await expect(page.getByRole('radio', { name: new RegExp(device.shows) })).toBeVisible()
      await expect(page.getByRole('radio', { name: new RegExp(device.hides) })).toHaveCount(0)
      await expect(page.getByRole('radio', { name: CARD_TILE })).toBeVisible()
      await page.getByRole('radio', { name: new RegExp(device.shows) }).check({ force: true })
      await expect(page.getByRole('button', { name: /^Zaplatit/ })).toBeEnabled({ timeout: 20_000 })
      expect(orderId).not.toBe('')
      await leaveCheckout(page)
      await context.close()
    })
  }

  test('G-P1: the note under "Zaplatit" is centred on a phone and at the left on a desktop', async ({ page }) => {
    await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
    await openCheckout(page, 5, day(13), H(9))
    await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
    const note = page.getByText('Údaje o kartě zadáte na zabezpečené stránce platební brány.')
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(note).toHaveCSS('justify-content', 'flex-start')
    await expect(note).toHaveCSS('text-align', 'left')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(note).toHaveCSS('justify-content', 'center')
    await leaveCheckout(page)
  })

  test('a desktop browser with neither gets the card tile alone', async ({ browser }) => {
    const context = await browser.newContext({
      locale: 'cs-CZ',
      timezoneId: 'Europe/Prague',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
    })
    const page = await context.newPage()
    await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
    await openCheckout(page, 4, day(13), H(9))
    await expect(page.getByRole('radio', { name: CARD_TILE })).toBeVisible()
    await expect(page.getByRole('radio', { name: /Google Pay|Apple Pay/ })).toHaveCount(0)
    await leaveCheckout(page)
    await context.close()
  })

  test('sever has no gateway: no online tile at all', async ({ page, request }) => {
    const client = await centreClient(request, CUSTOMER, 'sever', customerOnly)
    const start = centreInstant(day(12), H(18))
    const price = await client.json<{ checkout: { remainderMethods: string[] } }>('POST', '/booking/price', 200, {
      activityId: SEED.severTennis,
      startsAt: start,
      minutes: 60,
      courts: [{ resourceId: SEED.severCourt1, addOns: [] }],
    })
    expect(price.checkout.remainderMethods).not.toContain('gateway')
    await page.goto(centreUrl('sever', '/bookings'))
    await signInThroughKeycloak(page, CUSTOMER)
    await page.waitForURL(/\/bookings$/)
    const selection = new URLSearchParams({
      activity: SEED.severTennis,
      resources: SEED.severCourt1,
      start,
      minutes: '60',
    })
    await page.goto(centreUrl('sever', `/book/checkout?${selection.toString()}`))
    await expect(page.getByRole('heading', { name: 'Summary and payment' })).toBeVisible()
    await page.getByRole('button').last().waitFor()
    await expect(page.getByRole('radio', { name: /Karta nebo|Google Pay|Apple Pay/ })).toHaveCount(0)
  })
})

test.describe('XC-9: who may say a payment is paid', () => {
  test('double delivery, a foreign source, a spoofed header, a wrong secret, a forged PAID', async ({ page }) => {
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    const orderId = await openCheckout(page, 2, day(14))
    const transId = await startCardPayment(page)
    const paymentId = paymentOfTrans(transId)
    const fake = await fakePayment(transId)
    const secret = 'fake-secret-1-not-real'
    const forged = {
      transId,
      merchant: fake.merchant,
      test: 'true',
      price: String(fake.price),
      curr: 'CZK',
      label: 'x',
      refId: fake.refId,
      status: 'PAID',
      secret,
    }
    const events = () =>
      Number(psql(`SELECT count(*) FROM payment_gateway_event WHERE provider_event_key LIKE '${transId}:%'`))

    expect(await pushFrom('127.0.0.5', forged), 'a source outside the list').toBe(403)
    expect(await pushFrom('127.0.0.5', forged, { 'x-forwarded-for': '127.0.0.1' }), 'a spoofed header').toBe(403)
    expect(await pushFrom('127.0.0.1', { ...forged, secret: 'wrong' }), 'the wrong secret').toBe(403)
    expect(events(), 'nothing is written before the secret is right').toBe(0)
    expect(await pushFrom('127.0.0.1', forged), 'the right secret, but the status API says pending').toBe(200)
    expect(paymentState(paymentId), 'a forged PAID changes no money').toBe('pending')
    expect(psql(`SELECT status FROM booking WHERE order_id = '${orderId}'`)).toBe('held')

    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    await fakeControl(`notify/${transId}?times=2`)
    await expect
      .poll(async () => (await fakePayment(transId)).pushes.filter(({ httpStatus }) => httpStatus === 200).length, {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(3)
    expect(paymentPostings(paymentId), 'three pushes, one ledger transaction').toBe(1)
    expect(psql(`SELECT count(*) FROM billing_document WHERE payment_id = '${paymentId}'`)).toBe('1')
  })
})

test.describe('BEN-2: a benefit remainder', () => {
  test('one card of two, the remainder paid online: the cards stay declared, the booking is paid', async ({
    page,
    request,
  }) => {
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    const orderId = await openCheckout(page, 3, day(10), H(10))
    await page.getByText('MultiSport', { exact: true }).click()
    await expect(page.getByText('Kolik karet přinesete?')).toBeVisible()
    await expect(page.getByRole('heading', { name: /^Doplatek / })).toBeVisible()
    await page.getByRole('radio', { name: CARD_TILE }).check({ force: true })
    const pay = payButton(page)
    await expect(pay).toBeEnabled({ timeout: 20_000 })
    const amount = await pay.innerText()
    await pay.click()
    await page.waitForURL(/\/pay\//)
    const fake = await fakePayment(transIdOf(page))
    expect(amount.replace(/[^0-9]/g, '')).toBe(String(fake.price / 100))
    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    const customer = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const order = await customer.json<{
      benefit: { cardsDeclared: number; remainderMinor: number }
      bookings: { status: string }[]
    }>('GET', `/me/orders/${orderId}`, 200)
    expect(order.benefit).toMatchObject({ cardsDeclared: 1 })
    expect(order.bookings[0]?.status).not.toBe('held')
  })
})

test.describe('BKG-5, BKG-13: paying later and a debt, online', () => {
  test('a pay-later booking from its card, through a live payment resumed, to paid', async ({ page, request }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/bookings'))
    const pay = page.getByRole('button', { name: 'Zaplatit online', exact: true }).first()
    await pay.click()
    await page.waitForURL(/\/pay\//)
    const gateway = page.url()

    await page.goto(centreUrl('jih', '/bookings'))
    await page.getByRole('button', { name: 'Zaplatit online', exact: true }).first().click()
    await page.waitForURL(/\/payment\/return\//)
    const paymentId = page.url().split('/').pop() ?? ''
    await expect(page.getByRole('heading', { name: 'Čekáme na potvrzení platby' })).toBeVisible()
    const resume = page.getByRole('button', { name: 'Pokračovat v platbě' })
    expect((await resume.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await resume.click()
    await page.waitForURL(/\/pay\//)
    expect(page.url()).toBe(gateway)
    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Pokračovat v platbě' })).toHaveCount(0)

    const own = await centreClient(request, CUSTOMER, 'jih', customerOnly)
    const after = await own.json<{ redirectUrl: string | null }>('GET', `/me/payments/${paymentId}`, 200)
    expect(after.redirectUrl).toBeNull()
  })

  test('a debt from its notice: the block lifts', async ({ page, request }) => {
    await signInCustomerAt(page, TRUSTED, bookUrl(SQUASH, day(12), 'calendar'))
    const notice = page.getByRole('status').filter({ hasText: 'Dlužíte' }).first()
    await expect(notice).toBeVisible()
    const customer = await centreClient(request, TRUSTED, 'jih', customerOnly)
    expect((await customer.json<{ debtMinor: number }>('GET', '/me/wallet', 200)).debtMinor).toBeGreaterThan(0)

    await notice.getByRole('button', { name: /Zaplatit online/ }).click()
    await page.waitForURL(/\/pay\//)
    expect((await customer.send('POST', '/me/debts/payments', { channel: 'all' })).status()).toBe(409)
    await payOnGateway(page)
    await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
    expect((await customer.json<{ debtMinor: number }>('GET', '/me/wallet', 200)).debtMinor).toBe(0)
  })
})
