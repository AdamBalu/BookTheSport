import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// The customer's desktop navigation (screen-customer-nav) on the real stack. Read-only on the seed.
const CUSTOMER = 'test-customer'
const NAME = 'Jana Nováková'
const LONG_NAME = 'Nováková-Svobodová Dlouhá-Procházková'
const BAR_CAP = 2032
const STAFF_CUSTOMER_ME = {
  account: {
    id: 'a0000000-0000-4000-8000-000000000101',
    email: 'jana@example.com',
    emailVerified: true,
    firstName: 'Jana',
    lastName: 'Nováková',
  },
  profile: {
    id: 'c2000000-0000-4000-8000-000000000101',
    customerNumber: '100001',
    firstName: 'Jana',
    lastName: LONG_NAME,
    email: 'jana@example.com',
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
const account = (page: Page) => banner(page).getByRole('link', { name: /^Účet/ })

test.describe('customer navigation', () => {
  for (const width of [1920, 2560]) {
    test(`at ${String(width)} px the top bar floats on the page's edges, centred on its axis`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 })
      await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/book'))
      await expect(page.locator('main h1, main button').first()).toBeVisible()

      const bar = await banner(page).boundingBox()
      const edges = await pageEdges(page)
      expect(bar?.y).toBe(16)
      expect(bar?.x).toBe(edges.left)
      expect((bar?.x ?? 0) + (bar?.width ?? 0)).toBe(edges.right)
      expect(bar?.width).toBeLessThanOrEqual(BAR_CAP)
      await expect(banner(page).getByRole('link', { name: 'Rezervace', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })
  }

  test('a guest signs in from the top bar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(centreUrl('jih', '/'))
    await banner(page).getByRole('button', { name: 'Přihlásit se' }).click()
    await signInThroughKeycloak(page, CUSTOMER)
    await expect(account(page)).toBeVisible()
  })

  test('the account button shows the name and the credit, goes to Profil and is current there', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await signInCustomerAt(page, CUSTOMER, centreUrl('jih', '/credit'))
    await expect(account(page)).toContainText(NAME)
    await expect(account(page)).not.toContainText(`${CUSTOMER}@`)
    await expect(account(page)).toContainText(/\d\sKč/u)
    await expect(account(page)).not.toHaveAttribute('aria-current', 'page')
    await expect(account(page).locator('svg')).toHaveCount(0)

    await account(page).click()
    await expect(page).toHaveURL(/\/profile$/)
    await expect(account(page)).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  test('a long name, a five-digit balance and the admin link fit a narrow bar; a failed read leaves only the name', async ({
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
    await expect(account(page)).toContainText(LONG_NAME)
    await expect(account(page)).not.toContainText('Kč')
    await expect(page.getByRole('alert')).toHaveCount(0)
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
