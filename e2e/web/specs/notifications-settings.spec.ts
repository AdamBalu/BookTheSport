import { expect, type Page, test } from '@playwright/test'

import { qePhone, resultPanel, searchField } from '../support/customers.ts'
import {
  adminClient,
  bookSomewhere,
  deleteCustomers,
  needsThrowawayDatabase,
  newCustomer,
  NOHEJBAL,
  receptionClient,
  setReminderLead,
  soldOutEvening,
  withReminderLead,
} from '../support/notifications.ts'
import { cssVar, expectMinTarget, expectNoHorizontalScroll, retypeNumberCell } from '../support/page.ts'
import { centreUrl, signInStaff, signInThroughKeycloak } from '../support/stack.ts'

// The reminder lead (G-N1, NOT-1) and the customer's toggle (screen-account-profile, D1) in a real browser through a
// real login, at the effective fidelity strict. Autosave per field, as every rule; the 8-item checklist per screen.

const ADMIN = 'test-centre-admin'
const LEAD_LABEL = 'Připomenutí, hodin před začátkem'

test.beforeEach(needsThrowawayDatabase)
test.afterAll(({ request }) => deleteCustomers(request))

const openRules = async (page: Page) => {
  await page.goto(centreUrl('jih', '/admin/booking-rules'))
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { name: 'Pravidla rezervací' })).toBeVisible()
  // The lead is one of the seldom changed rules (plan §3); the part stays open on this device once opened.
  const more = page.getByRole('button', { name: 'Další pravidla' })
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
}

const leadCell = (page: Page) => page.getByRole('textbox', { name: LEAD_LABEL })

test('G-N1: the line under the hold time in "Další pravidla", autosaved, kept after a reload, refused out of range', async ({
  page,
  request,
}) => {
  const admin = await adminClient(request)
  await openRules(page)
  try {
    // Composition: the row, the cell at rest, the caption; no save button anywhere.
    await expect(page.getByText('Připomenout před začátkem', { exact: true })).toBeVisible()
    await expect(leadCell(page)).toHaveValue('24 h')
    await expect(page.getByText('0 = bez připomínky. Připomínky si každý může vypnout v profilu.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Uložit změny' })).toHaveCount(0)

    // Order: the hold card is above it.
    const hold = await page.getByRole('textbox', { name: 'Doba držení' }).boundingBox()
    const lead = await leadCell(page).boundingBox()
    expect(hold?.y ?? 0).toBeLessThan(lead?.y ?? 0)

    // Touch target, typography and colour from the theme (checklist 4, 5, 8).
    await expectMinTarget(leadCell(page).locator('xpath=ancestor::*[contains(@class,"MuiInputBase-root")][1]'))
    expect(await cssVar(page, '--mui-palette-primary-main')).not.toBe('')
    await expect(page.getByText('Připomenout před začátkem', { exact: true })).toHaveCSS('font-weight', '600')

    // Saves on its own: the loader goes to the check, and the value is on the server.
    await retypeNumberCell(leadCell(page), '48')
    await leadCell(page).press('Tab')
    await expect(page.getByRole('status').filter({ hasText: 'Uloženo' }).first()).toBeAttached()
    await expect(leadCell(page)).toHaveValue('48 h')
    await expect
      .poll(
        async () => (await admin.json<{ reminderLeadHours: number }>('GET', '/booking/rules', 200)).reminderLeadHours,
      )
      .toBe(48)
    await page.reload()
    await expect(leadCell(page)).toHaveValue('48 h')

    // Out of range: the X with its tooltip, nothing saved.
    await retypeNumberCell(leadCell(page), '169')
    await leadCell(page).press('Tab')
    const refusal = page.getByLabel('Zadejte 0 až 168 hodin.').or(page.getByText('Zadejte 0 až 168 hodin.'))
    await expect(refusal.first()).toBeAttached()
    expect((await admin.json<{ reminderLeadHours: number }>('GET', '/booking/rules', 200)).reminderLeadHours).toBe(48)

    // 0 is a value: reminders off.
    await retypeNumberCell(leadCell(page), '0')
    await leadCell(page).press('Tab')
    await expect
      .poll(
        async () => (await admin.json<{ reminderLeadHours: number }>('GET', '/booking/rules', 200)).reminderLeadHours,
      )
      .toBe(0)

    // Phone width (G-N1 · 390 px): no sideways scroll, the cell keeps its target.
    await page.setViewportSize({ width: 390, height: 800 })
    await expectNoHorizontalScroll(page)
    await expectMinTarget(leadCell(page).locator('xpath=ancestor::*[contains(@class,"MuiInputBase-root")][1]'))
  } finally {
    setReminderLead('jih', 24)
  }
})

test("the profile toggle: the centre's lead in its label, saved on its own, hidden at lead 0, in both languages", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request, { label: 'toggle' })
  await page.goto(centreUrl('jih', '/profile'))
  await signInThroughKeycloak(page, customer.email, { password: customer.password })
  const toggle = page.getByRole('switch', { name: 'Připomenutí 24 h před rezervací' })
  await expect(toggle).toBeChecked()
  await expectMinTarget(toggle.locator('xpath=ancestor::*[contains(@class,"MuiSwitch-root")][1]'))

  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect
    .poll(
      async () =>
        (await customer.client.json<{ profile: { reminderEmails: boolean } }>('GET', '/me', 200)).profile
          .reminderEmails,
    )
    .toBe(false)
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Připomenutí 24 h před rezervací' })).not.toBeChecked()

  // D1: the row tells the centre's lead, not the drawing's fixed 24; at lead 0 it is gone.
  await withReminderLead('jih', 48, async () => {
    await page.reload()
    await expect(page.getByRole('switch', { name: 'Připomenutí 48 h před rezervací' })).toBeVisible()
  })
  await withReminderLead('jih', 0, async () => {
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Profil', level: 1 })).toBeVisible()
    await expect(page.getByRole('switch', { name: /^Připomenutí/ })).toHaveCount(0)
  })

  // The same copy in English, through the profile's own language.
  await customer.client.json('PATCH', '/me/profile', 200, { language: 'en' })
  await page.reload()
  await expect(page.getByRole('switch', { name: /^Reminder 24 h before/i })).toBeVisible()
  await customer.client.json('PATCH', '/me/profile', 200, { language: 'cs' })
})

test('the confirmed page promises the e-mail only with an address to send it to (design §10.1, D3)', async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request, { label: 'promise' })
  const { orderId } = await bookSomewhere(customer)
  await page.goto(centreUrl('jih', `/book/confirmed/${orderId}`))
  await signInThroughKeycloak(page, customer.email, { password: customer.password })
  await expect(page.getByText(`Potvrzení posíláme na ${customer.email}.`)).toBeVisible()
})

test('the copy that now promises an e-mail says so where it is true (design §10.1, G-N2)', async ({
  browser,
  page,
  request,
}) => {
  // The picker of a sold-out evening, signed in and as a guest.
  const reception = await receptionClient(request)
  const { date } = await soldOutEvening(reception, { wholeDay: true })
  const customer = await newCustomer(request, { label: 'watchnote' })
  const pickerUrl = centreUrl('jih', `/book/${NOHEJBAL}?date=${date}&mode=calendar`)

  const guest = await browser.newPage()
  await guest.goto(pickerUrl)
  await expect(
    guest.getByText('Kdyby se něco uvolnilo, pošleme vám e-mail. Hlídat můžete po přihlášení.'),
  ).toBeVisible()
  await guest.close()

  await customer.client.json('PUT', '/booking/watches', 200, { activityId: NOHEJBAL, date, part: 'all_day' })
  await page.goto(centreUrl('jih', '/profile'))
  await signInThroughKeycloak(page, customer.email, { password: customer.password })
  await expect(page.getByRole('heading', { name: 'Profil', level: 1 })).toBeVisible()
  await page.goto(pickerUrl)
  await expect(
    page.getByText('Když se něco uvolní, pošleme vám e-mail. Termín tím nedržíme: kdo dřív rezervuje, ten hraje.'),
  ).toBeVisible()
})

test('G-N2: the new customer dialog says what a missing address means', async ({ page }) => {
  await page.goto(centreUrl('jih', '/calendar'))
  await signInStaff(page, 'test-reception')
  await searchField(page).click()
  await page.keyboard.type(qePhone())
  await expect(resultPanel(page).getByText(/Nikoho jsme nenašli/)).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })
  await expect(dialog.getByText('Bez e-mailu nepřijde potvrzení ani připomínka.')).toBeVisible()
})

test('a refused value corrected from the keyboard leaves no focus on the vanished X (checklist 6)', async ({
  page,
}) => {
  await openRules(page)
  await retypeNumberCell(leadCell(page), '169')
  await leadCell(page).press('Tab')
  await expect(page.getByRole('button', { name: 'Opravit hodnotu' })).toBeVisible()
  await retypeNumberCell(leadCell(page), '24')
  await leadCell(page).press('Tab')
  await expect(page.getByRole('button', { name: 'Opravit hodnotu' })).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-hidden'))).not.toBe('true')
  expect(await page.evaluate(() => document.activeElement?.tagName), 'focus went on, not to the page').not.toBe('BODY')
})
