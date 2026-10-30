import { expect, test } from '@playwright/test'

import { cancelBookings, confirmOrder, day, H, holdOrder, SQUASH, squashKurt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// My bookings after a two-court order (spec §4.5 BKG-6, BKG-10, BKG-11; design §18.6): separate cards side by side
// with "spolu s", the detail with its QR and the sibling row, and cancelling one court while the other stays booked.
// The order is made through the api as the picker makes it (holdOrder/confirmOrder), Squash D+12 10:00, free in the
// seed and more than 24 h ahead, so cancelling is free (no fee, no strike); the spec cancels what is left.

const CUSTOMER = 'test-customer'

type Booking = { id: string; status: string; siblings: { id: string; resourceName: string }[] }

test('a two-court order shows two cards, the detail names the sibling, one court cancels alone (§18.6)', async ({
  page,
  request,
}) => {
  const customer = await centreClient(request, CUSTOMER, 'jih', { staff: false })
  const date = day(12)
  const held = await holdOrder(customer, SQUASH, [
    { resourceId: squashKurt(2), date, minute: H(10), minutes: 60 },
    { resourceId: squashKurt(3), date, minute: H(10), minutes: 60 },
  ])
  const order = await confirmOrder(customer, held)
  const [kurt2, kurt3] = order.bookings.map((booking) => booking.id)
  try {
    await page.goto(centreUrl('jih', '/bookings'))
    await signInThroughKeycloak(page, CUSTOMER)
    await expect(page.getByRole('heading', { name: 'Moje rezervace' })).toBeVisible()
    const card2 = page.getByRole('link').filter({ hasText: 'spolu s Kurt 3' })
    const card3 = page.getByRole('link').filter({ hasText: 'spolu s Kurt 2' })
    await expect(card2).toContainText('Squash · Kurt 2')
    await expect(card2).toContainText('10:00–11:00')
    await expect(card3).toContainText('Squash · Kurt 3')

    await card2.click()
    await page.waitForURL(new RegExp(`/bookings/${String(kurt2)}$`))
    await expect(page.getByText(/Rezervováno spolu s\s*Kurt 3/)).toBeVisible()
    await expect(page.getByRole('img', { name: 'Kód pro recepci' })).toBeVisible()
    await expect(page.getByText(/^Zrušení je teď zdarma, do /)).toBeVisible()

    await page.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    const sheet = page.getByRole('dialog', { name: 'Zrušit rezervaci?' })
    await expect(sheet).toContainText('Kurt 3 zůstane rezervovaný.')
    await sheet.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(page.getByText('Rezervace je zrušená.')).toBeVisible()

    const cancelled = await customer.json<Booking>('GET', `/me/bookings/${String(kurt2)}`, 200)
    const kept = await customer.json<Booking>('GET', `/me/bookings/${String(kurt3)}`, 200)
    expect(cancelled.status).toBe('cancelled')
    expect(kept.status).toBe('confirmed_unpaid')
    expect(kept.siblings).toEqual([])

    await page.goto(centreUrl('jih', '/bookings'))
    await expect(
      page.getByRole('link').filter({ hasText: 'Squash · Kurt 3' }).filter({ hasText: '10:00–11:00' }),
    ).toBeVisible()
    await expect(page.getByRole('link').filter({ hasText: 'spolu s' })).toHaveCount(0)
  } finally {
    await cancelBookings(
      customer,
      order.bookings.map((booking) => booking.id),
    )
  }
})
