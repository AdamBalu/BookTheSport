import { addDays, type CentreClient, centreInstant, centreToday, SEED } from './catalogue.ts'
import { centreUrl, signInThroughKeycloak } from './stack.ts'

import type { Locator, Page } from '@playwright/test'

// Customer booking (docs/superpowers/specs/2026-10-30-customer-booking-design.md, §18 multi-court) on the real stack.
// Seed: api `npm run seed` (design §10). The seed fills D+1 and D+2 and test-customer's own D+3, D+4 and D+6 bookings;
// every spec here writes on D+7 or later, at its own day and hours, and cancels or releases what it made, so specs
// stay independent and a seed rerun never meets a QE leftover (the seed also cancels active non-seed bookings that
// overlap a seeded window).

export const H = (hour: number) => hour * 60

// Squash Kurt n (catalogue seed ids, display order 1–6).
export const squashKurt = (n: number) => `ca7a0000-0000-4000-8000-00000002${String(n).padStart(4, '0')}`

// The centre-local date `days` from today.
export const day = (days: number) => addDays(centreToday(), days)

type Mode = 'calendar' | 'time_slots'

export const bookUrl = (activityId: string, date: string, mode: Mode, extra = '') =>
  centreUrl('jih', `/book/${activityId}?date=${date}&mode=${mode}${extra}`)

// `blocks=<resourceId>~<startMinute>~<minutes>,…`: the calendar's per-court blocks in the URL (booking.params.ts).
export const blocksParam = (blocks: readonly [string, number, number][]) =>
  `&blocks=${blocks.map(([id, start, minutes]) => `${id}~${String(start)}~${String(minutes)}`).join(',')}`

// A customer signs in through the real Keycloak page (a protected page asks for it), then opens `url`.
export const signInCustomerAt = async (page: Page, user: string, url: string) => {
  await page.goto(centreUrl('jih', '/bookings'))
  await signInThroughKeycloak(page, user)
  await page.waitForURL(/\/bookings$/)
  await page.goto(url)
}

// Časy: a time's courts are behind its count button, unless one court is free. Opens the row when it is closed.
export const revealCourts = async (scope: Page | Locator, time: string) => {
  const row = scope.getByRole('group', { name: time, exact: true }).first()
  await row.getByRole('button').first().waitFor()
  const count = row.getByRole('button', { expanded: false })
  if ((await count.count()) > 0) await count.click()
}

// The calendar cell of a free half hour on a court ("Volno 18:00, Kurt 1").
export const freeCell = (page: Page, time: string, court: string) =>
  page.getByRole('group', { name: 'Volné časy kurtů' }).getByLabel(`Volno ${time}, ${court}`, { exact: true })

type HeldOrder = {
  orderId: string
  price: { fingerprint: string; totalMinor: number }
  termsConsent: { version: number } | null
  bookings: { id: string }[]
}
type MyOrder = { orderId: string; bookings: { id: string; status: string; qrToken: string | null }[] }
type MyBooking = { id: string; status: string; cancellation: { allowed: boolean; feeMinor: number } | null }

// Holds `items` for the caller through the api (the picker's own call) and confirms it with pay later.
export const holdOrder = (
  customer: CentreClient,
  activityId: string,
  items: { resourceId: string; date: string; minute: number; minutes: number }[],
) =>
  customer.json<HeldOrder>('POST', '/bookings', 201, {
    activityId,
    items: items.map(({ resourceId, date, minute, minutes }) => ({
      resourceId,
      startsAt: centreInstant(date, minute),
      minutes,
    })),
  })

export const confirmOrder = (customer: CentreClient, held: HeldOrder) =>
  customer.json<MyOrder>('POST', `/bookings/orders/${held.orderId}/confirm`, 200, {
    remainder: 'pay_later',
    addOns: [],
    expectedFingerprint: held.price.fingerprint,
    acceptTermsVersion: held.termsConsent?.version ?? null,
  })

// Cancels each still active booking of `ids` at its previewed fee (the spec's windows are days ahead, so free).
export const cancelBookings = async (customer: CentreClient, ids: readonly string[]) => {
  for (const id of ids) {
    const booking = await customer.json<MyBooking>('GET', `/me/bookings/${id}`, 200)
    if (!booking.cancellation?.allowed) continue
    await customer.json<MyBooking>('POST', `/me/bookings/${id}/cancel`, 200, {
      expectedFeeMinor: booking.cancellation.feeMinor,
    })
  }
}

export const SQUASH = SEED.squash

// "320 Kč" as the screens format a whole-crown amount (minor units in).
export const money = (minor: number) =>
  new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 }).format(minor / 100)

// The api's quote of one court for the caller (guest when the client has no user), as the picker prices it.
export const quoteOne = async (
  client: CentreClient,
  resourceId: string,
  date: string,
  minute: number,
  minutes: number,
) =>
  (
    await client.json<{ totalMinor: number }>('POST', '/booking/price', 200, {
      activityId: SQUASH,
      resourceId,
      startsAt: centreInstant(date, minute),
      minutes,
      addOns: [],
    })
  ).totalMinor
