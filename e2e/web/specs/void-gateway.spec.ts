import { randomUUID } from 'node:crypto'

import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

import { blocksParam, bookUrl, day, H, signInCustomerAt, SQUASH, squashKurt } from '../support/booking.ts'
import { centreClient, QE_PREFIX, SEED } from '../support/catalogue.ts'
import { ADMIN, openCardSignedIn, PEOPLE, reseed } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { fakeControl, fakePayment, paymentOfTrans, paymentsWork, transIdOf } from '../support/payments.ts'
import { REFUND_RECEPTION } from '../support/reception.ts'
import { centreUrl } from '../support/stack.ts'

// Voiding what was bought through the gateway, and voiding while an online payment is in flight (passes design §8.4,
// G-V9), on the real stack with the Comgate simulator: the void's refund goes through the worker, a failed one goes
// back through "Vrátit znovu", and a payment landing after a void sends all its money back and delivers nothing.

const VOUCHER = 'TEST-2026-DEV0-1000'
const VOUCHER_FIELD = 'Slevový kód nebo dárkový poukaz'

type Holdings = {
  passes: { id: string; name: string; state: string }[]
  vouchers: { id: string; state: string; last4: string | null; remainingMinor: number }[]
}

const customer = (request: APIRequestContext) => centreClient(request, 'test-customer', 'jih', { staff: false })
const refundDesk = (request: APIRequestContext) => centreClient(request, REFUND_RECEPTION)

const refundsOfPayment = (paymentId: string) =>
  psql(`SELECT status || ':' || amount_minor FROM payment_refund WHERE payment_id = '${paymentId}' ORDER BY id`)
    .split('\n')
    .filter((row) => row !== '')

// A product of the spec's own, so nothing else on the stack sells, uses or voids it.
const ownPass = async (request: APIRequestContext) => {
  const admin = await centreClient(request, ADMIN)
  const name = `${QE_PREFIX}Void ${Date.now().toString(36)}`
  const product = await admin.json<{ id: string }>('POST', '/products', 201, {
    kind: 'pass',
    name,
    priceMinor: 100_000,
    vatRateBp: 2100,
    soldOnline: true,
    soldAtDesk: true,
    items: [{ activityId: SEED.squash, uses: 2 }],
  })
  return { id: product.id, name }
}

const buyOnGateway = async (page: Page, productId: string) => {
  await page.goto(centreUrl('jih', `/credit/passes/buy/${productId}`))
  const credit = page.getByRole('checkbox', { name: /^Kredit · zůstatek/ })
  await credit.waitFor()
  if (await credit.isChecked()) await credit.locator('..').click()
  await page.getByRole('button', { name: /^Zaplatit 1\s000\sKč$/ }).click()
  await page.waitForURL(/\/pay\//)
  const transId = transIdOf(page)
  await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
  await page.waitForURL(/\/payment\/return\//)
  await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })
  return { transId, paymentId: paymentOfTrans(transId) }
}

test.beforeAll(reseed)
test.afterAll(reseed)
test.describe.configure({ mode: 'serial' })

test('a pass bought online, voided at the desk: on the card, then a refund that fails goes again with "Vrátit znovu"', async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(240_000)
  const product = await ownPass(request)
  const api = await customer(request)
  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/credit/passes'))
  const first = await buyOnGateway(page, product.id)
  const second = await buyOnGateway(page, product.id)

  const staffContext = await browser.newContext()
  const desk = await staffContext.newPage()
  await openCardSignedIn(desk, REFUND_RECEPTION, PEOPLE.jana)
  const voidOne = async () => {
    await desk
      .getByRole('button', { name: `Další akce · ${product.name}` })
      .first()
      .click()
    await desk.getByRole('menuitem', { name: 'Vrátit a zrušit' }).click()
    const dialog = desk.getByRole('dialog', { name: 'Vrátit a zrušit' })
    await expect(dialog.getByText(/Vrátí se 1\s000\sKč a zbývající vstupy propadnou\./)).toBeVisible()
    await expect(dialog.getByText(/1\s000\sKč na kartu/)).toBeVisible()
    await dialog.getByRole('button', { name: /^Důvod/ }).click()
    await desk.getByRole('option', { name: 'Žádost zákazníka' }).click()
    await dialog.getByRole('button', { name: 'Vrátit a zrušit' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
  }

  await voidOne()
  const pendingOf = () => [...refundsOfPayment(first.paymentId), ...refundsOfPayment(second.paymentId)]
  await expect.poll(pendingOf).toEqual(['pending:100000'])
  paymentsWork()
  await expect.poll(pendingOf).toEqual(['accepted:100000'])
  const voided = [first, second].find(({ paymentId }) => refundsOfPayment(paymentId).length === 1)
  const other = [first, second].find(({ paymentId }) => refundsOfPayment(paymentId).length === 0)
  if (!voided || !other) throw new Error('one payment has the refund')
  expect((await fakePayment(voided.transId)).refunds).toHaveLength(1)

  await desk.reload()
  await fakeControl('next-refund?mode=1402')
  await voidOne()
  paymentsWork()
  expect(refundsOfPayment(other.paymentId)).toEqual(['failed:100000'])
  expect(
    (await api.json<Holdings>('GET', '/me/holdings', 200)).passes
      .filter(({ name }) => name === product.name)
      .map(({ state }) => state),
  ).toEqual(['void', 'void'])

  await desk.goto(centreUrl('jih', '/reception/refunds'))
  const check = desk.getByRole('table', { name: 'Ke kontrole' })
  const row = check.getByRole('row').filter({ hasText: '1 000 Kč' }).first()
  await row.getByRole('button', { name: 'Vrátit znovu' }).click()
  const again = desk.getByRole('dialog', { name: 'Vrátit platbu' })
  await expect(again.getByText(/1\s000\sKč na kartu přes Comgate/)).toBeVisible()
  await again.getByRole('button', { name: /^Důvod/ }).click()
  await desk.getByRole('option', { name: 'Žádost zákazníka' }).click()
  await again.getByRole('button', { name: /^Vrátit 1\s000\sKč$/ }).click()
  await expect(again).toBeHidden({ timeout: 15_000 })
  paymentsWork()
  expect(refundsOfPayment(other.paymentId).sort()).toEqual(['accepted:100000', 'failed:100000'])
  expect((await fakePayment(other.transId)).refunds.length).toBeGreaterThanOrEqual(1)
  await staffContext.close()
  await (await centreClient(request, ADMIN)).json('POST', `/products/${product.id}/archive`, 200)
})

test('a voucher voided while its payment is in flight: the money all goes back, no court, the void stands', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const api = await customer(request)
  const desk = await refundDesk(request)
  const voucher = (await api.json<Holdings>('GET', '/me/holdings', 200)).vouchers.find(({ last4 }) => last4 === '1000')
  if (!voucher) throw new Error('the seeded voucher')
  expect(voucher.remainingMinor).toBe(60_000)
  const started = new Date().toISOString()

  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/bookings'))
  await page.goto(
    bookUrl(SQUASH, day(10), 'calendar', blocksParam([3, 4, 5, 6].map((n) => [squashKurt(n), H(19), 120]))),
  )
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop() ?? ''
  await page.getByRole('textbox', { name: VOUCHER_FIELD }).fill(VOUCHER)
  await page.getByRole('button', { name: 'Použít' }).click()
  const credit = page.getByRole('checkbox', { name: /^Kredit/ })
  await expect(page.getByText(/^Poukaz ••••1000, použije se 600\sKč$/)).toBeVisible()
  if (await credit.isChecked()) await credit.uncheck()
  await page.getByRole('radio', { name: /Karta nebo převod/ }).check({ force: true })
  await page.getByRole('button', { name: /^Zaplatit \d/ }).click()
  await page.waitForURL(/\/pay\//)
  const transId = transIdOf(page)
  const paymentId = paymentOfTrans(transId)
  const gatewayMinor = Number(psql(`SELECT amount_minor FROM payment WHERE id = '${paymentId}'`))
  expect(psql(`SELECT reserved_voucher_minor FROM payment WHERE id = '${paymentId}'`)).toBe('60000')

  // The figure and the void read what the voucher holds, whatever the live payment reserves.
  const preview = await desk.json<{ refundableMinor: number }>(
    'GET',
    `/reception/vouchers/${voucher.id}/void/preview`,
    200,
  )
  expect(preview.refundableMinor).toBe(60_000)
  await desk.json('POST', `/reception/vouchers/${voucher.id}/void`, 200, {
    clientRequestId: randomUUID(),
    target: 'original_method',
    reason: 'customer_request',
  })

  await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
  await page.waitForURL(/\/payment\/return\//)
  await expect
    .poll(() => psql(`SELECT status FROM payment WHERE id = '${paymentId}'`), { timeout: 30_000 })
    .toBe('paid')
  await expect(page.getByRole('heading', { name: 'Platbu vracíme' })).toBeVisible({ timeout: 30_000 })
  paymentsWork()
  // One row for each part it paid, and together all of what the gateway took.
  const rows = psql(
    `SELECT status, reason, tender, amount_minor FROM payment_refund WHERE payment_id = '${paymentId}' ORDER BY id`,
  )
    .split('\n')
    .map((row) => row.split('|'))
  expect(new Set(rows.map(([status, reason, tender]) => `${status ?? ''} ${reason ?? ''} ${tender ?? ''}`))).toEqual(
    new Set(['accepted payment_too_late gateway']),
  )
  expect(rows.reduce((sum, row) => sum + Number(row[3]), 0)).toBe(gatewayMinor)
  expect((await fakePayment(transId)).refunds).toHaveLength(rows.length)
  // No court was confirmed, and nothing was drawn from the void voucher.
  expect(
    psql(
      `SELECT count(*) FROM booking WHERE order_id = '${orderId}' AND status IN ('confirmed_paid','confirmed_unpaid')`,
    ),
  ).toBe('0')
  expect(
    psql(`SELECT count(*) FROM payment WHERE gift_voucher_id = '${voucher.id}' AND created_at > '${started}'`),
  ).toBe('0')
  const after = (await api.json<Holdings>('GET', '/me/holdings', 200)).vouchers.find(({ id }) => id === voucher.id)
  expect(after?.state).toBe('void')
  expect(after?.remainingMinor).toBe(0)
  // Its courts stay held until the hold runs out, and a customer holds so many at a time: the next case needs its own.
  await api.send('DELETE', `/bookings/orders/${orderId}/hold`)
})

test('a pass voided while a checkout holds its use: the money goes back and the void stands', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const api = await customer(request)
  const desk = await refundDesk(request)
  const pass = (await api.json<Holdings>('GET', '/me/holdings', 200)).passes.find(
    ({ name, state }) => name === 'Mix 8' && state === 'usable',
  )
  if (!pass) throw new Error('the seeded pass')

  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/bookings'))
  await page.goto(
    bookUrl(SQUASH, day(12), 'calendar', blocksParam([1, 2, 3, 4].map((n) => [squashKurt(n), H(19), 60]))),
  )
  await page.getByRole('button', { name: 'Pokračovat' }).click()
  await page.waitForURL(/\/book\/checkout\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop() ?? ''
  await page.getByRole('checkbox', { name: /Permanentka Mix 8/ }).check()
  await page.getByRole('checkbox', { name: /^Kredit/ }).uncheck({ force: true })
  await page.getByRole('radio', { name: /Karta nebo převod/ }).check({ force: true })
  await page.getByRole('button', { name: /^Zaplatit \d/ }).click()
  await page.waitForURL(/\/pay\//)
  const transId = transIdOf(page)
  const paymentId = paymentOfTrans(transId)
  const gatewayMinor = Number(psql(`SELECT amount_minor FROM payment WHERE id = '${paymentId}'`))
  expect(Number(psql(`SELECT reserved_uses FROM payment WHERE id = '${paymentId}'`))).toBeGreaterThan(0)

  await desk.json('POST', `/reception/passes/${pass.id}/void`, 200, {
    clientRequestId: randomUUID(),
    target: 'original_method',
    reason: 'customer_request',
  })

  await page.getByRole('button', { name: 'Zaplatit', exact: true }).click()
  await page.waitForURL(/\/payment\/return\//)
  await expect(page.getByRole('heading', { name: 'Platbu vracíme' })).toBeVisible({ timeout: 30_000 })
  paymentsWork()
  const rows = refundsOfPayment(paymentId)
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.every((row) => row.startsWith('accepted:'))).toBe(true)
  expect(rows.reduce((sum, row) => sum + Number(row.split(':')[1]), 0)).toBe(gatewayMinor)
  expect(
    psql(
      `SELECT count(*) FROM booking WHERE order_id = '${orderId}' AND status IN ('confirmed_paid','confirmed_unpaid')`,
    ),
  ).toBe('0')
  expect(
    psql(
      `SELECT count(*) FROM product_pass_use WHERE booking_id IN (SELECT id FROM booking WHERE order_id = '${orderId}')`,
    ),
  ).toBe('0')
  const after = (await api.json<Holdings>('GET', '/me/holdings', 200)).passes.find(({ id }) => id === pass.id)
  expect(after?.state).toBe('void')
})
