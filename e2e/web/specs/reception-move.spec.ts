import { expect, type Locator, type Page, test } from '@playwright/test'

import { type CentreClient, centreClient, expectApiError, SEED } from '../support/catalogue.ts'
import { RECEPTION, reseed, sweepWalkIns } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget } from '../support/page.ts'
import { payAtDesk } from '../support/payments.ts'
import {
  block,
  bookingPanel,
  cancelDesk,
  dayGrid,
  dayOf,
  deskBook,
  H,
  openCalendar,
  type Panel,
  panelOf,
  pastHour,
  previewMove,
  quietWeekday,
  REFUND_RECEPTION,
  setStatus,
  shiftBooking,
  slotAt,
  squash,
} from '../support/reception.ts'

// Moving a booking (spec §4.6 CAL-3, BKG-8, XC-7; design §2.4, §8.4; mockups screen-reception-booking-detail, G-R20,
// G-R23), as the real desk user: re-priced with the difference shown first, append-only lines, the one charge part
// re-planned. Karel Svoboda's Monday booking is the seed's 300 → 400 case; the rest are QE bookings on a quiet weekday.

const KAREL_MONDAY = 'bec00000-0000-4000-8000-000000010001'

test.beforeAll(reseed)
test.afterAll(reseed)

const moveHere = (scope: Page | Locator, time: string, court: string) =>
  scope.getByRole('button', { name: `Přesunout sem: ${time}, ${court}`, exact: true })

const moveDialog = (page: Page) => page.getByRole('dialog', { name: 'Přesunout rezervaci' })

const startMove = async (page: Page, booking: Panel) => {
  await block(dayGrid(page), booking.customer.name).first().click()
  await bookingPanel(page).getByRole('button', { name: 'Přesunout' }).click()
  await expect(bookingPanel(page).getByText('Vyberte nový termín')).toBeVisible()
}

const rowsOfOrder = (bookingId: string) => ({
  lines: psql(
    `SELECT kind || ':' || amount_minor || ':' || revision FROM sales_order_line WHERE booking_id = '${bookingId}' ORDER BY id`,
  ).split('\n'),
  charge: Number(
    psql(
      `SELECT p.amount_minor FROM sales_order_due_part p JOIN booking b ON b.order_id = p.order_id WHERE b.id = '${bookingId}' AND p.purpose = 'charge'`,
    ),
  ),
})

const moveOf = async (client: CentreClient, booking: Panel, resourceId: string, startsAt: string) => {
  const preview = await previewMove(client, booking.id, resourceId, startsAt)
  return client.json<Panel>('POST', `/reception/bookings/${booking.id}/move`, 200, {
    resourceId,
    startsAt,
    expectedFingerprint: preview.fingerprint,
    expectedVersion: booking.version,
  })
}

test('the seeded 300 → 400 move: the difference first, then the outstanding, the history and the rows (BKG-8, G-R20)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const before = await panelOf(client, KAREL_MONDAY)
  expect(before).toMatchObject({ totalMinor: 30_000, payment: { state: 'paid', settledMinor: 30_000 } })
  await openCalendar(page, RECEPTION, { activity: SEED.squash, date: before.date, booking: KAREL_MONDAY })
  const shown = bookingPanel(page)
  await expect(shown.getByText('Karel Svoboda')).toBeVisible()
  await expect(shown.getByText('Zaplaceno').first()).toBeVisible()

  await shown.getByRole('button', { name: 'Přesunout' }).click()
  await expect(shown.getByText('Vyberte nový termín')).toBeVisible()
  const grid = dayGrid(page)
  await expect(grid.locator('button.plus.fit').first()).toBeVisible()
  await expect(block(grid, 'Karel Svoboda')).toHaveClass(/moving/)
  await moveHere(grid, '18:00', 'Kurt 5').click()

  const dialog = moveDialog(page)
  await expect(dialog.getByText('+100 Kč k doplacení')).toBeVisible()
  await expect(dialog.getByText('Původní cena')).toBeVisible()
  await expect(dialog.getByText('400 Kč')).toBeVisible()
  await expectMinTarget(dialog.getByRole('button', { name: 'Přesunout' }))
  await dialog.getByRole('button', { name: 'Přesunout' }).click()
  await expect(dialog).toHaveCount(0)

  await expect(shown.getByText('Přesunuto z Kurt 5 · 9:00 na Kurt 5 · 18:00')).toBeVisible()
  await expect(shown.getByText('Zbývá zaplatit')).toBeVisible()
  await expect(shown.getByText('100 Kč', { exact: true })).toBeVisible()
  const after = await panelOf(client, KAREL_MONDAY)
  expect(after).toMatchObject({
    startMinute: H(18),
    totalMinor: 40_000,
    payment: { state: 'partly_paid', settledMinor: 30_000, outstandingMinor: 10_000 },
  })
  expect(after.version).toBeGreaterThan(before.version)
  const { lines, charge } = rowsOfOrder(KAREL_MONDAY)
  expect(lines).toEqual(['court_time:30000:0', 'reversal:-30000:1', 'court_time:40000:1'])
  expect(charge).toBe(40_000)
  // One outbox row per revision, whatever earlier runs of this restored booking left.
  expect(
    Number(psql(`SELECT count(*) FROM notification_outbox WHERE dedupe_key = 'booking_moved:${KAREL_MONDAY}:1'`)),
  ).toBe(1)

  // The seed restores it, so a rerun meets the 9:00 booking again.
  reseed()
  expect((await panelOf(client, KAREL_MONDAY)).startMinute).toBe(H(9))
})

test.describe('on a quiet weekday', () => {
  const after: string[] = []
  const walkIns: string[] = []
  const book = async (client: CentreClient, target: Parameters<typeof deskBook>[1]) => {
    const made = await deskBook(client, target)
    after.push(made.id, ...made.siblings.map((sibling) => sibling.id))
    walkIns.push(made.customer.id)
    return made
  }
  test.afterEach(async ({ request }) => {
    const client = await centreClient(request, RECEPTION)
    await cancelDesk(client, after.splice(0))
    await sweepWalkIns(client, walkIns.splice(0))
  })

  test('cheaper and unpaid: the outstanding simply follows, nothing to return', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(18), courts: [squash(1)] })
    expect(booking.totalMinor).toBe(40_000)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await startMove(page, booking)
    await moveHere(dayGrid(page), '9:00', 'Kurt 2').click()

    const dialog = moveDialog(page)
    await expect(dialog.getByText('−100 Kč')).toBeVisible()
    await expect(dialog.getByText(/by se musel vrátit/)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Přesunuto z Kurt 1 · 18:00 na Kurt 2 · 9:00')).toBeVisible()

    expect(await panelOf(client, booking.id)).toMatchObject({
      totalMinor: 30_000,
      payment: { settledMinor: 0, outstandingMinor: 30_000 },
    })
    const { lines, charge } = rowsOfOrder(booking.id)
    expect(lines).toEqual(['court_time:40000:0', 'reversal:-40000:1', 'court_time:30000:1'])
    expect(charge).toBe(30_000)
  })

  test('cheaper and paid: reception may not, the Refund permission must give a reason (§1.1, §12.1, G-P3)', async ({
    page,
    request,
    browser,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(18), courts: [squash(1)] })
    await payAtDesk(client, booking.id)
    try {
      const startsAt = slotAt(quiet, H(9))
      const paid = await panelOf(client, booking.id)
      const preview = await previewMove(client, booking.id, squash(1), startsAt)
      expect(preview).toMatchObject({ refundMinor: 10_000, refundAllowed: false, slotFree: true })
      const moveBody = {
        resourceId: squash(1),
        startsAt,
        expectedFingerprint: preview.fingerprint,
        expectedVersion: paid.version,
      }
      await expectApiError(
        await client.send('POST', `/reception/bookings/${booking.id}/move`, moveBody),
        403,
        'FORBIDDEN',
      )
      const refund = await centreClient(request, REFUND_RECEPTION)
      await expectApiError(
        await refund.send('POST', `/reception/bookings/${booking.id}/move`, moveBody),
        400,
        'REFUND_REASON_REQUIRED',
      )

      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      await startMove(page, booking)
      await moveHere(dayGrid(page), '9:00', 'Kurt 1').click()
      const dialog = moveDialog(page)
      await expect(dialog.getByText(/Rozdíl 100.Kč by se musel vrátit/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Přesunout' })).toHaveCount(0)

      // With the permission the dialog offers it, and a reason is asked for first.
      const other = await (await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })).newPage()
      await openCalendar(other, REFUND_RECEPTION, { activity: SEED.squash, date: quiet.date })
      await startMove(other, booking)
      await moveHere(dayGrid(other), '9:00', 'Kurt 1').click()
      const allowed = moveDialog(other)
      await expect(allowed.getByRole('button', { name: 'Přesunout' })).toBeEnabled()
      await allowed.getByRole('button', { name: 'Přesunout' }).click()
      await expect(allowed.getByText('Vyberte důvod vrácení.')).toBeVisible()
      expect((await panelOf(client, booking.id)).startMinute, 'not moved yet').toBe(H(18))
      await other.context().close()
    } finally {
      // It stays settled in the only way v1 knows, so the api would rightly refuse to cancel it: a status closes it.
      setStatus(booking.id, 'cancelled')
    }
  })

  test('the target taken before the click and with the confirm open: toast, grid refreshed, move mode stays (RF4)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await startMove(page, booking)
    const grid = dayGrid(page)
    await expect(moveHere(grid, '12:00', 'Kurt 3')).toBeVisible()

    // The confirm is open when an online or desk booking lands on the target.
    await moveHere(grid, '12:00', 'Kurt 3').click()
    const dialog = moveDialog(page)
    await expect(dialog.getByText('stejná cena')).toBeVisible()
    await book(client, { day: quiet, minute: H(12), courts: [squash(3)] })
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(page.getByText('Kurt 3 v 12:00: termín je mezitím obsazený. Vyberte jiný čas.')).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(bookingPanel(page).getByText('Vyberte nový termín'), 'move mode stays on').toBeVisible()
    await expect(moveHere(grid, '12:00', 'Kurt 3')).toHaveCount(0)

    // Another target, then "Zrušit přesun".
    await moveHere(grid, '13:00', 'Kurt 3').click()
    await expect(dialog.getByRole('button', { name: 'Přesunout' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Zpět' }).click()
    await expect(bookingPanel(page).getByText('Vyberte nový termín')).toBeVisible()
    await bookingPanel(page).getByRole('button', { name: 'Zrušit přesun' }).click()
    await expect(bookingPanel(page).getByText('Vyberte nový termín')).toHaveCount(0)
    await expect(bookingPanel(page).getByRole('button', { name: 'Přesunout' })).toBeVisible()
    expect((await panelOf(client, booking.id)).resource.id).toBe(squash(1))

    // The api says the same to a target taken without the page knowing.
    const preview = await previewMove(client, booking.id, squash(3), slotAt(quiet, H(12)))
    expect(preview.slotFree).toBe(false)
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/move`, {
        resourceId: squash(3),
        startsAt: slotAt(quiet, H(12)),
        expectedFingerprint: preview.fingerprint,
        expectedVersion: booking.version,
      }),
      409,
      'SLOT_TAKEN',
    )
  })

  test('a drag across courts lands in the confirm; onto a taken place it springs back (G-R20)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    const taken = await book(client, { day: quiet, minute: H(10), courts: [squash(3)] })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const shown = block(grid, booking.customer.name)
    await expect(shown).toBeVisible()

    const drag = async (to: Locator) => {
      const [from, target] = [await shown.boundingBox(), await to.boundingBox()]
      if (!from || !target) throw new Error('Both ends of the drag are on screen')
      await page.mouse.move(from.x + from.width / 2, from.y + 6)
      await page.mouse.down()
      await page.mouse.move(target.x + target.width / 2, target.y + 6, { steps: 8 })
      await expect(grid.locator('.bk.ghost').first()).toBeVisible()
      return async () => {
        await page.mouse.up()
      }
    }

    // A taken place: the ghost says so; dropped, no confirm and the booking stays.
    const drop = await drag(block(grid, taken.customer.name))
    await expect(grid.locator('.bk.ghost.bad')).toContainText('Obsazeno')
    await drop()
    await expect(moveDialog(page)).toHaveCount(0)
    expect((await panelOf(client, booking.id)).resource.id).toBe(squash(1))
    await page.keyboard.press('Escape')

    // A free place on another court and time: the confirm, then the block is there.
    const free = grid.getByRole('button', { name: 'Volno 12:00, Kurt 4', exact: true })
    await expect(free).toBeVisible()
    const dropFree = await drag(free)
    await expect(grid.locator('.bk.ghost:not(.bad)')).toContainText('Kurt 4')
    await dropFree()
    const dialog = moveDialog(page)
    await expect(dialog.getByText(/Kurt 4/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(block(grid, booking.customer.name)).toHaveAccessibleName(/12:00–13:00, Kurt 4/)
    expect(await panelOf(client, booking.id)).toMatchObject({ startMinute: H(12), resource: { id: squash(4) } })
  })

  test('at 2560 px, with its wider columns and taller rows, a drag still lands on the slot under the pointer (G-R20)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    await page.setViewportSize({ width: 2560, height: 1440 })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const grid = dayGrid(page)
    const shown = block(grid, booking.customer.name)
    await expect(shown).toBeVisible()
    const [from, target] = [
      await shown.boundingBox(),
      await grid.getByRole('button', { name: 'Volno 18:00, Kurt 5', exact: true }).boundingBox(),
    ]
    if (!from || !target) throw new Error('Both ends of the drag are on screen')
    await page.mouse.move(from.x + from.width / 2, from.y + 6)
    await page.mouse.down()
    await page.mouse.move(target.x + target.width / 2, target.y + 6, { steps: 60 })
    const ghost = grid.locator('.bk.ghost:not(.bad)')
    await expect(ghost).toContainText('Kurt 5')
    const landed = await ghost.boundingBox()
    expect(Math.abs((landed?.x ?? 0) - target.x)).toBeLessThanOrEqual(8)
    expect(Math.abs((landed?.y ?? 0) - target.y)).toBeLessThanOrEqual(8)
    await page.mouse.up()
    const dialog = moveDialog(page)
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(block(grid, booking.customer.name)).toHaveAccessibleName(/18:00–19:00, Kurt 5/)
  })

  test('a day changes in move mode, and a shift by one slot overlaps only itself (XC-7, §12.1)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    const shifted = await moveOf(client, booking, squash(1), slotAt(quiet, H(9) + 30))
    expect([shifted.startMinute, shifted.endMinute]).toEqual([H(9) + 30, H(10) + 30])

    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await startMove(page, shifted)
    await page.getByRole('button', { name: 'Další den' }).click()
    await expect(page).toHaveURL(/date=/)
    await dayGrid(page).locator('button.plus.fit').first().waitFor()
    const nextDay = await dayOf(client, new URL(page.url()).searchParams.get('date') ?? '')
    const free = nextDay.resources[0]?.bookable[0]
    expect(free).toBeDefined()
    await dayGrid(page).locator('button.plus.fit').first().click()
    const dialog = moveDialog(page)
    await expect(dialog.getByText('Na', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dayGrid(page).locator('button.plus.fit')).toHaveCount(0)
  })

  test('someone changed the booking meanwhile: the panel refreshes with a note, the next try uses the new version (RF3)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await startMove(page, booking)
    await moveHere(dayGrid(page), '11:00', 'Kurt 2').click()
    const dialog = moveDialog(page)
    await expect(dialog.getByRole('button', { name: 'Přesunout' })).toBeEnabled()

    await moveOf(client, booking, squash(1), slotAt(quiet, H(10)))
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Rezervaci mezitím změnil někdo jiný.', { exact: false })).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(bookingPanel(page).getByText(/10:00–11:00/)).toBeVisible()
    await expect(bookingPanel(page).getByText('Vyberte nový termín')).toHaveCount(0)

    await bookingPanel(page).getByRole('button', { name: 'Přesunout' }).click()
    await moveHere(dayGrid(page), '11:00', 'Kurt 2').click()
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Přesunuto z Kurt 1 · 10:00 na Kurt 2 · 11:00')).toBeVisible()
    expect(await panelOf(client, booking.id)).toMatchObject({ version: booking.version + 2, startMinute: H(11) })
  })

  test('what a move refuses: ended, another sport, a past slot (§2.4)', async ({ request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const booking = await book(client, { day: quiet, minute: H(9), courts: [squash(1)] })
    const target = { resourceId: squash(2), startsAt: slotAt(quiet, H(10)) }
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/move-preview`, {
        resourceId: SEED.tenisKurt1,
        startsAt: slotAt(quiet, H(10)),
      }),
      400,
      'RESOURCE_NOT_FOR_ACTIVITY',
    )
    const past = await pastHour(client, 10)
    await expectApiError(
      await client.send('POST', `/reception/bookings/${booking.id}/move-preview`, {
        resourceId: squash(1),
        startsAt: past.startsAt.toISOString(),
      }),
      409,
      'SLOT_UNAVAILABLE',
    )
    const restore = shiftBooking(booking.id, past.startsAt, past.endsAt)
    try {
      const ended = await panelOf(client, booking.id)
      expect(ended.actions.move).toMatchObject({ allowed: false, reason: 'ended' })
      const preview = await previewMove(client, booking.id, target.resourceId, target.startsAt)
      expect(preview.allowed).toBe(false)
      await expectApiError(
        await client.send('POST', `/reception/bookings/${booking.id}/move`, {
          ...target,
          expectedFingerprint: preview.fingerprint,
          expectedVersion: ended.version,
        }),
        409,
        'BOOKING_NOT_MOVABLE',
      )
    } finally {
      restore()
    }
  })

  test('a court of a two-court order whose sibling has ended still moves; the charge covers the live court only', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const made = await book(client, { day: quiet, minute: H(18), courts: [squash(1), squash(2)] })
    const siblingId = made.siblings[0]?.id
    if (!siblingId) throw new Error('Two courts make two bookings')
    const sibling = await panelOf(client, siblingId)
    await client.json('POST', `/reception/bookings/${siblingId}/cancel`, 200, {
      expectedFeeMinor: sibling.actions.cancel.feeMinor,
      expectedVersion: sibling.version,
    })

    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await startMove(page, made)
    await moveHere(dayGrid(page), '9:00', 'Kurt 1').click()
    const dialog = moveDialog(page)
    await expect(dialog.getByText('−100 Kč')).toBeVisible()
    await dialog.getByRole('button', { name: 'Přesunout' }).click()
    await expect(bookingPanel(page).getByText('Přesunuto z Kurt 1 · 18:00 na Kurt 1 · 9:00')).toBeVisible()
    expect(rowsOfOrder(made.id).charge).toBe(30_000)
    expect(await panelOf(client, made.id)).toMatchObject({ totalMinor: 30_000, payment: { outstandingMinor: 30_000 } })
  })

  test('a court whose sibling was a no-show with a fee: the fee part stays, the charge follows the live court', async ({
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 28)
    const made = await book(client, { day: quiet, minute: H(18), courts: [squash(1), squash(2)] })
    const siblingId = made.siblings[0]?.id
    if (!siblingId) throw new Error('Two courts make two bookings')
    const past = await pastHour(client, 10)
    const restore = shiftBooking(siblingId, past.startsAt, past.endsAt)
    try {
      const ended = await panelOf(client, siblingId)
      expect(ended.actions.noShow).toMatchObject({ allowed: true, feeMinor: 40_000 })
      await client.json('POST', `/reception/bookings/${siblingId}/no-show`, 200, {
        expectedFeeMinor: ended.actions.noShow.feeMinor,
        expectedVersion: ended.version,
      })
      const moved = await moveOf(client, await panelOf(client, made.id), squash(3), slotAt(quiet, H(9)))
      expect(moved).toMatchObject({ totalMinor: 30_000, payment: { outstandingMinor: 30_000 } })
      const parts = psql(
        `SELECT purpose || ':' || amount_minor FROM sales_order_due_part p JOIN booking b ON b.order_id = p.order_id WHERE b.id = '${made.id}' ORDER BY seq`,
      ).split('\n')
      expect(parts).toEqual(['charge:30000', 'fee:40000'])
    } finally {
      restore()
    }
  })
})
