import { expect, type Page } from '@playwright/test'

import { addDays, pickDate } from '../support/catalogue.ts'
import {
  allAttendance,
  arrange,
  K,
  liveAttendance,
  moveTo,
  odbavit,
  openCheckIn,
  PROFILE,
  psqlStudentRow,
  qrOf,
  type ReasonView,
  receptionClient,
  reseedCheckIn,
  serverNow,
  statusOf,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  viewOf,
  wedge,
} from '../support/check-in.ts'
import { PEOPLE } from '../support/customers.ts'
import { psql } from '../support/db.ts'

// The result on the scanner screen (CHK-0, CHK-2, STU-1, BKG-10, XC-25; G-K4 to G-K9): each desk reason, the document
// actions, a two-court order's courts all or nothing, undo and re-check-in, and what stands in place of "Odbavit".

test.skip(!THROWAWAY, THROWAWAY_ONLY)

test.afterAll(() => {
  reseedCheckIn()
})

const openScanned = async (page: Page, id: string, name: string) => {
  await openCheckIn(page)
  await wedge(page, qrOf(id))
  await expect(page.getByRole('status').filter({ hasText: name })).toBeAttached()
}

const moneyText = (minor: number) => `${String(minor / 100)}\\s*Kč`

test('nothing to check: a valid document names its group and asks for no card (STU-1, G-K4)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  await openScanned(page, K.k1, 'Jana Nováková')
  await expect(page.getByText('Není co řešit')).toBeVisible()
  await expect(page.getByText(/^Studenti: platné do /)).toBeVisible()
  await expect(page.getByText('Ověřeno, kartu není třeba ukazovat')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ověřit: Studenti' })).toHaveCount(0)
})

test('unpaid: the row names this booking\'s amount and "Odbavit" still checks in (CHK-2, D2)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  const view = await viewOf(client, K.k3)
  const unpaid = view.reasons.find((reason: ReasonView) => reason.kind === 'unpaid')
  expect(unpaid?.amountMinor).toBeGreaterThan(0)
  await openScanned(page, K.k3, 'Filip Novotný')
  await expect(page.getByText('Zkontrolujte', { exact: true })).toBeVisible()
  await expect(
    page.getByText(new RegExp(`^Nezaplaceno ${moneyText(unpaid?.amountMinor ?? 0)} · tato rezervace$`)),
  ).toBeVisible()
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k3)).toBe('checked_in')
  // The reason stays on the result after the check-in, and the desk can still take the money from it.
  await expect(page.getByText(/^Nezaplaceno /)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Přijmout', exact: true }).first()).toBeVisible()
})

test("debt: the booker's older fee is its own row, beside a valid document (CHK-2, D2, G-K6)", async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  const arrivals = await client.json<{ items: { bookingId: string; startsAt: string }[] }>(
    'GET',
    `/reception/check-ins/arrivals?customerProfileId=${PEOPLE.eva}`,
    200,
  )
  const today = arrivals.items[0]?.bookingId ?? ''
  expect(today).not.toBe('')
  // A past day: her court today is taken around now, and a desk check-in has no upper bound.
  await moveTo(client, today, -26 * 60)
  const view = await viewOf(client, today)
  expect(view.reasons.map((reason: ReasonView) => reason.kind)).toContain('debt')
  await openCheckIn(page)
  await wedge(page, qrOf(today))
  await expect(page.getByText(/^Dluh 150\s*Kč · starší poplatky$/)).toBeVisible()
  await expect(page.getByText(/^Studenti: platné do 31\. 12\. 2026$/)).toBeVisible()
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
})

test('expired document: "Ověřit: Studenti" renews it, the price stays and the row turns valid (STU-1, G-K5)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2])
  const view = await viewOf(client, K.k2)
  const expired = view.reasons.find((reason: ReasonView) => reason.kind === 'document_expired')
  expect(expired?.membershipId).toBeTruthy()
  const now = await serverNow(client)
  const until = addDays(now.toISOString().slice(0, 10), 200)

  await openScanned(page, K.k2, 'Vojtěch Beneš')
  await expect(page.getByText(/^Studenti: platnost skončila /)).toBeVisible()
  await expect(page.getByText('Zkontrolujte doklad ke skupině Studenti')).toBeVisible()
  await page.getByRole('button', { name: 'Ověřit: Studenti' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ověřit: Studenti' })
  await pickDate(page, dialog, 'Doklad platí do', until)
  await dialog.getByRole('button', { name: 'Uložit ověření' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(/^Studenti: platné do /)).toBeVisible()
  await expect(page.getByText(/^Studenti: platnost skončila /)).toHaveCount(0)
  await expect(page.getByText('Cena této rezervace se nemění')).toBeVisible()
  await expect(page.getByText('Není co řešit')).toBeVisible()
})

test('expired document: "Status už neplatí" revokes K2\'s membership and clears the reason at once (G-K5, D7)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2])
  await openScanned(page, K.k2, 'Vojtěch Beneš')
  await page.getByRole('button', { name: 'Status už neplatí' }).click()
  const dialog = page.getByRole('dialog', { name: 'Status už neplatí?' })
  await expect(dialog.getByText(/Vojtěch Beneš od dneška ztratí ceny skupiny Studenti/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Odebrat ze skupiny' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(/^Studenti: platnost skončila /)).toHaveCount(0)
  await expect(page.getByText('Není co řešit')).toBeVisible()
  expect(psqlStudentRow(PROFILE.vojtech).revoked).toBe(true)
  expect((await viewOf(client, K.k2)).reasons).toEqual([])
})

test('unverified document: a claimed membership is a desk reason (CHK-0; no v1 path writes it, so a fixture row)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k2])
  psql(
    `UPDATE pricing_group_membership SET source = 'customer_claimed', valid_until = now() + interval '90 days'
       WHERE customer_profile_id = '${PROFILE.vojtech}'`,
  )
  await openScanned(page, K.k2, 'Vojtěch Beneš')
  await expect(page.getByText('Studenti: neověřeno')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ověřit: Studenti' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Status už neplatí' })).toBeVisible()
})

test('both courts of an order check in together, each with its attendance (G-K9, XC-25)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k4Kurt3, K.k4Kurt4])
  await openScanned(page, K.k4Kurt3, 'Lenka Marková')
  await expect(page.getByRole('checkbox', { name: 'Odbavit i Kurt 4' })).toBeChecked()
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k4Kurt3)).toBe('checked_in')
  expect(statusOf(K.k4Kurt4)).toBe('checked_in')
  expect(liveAttendance(K.k4Kurt3)).toEqual(['desk_scan'])
  expect(liveAttendance(K.k4Kurt4)).toEqual(['desk_scan'])
  await expect(page.getByText('Kurt 4 · už odbaveno')).toBeVisible()
})

test('an unticked court stays open and is checked in on its own afterwards (G-K9)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k4Kurt3, K.k4Kurt4])
  await openScanned(page, K.k4Kurt3, 'Lenka Marková')
  await page.getByRole('checkbox', { name: 'Odbavit i Kurt 4' }).uncheck()
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k4Kurt3)).toBe('checked_in')
  expect(statusOf(K.k4Kurt4)).toBe('confirmed_paid')
  await wedge(page, qrOf(K.k4Kurt4))
  await expect(page.getByText('Kurt 3 · už odbaveno')).toBeVisible()
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k4Kurt4)).toBe('checked_in')
})

test('a court that changed in the meantime stops both: nothing is written and the result refreshes (§2.3)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k4Kurt3, K.k4Kurt4])
  await openScanned(page, K.k4Kurt3, 'Lenka Marková')
  await expect(page.getByRole('checkbox', { name: 'Odbavit i Kurt 4' })).toBeChecked()
  psql(`UPDATE booking SET version = version + 1, updated_at = now() WHERE id = '${K.k4Kurt4}'`)
  await odbavit(page).click()
  await expect(page.getByText('Rezervace se mezitím změnila. Zobrazujeme aktuální stav.')).toBeVisible()
  expect(statusOf(K.k4Kurt3)).toBe('confirmed_paid')
  expect(statusOf(K.k4Kurt4)).toBe('confirmed_paid')
  expect(liveAttendance(K.k4Kurt3)).toEqual([])
  expect(liveAttendance(K.k4Kurt4)).toEqual([])
  await expect(odbavit(page)).toBeEnabled()
})

test('undo restores the status and soft-deletes the attendance; a re-check-in writes a new row (§2.6, G-K7)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  const rowsBefore = allAttendance(K.k3)
  await openScanned(page, K.k3, 'Filip Novotný')
  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d+:\d+ · Test\sR\.$/)).toBeVisible()
  expect(liveAttendance(K.k3)).toEqual(['desk_scan'])

  await page.getByRole('button', { name: 'Vrátit check-in' }).click()
  const dialog = page.getByRole('dialog', { name: 'Vrátit check-in?' })
  await expect(dialog.getByText(/Filip Novotný · .* bude znovu čekat na check-in\./)).toBeVisible()
  await dialog.getByRole('button', { name: 'Vrátit check-in' }).click()
  await expect(page.getByText('Check-in vrácen')).toBeVisible()
  expect(statusOf(K.k3)).toBe('confirmed_unpaid')
  expect(liveAttendance(K.k3)).toEqual([])
  expect(allAttendance(K.k3)).toBe(rowsBefore + 1)

  await odbavit(page).click()
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()
  expect(statusOf(K.k3)).toBe('checked_in')
  expect(liveAttendance(K.k3)).toHaveLength(1)
  expect(allAttendance(K.k3)).toBe(rowsBefore + 2)
})

test('the day after, undo is no longer offered and says why (§2.6)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await moveTo(client, K.k3, -26 * 60)
  const { version } = await viewOf(client, K.k3)
  await client.json('POST', `/reception/bookings/${K.k3}/check-in`, 200, {
    expectedVersion: version,
    via: 'manual',
    siblings: [],
  })
  await openCheckIn(page)
  await wedge(page, qrOf(K.k3))
  await expect(page.getByText(/^Už odbaveno /)).toBeVisible()
  await expect(page.getByText('Vrátit check-in lze jen v den rezervace.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Vrátit check-in' })).toHaveCount(0)
})

test('what stands in place of "Odbavit": too early, completed, no-show, cancelled (G-K8)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1], { fromMinutes: 120 })
  await openCheckIn(page)
  await wedge(page, qrOf(K.k1))
  await expect(page.getByText(/^Check-in začne (v|\d)/)).toBeVisible()
  await expect(odbavit(page)).toBeDisabled()

  for (const [status, text] of [
    ['completed', 'Rezervace proběhla'],
    ['no_show', 'Zapsáno nedostavení'],
    ['cancelled', 'Rezervace je zrušená'],
  ] as const) {
    await arrange(client, [K.k3])
    psql(`UPDATE booking SET status = '${status}', updated_at = now() WHERE id = '${K.k3}'`)
    await page.waitForTimeout(3100)
    await wedge(page, qrOf(K.k3))
    await expect(page.getByText(text)).toBeVisible()
    await expect(odbavit(page)).toHaveCount(0)
  }
})
