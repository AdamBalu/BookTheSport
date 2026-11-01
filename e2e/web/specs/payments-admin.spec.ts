import { expect, test } from '@playwright/test'

import { day, signInCustomerAt } from '../support/booking.ts'
import { centreClient, expectApiError } from '../support/catalogue.ts'
import { reseed } from '../support/customers.ts'
import { psql, psqlOwner } from '../support/db.ts'
import { payAtDesk, payCourtOnline, paymentsWork, withLiveAllowedApi } from '../support/payments.ts'
import { deskBook, H, quietWeekday, REFUND_RECEPTION, SEVER_RECEPTION, squash } from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// ADM-4, XC-18, XC-23, XC-3 and the browser's part of the security plan (design §11.1) on "Firma a platby".

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'
const SECRET = 'fake-secret-1-not-real'
const OPEN = centreUrl('jih', '/admin/company')

test.setTimeout(150_000)
test.afterAll(() => {
  reseed()
})

test('ADM-4: the company autosaves field by field, and a refused field says why', async ({ page, request }) => {
  await page.goto(OPEN)
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { name: 'Firma a platby' })).toBeVisible()
  const admin = await centreClient(request, ADMIN)

  const name = page.getByLabel('Obchodní název')
  await name.fill('Sportcentrum Jih QE s.r.o.')
  await name.blur()
  await expect
    .poll(async () => (await admin.json<{ legalName: string }>('GET', '/company', 200)).legalName)
    .toBe('Sportcentrum Jih QE s.r.o.')
  const ico = page.getByLabel('IČO')
  const icoBefore = await ico.inputValue()
  await ico.fill('123')
  await ico.blur()
  await expect(page.getByText('IČO má 8 číslic.')).toBeVisible()
  expect((await admin.json<{ ico: string }>('GET', '/company', 200)).ico).toBe(icoBefore)

  // A number never goes down.
  const series = await admin.json<{ kind: string; nextNumber: number }[]>('GET', '/number-series', 200)
  const receipt = series.find(({ kind }) => kind === 'receipt')
  if (!receipt) throw new Error('No receipt series')
  await expectApiError(
    await admin.send('PATCH', '/number-series/receipt', { nextNumber: receipt.nextNumber - 1 }),
    409,
    'NUMBER_GOES_DOWN',
  )
})

test('XC-18, XC-23: credentials: refused keys change nothing, the secret never comes back, live is refused', async ({
  page,
  request,
}) => {
  const admin = await centreClient(request, ADMIN)
  const gatewayText = async () => (await admin.send('GET', '/payment-gateway')).text()
  const before = await gatewayText()
  expect(before).not.toContain(SECRET)
  expect(before).toContain('•••• ')

  await page.goto(OPEN)
  await signInStaff(page, ADMIN)
  await expect(page.getByText('Testovací režim').first()).toBeVisible()
  await expect(page.getByText('Ostrý provoz zatím není povolen')).toBeVisible()
  await expect(page.getByText('Adresa pro oznámení o platbách')).toBeVisible()

  await page.getByRole('button', { name: 'Změnit klíče' }).click()
  const dialog = page.getByRole('dialog', { name: 'Změnit klíče Comgate' })
  await dialog.getByLabel('Merchant ID').fill('fake-merchant-1')
  await dialog.getByLabel('Tajný klíč').fill('wrong-secret')
  await dialog.getByRole('button', { name: 'Ověřit a uložit' }).click()
  await expect(dialog).toBeVisible()
  await expect(page.getByText(/Comgate|klíč/).first()).toBeVisible()
  expect(await gatewayText(), 'refused keys change nothing').toBe(before)
  await dialog.getByRole('button', { name: 'Zrušit' }).click()

  await expectApiError(
    await admin.send('PATCH', '/payment-gateway/mode', { testMode: false }),
    409,
    'LIVE_PAYMENTS_DISABLED',
  )
  const ciphertext = psql(
    `SELECT encode(secret_ciphertext::bytea, 'escape') FROM payment_gateway_account WHERE merchant_id = 'fake-merchant-1' LIMIT 1`,
  )
  expect(ciphertext, 'stored sealed').not.toContain(SECRET)
  expect(await gatewayText()).not.toContain(ciphertext.slice(0, 16))

  // A staff role below admin, and a customer, reach none of it.
  const reception = await centreClient(request, RECEPTION)
  expect((await reception.send('GET', '/payment-gateway')).status()).toBe(403)
  const customer = await centreClient(request, 'test-customer', 'jih', { staff: false })
  expect((await customer.send('GET', '/payment-gateway')).status()).toBe(404)
  const anonymous = await centreClient(request, null)
  expect((await anonymous.send('GET', '/payment-gateway')).status()).toBe(401)
})

test('XC-23: going live reads what it takes back at each opening, and takes the test money back', async ({
  page,
  browser,
}) => {
  const context = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
  const customer = await context.newPage()
  await signInCustomerAt(customer, 'test-customer-watch', centreUrl('jih', '/bookings'))
  await page.goto(OPEN)
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { name: 'Firma a platby' })).toBeVisible()
  await withLiveAllowedApi(page, 'jih', async () => {
    await page.reload()
    const toLive = page.getByRole('button', { name: 'Přepnout na ostrý provoz' })
    await expect(toLive).toBeEnabled()
    const dialog = page.getByRole('dialog', { name: 'Přepnout na ostrý provoz?' })
    const open = async () => {
      await toLive.click()
      const text = dialog.getByText('Testovací platby se vezmou zpět')
      await expect(text).toBeVisible()
      return text.innerText()
    }
    const first = await open()
    await dialog.getByRole('button', { name: 'Zrušit' }).click()
    await expect(dialog).toBeHidden()

    // Test money that came in meanwhile is in the next opening's sentence.
    const paid = await payCourtOnline(customer, 5, day(13))
    const second = await open()
    expect(second).not.toBe(first)
    await dialog.getByRole('button', { name: 'Přepnout na ostrý provoz' }).click()
    await expect(page.getByText('Ostrý provoz', { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    expect(psql(`SELECT test_mode FROM payment_gateway_account WHERE merchant_id = 'fake-merchant-1'`)).toBe('f')
    expect(psql(`SELECT status FROM booking WHERE id = '${paid.bookingId}'`), 'to be paid again').toBe(
      'confirmed_unpaid',
    )
  })
  await context.close()
  // The seed writes test mode over the account, which the check refuses on a centre that went live.
  psqlOwner(`UPDATE payment_gateway_account SET went_live_at = NULL WHERE merchant_id = 'fake-merchant-1'`)
})

test("XC-3: another centre's ids answer 404, in the api and on the screen", async ({ page, request }) => {
  const reception = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(reception, 49)
  const booking = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(3)] })
  const { paymentId } = await payAtDesk(reception, booking.id)
  paymentsWork()
  const documentId = psql(`SELECT id FROM billing_document WHERE payment_id = '${paymentId}' LIMIT 1`)

  const foreign = await centreClient(request, SEVER_RECEPTION, 'sever')
  for (const path of [
    `/reception/payments/${paymentId}`,
    `/reception/billing-documents/${documentId}/pdf`,
    `/reception/payments/due?bookingId=${booking.id}`,
  ])
    expect((await foreign.send('GET', path)).status(), path).toBe(404)
  expect(
    (
      await foreign.send('POST', `/reception/payments/${paymentId}/invoice`, {
        companyName: 'X',
        ico: '12345678',
        addressLines: ['X'],
      })
    ).status(),
  ).toBe(404)

  const staffRefund = await centreClient(request, REFUND_RECEPTION)
  const whitelisted = await staffRefund.send('POST', `/payments/${paymentId}/refunds`, {
    clientRequestId: crypto.randomUUID(),
    amountMinor: 100,
    target: 'original_method',
    reason: 'credit_payout',
  })
  expect(whitelisted.status(), 'a system-only reason from staff').toBe(400)
  const cardTender = await reception.send('POST', '/reception/payments', {
    clientRequestId: crypto.randomUUID(),
    items: [],
    tenders: [{ tender: 'gateway', amountMinor: 100 }],
  })
  expect(cardTender.status(), 'the gateway is no desk tender').toBe(400)

  await page.goto(centreUrl('sever', `/reception/payments?date=${quiet.date}`))
  await signInStaff(page, SEVER_RECEPTION)
  await expect(page.getByText(booking.customer.name)).toHaveCount(0)
})
