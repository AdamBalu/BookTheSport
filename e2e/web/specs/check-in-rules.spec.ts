import { expect, type Page } from '@playwright/test'

import { type CentreClient, centreClient, expectApiError } from '../support/catalogue.ts'
import { reseedCheckIn, setRules, signInDesk, test, THROWAWAY, THROWAWAY_ONLY } from '../support/check-in.ts'
import { psql } from '../support/db.ts'
import { centreUrl } from '../support/stack.ts'

// The check-in card of the rules screen (CHK-0, G-K20, plan P3 and T9): each control saves as it changes, with the same
// check as every other rule; "Vypnuto" takes self check-in with it and the tablets stay paired.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

const ADMIN = 'test-centre-admin'
type Rules = { checkIn: { mode: string; selfCheckIn: boolean; kiosks: { id: string }[] } }

// "Vypnuto" is open only while no benefit card provider is on and no booking waits for its cards (benefit-cards §2.6,
// G-B13). The seed has both; these rows are its own in a throwaway database, and the seed brings them back afterwards.
const setProviders = (enabled: boolean) => {
  psql(`UPDATE benefit_provider SET enabled = ${String(enabled)}, updated_at = now()
    WHERE centre_id = (SELECT id FROM centre WHERE slug = 'jih')`)
  if (enabled) return
  psql(`UPDATE booking SET status = 'cancelled', updated_at = now()
    WHERE status IN ('confirmed_paid', 'confirmed_unpaid')
      AND id IN (SELECT booking_id FROM benefit_card_use WHERE cards_used IS NULL)`)
}

test.beforeEach(() => {
  setProviders(false)
})

test.afterEach(() => {
  setRules('jih', 'when_needed', true)
})

test.afterAll(() => {
  reseedCheckIn()
})

const rulesOf = (client: CentreClient) => client.json<Rules>('GET', '/booking/rules', 200)
const mode = (page: Page, name: RegExp) => page.getByRole('radio', { name })
const toggle = (page: Page) => page.getByRole('switch', { name: 'Samoobslužný check-in' })
const expectSaved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Uloženo' }).first()).toBeAttached()

const openRules = async (page: Page) => {
  await page.goto(centreUrl('jih', '/admin/booking-rules'))
  await signInDesk(page, ADMIN)
  await expect(page.getByRole('heading', { name: 'Check-in', exact: true })).toBeVisible()
}

test('the three modes as drawn, with no MultiSport or turnstile promise (D4, G-K20)', async ({ page }) => {
  await openRules(page)
  await expect(mode(page, /^Jen když je co řešit/)).toBeChecked()
  await expect(page.getByText('Nezaplaceno nebo dluh, neověřený nebo propadlý student')).toBeVisible()
  await expect(page.getByText('Nic se nepotvrzuje, nedostavení se značí ručně')).toBeVisible()
  await expect(page.getByText('Docházka každé rezervace')).toBeVisible()
  await expect(page.getByText(/MultiSport|turniket/i)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Uložit/ })).toHaveCount(0)
  await expect(toggle(page)).toBeChecked()
  await expect(page.getByText('Spárované tablety')).toBeVisible()
})

test('a mode saves as it changes and survives a reload (P3)', async ({ page, request }) => {
  const client = await centreClient(request, ADMIN)
  await openRules(page)
  await mode(page, /^Všichni/).check()
  await expectSaved(page)
  await expect.poll(async () => (await rulesOf(client)).checkIn.mode).toBe('everyone')
  await page.reload()
  await expect(mode(page, /^Všichni/)).toBeChecked()
  expect((await rulesOf(client)).checkIn.selfCheckIn).toBe(true)
})

test('"Vypnuto" saves self check-in off with it, disables the toggle and keeps the tablets paired (G-K20)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  const kiosks = (await rulesOf(client)).checkIn.kiosks.length
  await openRules(page)
  await mode(page, /^Vypnuto/).check()
  await expectSaved(page)
  await expect(toggle(page)).toBeDisabled()
  await expect(toggle(page)).not.toBeChecked()
  await expect(
    page.getByText('Samoobslužný check-in potřebuje zapnutý check-in. Tablety zůstanou spárované.'),
  ).toBeVisible()
  await expect.poll(async () => (await rulesOf(client)).checkIn).toMatchObject({ mode: 'off', selfCheckIn: false })
  expect((await rulesOf(client)).checkIn.kiosks).toHaveLength(kiosks)

  await page.reload()
  await expect(mode(page, /^Vypnuto/)).toBeChecked()
  await expect(toggle(page)).toBeDisabled()

  // Back on: the toggle stays off until an admin turns it on, and that saves on its own.
  await mode(page, /^Jen když je co řešit/).check()
  await expect.poll(async () => (await rulesOf(client)).checkIn.mode).toBe('when_needed')
  await expect(toggle(page)).toBeEnabled()
  await expect(toggle(page)).not.toBeChecked()
  await toggle(page).check()
  await expect.poll(async () => (await rulesOf(client)).checkIn.selfCheckIn).toBe(true)
})

test('a failed save says so with the X and keeps the row retryable (autosave rule)', async ({ page, request }) => {
  const client = await centreClient(request, ADMIN)
  await openRules(page)
  await page.route('**/api/booking/rules', (route) =>
    route.request().method() === 'PUT' ? route.abort() : route.fallback(),
  )
  await mode(page, /^Všichni/).check()
  await expect(page.getByRole('button', { name: 'Zkusit uložit znovu' })).toBeVisible()
  expect((await rulesOf(client)).checkIn.mode).toBe('when_needed')
  await page.unroute('**/api/booking/rules')
  await page.getByRole('button', { name: 'Zkusit uložit znovu' }).click()
  await expect.poll(async () => (await rulesOf(client)).checkIn.mode).toBe('everyone')
})

test('off with self check-in on is refused, and reception cannot change the rules (§4.2)', async ({ request }) => {
  const admin = await centreClient(request, ADMIN)
  const reception = await centreClient(request, 'test-reception')
  const current = await admin.json<Record<string, unknown>>('GET', '/booking/rules', 200)
  const put = (client: CentreClient, checkIn: unknown) => client.send('PUT', '/booking/rules', { ...current, checkIn })
  await expectApiError(await put(reception, { mode: 'everyone', selfCheckIn: true }), 403, 'FORBIDDEN')
  const refused = await admin.send('PUT', '/booking/rules', {
    checkIn: { mode: 'off', selfCheckIn: true },
  })
  expect(refused.status()).toBe(400)
  expect((await rulesOf(admin)).checkIn.mode).toBe('when_needed')
})

test('the nav follows the mode without a reload; quick changes end on the last one (§10, autosave)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  await openRules(page)
  const nav = page.getByRole('link', { name: 'Check-in', exact: true })
  await expect(nav.first()).toBeVisible()
  await mode(page, /^Vypnuto/).check()
  await expectSaved(page)
  await expect(nav).toHaveCount(0)
  await mode(page, /^Všichni/).check()
  await mode(page, /^Jen když je co řešit/).check()
  await expect.poll(async () => (await rulesOf(client)).checkIn.mode).toBe('when_needed')
  await expect(nav.first()).toBeVisible()
  await page.reload()
  await expect(mode(page, /^Jen když je co řešit/)).toBeChecked()
})

test('with a benefit card provider on, "Vypnuto" is closed and says why (G-B13)', async ({ page, request }) => {
  setProviders(true)
  const client = await centreClient(request, ADMIN)
  await openRules(page)
  await expect(mode(page, /^Vypnuto/)).toBeDisabled()
  await expect(page.getByText('Benefitní karty potřebují check-in')).toBeVisible()
  const current = await client.json<Record<string, unknown>>('GET', '/booking/rules', 200)
  expect(current.checkIn).toMatchObject({ mode: 'when_needed' })
})
