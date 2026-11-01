import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreClient, expectThemeColour } from '../support/catalogue.ts'
import { qeLastName, qeWalkIn, sweepWalkIns } from '../support/customers.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { deskBook, H, quietWeekday, squash } from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// Credit settings and the credit figures on staff lists (credit design §11, G-KC6, G-KC7, G-KC8), on the seeded figures.
// Whatever a test changes it puts back through the api, so the seed's settings hold afterwards.

const ADMIN = 'test-centre-admin'
const SETTINGS = '/admin/products/credit'
const BOHUMIL = 'c2000000-0000-4000-8000-000000001004'
const ROMAN = 'c2000000-0000-4000-8000-000000001001'
const SEEDED = {
  presetsMinor: [50000, 100000, 200000, 500000],
  customAllowed: true,
  customMinMinor: 10000,
  customMaxMinor: 2000000,
  expiryMonths: 12,
  payoutAllowed: false,
}

const adminClient = (request: Parameters<typeof centreClient>[0]) => centreClient(request, ADMIN)

const openSettings = async (page: Page) => {
  await page.goto(centreUrl('jih', SETTINGS))
  await signInStaff(page, ADMIN)
  await page.waitForURL(centreUrl('jih', SETTINGS))
  await expect(page.getByRole('heading', { name: 'Produkty', level: 1 })).toBeVisible()
}

// The status of a field that saves on its own: its check, in the success colour, reached through the row it sits in.
const expectSaved = async (row: Locator) => {
  const status = row.locator('[data-state="saved"]')
  await expect(status).toHaveCount(1)
  await expect(() => expectThemeColour(status, 'color', 'palette-success-main')).toPass({ timeout: 1500 })
}

const rowOfInput = (input: Locator) => input.locator('xpath=ancestor::div[.//*[@data-state]][1]')
const rowOfSwitch = (page: Page, name: string) =>
  page.getByRole('switch', { name, exact: true }).locator('xpath=ancestor::div[.//*[@data-state]][1]')

const typeInto = async (input: Locator, text: string) => {
  await input.click()
  await input.fill(text)
  await input.press('Tab')
}

test.describe('Produkty · Kredit', () => {
  test.describe.configure({ mode: 'serial' })

  test.afterEach(async ({ request }) => {
    const client = await adminClient(request)
    const response = await client.send('PATCH', '/credit-settings', SEEDED)
    expect(response.status()).toBe(200)
  })

  test('shows the seeded rules, and "Produkty" is one entry of the staff navigation', async ({ page }) => {
    await openSettings(page)
    const amounts = page.getByRole('textbox', { name: 'Částka', exact: true })
    await expect(amounts).toHaveCount(4)
    await expect(amounts.nth(1)).toHaveValue(/^1\s000$/)
    await expect(page.getByRole('textbox', { name: 'Nejnižší částka' })).toHaveValue('100')
    await expect(page.getByRole('textbox', { name: 'Nejvyšší částka' })).toHaveValue(/^20\s000$/)
    await expect(page.getByRole('textbox', { name: 'Platnost kreditu' })).toHaveValue('12')
    await expect(page.getByText('Platí online i na recepci.')).toBeVisible()
    await expect(page.getByRole('button', { name: /uložit/i })).toHaveCount(0)
    const nav = page.getByRole('link', { name: 'Produkty', exact: true })
    await expect(nav).toHaveCount(1)
    await expect(nav).toHaveAttribute('aria-current', 'page')
    const tab = page.getByRole('link', { name: 'Kredit', exact: true })
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await nav.click()
    await expect(page.getByRole('link', { name: 'Permanentky', exact: true })).toHaveAttribute('aria-current', 'page')
    await tab.click()
    await expect(page.getByRole('heading', { name: 'Dobití kreditu' })).toBeVisible()
  })

  test('each field saves itself with the check, and the api holds it', async ({ page, request }) => {
    await openSettings(page)
    const client = await adminClient(request)
    const held = () => client.json<typeof SEEDED>('GET', '/credit-settings', 200)

    const amount = page.getByRole('textbox', { name: 'Částka', exact: true }).first()
    await typeInto(amount, '600')
    await expectSaved(rowOfInput(amount))
    expect((await held()).presetsMinor).toEqual([60000, 100000, 200000, 500000])

    await page.getByRole('button', { name: 'Přidat částku' }).click()
    const added = page.getByRole('textbox', { name: 'Částka', exact: true }).last()
    await expect(added).toBeFocused()
    await added.fill('750')
    await added.press('Tab')
    await expectSaved(rowOfInput(added))
    expect((await held()).presetsMinor).toEqual([60000, 100000, 200000, 500000, 75000])

    await page.getByRole('button', { name: /^Odebrat 2\s000\sKč$/ }).click()
    await expect(page.getByRole('textbox', { name: 'Částka', exact: true })).toHaveCount(4)
    await expect.poll(async () => (await held()).presetsMinor).toEqual([60000, 100000, 500000, 75000])

    const lowest = page.getByRole('textbox', { name: 'Nejnižší částka' })
    await typeInto(lowest, '200')
    await expectSaved(rowOfInput(lowest))
    const highest = page.getByRole('textbox', { name: 'Nejvyšší částka' })
    await typeInto(highest, '15000')
    await expectSaved(rowOfInput(highest))
    const months = page.getByRole('textbox', { name: 'Platnost kreditu' })
    await typeInto(months, '24')
    await expectSaved(rowOfInput(months))
    expect(await held()).toEqual(
      expect.objectContaining({ customMinMinor: 20000, customMaxMinor: 1500000, expiryMonths: 24 }),
    )

    await page.getByRole('switch', { name: 'Nevyčerpaný kredit lze vyplatit' }).click()
    await expectSaved(rowOfSwitch(page, 'Nevyčerpaný kredit lze vyplatit'))
    expect((await held()).payoutAllowed).toBe(true)

    await page.getByRole('switch', { name: 'Nepropadá' }).click()
    await expectSaved(rowOfSwitch(page, 'Nepropadá'))
    await expect(months).toHaveCount(0)
    expect((await held()).expiryMonths).toBeNull()
  })

  test('a value that cannot stand keeps what was typed, with the X and the reason', async ({ page, request }) => {
    await openSettings(page)
    const highest = page.getByRole('textbox', { name: 'Nejvyšší částka' })
    await typeInto(highest, '50')
    await expect(highest).toHaveAttribute('aria-invalid', 'true')
    await expect(rowOfInput(highest).locator('[data-state="error"]')).toHaveCount(1)
    await expect(
      page.getByRole('status').filter({ hasText: 'Nejvyšší částka nesmí být nižší než nejnižší.' }),
    ).toHaveCount(1)
    await expect(highest).toHaveValue('50')
    const months = page.getByRole('textbox', { name: 'Platnost kreditu' })
    await typeInto(months, '2')
    await expect(page.getByRole('status').filter({ hasText: 'Zadejte 3 až 120 měsíců.' })).toHaveCount(1)
    const client = await adminClient(request)
    expect(await client.json('GET', '/credit-settings', 200)).toEqual(
      expect.objectContaining({ customMaxMinor: SEEDED.customMaxMinor, expiryMonths: SEEDED.expiryMonths }),
    )
  })

  test('turning a custom amount off hides it for the customer and for reception, and on brings it back', async ({
    page,
    browser,
    request,
  }) => {
    await openSettings(page)
    await page.getByRole('switch', { name: 'Zákazník může zadat jinou částku' }).click()
    await expect(page.getByRole('textbox', { name: 'Nejnižší částka' })).toHaveCount(0)
    await expectSaved(rowOfSwitch(page, 'Zákazník může zadat jinou částku'))

    const reception = await centreClient(request, 'test-reception')
    const options = () => reception.json<{ topUp: { custom: unknown } }>('GET', `/customers/${ROMAN}/credit`, 200)
    expect((await options()).topUp.custom).toBeNull()

    const deskContext = await browser.newContext()
    const desk = await deskContext.newPage()
    await desk.goto(centreUrl('jih', `/customers/${ROMAN}`))
    await signInStaff(desk, 'test-reception')
    await desk.getByRole('button', { name: 'Dobít kredit' }).click()
    const dialog = desk.getByRole('dialog', { name: 'Dobít kredit' })
    await expect(dialog.getByRole('button', { name: /^500\sKč$/ })).toBeVisible()
    await expect(dialog.getByLabel('Jiná částka')).toHaveCount(0)
    await deskContext.close()

    const customerContext = await browser.newContext()
    const customer = await customerContext.newPage()
    await signInCustomerAt(customer, 'test-customer', centreUrl('jih', '/credit'))
    await expect(customer.getByRole('group', { name: 'Dobít' })).toBeVisible()
    await expect(customer.getByLabel('Jiná částka')).toHaveCount(0)

    await page.getByRole('switch', { name: 'Zákazník může zadat jinou částku' }).click()
    await expect(page.getByRole('textbox', { name: 'Nejnižší částka' })).toHaveValue('100')
    await expectSaved(rowOfSwitch(page, 'Zákazník může zadat jinou částku'))
    expect((await options()).topUp.custom).toEqual({ minMinor: 10000, maxMinor: 2000000 })

    await customer.reload()
    await expect(customer.getByLabel('Jiná částka')).toBeVisible()
    await customerContext.close()
  })

  for (const scheme of ['light', 'dark'] as const) {
    test(`375 px, ${scheme}: no sideways scroll, and every control can be tapped`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width: 375, height: 812 })
      await openSettings(page)
      await expectNoHorizontalScroll(page)
      await expectMinTarget(page.getByRole('button', { name: /^Odebrat 500\sKč$/ }))
      await expectMinTarget(page.getByRole('button', { name: 'Přidat částku' }))
      await expectMinTarget(page.getByRole('textbox', { name: 'Nejnižší částka' }).locator('..'))
      await expectMinTarget(page.getByRole('textbox', { name: 'Platnost kreditu' }).locator('..'))
      await expectThemeColour(page.getByText('Nabízené částky', { exact: true }), 'color', 'palette-text-primary')
    })
  }
})

test.describe('credit on staff lists', () => {
  test('the customer list has the "Kredit" column; a phone lists the balance', async ({ page }) => {
    await page.goto(centreUrl('jih', '/customers'))
    await signInStaff(page, 'test-reception')
    await page.waitForURL(centreUrl('jih', '/customers'))
    const table = page.getByRole('table', { name: 'Zákazníci' })
    await expect(table.getByRole('columnheader', { name: 'Kredit' })).toBeVisible()
    await page.getByRole('searchbox').or(page.getByRole('textbox').first()).first().fill('Šťastný')
    await expect(table.getByRole('row', { name: /Roman Šťastný/ })).toContainText(/500\sKč/)

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('link', { name: /Roman Šťastný/ })).toContainText(/500\sKč/)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  })

  test('the panel names the credit of the booking’s customer', async ({ page, request }) => {
    // Their own customer, balance and court: other specs on the stack spend and top up the seeded people's credit.
    const admin = await adminClient(request)
    const desk = await centreClient(request, 'test-reception')
    const walkIn = await qeWalkIn(admin, qeLastName('Panel'))
    await desk.json('POST', `/reception/customers/${walkIn.id}/credit/top-ups`, 201, {
      clientRequestId: randomUUID(),
      amountMinor: 124000,
      tender: 'cash',
    })
    const court = await deskBook(desk, {
      day: await quietWeekday(desk, 14),
      minute: H(10),
      courts: [squash(1)],
      customerProfileId: walkIn.id,
    })
    await page.goto(centreUrl('jih', `/calendar?booking=${court.id}`))
    await signInStaff(page, 'test-reception')
    const panel = page.getByRole('complementary', { name: 'Rezervace' })
    await expect(panel.getByRole('link').first()).toContainText(/kredit\s1\s240\sKč/)
  })

  test('"Platby dne" shows "Z kreditu" apart from the drawer, on the day of a seeded draw', async ({
    page,
    request,
  }) => {
    const reception = await centreClient(request, 'test-reception')
    const today = new Date()
    type Day = {
      byMethod: { method: string; count: number; sumMinor: number }[]
      drawer: { cashInMinor: number }
    }
    const dates = Array.from({ length: 21 }, (_, back) => {
      const date = new Date(today)
      date.setDate(date.getDate() - back)
      return date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' })
    })
    let found: { date: string; day: Day } | null = null
    for (const date of dates) {
      const day = await reception.json<Day>('GET', `/reception/payments/daily?date=${date}`, 200)
      if ((day.byMethod.find(({ method }) => method === 'credit')?.count ?? 0) > 0) {
        found = { date, day }
        break
      }
    }
    expect(found, 'a seeded draw on credit in the last three weeks').not.toBeNull()
    await page.goto(centreUrl('jih', `/reception/payments?date=${found?.date ?? ''}`))
    await signInStaff(page, 'test-reception')
    const row = page.getByText('Z kreditu', { exact: true })
    await expect(row).toBeVisible()
    await expect(page.getByText(/· není příjem$/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hotovost' })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Kredit', exact: true }).first()).toBeVisible()
  })

  test('"Vrácení" shows a payout with its document, once a centre pays out', async ({ page, request }) => {
    const admin = await adminClient(request)
    const desk = await centreClient(request, 'test-reception-refund')
    await admin.json('PATCH', '/credit-settings', 200, { payoutAllowed: true })
    const walkIn = await qeWalkIn(admin, qeLastName('Výplata'))
    try {
      await desk.json('POST', `/reception/customers/${walkIn.id}/credit/top-ups`, 201, {
        clientRequestId: randomUUID(),
        amountMinor: 50000,
        tender: 'cash',
      })
      await desk.json('POST', `/reception/customers/${walkIn.id}/credit/payouts`, 201, {
        clientRequestId: randomUUID(),
        expectedMinor: 50000,
        tender: 'cash',
      })
      await page.goto(centreUrl('jih', '/reception/refunds'))
      await signInStaff(page, 'test-reception-refund')
      const row = page.getByRole('row', { name: new RegExp(walkIn.lastName) })
      await expect(row).toContainText('Výplata kreditu')
      await expect(row).toContainText('Hotově')
      await expect(row).toContainText('Vráceno')
      await expect(row.getByRole('button').first()).toBeVisible()
    } finally {
      await admin.json('PATCH', '/credit-settings', 200, { payoutAllowed: false })
      await sweepWalkIns(admin, [walkIn.id])
    }
  })

  test('money with no e-mail behind it has no expiry date', async ({ request }) => {
    const reception = await centreClient(request, 'test-reception')
    const bohumil = await reception.json<{ balanceMinor: number; expiresOn: string | null }>(
      'GET',
      `/customers/${BOHUMIL}/credit`,
      200,
    )
    expect(bohumil).toEqual(expect.objectContaining({ balanceMinor: 20000, expiresOn: null }))
  })

  test('"Platba kreditem" on the activity saves both ways', async ({ page }) => {
    await page.goto(centreUrl('jih', '/admin/resources'))
    await signInStaff(page, ADMIN)
    const toggle = page.getByRole('switch', { name: 'Platba kreditem' })
    await expect(page.getByText('Zákazník může zaplatit kreditem.')).toBeVisible()
    await toggle.click()
    await expect(page.getByText('Zákazník kreditem platit nemůže.')).toBeVisible()
    await expect(rowOfSwitch(page, 'Platba kreditem').locator('[data-state="saved"]')).toHaveCount(1)
    await page.reload()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(page.getByText('Zákazník může zaplatit kreditem.')).toBeVisible()
    await expect(rowOfSwitch(page, 'Platba kreditem').locator('[data-state="saved"]')).toHaveCount(1)
  })
})
