import { expect, type Page, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreUrl, signInThroughKeycloak } from '../support/stack.ts'

// The customer's desktop navigation (screen-customer-nav) on the real stack. Read-only on the seed.
const CUSTOMER = 'test-customer'
const BAR_WIDTH = 2528
const SIDE_WIDTH = 2560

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
    await expect(banner(page).getByRole('link', { name: 'Účet' })).toBeVisible()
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
