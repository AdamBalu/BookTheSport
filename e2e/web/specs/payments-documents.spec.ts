import { type APIRequestContext, expect, test } from '@playwright/test'

import { day, money, signInCustomerAt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { reseed } from '../support/customers.ts'
import { psql, psqlOwner } from '../support/db.ts'
import { mailPart, mailsTo } from '../support/mailpit.ts'
import { sendMail } from '../support/notifications.ts'
import {
  fakeControl,
  fakePayment,
  openCheckout,
  payAtDesk,
  payCourtOnline,
  paymentsWork,
  startCardPayment,
} from '../support/payments.ts'
import {
  deskBook,
  H,
  pastHour,
  quietWeekday,
  REFUND_RECEPTION,
  setStatus,
  shiftBooking,
  squash,
} from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// PAY-4, TEN-5, NOT-2, PAY-5 on the real stack: documents, the mails in Mailpit, the day against the rows entered.

const WATCH = 'test-customer-watch'
const WATCH_MAIL = 'test-customer-watch@example.com'
const RECEPTION = 'test-reception'
const customerOnly = { staff: false }
const PDF_MAGIC = '%PDF-'
const REFUND_MINOR = 10_000

type MyPayment = {
  id: string
  documents: { id: string; number: string; kind: string; ready: boolean }[]
}

// A mail's Date has whole seconds.
const sentAfter = ({ Date: sent }: { Date: string }, since: Date) => new Date(sent).getTime() >= since.getTime() - 1000

const MAIL_RUNS = 8

// The worker sends a batch per run, and a fresh seed has queued more: it runs until this mail has gone.
const mailAfter = async (request: APIRequestContext, since: Date, subject: string) => {
  for (let run = 0; run < MAIL_RUNS; run += 1) {
    await sendMail()
    const mail = (await mailsTo(request, WATCH_MAIL)).find((one) => sentAfter(one, since) && one.Subject === subject)
    if (mail) return mail
  }
  throw new Error(`No mail "${subject}"`)
}

test.setTimeout(180_000)
test.afterAll(() => {
  reseed()
})

test('PAY-4, NOT-2: a receipt, a refund and late money each reach the mailbox, with the drawn words and no name', async ({
  page,
  request,
}) => {
  await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
  const since = new Date()
  const paid = await payCourtOnline(page, 2, day(13))
  const paidAmount = money((await fakePayment(paid.transId)).price)
  await expect(
    page.getByText('Doklad se připravuje. Najdete ho v Mých platbách.').or(page.getByText(/^Doklad /)),
  ).toBeVisible()
  paymentsWork()

  const customer = await centreClient(request, WATCH, 'jih', customerOnly)
  const shown = await customer.json<MyPayment>('GET', `/me/payments/${paid.paymentId}`, 200)
  const receipt = shown.documents.find(({ kind }) => kind === 'receipt')
  if (!receipt) throw new Error('No receipt')
  expect(receipt.ready).toBe(true)

  const receiptMail = await mailAfter(request, since, `Doklad o platbě ${receipt.number}`)
  expect(receiptMail.Text).toContain(`Platbu ${paidAmount} jsme přijali. Doklad je v příloze.`)
  expect(receiptMail.Text).not.toContain('Watch')
  expect(receiptMail.Attachments.map(({ ContentType }) => ContentType)).toContain('application/pdf')
  const attachment = receiptMail.Attachments.find(({ ContentType }) => ContentType === 'application/pdf')
  expect((await mailPart(request, receiptMail.ID, attachment?.PartID ?? '')).subarray(0, 5).toString()).toBe(PDF_MAGIC)

  // The customer's own document, and a stranger's 404.
  await page.goto(centreUrl('jih', '/profile/payments'))
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: receipt.number }).click(),
  ])
  expect(download.suggestedFilename()).toContain('.pdf')
  const pdf = await customer.send('GET', `/me/billing-documents/${receipt.id}/pdf`)
  expect(pdf.status()).toBe(200)
  expect(pdf.headers()['content-type']).toContain('application/pdf')
  const stranger = await centreClient(request, 'test-customer-trusted', 'jih', customerOnly)
  expect((await stranger.send('GET', `/me/billing-documents/${receipt.id}/pdf`)).status()).toBe(404)

  // A gateway refund's mail says "zadali", never "vráceno", and gives no date.
  const staff = await centreClient(request, REFUND_RECEPTION)
  const sinceRefund = new Date()
  await staff.json('POST', `/payments/${paid.paymentId}/refunds`, 201, {
    clientRequestId: crypto.randomUUID(),
    amountMinor: REFUND_MINOR,
    target: 'original_method',
    reason: 'customer_request',
  })
  paymentsWork()
  const refundMail = await mailAfter(request, sinceRefund, `Vrácení ${money(REFUND_MINOR)}`)
  expect(refundMail.Text).toContain(
    `Vrácení ${money(REFUND_MINOR)} jsme zadali platební bráně. Na účet dorazí podle lhůt vaší banky.`,
  )
  expect(refundMail.Text.toLowerCase()).not.toContain('vráceno')
  expect(refundMail.Attachments.length).toBeGreaterThan(0)

  // Late money: one mail, with both documents, no receipt mail before it.
  const orderId = await openCheckout(page, 3, day(13))
  const transId = await startCardPayment(page)
  psqlOwner(`UPDATE booking SET status = 'expired', hold_expires_at = NULL WHERE order_id = '${orderId}'`)
  const sinceLate = new Date()
  await fakeControl(`pay/${transId}`)
  await expect
    .poll(() => psql(`SELECT status FROM payment WHERE provider_transaction_id = '${transId}'`), { timeout: 20_000 })
    .toBe('paid')
  paymentsWork()
  await mailAfter(request, sinceLate, 'Platba dorazila po vypršení rezervace')
  const late = (await mailsTo(request, WATCH_MAIL)).filter(
    (mail) => sentAfter(mail, sinceLate) && !mail.Subject.startsWith('Rezervace'),
  )
  expect(late.map(({ Subject }) => Subject)).toEqual(['Platba dorazila po vypršení rezervace'])
  expect(late[0]?.Text).toContain(
    `Platba ${money((await fakePayment(transId)).price)} dorazila po vypršení rezervace. Celou ji vracíme platební bráně; termín už není držený.`,
  )
  expect(late[0]?.Attachments.filter(({ ContentType }) => ContentType === 'application/pdf')).toHaveLength(2)
})

test('§11.1: a billing PDF carries nosniff', async ({ request }) => {
  // Known bug, reported by Payments QE: the two billing PDF routes send no X-Content-Type-Options. Red when it is fixed.
  test.fail()
  const reception = await centreClient(request, RECEPTION)
  const documentId = psql(`SELECT id FROM billing_document WHERE rendered_at IS NOT NULL LIMIT 1`)
  paymentsWork()
  const pdf = await reception.send(
    'GET',
    `/reception/billing-documents/${documentId || psql('SELECT id FROM billing_document LIMIT 1')}/pdf`,
  )
  expect(pdf.headers()['x-content-type-options']).toBe('nosniff')
})

test('PAY-4, TEN-5: a non-test payment: its number series, an invoice once, the desk reads it, the read is logged', async ({
  page,
  request,
}) => {
  const reception = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(reception, 28)
  const booking = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(5)] })
  const { paymentId } = await payAtDesk(reception, booking.id)
  paymentsWork()

  await page.goto(centreUrl('jih', '/reception/payments'))
  await signInStaff(page, RECEPTION)
  const lastName = booking.customer.name.split(' ').at(-1) ?? ''
  await page.getByRole('row').filter({ hasText: lastName }).first().getByRole('button').first().click()
  const receipt = page.getByRole('button', { name: /^JIH-\d{4}-\d{6}$/ })
  await expect(receipt).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), receipt.click()])
  expect(download.suggestedFilename()).toMatch(/JIH-/)

  await page.getByRole('button', { name: 'Vystavit fakturu' }).click()
  const dialog = page.getByRole('dialog', { name: 'Vystavit fakturu' })
  await dialog.getByLabel('IČO').fill('1234')
  await dialog.getByLabel('DIČ, je-li').fill('12345678')
  await dialog.getByRole('button', { name: 'Vystavit fakturu' }).click()
  await expect(dialog.getByText('IČO má 8 číslic.')).toBeVisible()
  await expect(dialog.getByText(/DIČ začíná kódem země/)).toBeVisible()
  await dialog.getByLabel('Název firmy').fill('QE Firma s.r.o.')
  await dialog.getByLabel('IČO').fill('12345678')
  await dialog.getByLabel('DIČ, je-li').fill('CZ12345678')
  await dialog.getByLabel('Ulice a číslo').fill('Dlouhá 12')
  await dialog.getByLabel('PSČ a město').fill('110 00 Praha 1')
  await dialog.getByRole('button', { name: 'Vystavit fakturu' }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })

  const invoice = psql(
    `SELECT id, number FROM billing_document WHERE payment_id = '${paymentId}' AND kind = 'invoice'`,
  ).split('|')
  expect(invoice[1], 'a real series, not a test number').toMatch(/^F\d{4}-\d{4}$/)
  const again = await reception.send('POST', `/reception/payments/${paymentId}/invoice`, {
    companyName: 'Jiná s.r.o.',
    ico: '87654321',
    addressLines: ['X'],
  })
  expect(again.status()).toBe(409)
  paymentsWork()
  const pdf = await reception.send('GET', `/reception/billing-documents/${invoice[0] ?? ''}/pdf`)
  expect(pdf.status()).toBe(200)
  expect((await pdf.body()).subarray(0, 5).toString()).toBe(PDF_MAGIC)
  expect(
    Number(
      psql(
        `SELECT count(*) FROM audit_personal_data_access WHERE customer_profile_id = '${booking.customer.id}' AND kind = 'document_download'`,
      ),
    ),
    'a staff read of a buyer-bearing document is logged',
  ).toBeGreaterThan(0)
})

test('PAY-4: an anonymised customer keeps the invoice unaltered', async ({ request }) => {
  const reception = await centreClient(request, RECEPTION)
  const admin = await centreClient(request, 'test-centre-admin')
  const quiet = await quietWeekday(reception, 28)
  const booking = await deskBook(reception, { day: quiet, minute: H(10), courts: [squash(5)] })
  const { paymentId } = await payAtDesk(reception, booking.id)
  const made = await reception.json<{ id: string }>('POST', `/reception/payments/${paymentId}/invoice`, 201, {
    companyName: 'QE Firma s.r.o.',
    ico: '12345678',
    addressLines: ['Dlouhá 12'],
  })
  paymentsWork()
  const before = await (await reception.send('GET', `/reception/billing-documents/${made.id}/pdf`)).body()
  const row = () => psql(`SELECT number, buyer::text, total_minor FROM billing_document WHERE id = '${made.id}'`)
  const rowBefore = row()

  // Played by now: an upcoming booking blocks erasure.
  const past = await pastHour(reception, 9)
  shiftBooking(booking.id, past.startsAt, past.endsAt)
  setStatus(booking.id, 'completed')
  await admin.json('POST', `/customers/${booking.customer.id}/anonymise`, 200, {
    acceptDebt: true,
    acceptCredit: true,
  })
  expect(row()).toBe(rowBefore)
  const after = await (await reception.send('GET', `/reception/billing-documents/${made.id}/pdf`)).body()
  expect(after.equals(before), 'the very same PDF').toBe(true)
})

type DailyDto = {
  rows: { total: number; data: { amountMinor: number; testMode: boolean; kind: string; method: string | null }[] }
  byMethod: { method: string; count: number; sumMinor: number }[]
}

test('PAY-5: the day reconciles against the rows entered; a test payment counts in no sum', async ({
  page,
  request,
}) => {
  const reception = await centreClient(request, REFUND_RECEPTION)
  const today = day(0)
  const read = () => reception.json<DailyDto>('GET', `/reception/payments/daily?date=${today}&pageSize=200`, 200)
  const sumOf = (daily: DailyDto, method: string) => daily.byMethod.find((row) => row.method === method)?.sumMinor ?? 0
  const before = await read()

  const quiet = await quietWeekday(reception, 49)
  const cash = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(6)] })
  await payAtDesk(reception, cash.id)
  const terminal = await deskBook(reception, { day: quiet, minute: H(18), courts: [squash(6)] })
  const { paymentId: terminalPayment } = await payAtDesk(reception, terminal.id, 'card_terminal')
  await reception.json('POST', `/payments/${terminalPayment}/refunds`, 201, {
    clientRequestId: crypto.randomUUID(),
    amountMinor: 5_000,
    target: 'original_method',
    reason: 'customer_request',
  })

  await signInCustomerAt(page, WATCH, centreUrl('jih', '/bookings'))
  await payCourtOnline(page, 4, day(13))

  const after = await read()
  expect(sumOf(after, 'cash') - sumOf(before, 'cash')).toBe(30_000)
  expect(sumOf(after, 'card_terminal') - sumOf(before, 'card_terminal')).toBe(40_000 - 5_000)
  expect(sumOf(after, 'online'), 'a test payment is in no sum').toBe(sumOf(before, 'online'))

  // Each method's sum is what its non-test rows add up to.
  for (const { method, sumMinor } of after.byMethod) {
    const rows = after.rows.data.filter((row) => row.method === method && !row.testMode)
    expect(
      rows.reduce((sum, row) => sum + row.amountMinor, 0),
      `the rows of ${method}`,
    ).toBe(sumMinor)
  }
})
