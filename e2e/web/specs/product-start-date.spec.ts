import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreClient } from '../support/catalogue.ts'
import { ADMIN, openCardSignedIn, PEOPLE, qeWalkIn } from '../support/customers.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// A chosen start for a pass or a membership, on the real stack through real logins (G-V1, G-V4, G-V5, G-V6, G-V9): the
// admin's setting, "Platí od" at checkout and at the desk, and what a pass reads before its day.

const MIX_8 = 'ab100000-0000-4000-8000-000000000001'
const SQUASH_10 = 'ab100000-0000-4000-8000-000000000002'
const LABEL = 'Zákazník si může zvolit začátek platnosti'
const SHOTS = process.env.START_DATE_SHOTS

const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: width < 800 ? 812 : 900 })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${SHOTS}/${name}-${String(width)}-${scheme}.png` })
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over, `${name} ${String(width)} ${scheme} overflow`).toBeLessThanOrEqual(0)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 900 })
}

// A day of next month's calendar, the 15th, from the picker's own arrows.
const pickNextMonth = async (page: Page) => {
  await page.getByRole('button', { name: /^Platí od/ }).click()
  const popup = page.locator('.MuiPopover-paper, .MuiDrawer-paper').last()
  await popup.getByRole('button', { name: 'Další měsíc' }).click()
  await popup.locator('.MuiDayCalendar-monthContainer button').getByText('15', { exact: true }).click()
}

test.describe.configure({ mode: 'serial', timeout: 180_000 })

test.describe('A chosen start', () => {
  test.afterAll(async ({ request }) => {
    const admin = await centreClient(request, ADMIN)
    await admin.json('PATCH', `/products/${MIX_8}`, 200, { startChoice: false, startChoiceDays: 90 })
    await admin.json('PATCH', `/products/${SQUASH_10}`, 200, { validityMonths: 6 })
  })

  test('the admin turns it on, and a fixed end date cannot have it', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    await admin.json('PATCH', `/products/${MIX_8}`, 200, { startChoice: false, startChoiceDays: 90 })
    await admin.json('PATCH', `/products/${SQUASH_10}`, 200, { validUntilDate: '2027-12-31' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(centreUrl('jih', '/admin/products/passes'))
    await signInStaff(page, ADMIN)
    await page.getByText('Mix 8', { exact: true }).first().click()
    const toggle = page.getByRole('switch', { name: LABEL })
    await expect(toggle).not.toBeChecked()
    await expect(page.getByRole('textbox', { name: 'Jak daleko dopředu' })).toHaveCount(0)
    await toggle.click()
    await expect(page.getByRole('textbox', { name: 'Jak daleko dopředu' })).toHaveValue('90')
    await shoot(page, 'admin-on')
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByText('Mix 8', { exact: true }).first().click()
    await page.getByRole('switch', { name: LABEL }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOTS ?? 'test-results'}/admin-editor-375.png` })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: `${SHOTS ?? 'test-results'}/admin-editor-375-dark.png` })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1280, height: 900 })

    await page.getByText('Squash 10×', { exact: true }).first().click()
    const fixed = page.getByRole('switch', { name: LABEL })
    await expect(fixed).toBeDisabled()
    await expect(fixed).not.toBeChecked()
    await shoot(page, 'admin-fixed')
  })

  test('the customer picks the day, and the dates follow from the server', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', `/credit/passes/buy/${MIX_8}`))
    await expect(page.getByRole('button', { name: /^Platí od/ })).toBeVisible()
    const first = await page.getByText(/^Platí od .* do .*/).innerText()
    await shoot(page, 'checkout-today')
    await pickNextMonth(page)
    await expect(page.getByText(/^Platí od 15\. /)).toBeVisible()
    expect(await page.getByText(/^Platí od .* do .*/).innerText()).not.toBe(first)
    await shoot(page, 'checkout-picked')
  })

  test('the desk sells it from a later day; before then the card says so and offers no draw', async ({
    page,
    request,
  }) => {
    const walkIn = await qeWalkIn(await centreClient(request, ADMIN), `Start${String(Date.now())}`)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openCardSignedIn(page, ADMIN, walkIn.id)
    await page.getByRole('button', { name: 'Prodat produkt' }).click()
    const dialog = page.getByRole('dialog', { name: 'Prodat produkt' })
    await dialog.getByRole('button', { name: /^Produkt/ }).click()
    await page
      .getByRole('option', { name: /^Mix 8/ })
      .first()
      .click()
    await expect(dialog.getByRole('button', { name: /^Platí od/ })).toBeVisible()
    await pickNextMonth(page)
    await expect(dialog.getByText(/^Platí od 15\. /)).toBeVisible()
    await shoot(page, 'desk-dialog')
    await dialog.getByRole('button', { name: /^Prodat/ }).click()
    await expect(dialog.getByText(/15. .* – /)).toBeVisible()
    await shoot(page, 'desk-saved')
    await dialog.getByRole('button', { name: 'Zavřít' }).last().click()
    const section = page.getByRole('region', { name: 'Permanentky a členství' })
    await expect(section.getByText(/^Platí od 15\. /)).toBeVisible()
    await expect(section.getByRole('button', { name: 'Odečíst vstup' })).toHaveCount(0)
    await shoot(page, 'desk-card')
  })

  test('the page of the customer reads "Platí od" for a pass bought ahead', async ({ page, request }) => {
    const desk = await centreClient(request, ADMIN)
    const start = new Date()
    start.setUTCDate(start.getUTCDate() + 30)
    await desk.json('POST', '/reception/product-sales', 201, {
      clientRequestId: crypto.randomUUID(),
      customerId: PEOPLE.jana,
      productId: MIX_8,
      tenders: [{ tender: 'cash', amountMinor: 180_000 }],
      validFrom: start.toISOString().slice(0, 10),
    })
    await page.setViewportSize({ width: 1280, height: 900 })
    await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/credit/passes'))
    await expect(page.getByText(/^Platí od /)).toBeVisible()
    await shoot(page, 'passes-upcoming')
  })
})
