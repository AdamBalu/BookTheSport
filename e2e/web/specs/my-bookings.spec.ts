import { expect, test } from '@playwright/test'

import { cancelBookings, confirmOrder, day, H, holdOrder, SQUASH, squashKurt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { reseed } from '../support/customers.ts'
import { payOnGateway } from '../support/payments.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// My bookings after a two-court order (spec §4.5 BKG-6, BKG-10, BKG-11; owner, 2026-11-02, `screen-account-bookings`
// G42 and G43, `screen-booking-order` G44): one card for the order, opening every court with its own code and cancel,
// and cancelling one court counts it on the card while the other stays booked. The order is made through the api as the
// picker makes it (holdOrder/confirmOrder), Squash D+12 10:00, free in the seed and more than 24 h ahead, so cancelling
// is free (no fee, no strike); the spec cancels what is left.

const CUSTOMER = 'test-customer'

type Booking = { id: string; status: string; siblings: { id: string; resourceName: string }[] }

test('a two-court order is one card, opens every court, and one court cancels alone', async ({ page, request }) => {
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
    const card = page.getByRole('link').filter({ hasText: 'Squash · Kurt 2 a Kurt 3' })
    await expect(card).toHaveCount(1)
    await expect(card).toContainText('10:00–11:00')
    await expect(card).toContainText(/Celkem \d/)

    await card.click()
    await page.waitForURL(new RegExp(`/bookings/order/${order.orderId}$`))
    const section2 = page.getByRole('region', { name: 'Kurt 2' })
    const section3 = page.getByRole('region', { name: 'Kurt 3' })
    await expect(section2.getByRole('img', { name: 'Kód pro recepci' })).toBeVisible()
    await expect(section3.getByRole('img', { name: 'Kód pro recepci' })).toBeVisible()
    await expect(section2.getByText(/^Zrušení je teď zdarma, do /)).toBeVisible()

    await section2.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    const sheet = page.getByRole('dialog', { name: 'Zrušit rezervaci?' })
    await expect(sheet).toContainText('Kurt 3 zůstane rezervovaný.')
    await sheet.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(page.getByText('Rezervace je zrušená.')).toBeVisible()
    await expect(section2.getByText('Zrušeno', { exact: true })).toBeVisible()
    await expect(section2.getByRole('img', { name: 'Kód pro recepci' })).toHaveCount(0)
    await expect(section3.getByRole('img', { name: 'Kód pro recepci' })).toBeVisible()
    await expect(page.getByText('Zrušeno 1 ze 2')).toBeVisible()

    const cancelled = await customer.json<Booking>('GET', `/me/bookings/${String(kurt2)}`, 200)
    const kept = await customer.json<Booking>('GET', `/me/bookings/${String(kurt3)}`, 200)
    expect(cancelled.status).toBe('cancelled')
    expect(kept.status).toBe('confirmed_unpaid')
    expect(kept.siblings).toEqual([])

    await page.goto(centreUrl('jih', '/bookings'))
    const partly = page.getByRole('link').filter({ hasText: 'Zrušeno 1 ze 2' })
    await expect(partly).toHaveCount(1)
    await expect(partly).toContainText('10:00–11:00 · Kurt 2')
    await expect(partly).toContainText('10:00–11:00 · Kurt 3')
    await expect(partly).toContainText(/Nezaplaceno/)
    await page.getByRole('radio', { name: 'Proběhlé' }).click()
    await expect(page.getByText('Zrušeno 1 ze 2')).toHaveCount(0)
  } finally {
    await cancelBookings(
      customer,
      order.bookings.map((booking) => booking.id),
    )
  }
})

test('cancelling the last court returns to the list, and the order then reads as one card', async ({
  page,
  request,
}) => {
  const customer = await centreClient(request, CUSTOMER, 'jih', { staff: false })
  const date = day(14)
  const held = await holdOrder(customer, SQUASH, [
    { resourceId: squashKurt(2), date, minute: H(10), minutes: 60 },
    { resourceId: squashKurt(3), date, minute: H(10), minutes: 60 },
  ])
  const order = await confirmOrder(customer, held)
  const [kurt2] = order.bookings
  if (!kurt2) throw new Error('the order has its courts')
  await customer.json<Booking>('POST', `/me/bookings/${kurt2.id}/cancel`, 200, { expectedFeeMinor: 0 })
  const path = `/bookings/order/${order.orderId}`
  try {
    await page.goto(centreUrl('jih', path))
    await signInThroughKeycloak(page, CUSTOMER)
    await page.getByRole('region', { name: 'Kurt 3' }).getByRole('button', { name: 'Zrušit rezervaci' }).click()
    const sheet = page.getByRole('dialog', { name: 'Zrušit rezervaci?' })
    await sheet.getByRole('button', { name: 'Zrušit rezervaci' }).click()

    await page.waitForURL(/\/bookings$/)
    await expect(page.getByRole('heading', { name: 'Moje rezervace' })).toBeVisible()
    await expect(page.getByText('Rezervace je zrušená.')).toBeVisible()

    await page.getByRole('radio', { name: 'Proběhlé' }).click()
    await page.locator(`a[href$="${path}"]`).click()
    await expect(page.getByRole('heading', { name: 'Squash · Kurt 2 a Kurt 3' })).toBeVisible()
    await expect(page.getByText('Zrušeno', { exact: true })).toHaveCount(1)
    await expect(page.getByRole('region')).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'Kód pro recepci' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Zrušit rezervaci' })).toHaveCount(0)
    await expect(page.getByText('Hráč', { exact: true })).toHaveCount(1)
    await expect(page.getByText('Storno poplatek')).toHaveCount(0)
  } finally {
    await cancelBookings(
      customer,
      order.bookings.map((booking) => booking.id),
    )
  }
})

test.describe('paying a two-court order', () => {
  test.afterAll(() => {
    reseed()
  })

  test('its one "Zaplatit online" pays every court of the order', async ({ page, request }) => {
    const customer = await centreClient(request, CUSTOMER, 'jih', { staff: false })
    const date = day(13)
    const held = await holdOrder(customer, SQUASH, [
      { resourceId: squashKurt(2), date, minute: H(10), minutes: 60 },
      { resourceId: squashKurt(3), date, minute: H(11), minutes: 60 },
    ])
    const order = await confirmOrder(customer, held)
    try {
      await page.goto(centreUrl('jih', '/bookings'))
      await signInThroughKeycloak(page, CUSTOMER)
      const card = page.locator('.MuiCard-root').filter({ hasText: '11:00–12:00 · Kurt 3' })
      await expect(card).toContainText('10:00–11:00 · Kurt 2')
      const pay = card.getByRole('button', { name: 'Zaplatit online', exact: true })
      await expect(pay).toHaveCount(1)
      await pay.click()
      await page.waitForURL(/\/pay\//)
      await payOnGateway(page)
      await expect(page.getByRole('heading', { name: 'Zaplaceno' })).toBeVisible({ timeout: 30_000 })

      await page.goto(centreUrl('jih', '/bookings'))
      await expect(card).toContainText('Zaplaceno')
      await expect(card.getByRole('button', { name: 'Zaplatit online', exact: true })).toHaveCount(0)
      const paid = await customer.json<{ bookings: { status: string }[] }>('GET', `/me/orders/${order.orderId}`, 200)
      expect(paid.bookings.map(({ status }) => status)).toEqual(['confirmed_paid', 'confirmed_paid'])
    } finally {
      await cancelBookings(
        customer,
        order.bookings.map((booking) => booking.id),
      )
    }
  })
})
