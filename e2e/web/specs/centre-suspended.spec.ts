import { expect, type Page, test } from '@playwright/test'

import { cssVar, expectNoHorizontalScroll, failOnDialog, hexToRgb } from '../support/page.ts'
import { centreHostGet } from '../support/platform.ts'
import { centreApi, centreUrl } from '../support/stack.ts'

// PLT-2: the address of a suspended centre (docs/superpowers/specs/2026-10-30-platform-administration-design.md §5)
// on the real stack. The api answers every centre route with 503 CENTRE_SUSPENDED before authentication, except the
// centre context and the public files; the web boots into one sentence in the centre's own look
// (screen-centre-suspended: logo or initials, the name as h1, the sentence).
// Seed: api `npm run seed` — zapad "Sportcentrum Západ", suspended since 2026-10-01, no logo, accent #B4532A.

const ZAPAD = { slug: 'zapad', name: 'Sportcentrum Západ', initials: 'SZ', accent: '#B4532A', onAccent: '#FFFFFF' }
const SENTENCE = 'Rezervace v tomto centru jsou nyní nedostupné.'

const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'desktop', width: 1440, height: 900 },
] as const

const expectSuspendedView = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1, name: ZAPAD.name })).toBeVisible()
  await expect(page.getByText(SENTENCE, { exact: true })).toBeVisible()
}

test.describe('suspended centre web (PLT-2, screen-centre-suspended)', () => {
  for (const viewport of VIEWPORTS) {
    test(`zapad shows its initials, name and the sentence in its own look at ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const dialogs = failOnDialog(page)
      await page.goto(centreUrl(ZAPAD.slug, '/'))
      await expectSuspendedView(page)

      // .cu-logo-lg: no uploaded logo, so the initials on the centre's accent (MUI cssVariables carry the look).
      const mark = page.getByText(ZAPAD.initials, { exact: true })
      await expect(mark).toBeVisible()
      expect(await cssVar(page, '--mui-palette-primary-main')).toBe(ZAPAD.accent)
      await expect(mark).toHaveCSS('background-color', hexToRgb(ZAPAD.accent))
      await expect(mark).toHaveCSS('color', hexToRgb(ZAPAD.onAccent))
      // Typography and size per the mockup: .t-page 22/700, .cap 13/400, .cu-logo-lg 56 px with a 16 px radius.
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toHaveCSS('font-size', '22px')
      await expect(heading).toHaveCSS('font-weight', '700')
      await expect(heading).toHaveCSS('font-family', /Manrope/)
      await expect(page.getByText(SENTENCE)).toHaveCSS('font-size', '13px')
      await expect(mark).toHaveCSS('width', '56px')
      await expect(mark).toHaveCSS('border-radius', '16px')

      // Composition: one centred column, the mark above the heading above the sentence; nothing else to act on.
      const [markBox, headingBox, sentenceBox] = await Promise.all([
        mark.boundingBox(),
        page.getByRole('heading', { level: 1 }).boundingBox(),
        page.getByText(SENTENCE).boundingBox(),
      ])
      expect(markBox && headingBox && sentenceBox).toBeTruthy()
      if (markBox && headingBox && sentenceBox) {
        expect(markBox.y + markBox.height).toBeLessThanOrEqual(headingBox.y)
        expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(sentenceBox.y)
        const centre = viewport.width / 2
        for (const box of [markBox, headingBox, sentenceBox])
          expect(Math.abs(box.x + box.width / 2 - centre)).toBeLessThanOrEqual(2)
      }
      await expect(page.getByRole('button')).toHaveCount(0)
      await expect(page.getByRole('link')).toHaveCount(0)
      await expect(page).toHaveTitle(ZAPAD.name)
      await expect(page.locator('html')).toHaveAttribute('lang', 'cs')
      await expectNoHorizontalScroll(page)
      expect(dialogs).toEqual([])
    })
  }

  test('a protected route shows the same view and never redirects to the sign-in', async ({ page }) => {
    const apiCalls: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.startsWith('/api/')) apiCalls.push(url.pathname)
    })
    await page.goto(centreUrl(ZAPAD.slug, '/profile'))
    await expectSuspendedView(page)
    expect(new URL(page.url()).host).toBe(new URL(centreUrl(ZAPAD.slug, '/')).host)
    // The boot reads only the centre context script; no route that would answer 503 is asked.
    expect(apiCalls).toEqual(['/api/centre-context.js'])
  })
})

test.describe('suspended centre api (PLT-2, ADR-0033 draft)', () => {
  test('answers 503 CENTRE_SUSPENDED for /site/public, by address and by the dev path prefix', async ({ request }) => {
    for (const response of [
      await centreHostGet(request, ZAPAD.slug, '/site/public'),
      await request.get(centreApi(ZAPAD.slug, '/site/public')),
    ]) {
      expect(response.status()).toBe(503)
      expect(await response.json()).toEqual({
        statusCode: 503,
        code: 'CENTRE_SUSPENDED',
        message: 'Service unavailable.',
      })
    }
  })

  test('answers 503 before authentication: a garbage token on /me gets the suspension, not 401', async ({
    request,
  }) => {
    const response = await request.get(centreApi(ZAPAD.slug, '/me'), {
      headers: { authorization: 'Bearer not-a-token' },
    })
    expect(response.status()).toBe(503)
    expect(((await response.json()) as { code: string }).code).toBe('CENTRE_SUSPENDED')
  })

  test('still serves the centre context with suspended: true', async ({ request }) => {
    const response = await centreHostGet(request, ZAPAD.slug, '/centre-context')
    expect(response.status()).toBe(200)
    const context = (await response.json()) as { slug: string; name: string; suspended: boolean }
    expect(context).toMatchObject({ slug: ZAPAD.slug, name: ZAPAD.name, suspended: true })
  })
})
