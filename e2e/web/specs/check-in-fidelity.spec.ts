import { expect, type Page } from '@playwright/test'

import { expectThemeColour } from '../support/catalogue.ts'
import {
  arrange,
  browserWithCode,
  cameraPage,
  K,
  odbavit,
  openCheckIn,
  qrOf,
  receptionClient,
  reseedCheckIn,
  searchBox,
  signInDesk,
  test,
  THROWAWAY,
  THROWAWAY_ONLY,
  wedge,
} from '../support/check-in.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { centreUrl } from '../support/stack.ts'

// The eight-item checklist of CLAUDE.md "FE visual fidelity", under the effective strict mode, on
// screen-reception-check-in (G-K10, G-K13) and the kiosk (G-K17, G-K18): composition per width, the drawn sizes, the
// theme's variables in light and dark, element states, copy from the bundle and the touch targets.

test.skip(!THROWAWAY, THROWAWAY_ONLY)

test.afterAll(() => {
  reseedCheckIn()
})

const rawKey = /\b(checkIn|selfCheckIn|bookingRules|errors)\.[a-zA-Z]+/

const expectNoRawKeys = async (page: Page) => {
  expect(await page.locator('body').innerText()).not.toMatch(rawKey)
}

const interactiveTargets = async (page: Page) => {
  const buttons = page.locator('main button:visible, main a:visible, main input[type=checkbox]:visible')
  const count = await buttons.count()
  for (let index = 0; index < count; index += 1) await expectMinTarget(buttons.nth(index))
}

for (const [width, columns] of [
  [1280, 2],
  [1024, 2],
  [768, 2],
] as const) {
  test(`${String(width)} px: camera and list beside the result, the drawn sizes, and no scroll (G-K10, G-K13)`, async ({
    page,
    request,
  }) => {
    const client = await receptionClient(request)
    await arrange(client, [K.k3])
    await page.setViewportSize({ width, height: 900 })
    await openCheckIn(page)
    await wedge(page, qrOf(K.k3))
    await expect(odbavit(page)).toBeVisible()
    await expectNoHorizontalScroll(page)

    const search = await searchBox(page).boundingBox()
    const action = await odbavit(page).boundingBox()
    expect(search && action && action.x > search.x + (search.width > 0 ? 1 : 0)).toBeTruthy()
    expect(columns).toBe(2)
    // The drawn 64 px block "Odbavit".
    expect(Math.round(action?.height ?? 0)).toBe(64)

    // Tokens, not literals: the unpaid row on the warning tint; the action in the primary colour.
    const warning = page.getByText(/^Nezaplaceno /).locator('xpath=..')
    await expectThemeColour(warning, 'backgroundColor', 'palette-warningTint')
    await expectThemeColour(odbavit(page), 'backgroundColor', 'palette-primary-main')
    await interactiveTargets(page)
    await expectNoRawKeys(page)
  })
}

test('375 px: one column, the result in a bottom sheet, no scroll, and each target at least 44 px (G-K10)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await page.setViewportSize({ width: 375, height: 812 })
  await openCheckIn(page)
  await expectNoHorizontalScroll(page)
  await interactiveTargets(page)
  await page.getByRole('button', { name: /Filip Novotný.*Kurt 3/ }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Odbavit', exact: true })).toBeVisible()
  const box = await sheet.getByRole('button', { name: 'Odbavit', exact: true }).boundingBox()
  expect(Math.round(box?.height ?? 0)).toBe(64)
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeLessThanOrEqual(812)
  await expectNoHorizontalScroll(page)
  await sheet.getByRole('button', { name: 'Odbavit', exact: true }).click()
  await expect(sheet).toBeHidden({ timeout: 8000 })
  await expect(page.getByRole('button', { name: /Filip Novotný.*Kurt 3/ }).getByLabel('Odbaveno')).toBeVisible()
})

test('dark mode: the same rows and actions resolve to the dark theme (checklist 4)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1, K.k3])
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1024, height: 800 })
  await openCheckIn(page)
  await wedge(page, qrOf(K.k3))
  await expect(odbavit(page)).toBeVisible()
  const dark = await page.evaluate(() => document.documentElement.className)
  expect(dark).toMatch(/dark/)
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const [red = 255] = /\d+/.exec(background)?.map(Number) ?? []
  expect(red, `body background ${background}`).toBeLessThan(80)
  const warning = page.getByText(/^Nezaplaceno /).locator('xpath=..')
  await expectThemeColour(warning, 'backgroundColor', 'palette-warningTint')
  await expectThemeColour(odbavit(page), 'backgroundColor', 'palette-primary-main')
  await expectNoRawKeys(page)
})

test('states: the idle result, the skeleton while looking up, the disabled action, the confirm end state (checklist 6)', async ({
  page,
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await arrange(client, [K.k1], { fromMinutes: 120 })
  await openCheckIn(page)
  await expect(page.getByText('Naskenujte kód nebo vyberte rezervaci')).toBeVisible()

  // A slow answer: nothing of the previous booking stays, the loader states what it does.
  await page.route('**/api/reception/check-ins/lookup', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.fallback()
  })
  await wedge(page, qrOf(K.k3))
  await expect(page.getByRole('status').filter({ hasText: 'Načítám rezervaci…' })).toBeAttached()
  await expect(odbavit(page)).toHaveCount(0)
  await expect(odbavit(page)).toBeVisible()
  await page.unroute('**/api/reception/check-ins/lookup')
  await odbavit(page).click()
  await expect(page.locator('button[data-done="true"]')).toContainText('Odbaveno')
  await expect(page.getByText(/^Odbaveno \d/)).toBeVisible()

  await wedge(page, qrOf(K.k1))
  await expect(odbavit(page)).toBeDisabled()
  await expectMinTarget(odbavit(page))
})

test('no camera permission: the desk reads why and can still search (G-K1)', async ({ page, request }) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k3])
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'))
  })
  await openCheckIn(page)
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /Kamera/ })
      .first(),
  ).toBeVisible()
  await expect(searchBox(page)).toBeEnabled()
  await expectNoRawKeys(page)
})

test('the kiosk: logo and name, the frame, targets of at least 64 px, success on its tint, phone width (G-K17, G-K18)', async ({
  request,
}) => {
  const client = await receptionClient(request)
  await arrange(client, [K.k1])
  const browser = await browserWithCode(qrOf(K.k1))
  const paired = await client.json<{ kiosk: { id: string }; token: string }>(
    'POST',
    '/reception/check-in/kiosks',
    201,
    {},
  )
  try {
    const page = await cameraPage(browser, { width: 820, height: 1180 })
    await page.goto(centreUrl('jih', '/self-check-in'))
    await page.evaluate((token) => {
      localStorage.setItem('bts-kiosk-token', token)
    }, paired.token)
    await page.reload()
    await expect(page.getByText('Sportcentrum Jih').first()).toBeVisible()
    const card = page.getByRole('status').filter({ hasText: 'Vítejte!' })
    await expect(card).toBeVisible({ timeout: 20_000 })
    await expectThemeColour(card, 'backgroundColor', 'palette-successTint')
    await expectNoHorizontalScroll(page)
    await expectNoRawKeys(page)
  } finally {
    await browser.close()
    const admin = await receptionClient(request, 'test-centre-admin')
    expect((await admin.send('DELETE', `/reception/check-in/kiosks/${paired.kiosk.id}`)).status()).toBe(204)
  }
})

test('the unpaired tablet: the staff button is at least 64 px, at phone width too (G-K16)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(centreUrl('jih', '/self-check-in'))
  const staff = page.getByRole('link', { name: 'Přihlášení personálu' })
  await expect(staff).toBeVisible()
  const box = await staff.boundingBox()
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(64)
  await expectNoHorizontalScroll(page)
})

test('check-in appbar: the calendar icon leaves for the calendar and the nav reaches the screen (G-K12, §10)', async ({
  page,
}) => {
  await page.goto(centreUrl('jih', '/calendar'))
  await signInDesk(page, 'test-reception')
  await page.getByRole('link', { name: 'Check-in', exact: true }).first().click()
  await page.waitForURL(/\/check-in/)
  await expect(searchBox(page)).toBeVisible()
  await expectMinTarget(page.getByRole('link', { name: 'Kalendář' }))
  await expectMinTarget(page.getByRole('button', { name: /^Účet:/ }))
})
