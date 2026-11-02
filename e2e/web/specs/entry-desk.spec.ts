import { expect, type Page } from '@playwright/test'

import { openCheckIn, reseedCheckIn, test, THROWAWAY, THROWAWAY_ONLY, wedge } from '../support/check-in.ts'
import { psql } from '../support/db.ts'

// The entry desk at `stena`, a centre with no reservations (G-CM8 to G-CM13, design §9.6): real sign-in as test-reception,
// codes through the desk-scanner path, in both themes at both widths. What writes is put back within the walk, and the
// sale lands on a new customer, so the four walks read the same seed.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

const SLUG = 'stena'
const RECEPTION = 'test-reception'
// The seed's STENA_ENTRY_CODES.
const CODE = {
  customer: 'stena-test-customer-entry-code-000000000000',
  hana: 'stena-hana-nova-entry-code-0000000000000000',
  filip: 'stena-filip-konecny-entry-code-000000000000',
  ondrej: 'stena-ondrej-maly-entry-code-00000000000000',
  nobody: 'stena-no-such-customer-entry-code-000000000',
}
// The repeat guard's 3 s, and a little.
const REPEAT_MS = 3100
const TOUCH_TARGET = 44
const BESIDE_THE_SHEET = 20
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1320, height: 900 }

const janaProfile = () => psql(`SELECT id FROM customer_profile WHERE entry_token = '${CODE.customer}'`)

const usesOf = (profileId: string) =>
  Number(
    psql(`SELECT coalesce(sum(u.delta), 0) FROM product_pass_use u
      JOIN product_pass_allowance a ON a.id = u.allowance_id
      JOIN product_pass p ON p.id = a.pass_id
      WHERE p.holder_profile_id = '${profileId}' AND u.deleted_at IS NULL`),
  )

const liveEntriesOf = (profileId: string) =>
  Number(
    psql(`SELECT count(*) FROM checkin_attendance c
      JOIN product_pass_use u ON u.uid = c.pass_use_id
      JOIN product_pass_allowance a ON a.id = u.allowance_id
      JOIN product_pass p ON p.id = a.pass_id
      WHERE p.holder_profile_id = '${profileId}' AND c.deleted_at IS NULL`),
  )

const walk = async (page: Page, phone: boolean) => {
  const refused: string[] = []
  page.on('response', (response) => {
    if (response.status() !== 404 || !response.url().includes('/api/')) return
    void response
      .json()
      .then((body: { code?: string }) => {
        if (body.code === 'MODULE_OFF') refused.push(response.url())
      })
      .catch(() => undefined)
  })
  const panel = phone ? page.getByRole('dialog', { name: 'Vstupy' }) : page.locator('main')
  const dismiss = async () => {
    if (!phone) return
    // A tap beside the sheet, as a phone closes it; a dropdown's sheet still leaving takes the first one.
    await expect(async () => {
      await page.mouse.click(PHONE.width / 2, BESIDE_THE_SHEET)
      await expect(panel).toBeHidden({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
  }
  const scan = (code: string) => wedge(page, code)
  // The sheet hides what lies under it from the accessibility tree; the count still has to move.
  const today = page.getByRole('heading', { name: /^Dnes · \d+$/, includeHidden: true })

  await openCheckIn(page, RECEPTION, SLUG)
  await expect(page.getByRole('heading', { name: 'Vstupy', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Zákazníci' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Kalendář' })).toHaveCount(0)
  await expect(page.getByPlaceholder('Bez kódu: jméno nebo telefon…')).toBeVisible()
  await expect(today).toHaveText('Dnes · 2')
  await expect(page.getByText('Ondřej Malý')).toBeVisible()
  await expect(page.getByText('Karolína Veselá')).toBeVisible()
  if (!phone) await expect(page.getByText('Naskenujte kód nebo vyberte zákazníka')).toBeVisible()

  // One thing to take: taken at once, 7 → 6, with the student note.
  const jana = janaProfile()
  const uses = usesOf(jana)
  await scan(CODE.customer)
  await expect(panel.getByText('Odečten 1 vstup: 10 vstupů · Bouldering')).toBeVisible()
  await expect(panel.getByText('Zbývá 6 z 10')).toBeVisible()
  await expect(panel.getByText(/^Studenti: platné do /)).toBeVisible()
  await expect(panel.getByText('Kód načten').first()).toBeVisible()
  expect(usesOf(jana)).toBe(uses - 1)
  expect(liveEntriesOf(jana)).toBe(1)
  expect(page.url()).not.toContain(CODE.customer)
  await expect(today).toHaveText('Dnes · 3')

  // The code again: "already today", nothing written.
  await page.waitForTimeout(REPEAT_MS)
  await dismiss()
  await scan(CODE.customer)
  await expect(panel.getByText(/^Dnes už má zapsaný vstup ve \d{1,2}:\d\d\.$/)).toBeVisible()
  expect(usesOf(jana)).toBe(uses - 1)

  // Only the press takes a second one, and its undo gives it back.
  await panel.getByRole('button', { name: 'Odečíst další vstup' }).click()
  await expect(panel.getByText('Zbývá 5 z 10')).toBeVisible()
  expect(usesOf(jana)).toBe(uses - 2)
  await panel.getByRole('button', { name: 'Vrátit vstup', exact: true }).click()
  await expect(panel.getByText('Vstup vrácen.')).toBeVisible()
  await expect(panel.getByText('Zbývá 6 z 10')).toBeVisible()
  expect(usesOf(jana)).toBe(uses - 1)

  // Undo from today's list: back to 7, one toast, the row gone.
  await dismiss()
  const row = await page.getByRole('button', { name: 'Vrátit vstup: Karolína Veselá' }).boundingBox()
  expect(row?.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
  await page.getByRole('button', { name: 'Vrátit vstup: Jana Nováková' }).click()
  await expect(page.getByText('Vstup vrácen.').first()).toBeVisible()
  await expect(today).toHaveText('Dnes · 2')
  await expect(page.getByRole('button', { name: 'Vrátit vstup: Jana Nováková' })).toHaveCount(0)
  expect(usesOf(jana)).toBe(uses)
  expect(liveEntriesOf(jana)).toBe(0)

  // Several things, by scan: the dropdown, membership first, nothing written before the press.
  await page.waitForTimeout(REPEAT_MS)
  await scan(CODE.hana)
  const from = panel.getByRole('button', { name: /^Odečíst z/ })
  await expect(from).toContainText('Měsíční členství · do ')
  await expect(panel.getByRole('button', { name: 'Zapsat vstup' })).toBeVisible()
  await from.click()
  await expect(page.getByRole('option', { name: /10 vstupů · Bouldering/ })).toContainText(/zbývá \d+ z 10 · do /)
  await page.getByRole('option', { name: /10 vstupů · Bouldering/ }).click()
  if (phone) await page.getByRole('button', { name: /^Potvrdit/ }).click()
  await expect(from).toContainText(/10 vstupů · Bouldering · zbývá \d+/)
  await expect(panel.getByRole('button', { name: 'Odečíst vstup' })).toBeVisible()
  await expect(today).toHaveText('Dnes · 2')
  await dismiss()

  // Nothing to take, with the pass that ended; no write and no sale here.
  await scan(CODE.filip)
  await expect(panel.getByText('Nemá platnou permanentku ani členství.')).toBeVisible()
  await expect(panel.getByText(/^Permanentka .+ skončila /)).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Prodat vstup' })).toBeVisible()
  await dismiss()

  // Someone who came in today already, from the seed.
  await scan(CODE.ondrej)
  await expect(panel.getByText(/^Dnes už má zapsaný vstup ve /)).toBeVisible()
  await dismiss()

  // A code that is nobody's here.
  await scan(CODE.nobody)
  await expect(panel.getByText('Kód nepatří k zákazníkovi tohoto centra')).toBeVisible()
  await dismiss()

  // By name: asks, with "Bez kódu".
  await page.getByPlaceholder('Bez kódu: jméno nebo telefon…').fill('Hana Nov')
  await page.getByRole('option', { name: /Hana Nová/ }).click()
  await expect(panel.getByText('Bez kódu', { exact: true })).toBeVisible()
  await expect(today).toHaveText('Dnes · 2')

  // A membership draws nothing: recorded, then given back.
  await panel.getByRole('button', { name: 'Zapsat vstup' }).click()
  await expect(panel.getByText(/^Měsíční členství platí do /)).toBeVisible()
  await expect(today).toHaveText('Dnes · 3')
  await panel.getByRole('button', { name: 'Vrátit vstup', exact: true }).click()
  await expect(panel.getByText('Vstup vrácen.')).toBeVisible()
  await expect(today).toHaveText('Dnes · 2')
  await dismiss()

  // A new person walks in: created from the search, nothing to take, sold a 1× entry, and it is taken.
  const lastName = `Vstupová${String(Date.now()).replace(/\d/g, (digit) => 'abcdefghij'.charAt(Number(digit)))}`
  await page.getByPlaceholder('Bez kódu: jméno nebo telefon…').fill(`Eva ${lastName}`)
  await page.getByRole('option', { name: /Nový zákazník/ }).click()
  const created = page.getByRole('dialog', { name: 'Nový zákazník' })
  await created.getByLabel('Telefon').fill(`+4207${String(Date.now()).slice(-8)}`)
  await created.getByRole('button', { name: 'Vytvořit zákazníka' }).click()
  await panel.getByRole('button', { name: 'Prodat vstup' }).click()
  const sale = page.getByRole('dialog', { name: 'Prodat produkt' })
  await sale.getByRole('button', { name: /^Produkt/ }).click()
  await page.getByRole('option', { name: /1 vstup/ }).click()
  if (phone) await page.getByRole('button', { name: /^Potvrdit/ }).click()
  const sell = sale.getByRole('button', { name: /^Prodat [0-9]/ })
  await expect(sell).toBeEnabled()
  await sell.click()
  await sale.getByRole('button', { name: 'Zavřít' }).last().click()
  await expect(sale).toBeHidden()
  await expect(panel.getByText('Odečten 1 vstup: 1 vstup · Bouldering')).toBeVisible()
  await expect(panel.getByText('Zbývá 0 z 1')).toBeVisible()
  await expect(today).toHaveText('Dnes · 3')

  // Put back for the next walk: the row goes, and today's count with it.
  await dismiss()
  await page.getByRole('button', { name: `Vrátit vstup: Eva ${lastName}` }).click()
  await expect(today).toHaveText('Dnes · 2')

  expect(refused).toEqual([])

  // The way out of the desk, which T11 saw hang once right after a reload.
  await page.getByRole('link', { name: 'Zákazníci' }).click()
  await expect(page).toHaveURL(/customers/)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(() => {
  reseedCheckIn()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the desk at desktop width, ${colorScheme}`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize(DESKTOP)
    await page.emulateMedia({ colorScheme })
    await walk(page, false)
  })

  test(`the desk at phone width, the panel in its sheet, ${colorScheme}`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize(PHONE)
    await page.emulateMedia({ colorScheme })
    await walk(page, true)
  })
}
