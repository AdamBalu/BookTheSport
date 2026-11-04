import { readFileSync } from 'node:fs'

import { expect, type Locator, type Page, test } from '@playwright/test'

import {
  addDays,
  type CentreClient,
  centreClient,
  centreToday,
  dayMonthYear,
  expectThemeColour,
  SEED,
} from '../support/catalogue.ts'
import { ADMIN, openCardSignedIn, PEOPLE, qeLastName, qeWalkIn, RECEPTION, reseed } from '../support/customers.ts'
import { expectMinTarget } from '../support/page.ts'
import {
  block,
  bookingPanel,
  dayGrid,
  deskBook,
  H,
  openCalendar,
  panelOf,
  quietWeekday,
  REFUND_RECEPTION,
  shiftBooking,
  squash,
} from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// Passes, memberships and vouchers at the desk (passes design §13, G-V9, G-V10, G-V11; plan W4), as the real desk users
// on seeded jih against the real api and database. The figures are V13's seed.

// A walk-in with nothing due, so what the dialog shows is only what the spec booked for them.
let walkIn = { id: '', name: '' }
// PEOPLE.jana is test-customer. Her Badminton, 400 Kč paid by the voucher: a free cancel puts the money back on it.
const BADMINTON_BY_VOUCHER = 'ab500000-0000-4000-8000-000000000021'
const BADMINTON = 'ca7a0000-0000-4000-8000-000000010002'
const VOUCHER_CODE = 'TEST-2026-DEV0-1000'

const SHOTS = process.env.W4_SHOTS

// Evidence only, with W4_SHOTS set: the screen at phone and desktop in both themes, and any sideways overflow.
const shoot = async (page: Page, name: string, widths: readonly number[] = [390, 1280]) => {
  if (!SHOTS) return
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 800 ? 844 : 900 })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${SHOTS}/${name}-${String(width)}-${scheme}.png` })
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over, `${name} ${String(width)} ${scheme} overflow`).toBeLessThanOrEqual(0)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: widths.at(-1) ?? 1280, height: 900 })
}

// A dialog over the booking's panel closes when the panel moves into its phone drawer: the last test shoots those there.
const LATE_TIER_HOURS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]
const DESKTOP = [1280]
const PHONE = [390]

type Holdings = {
  passes: { id: string; name: string; state: string; allowances: { activityName: string; remaining: number }[] }[]
  memberships: { id: string; name: string; state: string }[]
  vouchers: { id: string; name: string; state: string; remainingMinor: number; last4: string | null }[]
}

const holdingsOf = (client: CentreClient, customerId: string) =>
  client.json<Holdings>('GET', `/reception/customers/${customerId}/holdings`, 200)

// A tender tile of the payment dialog, clicked where the user clicks it (its label) until it reads checked. The
// customer's passes load on their own and push the tiles down: a forced click on the hidden input could land beside it
// while that happened, and the tile stayed as it was.
const pickTile = async (pay: Locator, name: string) => {
  const box = pay.getByRole('checkbox', { name })
  await expect(async () => {
    if (!(await box.isChecked()))
      await pay.locator('label', { has: pay.page().getByRole('checkbox', { name }) }).click()
    await expect(box).toBeChecked({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}
// "600 Kč", "1 000 Kč": a whole-koruna figure as the dialog writes it, any space between the groups.
const kc = (minor: number) =>
  `${new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 }).format(minor / 100).replace(/\s/g, '\\s')}\\sKč`

const section = (page: Page) => page.getByRole('region', { name: 'Permanentky a členství' })
const sale = (page: Page) => page.getByRole('dialog', { name: 'Prodat produkt' })
const payment = (page: Page) => page.getByRole('dialog', { name: 'Přijmout platbu' })
const voidDialog = (page: Page) => page.getByRole('dialog', { name: 'Vrátit a zrušit' })

const pickReason = async (page: Page, dialog: Locator, name: string) => {
  await dialog.getByRole('button', { name: /^Důvod/ }).click()
  await page.getByRole('option', { name }).click()
}

const openRowMenu = async (page: Page, name: string) => {
  await page.getByRole('button', { name: `Další akce · ${name}` }).click()
}

// One period from a day, last day included (the api's `periodEnd`): the same day on less a day, or the month's last day.
const periodEnd = (from: string, months: number) => {
  const [year = 0, month = 0, day = 0] = from.split('-').map(Number)
  const sameDay = new Date(Date.UTC(year, month - 1 + months, day))
  if (sameDay.getUTCDate() === day) return addDays(sameDay.toISOString().slice(0, 10), -1)
  return new Date(Date.UTC(year, month + months, 0)).toISOString().slice(0, 10)
}

test.beforeAll(reseed)
test.afterAll(reseed)

test.describe.configure({ mode: 'serial' })

test('selling a pass for cash with change, then using it in "Přijmout platbu": neutral block, way back', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const client = await centreClient(request, RECEPTION)
  const lastName = qeLastName('Permanentka')
  const profile = await qeWalkIn(client, lastName)
  walkIn = { id: profile.id, name: `QE ${lastName}` }
  await openCardSignedIn(page, RECEPTION, walkIn.id)
  await expect(section(page).getByText('Žádné permanentky ani členství.')).toBeVisible()
  await shoot(page, 'card-empty')

  await page.getByRole('button', { name: 'Prodat produkt' }).click()
  const dialog = sale(page)
  await expect(dialog.getByText(walkIn.name)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Prodat', exact: true })).toBeDisabled()
  await shoot(page, 'sale-none')
  await dialog.getByRole('button', { name: /^Produkt/ }).click()
  for (const group of ['Permanentky', 'Členství', 'Poukazy'])
    await expect(page.getByText(group, { exact: true })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sale-list-1280-light.png` })
  await page
    .getByRole('option')
    .filter({ hasText: /^Mix 8/ })
    .filter({ hasText: /1\s800/ })
    .click()
  await expect(dialog.getByText(/5× squash, 2× tenis, 1× sauna/)).toBeVisible()
  await expect(
    dialog.getByText(`Platí od ${dayMonthYear(centreToday())} do ${dayMonthYear(periodEnd(centreToday(), 6))}`),
  ).toBeVisible()

  await dialog.getByRole('textbox', { name: 'Přijato hotově' }).fill('2000')
  await expect(dialog.getByText(/^200\sKč$/)).toBeVisible()
  await expectMinTarget(dialog.getByRole('checkbox', { name: 'Hotově' }).locator('..'))
  await expect(() =>
    expectThemeColour(
      dialog.getByRole('button', { name: /^Prodat 1\s800\sKč$/ }),
      'backgroundColor',
      'palette-primary-main',
    ),
  ).toPass()
  await shoot(page, 'sale-cash')
  const sell = dialog.getByRole('button', { name: /^Prodat 1\s800\sKč$/ })
  await expect(sell).toBeEnabled()
  await sell.click()
  await expect(dialog.getByRole('button', { name: 'Prodáno' })).toBeVisible()
  await expect(dialog.getByText('Přijato hotově')).toBeVisible()
  await expect(dialog.getByText(/^2\s000\sKč$/)).toBeVisible()
  await shoot(page, 'sale-saved')
  await dialog.getByRole('button', { name: 'Zavřít' }).last().click()

  await expect(section(page).getByText('Mix 8')).toBeVisible()
  await expect(section(page).getByText('5 z 5')).toBeVisible()
  await expect(section(page).getByRole('button', { name: 'Odečíst vstup' })).toBeVisible()
  await shoot(page, 'card-holdings')
  const held = await holdingsOf(client, walkIn.id)
  expect(held.passes.map(({ name }) => name)).toEqual(['Mix 8'])

  const quiet = await quietWeekday(client, 8)
  const court = await deskBook(client, { day: quiet, minute: H(10), courts: [squash(1)], customerProfileId: walkIn.id })
  expect(court.payment.outstandingMinor).toBeGreaterThan(0)
  await page.goto(centreUrl('jih', `/calendar?date=${quiet.date}&activity=${SEED.squash}&booking=${court.id}`))
  const panel = bookingPanel(page)
  await panel.getByRole('button', { name: 'Přijmout platbu' }).click()
  const pay = payment(page)
  const tile = pay.getByRole('button', { name: /Mix 8 · Kurt 1/ })
  await expect(tile).toContainText(/zbývá 5 z 8 vstupů|zbývá 5 z 5 vstupů/)
  await shoot(page, 'pay-pass-tile', DESKTOP)
  await expectMinTarget(tile)
  await tile.click()
  await expect(pay.getByText('Není co přijímat.')).toBeVisible()
  await expect(pay.getByText('Permanentkou')).toBeVisible()
  await expect(pay.getByRole('button', { name: 'Vrátit vstupy' })).toBeVisible()
  await shoot(page, 'pay-pass-covered', DESKTOP)

  const covered = await panelOf(client, court.id)
  expect(covered.payment.outstandingMinor).toBe(0)
  expect(covered.payment.state).toBe('paid')
  await pay.getByRole('button', { name: 'Zavřít' }).last().click()

  await expect(panel.getByText('Permanentka · 1 vstup')).toBeVisible()
  await expect(panel.getByText('Zaplaceno', { exact: true })).toHaveCount(1)
  await shoot(page, 'panel-pass', DESKTOP)
  // The block stays neutral: paid needs no attention (design §4.3, CAL-7).
  const day = await client.json<{ bookings: { id: string; attention: string | null }[] }>(
    'GET',
    `/reception/calendar/day?date=${quiet.date}&activityId=${SEED.squash}`,
    200,
  )
  expect(day.bookings.find(({ id }) => id === court.id)?.attention).toBeNull()

  await panel.getByRole('button', { name: 'Vrátit vstupy' }).click()
  const giveBack = page.getByRole('dialog', { name: 'Vrátit vstupy' })
  await expect(page.getByRole('dialog', { name: 'Vrátit vstupy' }).getByText('Zbude zaplatit')).toBeVisible()
  await expect(giveBack.getByText('Vstupy z permanentky (1) se vrátí.')).toBeVisible()
  await shoot(page, 'return-uses', DESKTOP)
  await giveBack.getByRole('button', { name: 'Vrátit vstupy' }).click()
  await expect(panel.getByRole('button', { name: 'Přijmout platbu' })).toBeVisible()
  await expect(panel.getByText('Permanentka · 1 vstup')).toHaveCount(0)
  expect((await panelOf(client, court.id)).payment.outstandingMinor).toBe(court.payment.outstandingMinor)
})

test('a voucher sold on the terminal prints its PDF; the seeded code pays at the desk', async ({ page, request }) => {
  test.setTimeout(180_000)
  const client = await centreClient(request, RECEPTION)
  await page.goto(centreUrl('jih', `/customers/${walkIn.id}`))
  await signInStaff(page, RECEPTION)
  await page.getByRole('button', { name: 'Prodat produkt' }).click()
  const dialog = sale(page)
  await dialog.getByRole('button', { name: /^Produkt/ }).click()
  await page
    .getByRole('option')
    .filter({ hasText: /^Poukaz 500/ })
    .click()
  await expect(dialog.getByText('Platí 12 měsíců od koupě')).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: /^Kredit/ })).toHaveCount(0)
  await shoot(page, 'sale-voucher')
  await dialog.locator('label', { has: page.getByRole('checkbox', { name: 'Terminál' }) }).click()
  await dialog.locator('label', { has: page.getByRole('checkbox', { name: 'Hotově' }) }).click()
  await dialog.getByRole('button', { name: /^Prodat 500\sKč$/ }).click()
  await expect(dialog.getByRole('button', { name: 'Prodáno' })).toBeVisible()
  const print = dialog.getByRole('button', { name: 'Vytisknout poukaz' })
  await expect(print).toBeVisible({ timeout: 20_000 })
  await shoot(page, 'sale-voucher-saved')
  const download = page.waitForEvent('download')
  await print.click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/^poukaz-.{4}\.pdf$/)
  expect(
    readFileSync(await file.path())
      .subarray(0, 4)
      .toString(),
  ).toBe('%PDF')
  if (SHOTS) await file.saveAs(`${SHOTS}/voucher.pdf`)
  await dialog.getByRole('button', { name: 'Zavřít' }).last().click()
  const held = await holdingsOf(client, walkIn.id)
  expect(held.vouchers[0]?.state).toBe('usable')
  await expect(page.getByRole('region', { name: 'Koupené poukazy' }).getByText(/zbývá 500\sKč/)).toBeVisible()

  const quiet = await quietWeekday(client, 9)
  const court = await deskBook(client, { day: quiet, minute: H(11), courts: [squash(2)], customerProfileId: walkIn.id })
  await page.goto(centreUrl('jih', `/calendar?date=${quiet.date}&activity=${SEED.squash}&booking=${court.id}`))
  await bookingPanel(page).getByRole('button', { name: 'Přijmout platbu' }).click()
  const pay = payment(page)
  // What the seeded voucher holds now: other tests of the stack spend it and put money back on it.
  const seeded = (await holdingsOf(client, PEOPLE.jana)).vouchers.find(({ last4 }) => last4 === '1000')
  expect(seeded?.remainingMinor ?? 0, 'the seeded voucher still holds money').toBeGreaterThan(0)
  await pickTile(pay, 'Poukaz')
  await expect(pay.getByRole('textbox', { name: 'Kód poukazu' })).toBeVisible()
  await expect(pay.getByRole('button', { name: 'Přijmout', exact: true })).toBeDisabled()
  await shoot(page, 'pay-voucher-field', DESKTOP)

  await pay.getByRole('textbox', { name: 'Kód poukazu' }).fill('NIC-TAKOVEHO')
  await pay.getByRole('button', { name: 'Ověřit' }).click()
  await expect(pay.getByText('Tento kód neznáme.')).toBeVisible()
  await shoot(page, 'pay-voucher-refused', DESKTOP)

  await pay.getByRole('textbox', { name: 'Kód poukazu' }).fill(VOUCHER_CODE)
  await pay.getByRole('button', { name: 'Ověřit' }).click()
  await expect(pay.getByText('Poukaz ••••1000')).toBeVisible()
  await expect(pay.getByText(new RegExp(`zbývá ${kc(seeded?.remainingMinor ?? 0)}`))).toBeVisible()
  await shoot(page, 'pay-voucher-checked', DESKTOP)
  const take = pay.getByRole('button', { name: /^Přijmout \d/ })
  await expect(take).toBeEnabled()
  await take.click()
  await expect(pay.getByRole('button', { name: 'Přijato' })).toBeVisible()
  await expect(pay.getByText('Z poukazu')).toBeVisible()
  await shoot(page, 'pay-voucher-saved', DESKTOP)

  await page.goto(centreUrl('jih', '/reception/payments'))
  await expect(page.getByText('Poukaz', { exact: true }).first()).toBeVisible()
  await shoot(page, 'daily-voucher')
})

test('"Odečíst vstup" on a service that cannot be booked; an admin puts it back with "Upravit vstupy"', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  await openCardSignedIn(page, ADMIN, PEOPLE.eva)
  const before = await holdingsOf(client, PEOPLE.eva)
  const mix = before.passes.find(({ name }) => name === 'Mix 8 2027')
  expect(mix?.allowances.find(({ activityName }) => activityName === 'Sauna')?.remaining).toBe(1)

  await section(page).getByRole('button', { name: 'Odečíst vstup' }).click()
  const draw = page.getByRole('dialog', { name: 'Odečíst vstup' })
  await expect(draw.getByText(/Mix 8 2027 · Sauna · zbývá 1 z 1/)).toBeVisible()
  await shoot(page, 'draw')
  await draw.getByRole('textbox', { name: 'Počet vstupů' }).fill('2')
  await expect(draw.getByText('Zbývá jen 1 vstup.')).toBeVisible()
  await shoot(page, 'draw-above')
  await draw.getByRole('textbox', { name: 'Počet vstupů' }).fill('1')
  await draw.getByRole('button', { name: 'Odečíst 1 vstup' }).click()
  await expect(draw).toBeHidden()
  await expect(section(page).getByRole('button', { name: 'Odečíst vstup' })).toHaveCount(0)
  const after = await holdingsOf(client, PEOPLE.eva)
  expect(
    after.passes.find(({ id }) => id === mix?.id)?.allowances.find(({ activityName }) => activityName === 'Sauna')
      ?.remaining,
  ).toBe(0)

  await openRowMenu(page, 'Mix 8 2027')
  await shoot(page, 'row-menu')
  await page.getByRole('menuitem', { name: 'Upravit vstupy' }).click()
  const adjust = page.getByRole('dialog', { name: 'Upravit vstupy' })
  await adjust.getByRole('button', { name: /^Služba/ }).click()
  await page.getByRole('option', { name: 'Sauna' }).click()
  await adjust.getByRole('button', { name: 'Více' }).click()
  await expect(adjust.getByText('1 z 1')).toBeVisible()
  await adjust.getByRole('button', { name: 'Upravit vstupy' }).click()
  await expect(adjust.getByText('Vyberte důvod.')).toBeVisible()
  await shoot(page, 'adjust-no-reason')
  await pickReason(page, adjust, 'Chyba při zápisu')
  await adjust.getByRole('button', { name: 'Upravit vstupy' }).click()
  await expect(adjust).toBeHidden()
  await expect(section(page).getByRole('button', { name: 'Odečíst vstup' })).toBeVisible()
})

test("a void: refused as reception, refused while Eva's Squash 10× has a court ahead, done by refund staff", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000)
  const reception = await centreClient(request, RECEPTION)
  const customerId = PEOPLE.jana

  await openCardSignedIn(page, RECEPTION, customerId)
  await openRowMenu(page, 'Mix 8')
  await expect(page.getByRole('menuitem', { name: 'Upravit vstupy' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Vrátit a zrušit' }).click()
  await expect(voidDialog(page).getByText(/oprávněním Refundace/)).toBeVisible()
  await expect(voidDialog(page).getByRole('button', { name: 'Vrátit a zrušit' })).toHaveCount(0)
  await shoot(page, 'void-denied')
  const held = await holdingsOf(reception, customerId)
  const mix = held.passes.find(({ name }) => name === 'Mix 8')
  await reception.json('GET', `/reception/passes/${mix?.id ?? ''}/void/preview`, 403)

  await page.context().clearCookies()
  await page.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  await openCardSignedIn(page, REFUND_RECEPTION, PEOPLE.eva)
  await openRowMenu(page, 'Squash 10×')
  await page.getByRole('menuitem', { name: 'Vrátit a zrušit' }).click()
  const refused = voidDialog(page)
  await expect(refused.getByText(/Nejdřív je zrušte nebo z nich vraťte vstupy/)).toBeVisible()
  await expect(refused.getByRole('button', { name: 'Vrátit a zrušit' })).toHaveCount(0)
  const link = refused.getByRole('link').first()
  await expect(link).toBeVisible()
  await shoot(page, 'void-upcoming')
  await expectMinTarget(link)
  await link.click()
  await expect(page).toHaveURL(/\/calendar\?.*booking=/)
  await expect(bookingPanel(page).getByText('Eva Svobodová')).toBeVisible()
  await expect(bookingPanel(page).getByText(/Permanentka · 1 vstup/)).toBeVisible()
  await shoot(page, 'void-upcoming-panel', DESKTOP)

  await page.goto(centreUrl('jih', `/customers/${customerId}`))
  await openRowMenu(page, 'Mix 8')
  await page.getByRole('menuitem', { name: 'Vrátit a zrušit' }).click()
  const dialog = voidDialog(page)
  await expect(dialog.getByText(/Vrátí se 1\s350\sKč a zbývající vstupy propadnou\./)).toBeVisible()
  await expect(dialog.getByText(/1\s350\sKč na terminálu/)).toBeVisible()
  await shoot(page, 'void-pass')
  await dialog.getByRole('button', { name: 'Vrátit a zrušit' }).click()
  await expect(dialog.getByText('Vyberte důvod vrácení.')).toBeVisible()
  await pickReason(page, dialog, 'Žádost zákazníka')
  await dialog.getByRole('button', { name: 'Vrátit a zrušit' }).click()
  await expect(dialog).toBeHidden()

  await page.getByRole('button', { name: /^Skončené/ }).click()
  await expect(section(page).getByText('Vráceno')).toBeVisible()
  await shoot(page, 'card-ended')
  const voided = await holdingsOf(reception, customerId)
  expect(voided.passes.find(({ id }) => id === mix?.id)?.state).toBe('void')

  // Part credit, part cash: the draw first, what it leaves in the drawer, the change from the preview.
  await page.getByRole('button', { name: 'Prodat produkt' }).click()
  const selling = sale(page)
  await selling.getByRole('button', { name: /^Produkt/ }).click()
  await page.getByRole('option').filter({ hasText: 'Squash 10×' }).click()
  await selling.locator('label', { has: page.getByRole('checkbox', { name: /^Kredit/ }) }).click()
  await expect(selling.getByRole('textbox', { name: 'Z kreditu' })).toHaveValue(/1\s?240/)
  await expect(selling.getByRole('textbox', { name: 'Hotově', exact: true })).toHaveValue(/1\s?660/)
  await selling.getByRole('textbox', { name: 'Přijato hotově' }).fill('2000')
  await expect(selling.getByText(/^340\sKč$/)).toBeVisible()
  await shoot(page, 'sale-part-credit')
  const sellPart = selling.getByRole('button', { name: /^Prodat 2\s900\sKč$/ })
  await expect(sellPart).toBeEnabled()
  await sellPart.click()
  await expect(selling.getByRole('button', { name: 'Prodáno' })).toBeVisible()
  await selling.getByRole('button', { name: 'Zavřít' }).last().click()
  await expect(section(page).getByText('Squash 10×')).toBeVisible()
})

test('a free cancel of the Badminton paid by voucher puts the money back on it', async ({ page, request }) => {
  const refund = await centreClient(request, REFUND_RECEPTION)
  const customerId = PEOPLE.jana
  const before = await holdingsOf(refund, customerId)
  const voucher = before.vouchers.find(({ last4 }) => last4 === '1000')
  // 1 000 Kč, less the 400 Kč of this booking and the 300 Kč the earlier test took.
  expect(voucher?.remainingMinor).toBe(30000)
  const booking = await panelOf(refund, BADMINTON_BY_VOUCHER)

  await openCalendar(page, REFUND_RECEPTION, { date: booking.date, activity: BADMINTON, booking: booking.id })
  const panel = bookingPanel(page)
  await panel.getByRole('button', { name: /^Zrušit rezervaci/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await expect(dialog.getByText(/400\sKč se vrátí na poukaz\./)).toBeVisible()
  await expect(dialog.getByRole('radio', { name: 'Na kredit' })).toHaveCount(0)
  await shoot(page, 'cancel-voucher', DESKTOP)
  await pickReason(page, dialog, 'Žádost zákazníka')
  await dialog.getByRole('button', { name: 'Zrušit rezervaci' }).click()
  await expect(dialog).toBeHidden()

  const after = await holdingsOf(refund, customerId)
  expect(after.vouchers.find(({ id }) => id === voucher?.id)?.remainingMinor).toBe(70000)
  expect((await panelOf(refund, booking.id)).status).toBe('cancelled')
})

test('a move and a late cancel read the pass: uses drawn again, then kept with the fee', async ({ page, request }) => {
  test.setTimeout(180_000)
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 10)
  const court = await deskBook(client, { day: quiet, minute: H(10), courts: [squash(3)], customerProfileId: walkIn.id })
  const held = await holdingsOf(client, walkIn.id)
  const mix = held.passes.find(({ name }) => name === 'Mix 8')
  await client.json('POST', `/reception/bookings/${court.id}/pass`, 200, { passId: mix?.id, expectedUses: 1 })

  await openCalendar(page, RECEPTION, { date: quiet.date, activity: SEED.squash, booking: court.id })
  const panel = bookingPanel(page)
  await expect(panel.getByText('Permanentka · 1 vstup')).toBeVisible()
  await block(dayGrid(page), walkIn.name).first().hover()
  await expect(page.getByText('Permanentka', { exact: true })).toBeVisible()
  await shoot(page, 'hover-pass', DESKTOP)
  await panel.getByRole('button', { name: 'Přesunout' }).click()
  await dayGrid(page).getByRole('button', { name: 'Přesunout sem: 14:00, Kurt 3', exact: true }).click()
  const move = page.getByRole('dialog', { name: 'Přesunout rezervaci' })
  await expect(move.getByText('Permanentka po přesunu')).toBeVisible()
  await expect(move.getByText('Zbude zaplatit')).toBeVisible()
  await shoot(page, 'move-pass', DESKTOP)
  await move.getByRole('button', { name: 'Přesunout' }).click()
  await expect(move).toBeHidden()
  await expect(panel.getByText('Permanentka · 1 vstup')).toBeVisible()

  await panel.getByRole('button', { name: /^Zrušit rezervaci/ }).click()
  const cancel = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await expect(cancel.getByText('Vstupy z permanentky (1) se vrátí.')).toBeVisible()
  await shoot(page, 'cancel-pass-free', DESKTOP)
  await cancel.getByRole('button', { name: 'Zpět' }).click()

  // The next free hour that reads a late tier, whatever the hour of the run: the use stays and meets the fee, with no
  // debt and no refund, and reception with no Refund permission may confirm it.
  for (const hours of LATE_TIER_HOURS) {
    const soon = Date.now() + hours * 3_600_000
    try {
      shiftBooking(court.id, new Date(soon), new Date(soon + 3_600_000))
    } catch {
      continue
    }
    if ((await panelOf(client, court.id)).actions.cancel.feeMinor > 0) break
  }
  await page.reload()
  await panel.getByRole('button', { name: /^Zrušit rezervaci/ }).click()
  await expect(cancel.getByText('Vstupy z permanentky (1) se nevrací.')).toBeVisible()
  await expect(cancel.getByText(/jako dluh|zapíše jako dluh/)).toHaveCount(0)
  await shoot(page, 'cancel-pass-fee', DESKTOP)
  const left = (await holdingsOf(client, walkIn.id)).passes.find(({ id }) => id === mix?.id)
  await cancel.getByRole('button', { name: 'Zrušit rezervaci' }).click()
  await expect(cancel).toBeHidden()
  const after = (await holdingsOf(client, walkIn.id)).passes.find(({ id }) => id === mix?.id)
  expect(after?.allowances).toEqual(left?.allowances)
  const ended = await panelOf(client, court.id)
  expect(ended.status).toBe('cancelled')
  expect(ended.payment.outstandingMinor).toBe(0)
})

test('on a phone: the dialogs over the panel (evidence only)', async ({ page, request }) => {
  test.skip(!SHOTS, 'evidence only')
  test.setTimeout(180_000)
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 11)
  const court = await deskBook(client, { day: quiet, minute: H(9), courts: [squash(4)], customerProfileId: walkIn.id })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(centreUrl('jih', `/calendar?date=${quiet.date}&activity=${SEED.squash}&booking=${court.id}`))
  await signInStaff(page, RECEPTION)
  const panel = bookingPanel(page)
  await panel.getByRole('button', { name: 'Přijmout platbu' }).click()
  const pay = payment(page)
  await expect(pay.getByRole('button', { name: /Mix 8 · Kurt 4/ })).toBeVisible()
  await shoot(page, 'phone-pay-tile', PHONE)
  await pickTile(pay, 'Poukaz')
  await pay.getByRole('textbox', { name: 'Kód poukazu' }).fill(VOUCHER_CODE)
  await pay.getByRole('button', { name: 'Ověřit' }).click()
  await expect(pay.getByText(/Poukaz ••••1000/)).toBeVisible()
  await shoot(page, 'phone-pay-voucher', PHONE)
  await pay.getByRole('button', { name: 'Odebrat' }).click()
  await pay.getByRole('button', { name: /Mix 8 · Kurt 4/ }).click()
  await expect(pay.getByText('Není co přijímat.')).toBeVisible()
  await shoot(page, 'phone-pay-covered', PHONE)
  await pay.getByRole('button', { name: 'Zavřít' }).last().click()
  await expect(panel.getByText('Permanentka · 1 vstup')).toBeVisible()
  await shoot(page, 'phone-panel', PHONE)
  await panel.getByRole('button', { name: 'Vrátit vstupy' }).click()
  const giveBack = page.getByRole('dialog', { name: 'Vrátit vstupy' })
  await expect(giveBack.getByText('Vstupy z permanentky (1) se vrátí.')).toBeVisible()
  await shoot(page, 'phone-return', PHONE)
  await giveBack.getByRole('button', { name: 'Zpět' }).click()
  await panel.getByRole('button', { name: /^Zrušit rezervaci/ }).click()
  const cancel = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await expect(cancel.getByText('Vstupy z permanentky (1) se vrátí.')).toBeVisible()
  await shoot(page, 'phone-cancel', PHONE)
})
