import { expect, type Locator, type Page, test } from '@playwright/test'

import {
  addDays,
  type CentreClient,
  centreClient,
  centreToday,
  expectApiError,
  expectThemeColour,
  SEED,
} from '../support/catalogue.ts'
import { ADMIN, RECEPTION, reseed, sweepWalkIns } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget } from '../support/page.ts'
import { payAtDesk } from '../support/payments.ts'
import {
  block,
  bookingPanel,
  cancelDesk,
  type Day,
  dayGrid,
  dayOf,
  deskBook,
  H,
  openCalendar,
  type Panel,
  panelOf,
  pastHour,
  quietWeekday,
  REFUND_RECEPTION,
  setStatus,
  shiftBooking,
  squash,
} from '../support/reception.ts'

// No-show and staff cancellation (spec §4.6 BKG-6, BKG-7, BKG-9, BKG-13, RES-7, spec §2.2; design §2.5, §8.5; mockups
// G-R19, G-R21 to G-R25), as the real desk users: the shown fee is the charged fee. jih's policy: < 24 h 25 %, < 12 h
// 50 %, < 6 h 75 %, no-show 100 %; a limit of 2 strikes. The flows of a started booking shift a QE booking into a past
// day (`shiftBooking`) and restore its time, so they hold at any hour of the run.

test.beforeAll(reseed)
test.afterAll(reseed)

const SOON_MS = 3_600_000

const actionRow = (scope: Locator, name: string) => scope.getByRole('button', { name: new RegExp(`^${name}`) })
const lockedRow = (scope: Locator, name: string) => scope.locator('[aria-disabled]').filter({ hasText: name })

// The first free court at the first half hour at least an hour from now (today or tomorrow): inside every tier below
// 24 h at any hour of the run, and free however full the evening is.
const soonSlot = async (client: CentreClient) => {
  for (const date of [centreToday(), addDays(centreToday(), 1)]) {
    const day = await dayOf(client, date)
    for (const row of day.grid) {
      if (new Date(row.startsAt).getTime() < Date.now() + SOON_MS) continue
      const end = row.minute + 60
      const court = day.resources.find(
        (resource) =>
          resource.bookable.some((range) => range.startMinute <= row.minute && end <= range.endMinute) &&
          !day.bookings.some((b) => b.resourceId === resource.id && b.startMinute < end && row.minute < b.endMinute),
      )
      if (court) return { day, minute: row.minute, courts: [court.id] }
    }
  }
  throw new Error('No free court today or tomorrow')
}

const openPanel = async (page: Page, user: string, day: Day, booking: Panel) => {
  await openCalendar(page, user, { activity: SEED.squash, date: day.date, booking: booking.id })
  await expect(bookingPanel(page).getByText(booking.customer.name)).toBeVisible()
  return bookingPanel(page)
}

const strikes = (bookingId: string) =>
  Number(psql(`SELECT count(*) FROM booking_event WHERE booking_id = '${bookingId}' AND limit_strike`))

test.describe('QE bookings', () => {
  const after: string[] = []
  const walkIns: string[] = []
  const book = async (client: CentreClient, target: Parameters<typeof deskBook>[1]) => {
    const made = await deskBook(client, target)
    after.push(made.id)
    walkIns.push(made.customer.id)
    return made
  }
  test.afterEach(async ({ request }) => {
    const client = await centreClient(request, RECEPTION)
    await cancelDesk(client, after.splice(0))
    await sweepWalkIns(client, walkIns.splice(0))
  })

  test('before the start a no-show is refused; cancel is the action (BKG-9, G-R21)', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    expect(booking.actions.noShow).toMatchObject({ allowed: false, reason: 'not_started' })
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/no-show`, {
        expectedFeeMinor: 0,
        expectedVersion: booking.version,
      }),
      409,
      'NO_SHOW_NOT_ALLOWED',
    )

    const shown = await openPanel(page, RECEPTION, quiet, booking)
    await expect(lockedRow(shown, 'Označit nedostavení')).toContainText('Až po začátku hry')
    await expect(actionRow(shown, 'Zrušit rezervaci')).toContainText('Bez poplatku')
  })

  test('an unpaid no-show: the 100 % fee as debt, the strike, in the card and the hover too (BKG-9, BKG-13, G-R21)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await book(client, { day: quiet, minute: H(18), courts: [squash(2)] })
    const past = await pastHour(client, 18)
    const restore = shiftBooking(booking.id, past.startsAt, past.endsAt)
    try {
      const shown = await openPanel(page, RECEPTION, past.day, booking)
      // It has ended: a move is refused with why, a cancel points at the no-show.
      await expect(shown.getByRole('button', { name: 'Přesunout' })).toBeDisabled()
      await expect(shown.getByText('Rezervace už skončila')).toBeVisible()
      await expect(lockedRow(shown, 'Zrušit rezervaci')).toContainText('Hra už začala · označte nedostavení')

      const row = actionRow(shown, 'Označit nedostavení')
      await expect(row).toContainText('Poplatek 100')
      await expect(row).toContainText('400 Kč jako dluh')
      await expectMinTarget(row)
      await row.click()
      const dialog = page.getByRole('dialog', { name: 'Označit nedostavení' })
      await expect(dialog.getByText(/^Poplatek za nedostavení 100/)).toBeVisible()
      await expect(dialog.getByText('400 Kč se zapíše jako dluh zákazníka.')).toBeVisible()
      await expect(dialog.getByText('1. přestupek z 2')).toBeVisible()
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(dialog).toHaveCount(0)

      await expect(shown.getByText('Nedostavení', { exact: true })).toBeVisible()
      await expect(shown.getByText(/^Nedostavení · poplatek 400/)).toBeVisible()
      await expect(actionRow(shown, 'Označit nedostavení')).toHaveCount(0)
      const after_ = await panelOf(client, booking.id)
      expect(after_).toMatchObject({ status: 'no_show', attention: 'no_show', customerDebtMinor: 40_000 })
      expect(strikes(booking.id)).toBe(1)

      const noShowBlock = block(dayGrid(page), booking.customer.name)
      await expect(noShowBlock).toHaveClass(/noshow/)
      await expect(noShowBlock.locator('.mk.ns')).toBeVisible()
      await expectThemeColour(noShowBlock.locator('.nm'), 'color', 'palette-error-main')
      await shown.getByRole('button', { name: 'Zavřít panel' }).click()
      // The grid widens as the panel closes, so the pointer may need a second approach.
      const card = page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
      await expect(async () => {
        await page.mouse.move(0, 0)
        await noShowBlock.hover()
        await expect(card.getByText('Dluh 400 Kč')).toBeVisible({ timeout: 2_000 })
      }).toPass()

      const customerCard = await client.json<{ debt: { owedMinor: number } }>(
        'GET',
        `/customers/${booking.customer.id}/card`,
        200,
      )
      expect(customerCard.debt.owedMinor).toBe(40_000)
    } finally {
      restore()
    }
  })

  test('a cancel with a tier fee: the same fee shown and charged, a strike; reception cannot waive (BKG-6, §2.2)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const soon = await soonSlot(client)
    const booking = await book(client, soon)
    const { feeMinor, waivable, tierBeforeStartMinutes } = booking.actions.cancel
    expect(feeMinor).toBeGreaterThan(0)
    expect(tierBeforeStartMinutes).not.toBeNull()
    expect(waivable, 'reception may not waive').toBe(false)
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/cancel`, {
        expectedFeeMinor: feeMinor,
        expectedVersion: booking.version,
        waiveFee: true,
      }),
      403,
      'FORBIDDEN',
    )
    // A client-side fee is only ever compared (XC-8).
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/cancel`, {
        expectedFeeMinor: feeMinor + 100,
        expectedVersion: booking.version,
      }),
      409,
      'FEE_CHANGED',
    )

    const shown = await openPanel(page, RECEPTION, soon.day, booking)
    await actionRow(shown, 'Zrušit rezervaci').click()
    const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await expect(dialog.getByText(/^Méně než \d+ h předem$/)).toBeVisible()
    await expect(dialog.getByText('Prominout poplatek')).toHaveCount(0)
    await expect(dialog.getByText(/přestupek z 2/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(shown.getByText('Zrušeno', { exact: true })).toBeVisible()

    const ended = await panelOf(client, booking.id)
    expect(ended.status).toBe('cancelled')
    expect(strikes(booking.id)).toBe(1)
    expect(
      psql(
        `SELECT count(*) FROM sales_order_line WHERE booking_id = '${booking.id}' AND kind = 'cancellation_fee' AND amount_minor = ${String(feeMinor)}`,
      ),
    ).toBe('1')
    expect(
      psql(`SELECT count(*) FROM notification_outbox WHERE dedupe_key LIKE 'booking_cancelled:${booking.id}%'`),
    ).toBe('1')
    await expect(shown.getByText(/^Zrušeno na recepci · poplatek/)).toBeVisible()
  })

  test('the centre admin waives the fee: no fee, no strike, the event is written (spec §2.2, G-R22)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const admin = await centreClient(request, ADMIN)
    const soon = await soonSlot(client)
    const booking = await book(client, soon)
    const { feeMinor } = (await panelOf(admin, booking.id)).actions.cancel
    expect(feeMinor).toBeGreaterThan(0)
    expect((await panelOf(admin, booking.id)).actions.cancel.waivable).toBe(true)

    const shown = await openPanel(page, ADMIN, soon.day, booking)
    await actionRow(shown, 'Zrušit rezervaci').click()
    const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await expect(dialog.getByText('Jen správce centra · bez přestupku')).toBeVisible()
    await expect(dialog.getByText(/přestupek z 2/)).toBeVisible()
    await dialog.getByRole('switch', { name: 'Prominout poplatek' }).click()
    await expect(dialog.getByText(/přestupek z 2/)).toHaveCount(0)
    await expect(dialog.locator('s')).toBeVisible()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(shown.getByText('Zrušeno', { exact: true })).toBeVisible()
    await expect(shown.getByText(/^Poplatek .* prominut$/)).toBeVisible()

    const ended = await panelOf(client, booking.id)
    expect(ended.status).toBe('cancelled')
    expect(ended.customerDebtMinor).toBe(0)
    expect(strikes(booking.id)).toBe(0)
    expect(psql(`SELECT count(*) FROM booking_event WHERE booking_id = '${booking.id}' AND kind = 'fee_waived'`)).toBe(
      '1',
    )
    expect(
      psql(`SELECT count(*) FROM sales_order_line WHERE booking_id = '${booking.id}' AND kind = 'cancellation_fee'`),
    ).toBe('0')
  })

  test('a paid booking: reception is refused, the Refund permission refunds with a reason (G-P3)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const refund = await centreClient(request, REFUND_RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(3)] })
    const due = await client.json<{ items: { duePartId: string; bookingId: string; outstandingMinor: number }[] }>(
      'GET',
      `/reception/payments/due?bookingId=${booking.id}`,
      200,
    )
    const items = due.items
      .filter((item) => item.bookingId === booking.id)
      .map(({ duePartId, bookingId, outstandingMinor }) => ({ duePartId, bookingId, amountMinor: outstandingMinor }))
    await client.json('POST', '/reception/payments', 201, {
      clientRequestId: crypto.randomUUID(),
      items,
      tenders: [{ tender: 'cash', amountMinor: 30_000 }],
    })

    const paid = await panelOf(client, booking.id)
    expect(paid.actions.cancel).toMatchObject({ refundMinor: 30_000, refundAllowed: false, allowed: true })
    const body = { expectedFeeMinor: 0, expectedVersion: paid.version }
    await expectApiError(await client.send('POST', `/reception/bookings/${booking.id}/cancel`, body), 403, 'FORBIDDEN')
    await expectApiError(
      await refund.send('POST', `/reception/bookings/${booking.id}/cancel`, body),
      400,
      'REFUND_REASON_REQUIRED',
    )

    // Reception reads who may do it, and its dialog has no way to confirm.
    const shown = await openPanel(page, RECEPTION, quiet, booking)
    await expect(actionRow(shown, 'Zrušit rezervaci')).toContainText('vrácení 300 Kč jen s oprávněním Refundace')
    await actionRow(shown, 'Zrušit rezervaci').click()
    const refused = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await expect(refused.getByText(/oprávněním Refundace/)).toBeVisible()
    await expect(refused.getByRole('button', { name: 'Zrušit rezervaci' })).toHaveCount(0)

    const holder = await (
      await page.context().browser()?.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
    )?.newPage()
    if (!holder) throw new Error('A second browser context')
    const shownThere = await openPanel(holder, REFUND_RECEPTION, quiet, booking)
    await actionRow(shownThere, 'Zrušit rezervaci').click()
    const dialog = holder.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await dialog.getByRole('radio', { name: 'Na původní platbu' }).click()
    await expect(dialog.getByText('300 Kč hotově')).toBeVisible()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(dialog.getByText('Vyberte důvod vrácení.')).toBeVisible()
    await dialog.getByRole('button', { name: /Důvod/ }).click()
    await holder.getByRole('option', { name: 'Žádost zákazníka' }).click()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(dialog).toBeHidden()
    expect((await panelOf(client, booking.id)).status).toBe('cancelled')
    await holder.context().close()
  })

  test('a paid no-show: the 100 % fee comes from the payment, no debt, nothing to return (BKG-9, G-R21)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(5)] })
    walkIns.push(booking.customer.id)
    await payAtDesk(client, booking.id)
    const past = await pastHour(client, 9)
    const restore = shiftBooking(booking.id, past.startsAt, past.endsAt)
    try {
      const shown = await openPanel(page, RECEPTION, past.day, booking)
      await actionRow(shown, 'Označit nedostavení').click()
      const dialog = page.getByRole('dialog', { name: 'Označit nedostavení' })
      await expect(dialog.getByText('Poplatek se uhradí ze zaplacené částky.')).toBeVisible()
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(shown.getByText(/^Nedostavení · poplatek/)).toBeVisible()
      expect(await panelOf(client, booking.id)).toMatchObject({ status: 'no_show', customerDebtMinor: 0 })
      expect(strikes(booking.id)).toBe(1)
    } finally {
      restore()
      // It keeps its money and its fee, so a status closes this QE booking rather than the api.
      setStatus(booking.id, 'cancelled')
    }
  })

  test('someone changed the booking while the panel was open: no-show and cancel refresh with the note (RF3, G-R23)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(4)] })
    const shown = await openPanel(page, RECEPTION, quiet, booking)
    const bump = () => {
      psql(`UPDATE booking SET version = version + 1, updated_at = now() WHERE id = '${booking.id}'`)
    }

    await actionRow(shown, 'Zrušit rezervaci').click()
    const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
    await expect(dialog.getByRole('button', { name: 'Zrušit rezervaci' })).toBeEnabled()
    bump()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(shown.getByText('Rezervaci mezitím změnil někdo jiný.', { exact: false })).toBeVisible()
    expect((await panelOf(client, booking.id)).status).toBe('confirmed_unpaid')

    // The next attempt carries the new version.
    await actionRow(shown, 'Zrušit rezervaci').click()
    await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
    await expect(shown.getByText('Zrušeno', { exact: true })).toBeVisible()
  })

  test('the same for a no-show, and a changed fee stays in the dialog to confirm again (RF3, G-R23)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 33)
    const booking = await book(client, { day: quiet, minute: H(11), courts: [squash(4)] })
    const past = await pastHour(client, 11)
    const restore = shiftBooking(booking.id, past.startsAt, past.endsAt)
    try {
      const shown = await openPanel(page, RECEPTION, past.day, booking)
      await actionRow(shown, 'Označit nedostavení').click()
      const dialog = page.getByRole('dialog', { name: 'Označit nedostavení' })
      await expect(dialog.getByRole('button', { name: 'Označit nedostavení' })).toBeEnabled()
      psql(`UPDATE booking SET version = version + 1, updated_at = now() WHERE id = '${booking.id}'`)
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(shown.getByText('Rezervaci mezitím změnil někdo jiný.', { exact: false })).toBeVisible()

      // FEE_CHANGED: the real api refuses a fee that is no longer the charged one.
      await actionRow(shown, 'Označit nedostavení').click()
      await page.route(/\/no-show$/, async (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>
        await route.continue({ postData: { ...body, expectedFeeMinor: 1 } })
      })
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(dialog.getByText(/Poplatek se mezitím změnil na 300/)).toBeVisible()
      await page.unroute(/\/no-show$/)
      await expect(dialog.getByRole('button', { name: 'Označit nedostavení' })).toBeEnabled()
      await dialog.getByRole('button', { name: 'Označit nedostavení' }).click()
      await expect(shown.getByText(/^Nedostavení · poplatek/)).toBeVisible()
    } finally {
      restore()
    }
  })
})

test('a booking under a closure cancels free and without a strike (RES-7, §2.5, G-R24)', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const closureDay = await (async () => {
    for (let offset = 1; offset < 9; offset += 1) {
      const day = await dayOf(client, addDays(centreToday(), offset))
      if (day.resources.some((resource) => resource.closures.length > 0)) return day
    }
    throw new Error('The seed keeps a Squash Kurt 4 closure next Wednesday')
  })()
  const flagged = closureDay.bookings.find((b) => b.attention === 'closure')
  if (!flagged) throw new Error('The seed puts two bookings under the closure')

  const booking = await panelOf(client, flagged.id)
  expect(booking.actions.cancel).toMatchObject({ allowed: true, feeMinor: 0, free: 'closure' })
  const shown = await openPanel(page, RECEPTION, closureDay, booking)
  await expect(
    shown.getByText(/^Kurt je v tu dobu zavřený: .*Přesuňte rezervaci, nebo ji zrušte bez poplatku\.$/),
  ).toBeVisible()
  const row = actionRow(shown, 'Zrušit rezervaci')
  await expect(row).toContainText('Kurt je zavřený · bez poplatku')
  await row.click()
  const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await expect(dialog.getByText(/Nezapočítá se jako přestupek\./)).toBeVisible()
  await expect(dialog.getByText(/přestupek z 2/)).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
  await expect(shown.getByText('Zrušeno bez poplatku · kurt zavřený')).toBeVisible()
  expect(strikes(booking.id)).toBe(0)
  expect((await panelOf(client, booking.id)).status).toBe('cancelled')
  // Under a closure no "+" is offered, and the cancelled time stays closed.
  await expect(dayGrid(page).getByRole('button', { name: 'Volno 15:00, Kurt 4', exact: true })).toHaveCount(0)
})

test('a booking under way outside the hours may be cancelled free until its end; in hours it is a no-show (§2.5, call 11)', async ({
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 33)
  const booking = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(6)] })
  const now = Date.now()
  const today = await dayOf(client, centreToday())
  const startMs = now - 1_800_000
  const clear = today.bookings.every(
    (b) =>
      b.resourceId !== squash(6) ||
      new Date(today.grid[0]?.startsAt ?? 0).getTime() + (b.endMinute - (today.grid[0]?.minute ?? 0)) * 60_000 <=
        startMs ||
      new Date(today.grid[0]?.startsAt ?? 0).getTime() + (b.startMinute - (today.grid[0]?.minute ?? 0)) * 60_000 >=
        now + 1_800_000,
  )
  test.skip(!clear, 'Kurt 6 is booked around now on the seeded day; nothing to shift onto at this hour')
  const restore = shiftBooking(booking.id, new Date(startMs), new Date(now + 1_800_000))
  try {
    const shown = await panelOf(client, booking.id)
    expect(shown.actions.noShow.allowed, 'it has started').toBe(true)
    // Whether the window around now counts as outside the hours is the hour of the run; both answers are binding.
    if (shown.flags.outsideHours) {
      expect(shown.actions.cancel).toMatchObject({ allowed: true, free: 'outside_hours', feeMinor: 0 })
    } else {
      expect(shown.actions.cancel).toMatchObject({ allowed: false, reason: 'started' })
    }
  } finally {
    restore()
    await cancelDesk(client, [booking.id])
    await sweepWalkIns(client, [booking.customer.id])
  }
})
