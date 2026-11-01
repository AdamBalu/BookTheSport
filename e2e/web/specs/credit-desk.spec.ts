import { expect, type Page, test } from '@playwright/test'

import { centreClient, expectThemeColour } from '../support/catalogue.ts'
import { ADMIN, openCardSignedIn, RECEPTION, reseed } from '../support/customers.ts'
import { expectMinTarget } from '../support/page.ts'
import { bookingPanel, openCalendar, REFUND_RECEPTION } from '../support/reception.ts'

// Credit at the desk (credit design §11, G-KC5, G-KC6; plan CW2), each flow as the real desk user on seeded jih against
// the real api and database: top-up, part credit with change, payout, restore. The figures are C8's seed.

const FILIP = 'c2000000-0000-4000-8000-000000000502'
const ROMAN = 'c2000000-0000-4000-8000-000000001001'
const MARCELA = 'c2000000-0000-4000-8000-000000001002'
const ZDENEK = 'c2000000-0000-4000-8000-000000001003'
const IVANA = 'c2000000-0000-4000-8000-000000001005'
// test-customer's Padel, 400 Kč: 300 from credit and 100 by card.
const MIXED_BOOKING = 'cc500000-0000-4000-8000-000000000004'
const PADEL = 'ca7a0000-0000-4000-8000-000000010003'

type Credit = { balanceMinor: number; availableMinor: number; restorableMinor: number; payoutAllowed: boolean }

const creditOf = async (page: Page, customerId: string) => {
  const admin = await centreClient(page.request, ADMIN)
  return admin.json<Credit>('GET', `/customers/${customerId}/credit`, 200)
}

const setPayout = async (page: Page, payoutAllowed: boolean) => {
  const admin = await centreClient(page.request, ADMIN)
  await admin.json('PATCH', '/credit-settings', 200, { payoutAllowed })
}

// Ivana's cash payment, for the fraction a later test refunds to credit.
let ivanaCashPaymentId = ''

const row = (page: Page) => page.getByRole('button', { name: /^Kredit/ })
const drawer = (page: Page) => page.getByRole('dialog', { name: /^Kredit: / })

test.beforeAll(reseed)
test.afterAll(reseed)

test.describe.configure({ mode: 'serial' })

test('"Dobít kredit" from the card: cash, the new figure and the receipt', async ({ page }) => {
  await openCardSignedIn(page, RECEPTION, FILIP)
  await expect(row(page)).toContainText(/1\s000\sKč/)
  await page.getByRole('button', { name: 'Dobít kredit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Dobít kredit' })
  await expect(dialog.getByText('Současný zůstatek')).toBeVisible()
  await expect(dialog.getByText(/Od 100\sKč do 20\s000\sKč/)).toBeVisible()

  const custom = dialog.getByRole('textbox', { name: 'Jiná částka' })
  await custom.fill('50')
  await custom.blur()
  await expect(custom).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByRole('button', { name: 'Dobít', exact: true })).toBeDisabled()

  await dialog.getByRole('button', { name: /^500\sKč$/ }).click()
  await expect(dialog.getByText(/^1\s500\sKč$/)).toBeVisible()
  await expectMinTarget(dialog.getByRole('button', { name: /^500\sKč$/ }))
  await dialog.getByRole('button', { name: /^Dobít 500\sKč$/ }).click()

  await expect(dialog.getByText('Dobito hotově')).toBeVisible()
  // The PDF renders in `payments-work`, which no stack runs: until then the one line that its link replaces.
  await expect(dialog.getByText('Doklad se připravuje.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Zavřít' }).last().click()

  await expect(row(page)).toContainText(/1\s500\sKč/)
  await expect(row(page)).toContainText(/500\sKč hotově/)
  expect((await creditOf(page, FILIP)).balanceMinor).toBe(150000)
})

test('"Přijmout platbu": part credit, part cash with change; the fee is paid and the credit gone', async ({ page }) => {
  await openCardSignedIn(page, RECEPTION, IVANA)
  await page.getByRole('button', { name: 'Přijmout platbu' }).click()
  const dialog = page.getByRole('dialog', { name: 'Přijmout platbu' })
  await expect(dialog.getByText(/^400\sKč$/)).toBeVisible()
  const credit = dialog.getByRole('checkbox', { name: /^Kredit/ })
  await expect(credit.locator('xpath=ancestor::label')).toContainText(/100\sKč/)

  await credit.check({ force: true })

  const draw = dialog.getByRole('textbox', { name: 'Z kreditu' })
  await expect(draw).toHaveValue('100')
  await expect(dialog.getByText(/K dispozici 100\sKč/)).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Hotově', exact: true })).toHaveValue('300')
  await dialog.getByRole('textbox', { name: 'Přijato hotově' }).fill('500')
  await expect(dialog.getByText('Vrátit')).toBeVisible()
  await expect(dialog.getByText(/^200\sKč$/)).toBeVisible()

  const answer = page.waitForResponse((r) => r.url().endsWith('/reception/payments') && r.request().method() === 'POST')
  await dialog.getByRole('button', { name: /^Přijmout 400\sKč$/ }).click()
  const recorded = await answer
  expect(recorded.status()).toBe(201)
  const { payments } = (await recorded.json()) as { payments: { id: string; tender: string; amountMinor: number }[] }
  expect(payments.map(({ tender, amountMinor }) => [tender, amountMinor]).sort()).toEqual([
    ['cash', 30000],
    ['credit', 10000],
  ])
  ivanaCashPaymentId = payments.find(({ tender }) => tender === 'cash')?.id ?? ''

  await expect(dialog.getByText('Z kreditu')).toBeVisible()
  await expect(dialog.getByText(/Zaplaceno/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Zavřít' }).last().click()
  await expect(row(page)).toContainText(/0\sKč/)
  expect((await creditOf(page, IVANA)).balanceMinor).toBe(0)
})

test('as test-reception there is no payout, even with the setting on', async ({ page }) => {
  await openCardSignedIn(page, RECEPTION, ROMAN)
  await setPayout(page, true)
  await page.reload()
  await row(page).click()
  await expect(drawer(page).getByText('Pohyby')).toBeVisible()
  await expect(drawer(page).getByRole('button', { name: 'Vyplatit kredit' })).toHaveCount(0)
})

test('as test-reception-refund a payout goes through with the setting on', async ({ page }) => {
  await openCardSignedIn(page, REFUND_RECEPTION, ROMAN)
  await row(page).click()
  await expectThemeColour(drawer(page), 'backgroundColor', 'palette-raised')
  await drawer(page).getByRole('button', { name: 'Vyplatit kredit' }).click()

  const dialog = page.getByRole('dialog', { name: 'Vyplatit kredit' })
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await dialog.getByRole('button', { name: /^Vyplatit 500\sKč$/ }).click()

  await expect(dialog).toBeHidden({ timeout: 10_000 })
  await expect(drawer(page).getByText('Výplata kreditu · hotově')).toBeVisible()
  await expect(drawer(page).getByText('Doklad se připravuje.')).toBeVisible()
  expect((await creditOf(page, ROMAN)).balanceMinor).toBe(0)
})

test('a stale figure is refused and the dialog shows the new one; on the terminal nothing rounds', async ({ page }) => {
  const admin = await centreClient(page.request, ADMIN)
  await openCardSignedIn(page, REFUND_RECEPTION, ZDENEK)
  await row(page).click()
  await drawer(page).getByRole('button', { name: 'Vyplatit kredit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Vyplatit kredit' })
  const send = dialog.getByRole('button', { name: /^Vyplatit 300\sKč$/ })
  await expect(send).toBeEnabled()

  // The figure moves while the dialog is open: a desk top-up from elsewhere.
  await admin.json('POST', `/reception/customers/${ZDENEK}/credit/top-ups`, 201, {
    clientRequestId: crypto.randomUUID(),
    amountMinor: 50000,
    tender: 'cash',
  })
  await send.click()

  await expect(dialog.getByText('Zůstatek kreditu se změnil', { exact: false })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Vyplatit 800\sKč$/ })).toBeEnabled()
  expect((await creditOf(page, ZDENEK)).balanceMinor).toBe(80000)

  await dialog.getByRole('radio', { name: 'Terminál' }).check({ force: true })
  await expect(dialog.getByText('Částku vraťte na terminálu recepce', { exact: false })).toBeVisible()
  await dialog.getByRole('button', { name: /^Vyplatit 800\sKč$/ }).click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
  await expect(drawer(page).getByText('Výplata kreditu · terminál')).toBeVisible()
  expect((await creditOf(page, ZDENEK)).balanceMinor).toBe(0)
})

test('a fraction on the balance: cash hands back the rounded sum from the server, and the credit is emptied', async ({
  page,
}) => {
  const admin = await centreClient(page.request, ADMIN)
  await admin.json('POST', `/payments/${ivanaCashPaymentId}/refunds`, 201, {
    clientRequestId: crypto.randomUUID(),
    amountMinor: 12050,
    target: 'credit',
    reason: 'customer_request',
  })
  expect((await creditOf(page, IVANA)).balanceMinor).toBe(12050)

  await openCardSignedIn(page, REFUND_RECEPTION, IVANA)
  await row(page).click()
  await drawer(page).getByRole('button', { name: 'Vyplatit kredit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Vyplatit kredit' })
  await expect(dialog.getByText(/^120,50\sKč$/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Vyplatit 121\sKč$/ })).toBeEnabled()
  await expect(dialog.getByText(/Zaokrouhleno na celé koruny: \+0,50\sKč/)).toBeVisible()

  await dialog.getByRole('radio', { name: 'Terminál' }).check({ force: true })
  await expect(dialog.getByRole('button', { name: /^Vyplatit 120,50\sKč$/ })).toBeEnabled()
  await dialog.getByRole('radio', { name: 'Hotově' }).check({ force: true })

  await dialog.getByRole('button', { name: /^Vyplatit 121\sKč$/ }).click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
  expect((await creditOf(page, IVANA)).balanceMinor).toBe(0)
})

test('as test-centre-admin restore a seeded expiry, with one confirmation', async ({ page }) => {
  await openCardSignedIn(page, ADMIN, MARCELA)
  await row(page).click()
  await expect(drawer(page).getByText('Propadlý kredit')).toBeVisible()
  await drawer(page)
    .getByRole('button', { name: /^Obnovit propadlý kredit 500\sKč$/ })
    .click()

  const dialog = page.getByRole('dialog', { name: 'Obnovit propadlý kredit?' })
  await expect(dialog.getByText(/Vrátíme 500\sKč, které .* propadly/)).toBeVisible()
  await dialog.getByRole('button', { name: /^Obnovit 500\sKč$/ }).click()

  await expect(dialog).toBeHidden({ timeout: 10_000 })
  await expect(drawer(page).getByText('Obnovení propadlého kreditu')).toBeVisible()
  await expect(drawer(page).getByRole('button', { name: /^Obnovit propadlý kredit/ })).toHaveCount(0)
  expect(await creditOf(page, MARCELA)).toMatchObject({ balanceMinor: 50000, restorableMinor: 0 })
})

test('cancelling a booking paid part from credit: the dialog says what goes back to credit whatever the target', async ({
  page,
}) => {
  const admin = await centreClient(page.request, ADMIN)
  const { date } = await admin.json<{ date: string }>('GET', `/reception/bookings/${MIXED_BOOKING}`, 200)
  await openCalendar(page, REFUND_RECEPTION, { activity: PADEL, date, booking: MIXED_BOOKING })
  await bookingPanel(page)
    .getByRole('button', { name: /^Zrušit rezervaci/ })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Zrušit rezervaci' })
  await expect(dialog.getByText(/400\sKč na kredit zákazníka/)).toBeVisible()
  await dialog.getByRole('radio', { name: 'Na původní platbu' }).check({ force: true })
  await expect(dialog.getByText(/100\sKč na kartu přes Comgate/)).toBeVisible()
  await expect(dialog.getByText(/300\sKč na kredit zákazníka/)).toBeVisible()
})

test('375 px: the sheet and both dialogs fit, with no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await openCardSignedIn(page, ADMIN, FILIP)
  const noScroll = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Dobít kredit' }).click()
  const topUp = page.getByRole('dialog', { name: 'Dobít kredit' })
  await expect(topUp.getByText('Současný zůstatek')).toBeVisible()
  await noScroll()
  await expectMinTarget(topUp.getByRole('button', { name: /^500\sKč$/ }))
  await topUp.getByRole('button', { name: 'Zrušit' }).click()
  await expect(topUp).toBeHidden()

  await page.getByRole('button', { name: 'Přijmout platbu' }).click()
  const pay = page.getByRole('dialog', { name: 'Přijmout platbu' })
  await expect(pay).toBeVisible()
  await noScroll()
  await pay.getByRole('button', { name: 'Zavřít' }).last().click()
  await expect(pay).toBeHidden()

  await row(page).click()
  await expect(drawer(page).getByText('Pohyby')).toBeVisible()
  await noScroll()
})
