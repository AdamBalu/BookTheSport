import { expect, type Page } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { SEED } from '../support/catalogue.ts'
import {
  arrange,
  K,
  liveAttendance,
  odbavit,
  openCheckIn,
  PROFILE,
  receptionClient,
  reseedCheckIn,
  searchBox,
  statusOf,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  viewOf,
} from '../support/check-in.ts'
import { openCardSignedIn } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { block, bookingPanel, dayGrid, openCalendar } from '../support/reception.ts'
import { centreUrl } from '../support/stack.ts'

// Check-in without a code (CHK-3; G-K2, G-K9, G-K14, G-K15): the arrivals list, a picked customer, the calendar's hover
// card and panel, and the customer card. Each opens the same result, marked "Bez kódu".

test.skip(!THROWAWAY, THROWAWAY_ONLY)

test.afterAll(() => {
  reseedCheckIn()
})

const row = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(name) }).first()
const hoverCard = (page: Page) => page.getByRole('dialog', { name: 'Podrobnosti rezervace' })
const dialogOf = (page: Page) => page.getByRole('dialog', { name: 'Check-in', exact: true })

test('the arrivals list: time, name, court and payment; a row opens "Bez kódu"; checked in gets its tick (G-K2, D5, D6)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1, K.k3])
  await openCheckIn(page)
  await expect(row(page, 'Filip Novotný')).toContainText('Kurt 3 · nezaplaceno')
  await expect(row(page, 'Jana Nováková')).toContainText('Kurt 1 · zaplaceno')
  await expect(page.getByText('Naskenujte kód nebo vyberte rezervaci')).toBeVisible()

  await row(page, 'Filip Novotný').click()
  await expect(page.getByText('Bez kódu', { exact: true })).toBeVisible()
  await expect(row(page, 'Filip Novotný')).toHaveAttribute('aria-current', 'true')
  await expect(page).toHaveURL(new RegExp(`booking=${K.k3}`))
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(liveAttendance(K.k3)).toEqual(['desk_manual'])
  await expect(row(page, 'Filip Novotný').getByLabel('Odbaveno')).toBeVisible()

  // A reload keeps the open booking by its id.
  await page.reload()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
})

test('a booking outside the next hour is not in the list; an ended one is gone (§4.2)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1], { fromMinutes: 120 })
  await arrange(client, [K.k3], { fromMinutes: -90 })
  await openCheckIn(page)
  await expect(page.getByRole('button', { name: /Jana Nováková/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Filip Novotný/ })).toHaveCount(0)
})

test('a picked customer filters the list to their day, with a removable chip; no booking says so (G-K2, G-K9)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await arrange(client, [K.k2], { fromMinutes: -26 * 60 })
  await arrange(client, [K.k5], { fromMinutes: -70 })
  await arrange(client, [K.k6])
  await openCheckIn(page)
  await searchBox(page).click()
  await page.keyboard.type('Filip Novotný', { delay: 40 })
  await page.getByRole('option').filter({ hasText: 'Filip Novotný' }).first().click()
  const chip = page.getByRole('button', { name: 'Zrušit výběr: Filip Novotný' })
  await expect(chip).toBeVisible()
  await expect(page.getByRole('button', { name: /Filip Novotný.*Kurt/ })).toHaveCount(2)
  await expect(page.getByText('Vyberte rezervaci, kterou chcete odbavit.')).toBeVisible()
  await chip.click()
  await expect(chip).toHaveCount(0)

  await searchBox(page).click()
  await page.keyboard.type('Vojtěch Beneš', { delay: 40 })
  await page.getByRole('option').filter({ hasText: 'Vojtěch Beneš' }).first().click()
  await expect(page.getByText('Vojtěch Beneš dnes nemá rezervaci')).toBeVisible()
})

test('the calendar hover card opens the check-in dialog; it writes desk_manual and shows the reasons (CHK-3, G-K14)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCalendar(page, 'test-reception', { activity: SEED.badminton })
  await block(dayGrid(page, 'Badminton'), 'Filip Novotný').first().hover()
  const card = hoverCard(page)
  await expect(card.getByText('Filip Novotný')).toBeVisible()
  await card.getByRole('button', { name: 'Check-in' }).click()
  const dialog = dialogOf(page)
  await expect(dialog.getByText('Bez kódu', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/^Nezaplaceno /)).toBeVisible()
  await odbavit(page).click()
  await expect(dialog.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k3)).toBe('checked_in')
  expect(liveAttendance(K.k3)).toEqual(['desk_manual'])
})

test('the calendar panel: "Check-in" filled, then "Vrátit check-in" and the history rows (CHK-3, G-K14, G-K15)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCalendar(page, 'test-reception', { activity: SEED.badminton, booking: K.k3 })
  const panel = bookingPanel(page)
  await panel.getByRole('button', { name: /^Check-in/ }).click()
  const dialog = dialogOf(page)
  await dialog.getByRole('button', { name: 'Odbavit', exact: true }).click()
  await expect(dialog.getByText(/^Odbaveno \d/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Zavřít' }).click()
  await expect(dialog).toBeHidden()

  await expect(panel.getByText('Odbaveno').first()).toBeVisible()
  await expect(panel.getByText('Check-in · bez kódu').first()).toBeVisible()
  await panel.getByRole('button', { name: /^Vrátit check-in/ }).click()
  const confirm = page.getByRole('dialog', { name: 'Vrátit check-in?' })
  await confirm.getByRole('button', { name: 'Vrátit check-in' }).click()
  await expect(confirm).toBeHidden()
  await expect.poll(() => statusOf(K.k3)).toBe('confirmed_unpaid')
  await expect(panel.getByText('Check-in vrácen')).toBeVisible()
  await expect(panel.getByRole('button', { name: /^Check-in/ })).toBeEnabled()
  expect(liveAttendance(K.k3)).toEqual([])
})

test('too early, the panel\'s "Check-in" is disabled and says when it opens (G-K14)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3], { fromMinutes: 90 })
  await openCalendar(page, 'test-reception', { activity: SEED.badminton, booking: K.k3 })
  await expect(bookingPanel(page).getByRole('button', { name: /^Check-in/ })).toBeDisabled()
  await expect(bookingPanel(page).getByText(/Check-in začne|Od \d/)).toBeVisible()
})

test('the customer card: one booking today is "Check-in HH:MM" and opens the dialog (CHK-3, G-K14)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  await openCardSignedIn(page, 'test-reception', PROFILE.jana)
  await page.getByRole('button', { name: /^Check-in \d/ }).click()
  const dialog = dialogOf(page)
  await expect(dialog.getByText('Bez kódu', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Odbavit', exact: true }).click()
  await expect(dialog.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k1)).toBe('checked_in')
  expect((await viewOf(client, K.k1)).checkedIn?.method).toBe('desk_manual')
})

test('the customer card: several today offer a pick list, then the dialog (G-K9)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await arrange(client, [K.k5], { fromMinutes: -70 })
  await arrange(client, [K.k6])
  await openCardSignedIn(page, 'test-reception', PROFILE.filip)
  await page.getByRole('button', { name: 'Check-in', exact: true }).click()
  await expect(page.getByText('Dnešní rezervace')).toBeVisible()
  await expect(page.getByRole('menuitem')).toHaveCount(2)
  await page.getByRole('menuitem').filter({ hasText: 'Kurt 3' }).click()
  await expect(
    dialogOf(page)
      .getByText(/Kurt 3/)
      .first(),
  ).toBeVisible()
})

test('the customer card: nothing today, no button (T8)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2], { fromMinutes: -26 * 60 })
  await openCardSignedIn(page, 'test-reception', PROFILE.vojtech)
  await expect(page.getByRole('button', { name: /^Check-in/ })).toHaveCount(0)
})

test('the list follows a check-in made elsewhere within its 30 s refresh (§10)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  await openCheckIn(page)
  const jana = page.getByRole('button', { name: /Jana Nováková/ })
  await expect(jana).toBeVisible()
  const { version } = await viewOf(client, K.k1)
  await client.json('POST', `/reception/bookings/${K.k1}/check-in`, 200, {
    expectedVersion: version,
    via: 'manual',
    siblings: [],
  })
  await expect(jana.getByLabel('Odbaveno')).toBeVisible({ timeout: 35_000 })
})

test('the calendar grid follows a check-in from the hover card without a reload (CHK-3)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await openCalendar(page, 'test-reception', { activity: SEED.badminton })
  const bookingBlock = block(dayGrid(page, 'Badminton'), 'Filip Novotný').first()
  await bookingBlock.hover()
  await hoverCard(page).getByRole('button', { name: 'Check-in' }).click()
  const dialog = dialogOf(page)
  await dialog.getByRole('button', { name: 'Odbavit', exact: true }).click()
  await expect(dialog.getByText(/^Odbaveno \d/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Zavřít' }).click()
  await expect(bookingBlock.locator('.mk.ok')).toBeVisible()
})

test('the own list of a customer says "Odbaveno" while it runs and "Proběhlo" once it closed (G-K21)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1], { fromMinutes: -5 })
  const { version } = await viewOf(client, K.k1)
  await client.json('POST', `/reception/bookings/${K.k1}/check-in`, 200, {
    expectedVersion: version,
    via: 'manual',
    siblings: [],
  })
  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/bookings'))
  await expect(page.getByText('Odbaveno').first()).toBeVisible()
  await arrange(client, [K.k1], { fromMinutes: -70 })
  psql(`UPDATE booking SET status = 'completed', updated_at = now() WHERE id = '${K.k1}'`)
  await page.reload()
  await page.getByRole('radio', { name: 'Proběhlé' }).click({ force: true })
  await expect(page.getByText('Proběhlo').first()).toBeVisible()
})
