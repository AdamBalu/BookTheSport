import { expect, type Locator, type Page, test } from '@playwright/test'

// Platform foundation (docs/superpowers/plans/2026-10-29-platform-foundation.md, Task 5) on the real stack:
// the centre is resolved from the address (XC-4) and its design is applied before the bundle paints (ARC-4),
// centre content is escaped (XC-19), the layout holds at phone/tablet/desktop (XC-24), the language follows the
// centre (NFR-7), a real Keycloak login returns to the centre subdomain, and the shared dropdown and date picker
// (ARC-6, screen-component-dropdown / screen-component-date-picker) open as the mockup draws them.
// Seed: api `npm run seed` (centres jih, sever, skript). Showcase: /dev/components (dev server only).

const PORT = process.env.E2E_WEB_PORT ?? '5173'
const centreUrl = (slug: string | null, path: string) => `http://${slug ? `${slug}.` : ''}localhost:${PORT}${path}`

const SHOWCASE = '/dev/components'
const MIN_TARGET = 44

const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
] as const

const CENTRES = [
  {
    slug: 'jih',
    name: 'Sportcentrum Jih',
    accent: '#0F7C6E',
    accentRgb: 'rgb(15, 124, 110)',
    lang: 'cs',
    heading: 'Sdílené komponenty',
  },
  {
    slug: 'sever',
    name: 'Sportcentrum Sever',
    accent: '#1D4ED8',
    accentRgb: 'rgb(29, 78, 216)',
    lang: 'en',
    heading: 'Shared components',
  },
] as const

const SKRIPT_NAME = 'Sportcentrum <script>alert(1)</script>'

const failOnDialog = (page: Page) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  return dialogs
}

const cssVar = (page: Page, name: string) =>
  page.evaluate((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(), name)

const expectMinTarget = async (locator: Locator) => {
  const box = await locator.boundingBox()
  expect(box, 'element is rendered').not.toBeNull()
  // Sub-pixel layout (entry animations, fractional spacing) may report 43.99998 for a 44 px box.
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
  expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
}

const expectAllTargets = async (scope: Locator) => {
  for (const control of await scope.getByRole('button').all()) {
    if (await control.isVisible()) await expectMinTarget(control)
  }
}

const expectNoHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

// The sheet rises 8 px on entry; poll until it has settled on the bottom edge, full width.
const expectBottomSheet = async (sheet: Locator, width: number, height: number) => {
  await expect
    .poll(async () => {
      const box = await sheet.boundingBox()
      return box ? [Math.round(box.x), Math.round(box.width), Math.round(box.y + box.height)] : null
    })
    .toEqual([0, width, height])
}

const loginThroughKeycloak = async (page: Page, user: string) => {
  await page.waitForURL(/\/realms\/bookthesport\/protocol\/openid-connect\/auth/)
  await page.locator('#username').fill(user)
  await page.locator('#password').fill(user)
  await page.locator('#kc-login').click()
}

test.describe('centre branding (XC-4, ARC-4, NFR-7, XC-24)', () => {
  for (const centre of CENTRES) {
    for (const viewport of VIEWPORTS) {
      test(`${centre.slug} boots in its own design at ${viewport.name} ${viewport.width.toString()} px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const dialogs = failOnDialog(page)
        await page.goto(centreUrl(centre.slug, SHOWCASE))

        await expect(page.getByRole('heading', { level: 1, name: centre.heading })).toBeVisible()
        await expect(page).toHaveTitle(centre.name)
        await expect(page.locator('html')).toHaveAttribute('lang', centre.lang)
        expect(await cssVar(page, '--mui-palette-primary-main')).toBe(centre.accent)

        // A token-styled mark resolves to the centre accent: the leading icon of the activity trigger.
        const sport = page.getByRole('button', { name: /^Sport/ }).first()
        await expect(sport.locator('svg').first()).toHaveCSS('color', centre.accentRgb)

        await expectNoHorizontalScroll(page)
        await expectAllTargets(page.locator('main, #root').first())
        expect(dialogs).toEqual([])
      })
    }
  }

  test('the centre context script loads before the bundle and carries the centre', async ({ page }) => {
    const scripts: string[] = []
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname)
    })
    await page.goto(centreUrl('jih', SHOWCASE))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    expect(scripts).toContain('/api/centre-context.js')
    // Classic blocking script in <head>, before the module bundle.
    const order = await page.evaluate(() =>
      [...document.querySelectorAll('script[src]')].map(
        (s) => new URL(s.getAttribute('src') ?? '', location.href).pathname,
      ),
    )
    const bundle = order.indexOf('/src/main.tsx')
    expect(bundle).toBeGreaterThan(0)
    expect(order.indexOf('/api/centre-context.js')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('/api/centre-context.js')).toBeLessThan(bundle)
    const slug = await page.evaluate(
      () => (window as unknown as { __CENTRE_CONTEXT__?: { slug: string } }).__CENTRE_CONTEXT__?.slug,
    )
    expect(slug).toBe('jih')
  })

  test('a stored language choice wins over the centre default (NFR-7)', async ({ page }) => {
    // Nothing in the app writes the override yet (the customer-facing switch belongs to a later card);
    // the boot reads it from localStorage `bts-language`.
    await page.addInitScript(() => {
      window.localStorage.setItem('bts-language', 'cs')
    })
    await page.goto(centreUrl('sever', SHOWCASE))
    await expect(page.getByRole('heading', { level: 1, name: 'Sdílené komponenty' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'cs')
    // The design stays the centre's.
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#1D4ED8')
  })
})

test.describe('centre content is escaped (XC-19)', () => {
  test('the skript centre name renders as text and never runs', async ({ page }) => {
    const dialogs = failOnDialog(page)
    await page.goto(centreUrl('skript', '/demo'))
    await loginThroughKeycloak(page, 'test-products-admin')

    await page.waitForURL(centreUrl('skript', '/demo'))
    const appBarTitle = page.getByRole('banner').getByRole('heading', { level: 1 })
    await expect(appBarTitle).toHaveText(SKRIPT_NAME)
    await expect(page).toHaveTitle(SKRIPT_NAME)
    expect(await page.getByRole('banner').locator('script').count()).toBe(0)
    expect(dialogs).toEqual([])
  })
})

test.describe('sign-in on a centre subdomain', () => {
  test('test-products-admin signs in through Keycloak, returns to jih and /demo loads through /api', async ({
    page,
  }) => {
    await page.goto(centreUrl('jih', '/demo'))
    await loginThroughKeycloak(page, 'test-products-admin')

    const items = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.startsWith('/api/demo/items') && response.request().method() === 'GET',
    )
    await page.waitForURL(centreUrl('jih', '/demo'))
    const response = await items
    expect(response.status()).toBe(200)
    expect(new URL(response.url()).host).toBe(`jih.localhost:${PORT}`)
    expect(response.request().headers().authorization).toMatch(/^Bearer /)
    await expect(page.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText('Sportcentrum Jih')
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#0F7C6E')
  })
})

test.describe('no centre at the address (XC-4, screen-centre-not-found)', () => {
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
    test(`bare localhost shows Centre not found at ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.goto(centreUrl(null, '/'))

      const title = page.getByRole('heading', { level: 1, name: 'Centrum nenalezeno' })
      await expect(title).toBeVisible()
      await expect(page.getByText('Na této adrese žádné sportovní centrum není.', { exact: false })).toBeVisible()
      // Base design, no centre branding, no navigation.
      await expect(page).toHaveTitle('BookTheSport')
      await expect(page.getByRole('banner')).toHaveCount(0)
      await expect(page.getByRole('navigation')).toHaveCount(0)
      expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#0F7C6E')

      // The block is centred on the canvas, max 320 px on phones and 420 px from sm.
      const block = title.locator('xpath=..')
      const box = await block.boundingBox()
      expect(box).not.toBeNull()
      if (box) {
        expect(box.width).toBeLessThanOrEqual(viewport.width < 600 ? 320 : 420)
        expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(2)
        expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThanOrEqual(viewport.height * 0.1)
      }
      const badge = block.locator('> *').first()
      const badgeBox = await badge.boundingBox()
      expect(badgeBox?.width).toBe(64)
      expect(badgeBox?.height).toBe(64)
      await expectNoHorizontalScroll(page)
    })
  }

  test('an unknown subdomain is not a centre either', async ({ page }) => {
    await page.goto(centreUrl('nope', '/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Centrum nenalezeno' })).toBeVisible()
  })
})

test.describe('shared dropdown open states (ARC-6, screen-component-dropdown)', () => {
  test('desktop: popover with checked choice and a disabled option with its reason', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(centreUrl('jih', SHOWCASE))

    const trigger = page.getByRole('button', { name: /^Sport/ })
    const triggerBox = await trigger.boundingBox()
    await trigger.click()
    await expect(page.locator('button[aria-expanded="true"]')).toHaveCount(1)
    const listbox = page.getByRole('listbox')
    await expect(listbox).toBeVisible()
    // A popover under the trigger, not a sheet.
    const listBox = await listbox.boundingBox()
    expect(listBox?.width ?? 0).toBeLessThan(400)
    expect(listBox?.y ?? 0).toBeGreaterThan(triggerBox?.y ?? 0)

    const selected = listbox.getByRole('option', { name: 'Squash' })
    await expect(selected).toHaveAttribute('aria-selected', 'true')
    await expect(selected).toHaveCSS('color', 'rgb(11, 94, 84)')
    const disabled = listbox.getByRole('option', { name: /Beach volejbal/ })
    await expect(disabled).toHaveAttribute('aria-disabled', 'true')
    await expect(disabled).toContainText('mimo sezónu')
    for (const option of await listbox.getByRole('option').all()) await expectMinTarget(option)

    await disabled.click({ force: true })
    await expect(selected).toHaveAttribute('aria-selected', 'true')

    // Keyboard: Esc closes; reopened, the active option is the current choice, arrows move, Enter picks.
    await page.keyboard.press('Escape')
    await expect(listbox).toBeHidden()
    await page.mouse.move(0, 0)
    await trigger.click()
    await expect(listbox).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(listbox).toBeHidden()
    await expect(page.getByRole('button', { name: /^Sport/ })).toHaveText(/Badminton/)
  })

  test('desktop: court popover lists the free courts with attribute icons', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(centreUrl('jih', SHOWCASE))

    await page.getByRole('button', { name: /^Kurt/ }).click()
    const listbox = page.getByRole('listbox')
    await expect(page.getByText('Volné kurty v tento čas')).toBeVisible()
    await expect(listbox.getByRole('option')).toHaveText([/Kurt 3/, /Kurt 4/, /Kurt 1/])
    await expect(listbox.getByRole('option', { name: /Kurt 3/ }).getByRole('img', { name: 'Koberec' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(listbox).toBeHidden()
  })

  test('phone: the court choice opens as a bottom sheet with a confirm button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(centreUrl('jih', SHOWCASE))

    await page.getByRole('button', { name: /^Kurt/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Vyberte kurt' })
    await expect(sheet).toBeVisible()
    await expect(sheet).toHaveAttribute('aria-modal', 'true')
    await expect(sheet.getByText('Sobota 1. 11. · 15:00–16:00 · stejná cena')).toBeVisible()
    await expectBottomSheet(sheet, 375, 812)

    await expect(sheet.getByRole('button', { name: 'Potvrdit Kurt 3' })).toBeVisible()
    await sheet.getByRole('option', { name: /Kurt 4/ }).click()
    const confirm = sheet.getByRole('button', { name: 'Potvrdit Kurt 4' })
    await expect(confirm).toBeVisible()
    await expectAllTargets(sheet)
    for (const option of await sheet.getByRole('option').all()) await expectMinTarget(option)
    await confirm.click()
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('button', { name: /^Kurt/ })).toHaveText(/Kurt 4/)
  })
})

test.describe('shared date picker open states (ARC-6, screen-component-date-picker)', () => {
  test('desktop: popover with past days faded, today outlined and availability dots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(centreUrl('jih', SHOWCASE))

    await page.getByRole('button', { name: /Jiné datum/ }).click()
    const popover = page.getByRole('dialog', { name: 'Jiné datum' })
    await expect(popover).toBeVisible()
    const grid = popover.getByRole('grid')

    const today = grid.locator('[role="gridcell"][aria-current="date"]')
    await expect(today).toHaveCount(1)
    await expect(today).toHaveCSS('box-shadow', /0px 0px 0px 1\.5px inset/)
    await expectMinTarget(today)

    const past = grid.locator('[role="gridcell"][disabled]')
    if ((await past.count()) > 0) {
      await expect(past.first()).toHaveCSS('opacity', '0.4')
      await expect(page.getByRole('button', { name: 'Předchozí měsíc' })).toBeDisabled()
    }

    const free = grid.locator('[data-availability="free"] .dot').first()
    const soldOut = grid.locator('[data-availability="soldOut"] .dot').first()
    await expect(free).toHaveCSS('background-color', 'rgb(15, 124, 110)')
    await expect(soldOut).toHaveCSS('background-color', 'rgb(227, 232, 237)')
    await expect(popover.getByText('Volno', { exact: true })).toBeVisible()
    await expect(popover.getByText('Plno', { exact: true })).toBeVisible()
    await expectAllTargets(popover)

    await page.getByRole('button', { name: 'Další měsíc' }).click()
    await grid.locator('[data-availability="free"]').first().click()
    await expect(popover).toBeHidden()
  })

  test('phone: bottom sheet holds the choice until the confirm button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(centreUrl('jih', SHOWCASE))

    await page.getByRole('button', { name: /Jiné datum/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Vyberte den' })
    await expect(sheet).toBeVisible()
    await expectBottomSheet(sheet, 375, 812)

    await page.getByRole('button', { name: 'Další měsíc' }).click()
    const day = sheet.locator('[data-availability="free"]').first()
    await day.click()
    const confirm = sheet.getByRole('button', { name: /^Zobrazit / })
    await expect(confirm).toBeVisible()
    await expectAllTargets(sheet)
    await confirm.click()
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('button', { name: /^Datum: / })).toBeVisible()
  })

  test('range: the first click sets the start, the second the end, the days between are tinted', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(centreUrl('jih', SHOWCASE))

    const grid = page.getByRole('grid').last()
    await page.getByRole('button', { name: 'Další měsíc' }).last().click()
    const days = grid.locator('[role="gridcell"]:not([disabled])[aria-label]')
    await days.nth(9).click()
    await expect(page.getByLabel('Platí od')).not.toHaveValue('')
    await expect(page.getByLabel('Platí do')).toHaveValue('')
    await days.nth(13).click()
    await expect(page.getByLabel('Platí do')).not.toHaveValue('')

    await expect(grid.locator('[data-range="start"]')).toHaveCount(1)
    await expect(grid.locator('[data-range="end"]')).toHaveCount(1)
    await expect(grid.locator('[data-range="middle"]')).toHaveCount(3)
    await expect(grid.locator('[data-range="middle"]').first()).toHaveCSS('background-color', 'rgb(238, 247, 245)')
    await expect(page.getByText('5 dní')).toBeVisible()
    await expectMinTarget(page.getByRole('button', { name: 'Použít' }))
  })
})
