import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// The customer's desktop navigation (screen-customer-nav) on the real stack. Read-only on the seed.
const CUSTOMER = 'test-customer'
const BAR_WIDTH = 2528
const SIDE_WIDTH = 2560
const LONG_EMAIL = 'jana.novakova-svobodova.dlouhy.email@example.com'
const STAFF_CUSTOMER_ME = {
  account: {
    id: 'a0000000-0000-4000-8000-000000000101',
    email: LONG_EMAIL,
    emailVerified: true,
    firstName: 'Jana',
    lastName: 'Nováková',
  },
  profile: {
    id: 'c2000000-0000-4000-8000-000000000101',
    customerNumber: '100001',
    firstName: 'Jana',
    lastName: 'Nováková',
    email: LONG_EMAIL,
    phone: '+420604123456',
    language: 'cs',
    marketingConsent: false,
    preferredPickMode: null,
    documentStatuses: [],
    reminderEmails: true,
    reminderLeadHours: 24,
  },
  claimableProfile: false,
  staff: { role: 'reception' },
}
const FIVE_DIGIT_WALLET = {
  balanceMinor: 1234000,
  availableMinor: 1234000,
  currency: 'CZK',
  expiresOn: null,
  expiryMonths: null,
  payoutAllowed: false,
  depositMinor: null,
  debtMinor: 0,
  topUp: { presetsMinor: [50000], custom: null, online: false },
}

const pageEdges = (page: Page) =>
  page.locator('main').evaluate((main) => {
    const { left, right } = main.getBoundingClientRect()
    const style = getComputedStyle(main)
    return { left: left + parseFloat(style.paddingLeft), right: right - parseFloat(style.paddingRight) }
  })

const banner = (page: Page) => page.getByRole('banner')
const labelOpacity = (page: Page, name: string) =>
  banner(page)
    .getByRole('link', { name, exact: true })
    .getByText(name)
    .evaluate((label) => getComputedStyle(label).opacity)

test.describe('customer navigation', () => {
  test('the top bar floats below the fit and the page keeps its edges where the side navigation takes over', async ({
    page,
  }) => {
    await page.setViewportSize({ width: BAR_WIDTH, height: 1000 })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/book'))
    await expect(page.locator('main h1, main button').first()).toBeVisible()

    const bar = await banner(page).boundingBox()
    const barEdges = await pageEdges(page)
    expect(bar?.y).toBe(16)
    expect(bar?.x).toBe(barEdges.left)
    expect((bar?.x ?? 0) + (bar?.width ?? 0)).toBe(barEdges.right)
    await expect(page.getByRole('button', { name: 'Sbalit nabídku' })).toHaveCount(0)

    await page.setViewportSize({ width: SIDE_WIDTH, height: 1000 })
    const toggle = page.getByRole('button', { name: 'Sbalit nabídku' })
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const edges = await pageEdges(page)
    // The same centred 2032 px as under the bar, 32 px wider window, 16 px further in.
    expect(edges.right - edges.left).toBe(barEdges.right - barEdges.left)
    expect(edges.left).toBe(barEdges.left + (SIDE_WIDTH - BAR_WIDTH) / 2)
    const side = await banner(page).boundingBox()
    expect((side?.x ?? 0) + (side?.width ?? 0)).toBeLessThanOrEqual(edges.left)
    await expect(banner(page).getByRole('link', { name: 'Rezervace', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('collapsing moves nothing else, names show on hover and focus, and the device remembers', async ({ page }) => {
    await page.setViewportSize({ width: SIDE_WIDTH, height: 1000 })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    const collapse = page.getByRole('button', { name: 'Sbalit nabídku' })
    await expect(collapse).toBeVisible()
    const edges = await pageEdges(page)

    await collapse.click()
    await expect(page.getByRole('button', { name: 'Rozbalit nabídku' })).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(async () => (await banner(page).boundingBox())?.width).toBe(60)
    expect(await pageEdges(page)).toEqual(edges)

    await page.mouse.move(SIDE_WIDTH / 2, 800)
    await expect.poll(() => labelOpacity(page, 'Moje rezervace')).toBe('0')
    await banner(page).getByRole('link', { name: 'Moje rezervace' }).hover()
    await expect.poll(() => labelOpacity(page, 'Moje rezervace')).toBe('1')
    await page.mouse.move(SIDE_WIDTH / 2, 800)
    await expect.poll(() => labelOpacity(page, 'Moje rezervace')).toBe('0')

    await page.reload()
    await expect(page.getByRole('button', { name: 'Rozbalit nabídku' })).toBeVisible()
    expect(await pageEdges(page)).toEqual(edges)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(banner(page).getByRole('link', { name: 'Rezervace', exact: true })).toBeFocused()
    await expect.poll(() => labelOpacity(page, 'Rezervace')).toBe('1')

    await page.getByRole('button', { name: 'Rozbalit nabídku' }).click()
    await expect.poll(async () => (await banner(page).boundingBox())?.width).toBe(208)
  })

  test('a guest signs in from the side navigation', async ({ page }) => {
    await page.setViewportSize({ width: SIDE_WIDTH, height: 1000 })
    await page.goto(centreUrl('jih', '/'))
    await banner(page).getByRole('button', { name: 'Přihlásit se' }).click()
    await signInThroughKeycloak(page, CUSTOMER)
    await expect(banner(page).getByRole('button', { name: /^Účet/ })).toBeVisible()
  })

  const account = (page: Page) => banner(page).getByRole('button', { name: /^Účet/ })

  test('the account menu shows who and the credit, sets the theme and the language, and moves nothing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    // Other specs run as this customer at the same time and read Czech: the language save stops here (accounts-sign-in
    // covers the real write).
    await page.route('**/me/profile', (route) =>
      route.fulfill({ json: { ...STAFF_CUSTOMER_ME.profile, ...(route.request().postDataJSON() as object) } }),
    )
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    await expect(account(page)).toContainText(`${CUSTOMER}@`)
    await expect(account(page)).toContainText(/\d\sKč/u)
    const before = await page.locator('header').boundingBox()
    const edges = await pageEdges(page)

    await account(page).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    expect(await page.locator('header').boundingBox()).toEqual(before)
    expect(await pageEdges(page)).toEqual(edges)

    // The theme applies at once and Profil shows the same choice.
    await menu.getByRole('menuitemradio', { name: 'Tmavý' }).click()
    await expect(page.locator('html')).toHaveClass(/dark/u)
    await menu.getByRole('menuitemradio', { name: 'English' }).click()
    await expect(menu.getByRole('menuitem', { name: 'Profile settings' })).toBeVisible()
    await menu.getByRole('menuitemradio', { name: 'Čeština' }).click()
    await menu.getByRole('menuitem', { name: 'Nastavení profilu' }).click()
    await expect(page).toHaveURL(/\/profile$/)
    await expect(menu).toHaveCount(0)
    await expect(page.getByRole('radio', { name: 'Tmavý' })).toHaveAttribute('aria-checked', 'true')

    // And back the other way: a change in Profil shows in the menu.
    await page.getByRole('radio', { name: 'Světlý' }).click()
    await account(page).click()
    await expect(menu.getByRole('menuitemradio', { name: 'Světlý' })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(account(page)).toBeFocused()
  })

  test('the rail keeps the avatar and opens the menu beside it', async ({ page }) => {
    await page.setViewportSize({ width: SIDE_WIDTH, height: 1000 })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    await page.getByRole('button', { name: 'Sbalit nabídku' }).click()
    await expect.poll(async () => (await banner(page).boundingBox())?.width).toBe(60)
    await account(page).click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const box = await menu.boundingBox()
    expect(box?.x).toBeGreaterThan(60)
  })

  test('a long e-mail, a five-digit balance and the admin link fit a narrow bar; a failed read leaves only the e-mail', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 800 })
    await page.route('**/me', (route) => route.fulfill({ json: STAFF_CUSTOMER_ME }))
    await page.route('**/me/wallet', (route) => route.fulfill({ json: FIVE_DIGIT_WALLET }))
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    await expect(account(page)).toContainText('12 340 Kč')
    const header = page.locator('header')
    await expect(header.getByRole('link', { name: 'Správa' })).toBeVisible()
    expect(await header.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    const nav = await header.getByRole('navigation').boundingBox()
    const button = await account(page).boundingBox()
    expect((nav?.x ?? 0) + (nav?.width ?? 0)).toBeLessThanOrEqual(button?.x ?? 0)
    expect(button?.height).toBe(44)

    await page.unroute('**/me/wallet')
    await page.route('**/me/wallet', (route) => route.fulfill({ status: 500, json: {} }))
    await page.reload()
    await expect(account(page)).toContainText('example.com')
    await expect(account(page)).not.toContainText('Kč')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(account(page)).toHaveAttribute('aria-expanded', 'false')
  })

  test('a phone keeps the bottom tabs', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    const tabs = page.getByRole('navigation', { name: 'Hlavní navigace' })
    await expect(tabs.getByRole('link')).toHaveText(['Rezervace', 'Moje', 'Kredit', 'Profil'])
    await expect(page.getByRole('banner')).toHaveCount(0)
    await context.close()
  })
})
