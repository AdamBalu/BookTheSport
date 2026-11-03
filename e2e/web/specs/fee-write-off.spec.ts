import { expect, type Page, test } from '@playwright/test'

import { confirmOrder, day, H, holdOrder, money, SQUASH, squashKurt } from '../support/booking.ts'
import { type CentreClient, centreClient } from '../support/catalogue.ts'
import { ADMIN, RECEPTION, reseed } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { panelOf, pastHour, shiftBooking, soonSlot } from '../support/reception.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// A fee staff wrote off is owed no more (payments design §2.11), and the customer is told so: "Prominuto" on its row, no
// "Dluh" on the card or the row, and no "Poplatek zaplatíte na recepci". The real desk users mark and write off; a QE
// order is shifted into the past (`shiftBooking`) for a no-show, and a late cancellation is booked soon. Every
// fee here is a strike at jih's limit of 2, so the cancellation runs first and the seed puts test-customer back after.

const CUSTOMER = 'test-customer'
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }

type Mine = {
  fee: { amountMinor: number; outstandingMinor: number; waivedMinor: number }
  payment: { outstandingMinor: number }
}

const writeOffFees = async (admin: CentreClient, orderId: string) => {
  const parts = psql(`SELECT id FROM sales_order_due_part WHERE order_id = '${orderId}' AND purpose = 'fee'`)
  for (const id of parts.split('\n')) {
    const response = await admin.send('POST', `/due-parts/${id}/write-off`, { reason: 'goodwill' })
    expect(response.status()).toBe(204)
  }
}

const expectWaivedRow = async (page: Page, feeLabel: string, minor: number) => {
  const row = page.getByText(feeLabel, { exact: true }).locator('..')
  await expect(row.getByText(`Prominuto · ${money(minor)}`, { exact: true })).toBeVisible()
  await expect(row.getByText(/^Dluh/)).toHaveCount(0)
  await expect(page.getByText(/^Poplatek zaplatíte na recepci/)).toHaveCount(0)
}

test.afterAll(reseed)

test('a written-off fee reads waived on the booking, the order and the cards, on a phone and a desktop', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const customer = await centreClient(request, CUSTOMER, 'jih', { staff: false })
  const reception = await centreClient(request, RECEPTION)
  const admin = await centreClient(request, ADMIN)
  const mine = (id: string) => customer.json<Mine>('GET', `/me/bookings/${id}`, 200)

  // A late cancellation: inside a tier, whatever the hour of the run.
  const soon = await soonSlot(reception)
  const single = await confirmOrder(
    customer,
    await holdOrder(customer, SQUASH, [
      { resourceId: soon.courts[0] ?? '', date: soon.day.date, minute: soon.minute, minutes: 60 },
    ]),
  )
  const [cancelled = ''] = single.bookings.map((booking) => booking.id)
  const preview = await panelOf(reception, cancelled)
  await reception.json('POST', `/reception/bookings/${cancelled}/cancel`, 200, {
    expectedFeeMinor: preview.actions.cancel.feeMinor,
    expectedVersion: preview.version,
  })
  await writeOffFees(admin, single.orderId)
  const { fee: cancelFee } = await mine(cancelled)
  expect(preview.actions.cancel.feeMinor).toBeGreaterThan(0)
  expect(cancelFee).toEqual({
    amountMinor: preview.actions.cancel.feeMinor,
    outstandingMinor: 0,
    waivedMinor: preview.actions.cancel.feeMinor,
  })

  // Two courts of one order, both no-shows at 100 %, both written off.
  const order = await confirmOrder(
    customer,
    await holdOrder(customer, SQUASH, [
      { resourceId: squashKurt(2), date: day(14), minute: H(12), minutes: 60 },
      { resourceId: squashKurt(3), date: day(14), minute: H(12), minutes: 60 },
    ]),
  )
  const past = await pastHour(reception, 18)
  for (const { id } of order.bookings) {
    shiftBooking(id, past.startsAt, past.endsAt)
    const panel = await panelOf(reception, id)
    await reception.json('POST', `/reception/bookings/${id}/no-show`, 200, {
      expectedFeeMinor: panel.actions.noShow.feeMinor,
      expectedVersion: panel.version,
    })
  }
  const [court = ''] = order.bookings.map((booking) => booking.id)
  const owing = await mine(court)
  expect(owing.fee.outstandingMinor).toBe(owing.fee.amountMinor)
  await writeOffFees(admin, order.orderId)
  const waived = await mine(court)
  expect(waived.fee).toEqual({ ...owing.fee, outstandingMinor: 0, waivedMinor: owing.fee.amountMinor })
  expect(waived.payment.outstandingMinor).toBe(0)

  await page.goto(centreUrl('jih', `/bookings/${court}`))
  await signInThroughKeycloak(page, CUSTOMER)
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport)

    await page.goto(centreUrl('jih', `/bookings/${court}`))
    await expectWaivedRow(page, 'Poplatek za nedostavení', waived.fee.waivedMinor)

    await page.goto(centreUrl('jih', `/bookings/order/${order.orderId}`))
    await expect(page.getByRole('region', { name: 'Kurt 2' })).toBeVisible()
    await expect(page.getByText(/^Prominuto · /)).toHaveCount(2)
    await expect(page.getByText(/^Dluh/)).toHaveCount(0)
    await expect(page.getByText('Zaplaceno', { exact: true })).toHaveCount(0)

    await page.goto(centreUrl('jih', `/bookings/${cancelled}`))
    await expectWaivedRow(page, 'Storno poplatek', cancelFee.waivedMinor)

    await page.goto(centreUrl('jih', '/bookings'))
    await page.getByRole('radio', { name: 'Proběhlé' }).click()
    const card = page.getByRole('link').filter({ hasText: 'Squash · Kurt 2 a Kurt 3' }).first()
    await expect(card).toContainText('Nedostavení')
    await expect(card).not.toContainText('Dluh')
    await expect(card).not.toContainText('Zaplaceno')
  }
})
