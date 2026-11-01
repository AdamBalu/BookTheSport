import { readFileSync } from 'node:fs'

import { expect, type Locator, type Page, test } from '@playwright/test'

import { day, signInCustomerAt } from '../support/booking.ts'
import { centreClient, SEED } from '../support/catalogue.ts'
import { PEOPLE, reseed } from '../support/customers.ts'
import { psql, psqlOwner } from '../support/db.ts'
import { fakeControl, fakePayment, payAtDesk, payCourtOnline, paymentsWork } from '../support/payments.ts'
import {
  bookingPanel,
  calendarUrl,
  deskBook,
  H,
  openCalendar,
  panelOf,
  pastHour,
  previewMove,
  quietWeekday,
  REFUND_RECEPTION,
  shiftBooking,
  slotAt,
  squash,
} from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// PAY-2, PAY-3, XC-11, BKG-6, BKG-9 and G-P3, G-P4 at the desk, on money the real routes wrote.

const RECEPTION = 'test-reception'
const ANONYMISED_FEE_BOOKING = 'fa500000-0000-4000-8000-000000000042'

const actionRow = (scope: Locator, name: string) => scope.getByRole('button', { name: new RegExp(`^${name}`) })
const takeDialog = (page: Page) => page.getByRole('dialog', { name: 'Přijmout platbu' })
const tile = (scope: Locator, name: string) => scope.getByRole('checkbox', { name: new RegExp(name) })
const chooseReason = async (page: Page, dialog: Locator, reason: string) => {
  await dialog.getByRole('button', { name: /Důvod/ }).click()
  await page.getByRole('option', { name: reason }).click()
}

const openTake = async (page: Page, date: string, id: string, user = RECEPTION) => {
  await openCalendar(page, user, { activity: SEED.squash, date, booking: id })
  await actionRow(bookingPanel(page), 'Přijmout').click()
  await expect(takeDialog(page)).toBeVisible()
  return takeDialog(page)
}

const paymentCount = (bookingId: string) =>
  Number(psql(`SELECT count(DISTINCT payment_id) FROM payment_part WHERE booking_id = '${bookingId}'`))

test.setTimeout(150_000)
test.afterAll(() => {
  reseed()
})

test.describe('PAY-2: taking money', () => {
  test('a paid booking\'s "Uhradit dluh": the list holds more than the button named, and its caption says what', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const paid = await deskBook(client, {
      day: quiet,
      minute: H(9),
      courts: [squash(1)],
      customerProfileId: PEOPLE.eva,
    })
    await payAtDesk(client, paid.id)
    await deskBook(client, { day: quiet, minute: H(11), courts: [squash(2)], customerProfileId: PEOPLE.eva })

    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date, booking: paid.id })
    const named = bookingPanel(page).getByRole('button', { name: /^Uhradit dluh / })
    const overdue = (await named.innerText()).replace('Uhradit dluh ', '')
    await named.click()
    const dialog = takeDialog(page)
    await expect(dialog.getByText(`Z položek níže je ${overdue} po splatnosti a `)).toBeVisible()
    await expect(dialog.getByText(/splatných později\. Co teď nechcete přijmout, odškrtněte\.$/)).toBeVisible()
  })

  test('cash with change and a double tap: one payment; the receipt downloads as a PDF', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await deskBook(client, { day: quiet, minute: H(18), courts: [squash(1)] })
    const dialog = await openTake(page, quiet.date, booking.id)

    await expect(dialog.getByText('K úhradě')).toBeVisible()
    await tile(dialog, 'Hotově').check({ force: true })
    await dialog.getByRole('textbox', { name: 'Přijato hotově' }).fill('500')
    await expect(dialog.getByText('Vrátit', { exact: true })).toBeVisible()
    await expect(dialog.getByText('100 Kč')).toBeVisible()
    await dialog.getByRole('button', { name: 'Přijmout 400 Kč' }).dblclick()
    await expect(dialog.getByText('Zaplaceno', { exact: true })).toBeVisible()
    expect(paymentCount(booking.id), 'a double tap records once').toBe(1)
    expect((await panelOf(client, booking.id)).payment).toMatchObject({ state: 'paid', outstandingMinor: 0 })

    // No worker has run: the link is there at once, and the click renders the PDF.
    const link = dialog.getByRole('button', { name: /^JIH-/ })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
    const path = await download.path()
    expect(readFileSync(path).subarray(0, 5).toString()).toBe('%PDF-')
    expect(download.suggestedFilename()).toMatch(/JIH-/)

    // Later, where staff look: the panel and the customer's card, the same file.
    const number = (await link.textContent()) ?? ''
    await dialog.getByRole('button', { name: 'Zavřít' }).last().click()
    const panelLink = bookingPanel(page).getByRole('button', { name: number })
    await expect(panelLink).toBeVisible()
    const [fromPanel] = await Promise.all([page.waitForEvent('download'), panelLink.click()])
    expect(readFileSync(await fromPanel.path()).equals(readFileSync(path))).toBe(true)
    await page.goto(centreUrl('jih', `/customers/${booking.customer.id}`))
    const payments = page.getByRole('region', { name: 'Platby' })
    const cardLink = payments.getByRole('button', { name: number })
    await expect(cardLink).toBeVisible()
    expect((await cardLink.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    const [fromCard] = await Promise.all([page.waitForEvent('download'), cardLink.click()])
    expect(readFileSync(await fromCard.path()).equals(readFileSync(path))).toBe(true)
  })

  test('terminal, and a split of both tenders', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const terminal = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(2)] })
    const dialog = await openTake(page, quiet.date, terminal.id)
    await tile(dialog, 'Terminál').check({ force: true })
    await tile(dialog, 'Hotově').uncheck({ force: true })
    await expect(dialog.getByText('Částku naúčtujte na terminálu recepce. Tady ji jen zapíšete.')).toBeVisible()
    await dialog.getByRole('button', { name: /^Přijmout / }).click()
    await expect(dialog.getByText('Na terminálu', { exact: true })).toBeVisible()
    expect((await panelOf(client, terminal.id)).payment.state).toBe('paid')

    const split = await deskBook(client, { day: quiet, minute: H(10), courts: [squash(2)] })
    await page.goto(calendarUrl({ activity: SEED.squash, date: quiet.date, booking: split.id }))
    await actionRow(bookingPanel(page), 'Přijmout').click()
    const second = takeDialog(page)
    await tile(second, 'Hotově').check({ force: true })
    await tile(second, 'Terminál').check({ force: true })
    await second.getByRole('textbox', { name: 'Hotově', exact: true }).fill('100')
    await expect(second.getByRole('textbox', { name: 'Terminál', exact: true })).toHaveValue('200')
    await second.getByRole('button', { name: 'Přijmout 300 Kč' }).click()
    await expect(second.getByText('Na terminálu', { exact: true })).toBeVisible()
    expect(paymentCount(split.id), 'one payment per tender').toBe(2)
    expect((await panelOf(client, split.id)).payment.state).toBe('paid')
  })

  test('an anonymised customer pays an old debt from "Nezaplaceno", under no name', async ({ page, request }) => {
    const client = await centreClient(request, REFUND_RECEPTION)
    await page.goto(centreUrl('jih', '/reception/payments?tab=open'))
    await signInStaff(page, REFUND_RECEPTION)
    const row = page.getByRole('row').filter({ hasText: 'Anonymizovaný profil' }).first()
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: 'Přijmout' }).click()
    const dialog = takeDialog(page)
    await expect(dialog.getByText('Anonymizovaný profil')).toBeVisible()
    await tile(dialog, 'Hotově').check({ force: true })
    await dialog.getByRole('button', { name: /^Přijmout / }).click()
    await expect(dialog.getByText('Zaplaceno', { exact: true })).toBeVisible()
    expect((await panelOf(client, ANONYMISED_FEE_BOOKING)).customerDebtMinor).toBe(0)
  })
})

test.describe('PAY-3, XC-11: money back', () => {
  test('reception without the permission has no way, the api refuses too', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 35)
    const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(3)] })
    const { paymentId } = await payAtDesk(client, booking.id)
    const refused = await client.send('POST', `/payments/${paymentId}/refunds`, {
      clientRequestId: crypto.randomUUID(),
      amountMinor: 100,
      target: 'original_method',
      reason: 'customer_request',
    })
    expect(refused.status()).toBe(403)
    await page.goto(centreUrl('jih', '/reception/refunds'))
    await signInStaff(page, RECEPTION)
    await expect(page.getByRole('table', { name: 'Ke kontrole' })).toHaveCount(0)
    await page.goto(centreUrl('jih', '/reception/payments'))
    await page.getByRole('row').filter({ hasText: 'Hotově' }).first().getByRole('button').first().click()
    await expect(page.getByText('Položky')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Vrátit', exact: true })).toHaveCount(0)
  })

  test('a recording error: part of a desk payment back to the drawer, with its credit note', async ({
    page,
    request,
  }) => {
    const reception = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(reception, 35)
    const booking = await deskBook(reception, { day: quiet, minute: H(10), courts: [squash(3)] })
    const { paymentId } = await payAtDesk(reception, booking.id)
    await page.goto(centreUrl('jih', '/reception/payments'))
    await signInStaff(page, REFUND_RECEPTION)
    const lastName = booking.customer.name.split(' ').at(-1) ?? ''
    await page.getByRole('row').filter({ hasText: lastName }).first().getByRole('button').first().click()
    await page.getByRole('button', { name: 'Vrátit', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Vrátit platbu' })
    await dialog.getByRole('textbox', { name: 'Částka' }).fill('50')
    await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
    await expect(dialog.getByText('50 Kč hotově')).toBeVisible()
    await chooseReason(page, dialog, 'Chyba při zápisu platby')
    await dialog.getByRole('button', { name: 'Vrátit 50 Kč' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    expect(psql(`SELECT status, reason FROM payment_refund WHERE payment_id = '${paymentId}'`)).toBe(
      'accepted|recording_error',
    )
    paymentsWork()
    expect(
      psql(`SELECT count(*) FROM billing_document WHERE payment_id = '${paymentId}' AND kind = 'credit_note'`),
    ).toBe('1')
    await page.goto(centreUrl('jih', '/reception/refunds'))
    await expect(
      page.getByRole('table', { name: 'Ostatní' }).getByRole('row').filter({ hasText: lastName }),
    ).toContainText('Vráceno')
  })

  test('a gateway refund: a partial one reads Zadáno, unknown goes to "Ke kontrole" and is resolved', async ({
    page,
    request,
    browser,
  }) => {
    const customerContext = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
    const customerPage = await customerContext.newPage()
    await signInCustomerAt(customerPage, 'test-customer-watch', centreUrl('jih', '/bookings'))
    const first = await payCourtOnline(customerPage, 5, day(14))
    const second = await payCourtOnline(customerPage, 6, day(14))
    const third = await payCourtOnline(customerPage, 4, day(14))

    const staff = await centreClient(request, REFUND_RECEPTION)
    const ask = (paymentId: string, amountMinor: number) =>
      staff.json<{ id: string }[]>('POST', `/payments/${paymentId}/refunds`, 201, {
        clientRequestId: crypto.randomUUID(),
        amountMinor,
        target: 'original_method',
        reason: 'customer_request',
      })

    // A partial refund through the dialog: "na kartu přes Comgate", the gateway's own split line.
    await page.goto(centreUrl('jih', '/reception/payments'))
    await signInStaff(page, REFUND_RECEPTION)
    await page.getByRole('row').filter({ hasText: 'Online' }).first().waitFor()
    await page.goto(centreUrl('jih', `/reception/refunds`))
    await ask(first.paymentId, 10_000)
    paymentsWork()
    expect(psql(`SELECT status FROM payment_refund WHERE payment_id = '${first.paymentId}'`)).toBe('accepted')
    expect((await fakePayment(first.transId)).refunds).toHaveLength(1)
    await customerPage.goto(centreUrl('jih', '/profile/payments'))
    await expect(customerPage.getByText('Vrácení 100 Kč na původní platbu')).toBeVisible()
    const partial = customerPage.getByText('Vrácení 100 Kč na původní platbu').locator('..')
    await expect(partial.getByText('Zadáno')).toBeVisible()

    // Unknown: never retried; a person checks the portal.
    await fakeControl('next-refund?mode=unknown')
    await ask(second.paymentId, 5_000)
    paymentsWork()
    expect(psql(`SELECT status FROM payment_refund WHERE payment_id = '${second.paymentId}'`)).toBe('needs_check')
    await fakeControl('next-refund?mode=unknown')
    await ask(third.paymentId, 6_000)
    paymentsWork()
    expect(psql(`SELECT status FROM payment_refund WHERE payment_id = '${third.paymentId}'`)).toBe('needs_check')

    await page.reload()
    const check = page.getByRole('table', { name: 'Ke kontrole' })
    const fifty = check.getByRole('row').filter({ hasText: '50 Kč' }).filter({ hasText: 'Zkontrolujte' }).first()
    await fifty.getByRole('button', { name: 'Proběhlo', exact: true }).click()
    const yes = page.getByRole('dialog', { name: 'Vrácení proběhlo?' })
    await yes.getByRole('button', { name: 'Proběhlo', exact: true }).click()
    await expect(yes).toBeHidden({ timeout: 15_000 })
    expect(psql(`SELECT status FROM payment_refund WHERE payment_id = '${second.paymentId}'`)).toBe('accepted')

    const sixty = check.getByRole('row').filter({ hasText: '60 Kč' }).filter({ hasText: 'Zkontrolujte' }).first()
    await sixty.getByRole('button', { name: 'Neproběhlo', exact: true }).click()
    const no = page.getByRole('dialog', { name: 'Vrácení neproběhlo?' })
    await no.getByRole('button', { name: 'Neproběhlo', exact: true }).click()
    await expect(no).toBeHidden({ timeout: 15_000 })
    expect(psql(`SELECT status FROM payment_refund WHERE payment_id = '${third.paymentId}'`)).toBe('failed')
    await customerContext.close()
  })
})

test.describe('BKG-6, BKG-9: bookings with money', () => {
  test('moved to a cheaper time: the dialog returns the difference; moved up: the difference is due', async ({
    page,
    request,
  }) => {
    const reception = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(reception, 42)
    const booking = await deskBook(reception, { day: quiet, minute: H(18), courts: [squash(1)] })
    await payAtDesk(reception, booking.id)
    const staff = await centreClient(request, REFUND_RECEPTION)
    const preview = await previewMove(staff, booking.id, squash(1), slotAt(quiet, H(9)))
    expect(preview).toMatchObject({ refundMinor: 10_000, slotFree: true })

    await openCalendar(page, REFUND_RECEPTION, { activity: SEED.squash, date: quiet.date, booking: booking.id })
    await bookingPanel(page).getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Vyberte nový termín')).toBeVisible()
    await page.getByRole('button', { name: 'Přesunout sem: 9:00, Kurt 1', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Přesunout rezervaci' })
    await expect(dialog.getByText('100 Kč', { exact: false }).first()).toBeVisible()
    await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
    await expect(dialog.getByText('100 Kč hotově')).toBeVisible()
    await chooseReason(page, dialog, 'Změna ceny')
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    const moved = await panelOf(staff, booking.id)
    expect(moved).toMatchObject({ startMinute: H(9), totalMinor: 30_000 })
    expect(moved.payment).toMatchObject({ settledMinor: 30_000, outstandingMinor: 0 })

    const preview2 = await previewMove(staff, booking.id, squash(1), slotAt(quiet, H(18)))
    expect(preview2).toMatchObject({ differenceMinor: 10_000, refundMinor: 0, outstandingAfterMinor: 10_000 })
    await staff.json('POST', `/reception/bookings/${booking.id}/move`, 200, {
      resourceId: squash(1),
      startsAt: slotAt(quiet, H(18)),
      expectedFingerprint: preview2.fingerprint,
      expectedVersion: moved.version,
    })
    const up = await panelOf(staff, booking.id)
    expect(up.payment).toMatchObject({ settledMinor: 30_000, outstandingMinor: 10_000 })
  })

  test('cancelling a paid booking returns the money through the dialog', async ({ page, request }) => {
    const reception = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(reception, 42)
    const booking = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(2)] })
    const { paymentId } = await payAtDesk(reception, booking.id, 'card_terminal')
    await openCalendar(page, REFUND_RECEPTION, { activity: SEED.squash, date: quiet.date, booking: booking.id })
    await actionRow(bookingPanel(page), 'Zrušit rezervaci').click()
    const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
    await expect(dialog.getByText('300 Kč na terminálu')).toBeVisible()
    await chooseReason(page, dialog, 'Žádost zákazníka')
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    expect(psql(`SELECT status, tender FROM payment_refund WHERE payment_id = '${paymentId}'`)).toBe(
      'accepted|card_terminal',
    )
    expect((await panelOf(reception, booking.id)).status).toBe('cancelled')
  })

  test('a paid no-show: the fee comes from the payment, what is over returns through the dialog', async ({
    page,
    request,
  }) => {
    // Half the price as the no-show fee, so something is left to return; the reseed puts the policy back.
    psqlOwner(`UPDATE booking_cancellation_tier SET fee_kind = 'percent', fee_value = 5000 WHERE no_show`)
    const reception = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(reception, 42)
    const booking = await deskBook(reception, { day: quiet, minute: H(10), courts: [squash(2)] })
    const { paymentId } = await payAtDesk(reception, booking.id)
    const past = await pastHour(reception, 9)
    const restore = shiftBooking(booking.id, past.startsAt, past.endsAt)
    try {
      await openCalendar(page, REFUND_RECEPTION, { activity: SEED.squash, date: past.day.date, booking: booking.id })
      await actionRow(bookingPanel(page), 'Označit nedostavení').click()
      const dialog = page.getByRole('dialog', { name: 'Označit nedostavení' })
      await expect(dialog.getByText(/Poplatek/).first()).toBeVisible()
      await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
      await expect(dialog.getByText('150 Kč hotově')).toBeVisible()
      await chooseReason(page, dialog, 'Žádost zákazníka')
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(dialog).toBeHidden({ timeout: 15_000 })
      await expect(bookingPanel(page).getByText(/^Nedostavení · poplatek/)).toBeVisible()
      const shown = await panelOf(reception, booking.id)
      expect(shown).toMatchObject({ status: 'no_show', customerDebtMinor: 0 })
      expect(psql(`SELECT status, amount_minor, tender FROM payment_refund WHERE payment_id = '${paymentId}'`)).toBe(
        'accepted|15000|cash',
      )
    } finally {
      restore()
    }
  })
})

test.describe('a gateway split line (G-P3)', () => {
  test('cancelling a booking paid online reads "na kartu přes Comgate", and the money goes back to the gateway', async ({
    page,
    request,
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
    const customerPage = await context.newPage()
    await signInCustomerAt(customerPage, 'test-customer-watch', centreUrl('jih', '/bookings'))
    const paid = await payCourtOnline(customerPage, 3, day(14))
    const staff = await centreClient(request, REFUND_RECEPTION)
    const { date } = await panelOf(staff, paid.bookingId)
    await openCalendar(page, REFUND_RECEPTION, { activity: SEED.squash, date, booking: paid.bookingId })
    await actionRow(bookingPanel(page), 'Zrušit rezervaci').click()
    const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
    await expect(dialog.getByText(/na kartu přes Comgate$/)).toBeVisible()
    await chooseReason(page, dialog, 'Žádost zákazníka')
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    paymentsWork()
    expect(psql(`SELECT status, tender FROM payment_refund WHERE payment_id = '${paid.paymentId}'`)).toBe(
      'accepted|gateway',
    )
    expect((await fakePayment(paid.transId)).refunds).toHaveLength(1)
    await context.close()
  })
})

test.describe('check-in', () => {
  test('"Přijmout" on a check-in result opens the money dialog and records it', async ({ page, request }) => {
    const reception = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(reception, 49)
    const from = new Date(Date.now() - 600_000)
    const to = new Date(Date.now() + 3_000_000)
    // The seed fills every Squash court on some evenings and times its check-in bookings from "now", so this test makes
    // its own room on Kurt 1, a year on, and puts back what it moved.
    const moved = psqlOwner(
      `UPDATE booking SET starts_at = starts_at + interval '1 year', ends_at = ends_at + interval '1 year'
       WHERE resource_id = '${squash(1)}' AND status NOT IN ('cancelled', 'expired')
         AND tstzrange(starts_at, ends_at) && tstzrange('${from.toISOString()}', '${to.toISOString()}') RETURNING id`,
    )
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^[0-9a-f-]{36}$/.test(line))
    const booking = await deskBook(reception, { day: quiet, minute: H(9), courts: [squash(1)] })
    const past = await pastHour(reception, 9)
    const restore = shiftBooking(booking.id, from, to)
    try {
      await page.goto(centreUrl('jih', '/check-in'))
      await signInStaff(page, RECEPTION)
      expect(past.day.date).not.toBe('')
      const name = booking.customer.name
      await page.getByText(name).first().click()
      const take = page.getByRole('button', { name: /^Přijmout/ }).first()
      await expect(take).toBeVisible()
      await take.click()
      const dialog = takeDialog(page)
      await tile(dialog, 'Hotově').check({ force: true })
      await dialog.getByRole('button', { name: /^Přijmout / }).click()
      await expect(dialog.getByText('Zaplaceno', { exact: true })).toBeVisible()
      expect((await panelOf(reception, booking.id)).payment.state).toBe('paid')
    } finally {
      restore()
      for (const id of moved)
        psqlOwner(
          `UPDATE booking SET starts_at = starts_at - interval '1 year', ends_at = ends_at - interval '1 year' WHERE id = '${id}'`,
        )
    }
  })
})
