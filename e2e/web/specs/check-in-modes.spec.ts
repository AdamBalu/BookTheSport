import { expect } from '@playwright/test'

import { centreClient, expectApiError, SEED } from '../support/catalogue.ts'
import {
  arrange,
  K,
  liveAttendance,
  openCheckIn,
  PROFILE,
  qrOf,
  receptionClient,
  reseedCheckIn,
  runSweep,
  setRules,
  signInDesk,
  statusOf,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  viewOf,
  wedge,
} from '../support/check-in.ts'
import { psql } from '../support/db.ts'
import { bookingPanel, calendarUrl, panelOf, SEVER_RECEPTION } from '../support/reception.ts'
import { centreUrl } from '../support/stack.ts'

// The centre's check-in mode (CHK-0, §2.2, §2.4, §2.5): "when_needed" completes what needs nothing and leaves the rest,
// "off" completes everything and hides check-in, "everyone" asks for every booking and completes nothing. The sweep is
// the real cron job; a no-show still follows a completed booking.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

test.afterEach(() => {
  setRules('jih', 'when_needed', true)
  setRules('sever', 'everyone', false)
})

test.afterAll(() => {
  reseedCheckIn()
})

const systemCompletions = (id: string) =>
  Number(
    psql(
      `SELECT count(*) FROM booking_event WHERE booking_id = '${id}' AND to_status = 'completed' AND actor_kind = 'system'`,
    ),
  )

const endedBookings = async (client: Awaited<ReturnType<typeof receptionClient>>) => {
  await arrange(client, [K.k5], { fromMinutes: -70 })
  await arrange(client, [K.k6], { fromMinutes: -140 })
}

test('when_needed: only bookings with a reason need the desk, and the list says nothing more (CHK-0)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1, K.k2, K.k3])
  expect((await viewOf(client, K.k1)).needsCheckIn).toBe(false)
  expect((await viewOf(client, K.k2)).needsCheckIn).toBe(true)
  expect((await viewOf(client, K.k3)).needsCheckIn).toBe(true)
  await openCheckIn(page)
  await expect(page.getByRole('button', { name: /Jana Nováková/ })).toBeVisible()
  await expect(page.getByText('čeká na check-in')).toHaveCount(0)
})

test('the sweep under when_needed: the paid booking completes with a system event, the unpaid stays (CHK-0, §2.4)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  await endedBookings(client)
  const before = systemCompletions(K.k5)
  runSweep()
  expect(statusOf(K.k5)).toBe('completed')
  expect(statusOf(K.k6)).toBe('confirmed_unpaid')
  expect(systemCompletions(K.k5)).toBe(before + 1)
  // A second run changes nothing, and sever under "everyone" keeps its ended booking open.
  runSweep()
  expect(systemCompletions(K.k5)).toBe(before + 1)
  expect(statusOf(K.s3)).toBe('confirmed_unpaid')
})

test('a no-show on a completed booking answers 200 from the panel, after the "Proběhlo" row (CHK-0, §2.5)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await endedBookings(client)
  runSweep()
  expect(statusOf(K.k5)).toBe('completed')

  // The panel keeps the no-show row on a completed booking.
  const panel = await panelOf(client, K.k5)
  expect(panel.actions.noShow.allowed).toBe(true)
  await page.goto(calendarUrl({ activity: SEED.badminton, booking: K.k5 }))
  await signInDesk(page, 'test-reception')
  const shown = bookingPanel(page)
  await expect(shown.getByText('Proběhlo').first()).toBeVisible()
  await shown.getByRole('button', { name: /^Označit nedostavení/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Označit nedostavení' })
  const answer = page.waitForResponse((sent) => sent.url().endsWith(`/reception/bookings/${K.k5}/no-show`))
  await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
  expect((await answer).status()).toBe(200)
  await expect(dialog).toHaveCount(0)
  expect(statusOf(K.k5)).toBe('no_show')
  await expect(shown.getByText('Nedostavení').first()).toBeVisible()
})

test('a checked-in booking is never completed by the sweep, and a no-show on it is refused (§2.1, §2.5)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k5], { fromMinutes: -70 })
  const { version } = await viewOf(client, K.k5)
  await client.json('POST', `/reception/bookings/${K.k5}/check-in`, 200, {
    expectedVersion: version,
    via: 'manual',
    siblings: [],
  })
  runSweep()
  expect(statusOf(K.k5)).toBe('checked_in')
  const panel = await panelOf(client, K.k5)
  expect(panel.actions.noShow.allowed).toBe(false)
})

test('off: every ended booking completes, then a no-show on one still works (CHK-0, §2.4)', async ({ request }) => {
  const client = await receptionClient(request)
  await endedBookings(client)
  setRules('jih', 'off', false)
  runSweep()
  expect(statusOf(K.k5)).toBe('completed')
  expect(statusOf(K.k6)).toBe('completed')
  const panel = await panelOf(client, K.k6)
  const response = await client.send('POST', `/reception/bookings/${K.k6}/no-show`, {
    expectedFeeMinor: panel.actions.noShow.feeMinor,
    expectedVersion: panel.version,
  })
  expect(response.status(), await response.text()).toBe(200)
  expect(statusOf(K.k6)).toBe('no_show')
})

test('off: the screen says so, the nav hides it, and every check-in route answers 409 (G-K11, §5.2)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  const { version } = await viewOf(client, K.k3)
  setRules('jih', 'off', false)
  await page.goto(centreUrl('jih', '/check-in'))
  await signInDesk(page, 'test-reception')
  await expect(page.getByText('Check-in je v tomto centru vypnutý')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pravidla rezervací' })).toHaveCount(0)

  await page.goto(centreUrl('jih', '/calendar'))
  await expect(page.getByRole('heading', { level: 1, name: 'Kalendář' })).toBeAttached()
  await expect(page.getByRole('link', { name: 'Check-in', exact: true })).toHaveCount(0)

  // The calendar and the customer card offer no check-in either.
  await page.goto(calendarUrl({ activity: SEED.badminton, booking: K.k3 }))
  await expect(bookingPanel(page).getByText('Filip Novotný').first()).toBeVisible()
  await expect(bookingPanel(page).getByRole('button', { name: /^Check-in/ })).toHaveCount(0)
  await page.goto(centreUrl('jih', `/customers/${PROFILE.filip}`))
  await expect(page.getByText('Poznámky personálu')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Check-in/ })).toHaveCount(0)

  await expectApiError(await client.send('GET', '/reception/check-ins/arrivals'), 409, 'CHECK_IN_OFF')
  await expectApiError(
    await client.send('POST', '/reception/check-ins/lookup', { bookingId: K.k3 }),
    409,
    'CHECK_IN_OFF',
  )
  await expectApiError(
    await client.send('POST', `/reception/bookings/${K.k3}/check-in`, {
      expectedVersion: version,
      via: 'manual',
      siblings: [],
    }),
    409,
    'CHECK_IN_OFF',
  )
})

test('off: switched while the screen is open, the next scan shows the off state, not an error (Review Focus 5)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCheckIn(page)
  setRules('jih', 'off', false)
  await wedge(page, qrOf(K.k3))
  await expect(page.getByText('Check-in je v tomto centru vypnutý')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('off: a centre admin sees the way to the rules (G-K11)', async ({ page }) => {
  setRules('jih', 'off', false)
  await page.goto(centreUrl('jih', '/check-in'))
  await signInDesk(page, 'test-centre-admin')
  await expect(page.getByText('Check-in je v tomto centru vypnutý')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pravidla rezervací' })).toBeVisible()
})

test('everyone: every booking needs the desk and says so in the list; attendance for a paid one (CHK-0, D6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, SEVER_RECEPTION, 'sever')
  await arrange(client, [K.s1, K.s2], { activityId: SEED.severTennis })
  const view = await viewOf(client, K.s1)
  expect(view).toMatchObject({ mode: 'everyone', needsCheckIn: true, reasons: [] })
  await openCheckIn(page, SEVER_RECEPTION, 'sever')
  // sever's language is English.
  await expect(page.getByRole('button', { name: /waiting for check-in/ })).toHaveCount(2)
  await wedge(page, qrOf(K.s1))
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await expect(page.getByText(/^Checked in \d/)).toBeVisible()
  expect(liveAttendance(K.s1)).toEqual(['desk_scan'])
})

test('the sweep under everyone completes nothing (CHK-0, §2.4)', async ({ request }) => {
  const client = await receptionClient(request)
  await endedBookings(client)
  setRules('jih', 'everyone', true)
  runSweep()
  expect(statusOf(K.k5)).toBe('confirmed_paid')
  expect(statusOf(K.k6)).toBe('confirmed_unpaid')
})

test('sever reads in its own language and money: the desk reason in English and euros (i18n, D2)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, SEVER_RECEPTION, 'sever')
  await arrange(client, [K.s3], { fromMinutes: -70, activityId: SEED.severTennis })
  await openCheckIn(page, SEVER_RECEPTION, 'sever')
  await wedge(page, qrOf(K.s3))
  await expect(page.getByText(/^Unpaid .*€.* this booking$/)).toBeVisible()
  await expect(page.getByText(/Nezaplaceno|Zkontrolujte|Odbavit/)).toHaveCount(0)
})
