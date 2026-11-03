import { type Browser, expect, type Page, test } from '@playwright/test'

import { signInDesk } from '../support/check-in.ts'
import { expectNoHorizontalScroll } from '../support/page.ts'
import { PLATFORM_HOST, platformApi, signInPlatform } from '../support/platform.ts'
import { accessToken, centreUrl, hostApi, signInThroughKeycloak } from '../support/stack.ts'

// Centre modules on the real stack (centre modules design §5, §9.1, §9.3; G-CM2 to G-CM4): the platform admin switches
// Rezervace at `stena`, the seeded centre with no reservations, in the console's "Moduly" dialog, and the customer's
// pages and the staff menu follow. The walk turns it on and off again; the finally puts it back off by the api whatever
// failed, so the other specs on this database read the seed.

const SLUG = 'stena'
const STENA = 'Boulder Stěna'
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1320, height: 900 }

const putReservations = async (request: Parameters<typeof platformApi>[0], centreId: string, enabled: boolean) => {
  const token = await accessToken(request, 'test-platform-admin', { staff: true })
  const { url, headers } = hostApi(PLATFORM_HOST, `/platform/centres/${centreId}/modules/reservations`)
  const response = await request.fetch(url, {
    method: 'PUT',
    headers: { ...headers, authorization: `Bearer ${token}` },
    data: { enabled },
  })
  expect(response.status(), await response.text()).toBe(200)
}

const switchInConsole = async (page: Page, on: boolean) => {
  await page.getByRole('button', { name: `Další akce: ${STENA}` }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'Moduly' }).click()
  const dialog = page.getByRole('dialog', { name: 'Moduly centra' })
  const toggle = dialog.getByLabel('Rezervace', { exact: true })
  await expect(toggle).toBeChecked({ checked: !on })
  await toggle.click({ force: true })
  await expect(toggle).toBeChecked({ checked: on })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

const signedIn = async (browser: Browser, user: string, staff: boolean) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(centreUrl(SLUG, staff ? '/admin' : '/profile'))
  if (staff) await signInDesk(page, user)
  else await signInThroughKeycloak(page, user)
  return page
}

const customerNav = (page: Page) => page.getByRole('navigation', { name: 'Hlavní navigace' }).last()

// The customer at stena: the booking pages are there exactly when Rezervace is on, at both widths and in both themes.
const expectCustomer = async (page: Page, on: boolean) => {
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size)
    await expect(async () => {
      await page.goto(centreUrl(SLUG, '/profile'))
      await expect(page.getByRole('heading', { level: 1, name: 'Profil' })).toBeVisible()
      await expect(customerNav(page)).toBeVisible()
      await expect(customerNav(page).getByRole('link', { name: 'Rezervace', exact: true })).toHaveCount(on ? 1 : 0)
      await expect(customerNav(page).getByRole('link', { name: /^Moje( rezervace)?$/ })).toHaveCount(on ? 1 : 0)
    }).toPass({ timeout: 30_000 })
    await page.goto(centreUrl(SLUG, '/book'))
    const notFound = page.getByRole('heading', { name: 'Stránka nenalezena' })
    if (on) await expect(notFound).toHaveCount(0)
    else await expect(notFound).toBeVisible()
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expectNoHorizontalScroll(page)
    }
  }
}

// The staff menu at stena, as its centre admin: Kalendář, Ceníky and Pravidla rezervací come and go with Rezervace; the desk's entry reads
// "Check-in" with it and "Vstupy" without.
const expectStaff = async (page: Page, on: boolean) => {
  await page.setViewportSize(DESKTOP)
  await expect(async () => {
    await page.goto(centreUrl(SLUG, '/customers'))
    const desk = page.getByRole('navigation', { name: 'Recepce' })
    const settings = page.getByRole('navigation', { name: 'Hlavní navigace' }).first()
    await expect(desk.getByRole('link', { name: 'Kalendář' })).toHaveCount(on ? 1 : 0)
    await expect(desk.getByRole('link', { name: on ? 'Check-in' : 'Vstupy' })).toBeVisible()
    await expect(settings.getByRole('link', { name: 'Ceníky' })).toHaveCount(on ? 1 : 0)
    await expect(settings.getByRole('link', { name: 'Pravidla rezervací' })).toHaveCount(on ? 1 : 0)
    await expect(settings.getByRole('link', { name: on ? 'Sporty a kurty' : 'Sporty' })).toBeVisible()
  }).toPass({ timeout: 30_000 })
  await page.goto(centreUrl(SLUG, '/calendar'))
  const notFound = page.getByRole('heading', { name: 'Stránka nenalezena' })
  if (on) await expect(notFound).toHaveCount(0)
  else await expect(notFound).toBeVisible()
}

test('Rezervace switched in the console: the customer pages and the staff menu follow, on and off again', async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(240_000)
  const centre = await (await platformApi(request)).centre(SLUG)
  try {
    const customer = await signedIn(browser, 'test-customer', false)
    const staff = await signedIn(browser, 'test-centre-admin', true)
    await expectCustomer(customer, false)
    await expectStaff(staff, false)

    await signInPlatform(page)
    await switchInConsole(page, true)
    await expectCustomer(customer, true)
    await expectStaff(staff, true)

    await page.reload()
    await switchInConsole(page, false)
    await expectCustomer(customer, false)
    await expectStaff(staff, false)
  } finally {
    await putReservations(request, centre.id, false)
  }
})
