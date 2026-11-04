import { expect, type Locator, type Page, test } from '@playwright/test'

import { expectThemeColour } from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll, pageSettled } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// The staff navigation on a phone: a menu button in the top bar, the same links in a bottom sheet (the phone frames,
// e.g. G-A1-phone, draw no navigation above the page). Read-only on the seed.

const EXPANDED_SIDEBAR = 232
const RAIL = 72
const LOGO_MARK = 32
const RECEPTION = 'test-reception'
const PROFILE = '[aria-haspopup="menu"]:has(> span)'
const ADMIN = 'test-centre-admin'
const DESK_LINKS = ['Kalendář', 'Zákazníci', 'Check-in', 'Platby dne']
const ADMIN_LINKS = [
  'Sporty a kurty',
  'Otevírací doba',
  'Ceníky',
  'Skupiny zákazníků',
  'Pravidla rezervací',
  'Produkty',
  'Benefitní karty',
  'Vzhled',
  'Firma a platby',
  'Personál',
  'Přístup podpory',
  'Audit log',
]

const openAs = async (page: Page, user: string, path: string) => {
  await page.goto(centreUrl('jih', path))
  await signInStaff(page, user)
  await page.waitForURL(centreUrl('jih', path))
}

const menuButton = (page: Page) => page.getByRole('button', { name: 'Menu', exact: true })
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Menu' })

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`375 px, ${scheme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width: 375, height: 812 })
    })

    test('the calendar with the staff menu open has no sideways scroll', async ({ page }) => {
      await openAs(page, ADMIN, '/calendar')
      await expectNoHorizontalScroll(page)
      await menuButton(page).click()
      await expect(sheet(page).getByRole('link', { name: 'Kalendář', exact: true })).toBeVisible()
      await expectNoHorizontalScroll(page)
    })

    test('centre admin: the page title sits under one bar, every link is in the sheet', async ({ page }) => {
      await openAs(page, ADMIN, '/admin/audit-log')
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expectMinTarget(menuButton(page))
      const title = await page.getByRole('heading', { level: 1 }).boundingBox()
      expect(title?.y ?? 0).toBeLessThan(120)
      await expectNoHorizontalScroll(page)

      await menuButton(page).click()
      const menu = sheet(page)
      await expect(menu.getByText('Nastavení')).toBeVisible()
      for (const name of [...DESK_LINKS, ...ADMIN_LINKS]) {
        await expectMinTarget(menu.getByRole('link', { name, exact: true }))
      }
      await expectMinTarget(menu.locator(PROFILE))
      await expect(menu.getByRole('button', { name: 'Odhlásit se' })).toHaveCount(0)
      await expectMinTarget(menu.getByRole('button', { name: 'Zavřít' }))
      const active = menu.getByRole('link', { name: 'Audit log' })
      await expect(active).toHaveAttribute('aria-current', 'page')
      await expectThemeColour(active, 'backgroundColor', 'palette-accentTint')
      await expectThemeColour(active, 'color', 'palette-accentStrong')
      await expectThemeColour(menu, 'backgroundColor', 'palette-background-paper')
      await expect(menu.getByRole('link', { name: 'Ceníky' })).not.toHaveAttribute('aria-current', 'page')

      await menu.getByRole('link', { name: 'Ceníky' }).click()
      await page.waitForURL(centreUrl('jih', '/admin/price-lists'))
      await expect(sheet(page)).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1, name: /Ceníky/ })).toBeVisible()
    })

    test('reception: the desk links only; the keyboard opens it and Esc closes it', async ({ page }) => {
      await openAs(page, RECEPTION, '/customers')
      await menuButton(page).focus()
      await page.keyboard.press('Enter')
      const menu = sheet(page)
      await expect(menu.getByRole('link', { name: 'Zákazníci' })).toHaveAttribute('aria-current', 'page')
      for (const name of DESK_LINKS) await expect(menu.getByRole('link', { name, exact: true })).toBeVisible()
      await expect(menu.getByRole('link')).toHaveCount(DESK_LINKS.length)
      await expect(menu.getByText('Nastavení')).toHaveCount(0)

      await page.keyboard.press('Tab')
      await expect(menu.locator(':focus')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      await expect(menuButton(page)).toBeFocused()
    })
  })

  test(`1440 px, ${scheme}: the sidebar, no menu button`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openAs(page, ADMIN, '/admin/audit-log')
    await expect(menuButton(page)).toHaveCount(0)
    const nav = page.getByRole('navigation', { name: 'Hlavní navigace' })
    await expect(nav.getByRole('link')).toHaveCount(ADMIN_LINKS.length)
    await expect(nav.getByText('Nastavení')).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Audit log' })).toHaveAttribute('aria-current', 'page')
    const box = await nav.boundingBox()
    expect(box?.x ?? 0).toBeLessThan(40)
    await expect(page.locator(PROFILE)).toBeVisible()
  })
}

test('1280 px: the sidebar collapses to a rail, the page takes the room, and the choice survives a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openAs(page, ADMIN, '/calendar')
  const sidebar = page.locator('aside').first()
  const main = page.getByRole('main')
  const nav = page.getByRole('navigation', { name: 'Hlavní navigace' })
  const widthOf = async (locator: Locator) => Math.round((await locator.boundingBox())?.width ?? 0)
  await pageSettled(page)
  const fullMain = await widthOf(main)
  expect(await widthOf(sidebar)).toBe(EXPANDED_SIDEBAR)

  await page.getByRole('button', { name: 'Sbalit menu' }).click()
  await expect.poll(() => widthOf(sidebar)).toBe(RAIL)
  await expect.poll(() => widthOf(main)).toBe(fullMain + EXPANDED_SIDEBAR - RAIL)
  await expectNoHorizontalScroll(page)

  await expect(nav.getByRole('link')).toHaveCount(ADMIN_LINKS.length)
  const audit = nav.getByRole('link', { name: 'Audit log' })
  await expectMinTarget(audit)
  await audit.hover()
  await expect(page.locator('body > [data-focus]')).toContainText('Audit log')
  await expectMinTarget(page.locator(PROFILE))
  await expectMinTarget(page.getByRole('button', { name: 'Rozbalit menu' }))
  const home = page.getByRole('link', { name: /úvodní stránka/ })
  await expectMinTarget(home)
  expect(await widthOf(home.locator('img, span > span').first())).toBe(LOGO_MARK)
  const calendar = page.getByRole('navigation', { name: 'Recepce' }).getByRole('link', { name: 'Kalendář' })
  await expect(calendar).toHaveAttribute('aria-current', 'page')
  await expect(calendar).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  await page.reload()
  await expect(page.getByRole('button', { name: 'Rozbalit menu' })).toBeVisible()
  expect(await widthOf(sidebar)).toBe(RAIL)

  await page.getByRole('button', { name: 'Rozbalit menu' }).click()
  await expect.poll(() => widthOf(sidebar)).toBe(EXPANDED_SIDEBAR)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sbalit menu' })).toBeVisible()
  expect(await widthOf(sidebar)).toBe(EXPANDED_SIDEBAR)
})

test('a short window: the rail keeps the active link in sight and fades the edge with more behind it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.addInitScript(() => {
    localStorage.setItem('bts-staff-rail', 'collapsed')
  })
  await openAs(page, ADMIN, '/admin/audit-log')
  const nav = page.getByRole('navigation', { name: 'Hlavní navigace' })
  const active = nav.getByRole('link', { name: 'Audit log' })
  await expect(active).toHaveAttribute('aria-current', 'page')
  await expect(active).toBeInViewport({ ratio: 1 })
  await expectMinTarget(active)
  const links = page.locator('[data-rail-scroll]')
  const mask = () => links.evaluate((box) => getComputedStyle(box).maskImage)
  await expect.poll(mask).toMatch(/^linear-gradient\(rgba\(0, 0, 0, 0\)/)
  await expect(links).toHaveCSS('scrollbar-width', 'none')

  await links.evaluate((box) => {
    box.scrollTop = 0
  })
  await expect.poll(mask).toMatch(/rgba\(0, 0, 0, 0\)\)$/)
  await nav.getByRole('link', { name: 'Personál' }).click()
  await expect(page).toHaveURL(/\/admin\/staff/)
  await expect(nav.getByRole('link', { name: 'Personál' })).toBeInViewport({ ratio: 1 })
})

test('the rail: an item grows out of it, over the page, on hover and on keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.addInitScript(() => {
    localStorage.setItem('bts-staff-rail', 'collapsed')
  })
  await openAs(page, ADMIN, '/admin/audit-log')
  const nav = page.getByRole('navigation', { name: 'Hlavní navigace' })
  const links = page.locator('[data-rail-scroll]')
  const grown = page.locator('body > [data-focus]')
  const main = page.getByRole('main')
  const active = nav.getByRole('link', { name: 'Audit log' })
  await expect(active).toHaveAttribute('aria-current', 'page')
  // Measured once the list has replaced its skeleton (whose rows are hidden from the role query): the rows' arrival is
  // the only thing that may change the page's height here.
  await expect(page.getByRole('table', { name: 'Audit log' }).getByRole('row').nth(1)).toBeVisible()
  const mainBefore = await main.boundingBox()

  await active.hover()
  await expect(grown).toContainText('Audit log')
  const iconOf = (scope: Locator) => scope.locator('svg').first().boundingBox()
  expect(await iconOf(grown)).toEqual(await iconOf(active))
  await expect(grown).toHaveCSS('height', '44px')
  await expectThemeColour(grown, 'backgroundColor', 'palette-accentTint')
  await expectThemeColour(grown, 'color', 'palette-accentStrong')
  expect(await main.boundingBox()).toEqual(mainBefore)
  await expect(page.getByRole('tooltip')).toHaveCount(0)

  const staff = nav.getByRole('link', { name: 'Personál' })
  await staff.hover()
  await expect(grown).toContainText('Personál')
  await expectThemeColour(grown, 'color', 'palette-text-primary')
  await expect.poll(async () => (await grown.boundingBox())?.width ?? 0).toBeGreaterThan(RAIL)
  expect(await main.boundingBox()).toEqual(mainBefore)
  const box = await grown.boundingBox()
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) - 8, (box?.y ?? 0) + 22, { steps: 5 })
  await expect(grown).toContainText('Personál')
  await page.mouse.down()
  await page.mouse.up()
  await expect(page).toHaveURL(/\/admin\/staff/)
  await expect(staff).toHaveAttribute('aria-current', 'page')
  await page.mouse.move(640, 500)
  await expect(grown).toHaveCount(0)

  await staff.focus()
  await page.keyboard.press('Shift+Tab')
  const focused = page.locator(':focus')
  await expect(grown).toHaveAttribute('data-focus', 'true')
  await links.evaluate((box_) => {
    box_.scrollTop -= 20
  })
  await expect.poll(async () => (await grown.boundingBox())?.y).toBe((await focused.boundingBox())?.y)
  await page.keyboard.press('Escape')
  await expect(grown).toHaveCount(0)
})

for (const rail of [false, true])
  test(`signing out takes the profile menu, ${rail ? 'on the rail' : 'in the expanded sidebar'}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    if (rail)
      await page.addInitScript(() => {
        localStorage.setItem('bts-staff-rail', 'collapsed')
      })
    await openAs(page, ADMIN, '/customers')
    const profile = page.locator(PROFILE)
    await expect(profile).toBeVisible()
    await expect(page.getByRole('button', { name: 'Odhlásit se' })).toHaveCount(0)
    await expect(profile).toHaveAttribute('aria-expanded', 'false')
    await expectMinTarget(profile)

    await profile.click()
    const signOut = page.getByRole('menuitem', { name: 'Odhlásit se' })
    await expect(signOut).toBeInViewport({ ratio: 1 })
    await expectMinTarget(signOut)
    await page.keyboard.press('Escape')
    await expect(signOut).toHaveCount(0)
    await expect(profile).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(signOut).toBeFocused()
    await page.mouse.click(800, 300)
    await expect(signOut).toHaveCount(0)

    await profile.click()
    await signOut.click()
    await page.waitForURL(/\/$/)
    await expect(page.getByRole('button', { name: 'Přihlásit se' })).toBeVisible()
  })

test('768 px: the wrapping bar stays, no menu button', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await openAs(page, RECEPTION, '/customers')
  await expect(menuButton(page)).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Recepce' }).getByRole('link')).toHaveCount(DESK_LINKS.length)
  await expect(page.locator(PROFILE)).toBeVisible()
})

// A page longer than the window: the sticky sidebar is one window tall, so the column under it is painted by the shell.
for (const scheme of ['light', 'dark'] as const)
  test(`1366 px, ${scheme}: the sidebar's paper runs down the whole column, expanded and on the rail`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1366, height: 500 })
    await openAs(page, ADMIN, '/admin/look')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await pageSettled(page)
    const sidebar = page.locator('aside').first()
    const column = await page.evaluate(() => {
      const shell = document.querySelector('aside')?.parentElement
      return {
        shell: shell?.getBoundingClientRect().height ?? 0,
        page: document.documentElement.scrollHeight,
        window: window.innerHeight,
      }
    })
    expect(column.page).toBeGreaterThan(column.window)
    expect(Math.round(column.shell)).toBe(column.page)
    const paper = await sidebar.evaluate((aside) => getComputedStyle(aside).backgroundColor)
    const fill = () =>
      sidebar.evaluate((aside) => {
        const style = aside.parentElement ? getComputedStyle(aside.parentElement) : null
        return { size: style?.backgroundSize, image: style?.backgroundImage }
      })
    expect(await fill()).toEqual({ size: `${String(EXPANDED_SIDEBAR)}px 100%`, image: expect.stringContaining(paper) })

    await page.getByRole('button', { name: 'Sbalit menu' }).click()
    await expect.poll(async () => (await fill()).size).toBe(`${String(RAIL)}px 100%`)
    await page.getByRole('button', { name: 'Rozbalit menu' }).click()
    await expect.poll(async () => (await fill()).size).toBe(`${String(EXPANDED_SIDEBAR)}px 100%`)
  })
