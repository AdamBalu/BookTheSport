import { fileURLToPath } from 'node:url'

import { type APIRequestContext, type Browser, expect, type Locator, type Page, test } from '@playwright/test'

import { cssVar, expectMinTarget, expectNoHorizontalScroll, failOnDialog } from '../support/page.ts'
import {
  accessToken,
  centreApi,
  centreUrl,
  KEYCLOAK_AUTH_URL,
  signInStaff,
  signInThroughKeycloak,
} from '../support/stack.ts'

// Centre look (docs/superpowers/plans/2026-10-29-centre-look.md, Task QE; design §10 QE) on the real stack: the
// served palette and font pair drive every surface (TEN-1, TEN-2), contrast is checked on the api (TEN-3), the look is
// in place before first paint (TEN-4), public details with map, texts and photos (TEN-6), the look and details editors
// (ADM-3), centre text stays text (XC-19), two brandings at phone/tablet/desktop (XC-24), and the Keycloak pages in
// the centre's look with the base design on an error page.
// Seed: api `npm run seed` (jih: logo, photos, texts, map point; sever: yellow accent, Outfit · Inter, address and phone
// only; skript: hostile name and tagline; test-centre-admin at jih, test-sever-admin at sever). Writes go to sever
// (no logo, no photos, no texts in the seed), so a run never deletes a seeded jih Document; every mutating describe
// restores the seed look and details through the api afterwards. The terms version is not restorable: it only grows.

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))

const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1280, height: 900 },
] as const

const KEYCLOAK_AUTH = 'http://localhost:8180/realms/bookthesport/protocol/openid-connect/auth'

// The base design (docs/design-language.md §7), what a page without a centre shows.
const BASE = { accent: '#0F7C6E', canvas: 'rgb(247, 249, 251)', name: 'BookTheSport' }

type Scheme = { accent: string; onAccent: string; accentInk: string }
type CentreContext = {
  name: string
  look: { fontPair: string; logo: { url: string } | null; palette: { light: Scheme; dark: Scheme } }
}

const SEED_LOOK = {
  jih: {
    accent: '#0F7C6E',
    secondary: '#F2C14E',
    fontPair: 'manrope',
    logoDocumentId: 'd0c00000-0000-4000-8000-000000000001',
  },
  sever: { accent: '#F5D547', secondary: '#1D4ED8', fontPair: 'outfit_inter', logoDocumentId: null },
} as const

const SEVER_SEED_DETAILS = {
  tagline: null,
  description: null,
  addressStreet: 'Severná 8',
  addressPostalCode: '811 01',
  addressCity: 'Bratislava',
  addressNote: null,
  latitude: null,
  longitude: null,
  contactPhone: '+421220900100',
  contactEmail: null,
  termsText: null,
  rulesText: null,
  privacyText: null,
}

const CENTRES = {
  jih: { slug: 'jih', name: 'Sportcentrum Jih', heading: '"Manrope Variable"', admin: 'test-centre-admin' },
  sever: { slug: 'sever', name: 'Sportcentrum Sever', heading: '"Outfit Variable"', admin: 'test-sever-admin' },
} as const

const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16)
  return `rgb(${String(n >> 16)}, ${String((n >> 8) & 0xff)}, ${String(n & 0xff)})`
}

const centreContext = async (request: APIRequestContext, slug: string) => {
  const response = await request.get(centreApi(slug, '/centre-context'))
  expect(response.ok()).toBe(true)
  return (await response.json()) as CentreContext
}

// Keycloak refuses a second sign-in of one account within the same second (spec header of playwright.config.ts);
// the restore right after a browser sign-in of the same admin may hit that, so it waits and tries again.
const adminToken = async (request: APIRequestContext, user: string) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await accessToken(request, user, { staff: true })
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }
}

const restoreSeed = async (request: APIRequestContext, slug: 'jih' | 'sever') => {
  const token = await adminToken(request, CENTRES[slug].admin)
  const headers = { authorization: `Bearer ${token}` }
  const look = await request.put(centreApi(slug, '/site/look'), { headers, data: SEED_LOOK[slug] })
  expect(look.status(), `restore ${slug} look`).toBe(200)
  if (slug !== 'sever') return
  const details = await request.put(centreApi(slug, '/site/details'), { headers, data: SEVER_SEED_DETAILS })
  expect(details.status(), 'restore sever details').toBe(200)
  const site = (await (await request.get(centreApi(slug, '/site'), { headers })).json()) as { photos: { id: number }[] }
  for (const photo of site.photos) {
    const removed = await request.delete(centreApi(slug, `/site/photos/${String(photo.id)}`), { headers })
    expect(removed.status()).toBe(204)
  }
}

const expectTargets = async (scope: Locator) => {
  for (const control of await scope.locator('button, a[href], [role="button"], select').all()) {
    if (await control.isVisible()) await expectMinTarget(control)
  }
}

// TEN-1: every opaque colour a visible element paints resolves to a value of the theme's palette variables
// (`--mui-palette-*`, cssVariables: true), so no component carries a colour of its own.
const expectOnlyPaletteColours = async (scope: Locator) => {
  const stray = await scope.evaluate((root) => {
    const rgbOf = (value: string) => {
      const probe = document.createElement('i')
      probe.style.color = value
      document.body.append(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      return resolved
    }
    const style = getComputedStyle(document.documentElement)
    const palette = new Set<string>()
    for (const sheet of [...document.styleSheets]) {
      let rules: CSSRuleList
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of [...rules]) {
        if (!(rule instanceof CSSStyleRule)) continue
        for (const property of [...rule.style]) {
          if (!property.startsWith('--mui-palette-')) continue
          const value = style.getPropertyValue(property).trim()
          if (/^(#|rgb)/.test(value)) palette.add(rgbOf(value))
        }
      }
    }
    const out: string[] = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || element.offsetParent === null) continue
      if (element.closest('[data-look-preview], svg, img')) continue
      const computed = getComputedStyle(element)
      const paints = [computed.backgroundColor]
      if (
        element.childNodes.length > 0 &&
        [...element.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())
      )
        paints.push(computed.color)
      for (const paint of paints) {
        if (!paint.startsWith('rgb(')) continue
        if (!palette.has(paint)) out.push(`${element.tagName}.${element.className.slice(0, 40)}: ${paint}`)
      }
    }
    return out
  })
  expect(stray, 'colours outside the theme palette').toEqual([])
}

// A staff member opens `path` at the centre and signs in with password and OTP on the way.
const openAsStaff = async (page: Page, slug: 'jih' | 'sever', path: string) => {
  await page.goto(centreUrl(slug, path))
  await signInStaff(page, CENTRES[slug].admin)
  await page.waitForURL(centreUrl(slug, path))
}

const guestPage = async (browser: Browser, slug: string, path = '/') => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(centreUrl(slug, path))
  return page
}

test.describe('public home in the centre look (TEN-1, TEN-2, TEN-6, XC-24)', () => {
  // The seed leaves jih's map empty (the api renders it on a details save): save jih's own details once, unchanged,
  // so the map exists. Same text, so the terms version stays.
  test.beforeAll(async ({ request }) => {
    const token = await adminToken(request, 'test-centre-admin')
    const headers = { authorization: `Bearer ${token}` }
    const site = (await (await request.get(centreApi('jih', '/site'), { headers })).json()) as {
      details: Record<string, unknown> & { mapImage: unknown }
    }
    if (site.details.mapImage !== null) return
    const { mapImage: _map, termsVersion: _version, termsUpdatedAt: _updated, ...details } = site.details
    const saved = await request.put(centreApi('jih', '/site/details'), { headers, data: details })
    expect(saved.status(), 'jih details save renders the map').toBe(200)
  })

  test('jih shows its logo, photos, map with attribution, contacts and texts in its palette and font', async ({
    page,
    request,
  }) => {
    const dialogs = failOnDialog(page)
    const context = await centreContext(request, 'jih')
    const site = (await (await request.get(centreApi('jih', '/site/public'))).json()) as {
      location: { latitude: number; longitude: number }
      mapImage: { url: string } | null
    }
    await page.goto(centreUrl('jih', '/'))

    const heading = page.getByRole('heading', { level: 1, name: 'Sportcentrum Jih' })
    await expect(heading).toBeVisible()
    await expect(heading).toHaveCSS('font-family', /^"Manrope Variable"/)
    await expect(page.getByText('Squash, badminton, padel a tenis v Brně-Jihu')).toBeVisible()
    await expect(
      page.getByText(/^Squash, badminton, padel, tenis, stolní tenis a pickleball pod jednou střechou/),
    ).toBeVisible()
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe(context.look.palette.light.accent)
    expect(await cssVar(page, '--mui-palette-accentInk')).toBe(context.look.palette.light.accentInk)

    // TEN-2: the uploaded logo replaces the initials, with its size set (no shift).
    const logos = page.locator(`img[src="${context.look.logo?.url ?? ''}"]`)
    await expect(logos.first()).toBeVisible()
    await expect(logos.first()).toHaveAttribute('width', /\d+/)

    // TEN-6: photos in sortOrder, the static map with its attribution and a navigation link, contacts, texts.
    const photos = page.getByRole('region', { name: 'Fotografie centra' })
    await expect(photos.getByRole('img', { name: 'Fotografie centra 1 z 3' })).toBeVisible()
    await page.getByRole('button', { name: 'Další fotografie' }).click()
    await expect(photos.getByRole('img', { name: 'Fotografie centra 2 z 3' })).toBeInViewport()
    expect(site.mapImage, 'jih has a map image (rendered on a details save)').not.toBeNull()
    await expect(page.getByRole('img', { name: 'Mapa s polohou centra' })).toHaveAttribute(
      'src',
      site.mapImage?.url ?? '',
    )
    await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/copyright',
    )
    await expect(page.getByRole('link', { name: 'Navigovat' })).toHaveAttribute(
      'href',
      `https://mapy.com/fnc/v1/route?end=${String(site.location.longitude)},${String(site.location.latitude)}`,
    )
    await expect(page.getByText('Jižní 1234/5')).toBeVisible()
    await expect(page.getByText('639 00 Brno · parkování zdarma')).toBeVisible()
    // XC-19: contacts are plain links, nothing from the stored value becomes a header or a parameter.
    await expect(page.getByRole('link', { name: '+420 500 100 200' })).toHaveAttribute('href', 'tel:+420500100200')
    await expect(page.getByRole('link', { name: 'recepce@sportcentrum-jih.cz' })).toHaveAttribute(
      'href',
      'mailto:recepce@sportcentrum-jih.cz',
    )
    // Accent-coloured text uses accentInk (ADR-0024 R2), the guest's way in is a text button.
    await expect(page.getByRole('button', { name: 'Přihlásit se' })).toHaveCSS(
      'color',
      rgb(context.look.palette.light.accentInk),
    )

    await page.getByRole('link', { name: 'Obchodní podmínky a storno pravidla' }).first().click()
    await page.waitForURL(centreUrl('jih', '/terms'))
    await expect(page.getByRole('heading', { level: 1, name: 'Obchodní podmínky a storno pravidla' })).toBeVisible()
    await expect(page.getByText(/^Verze \d+ · platí od \d{1,2}\. \d{1,2}\. \d{4}$/)).toBeVisible()
    await expect(page.getByText(/Rezervace je platná po zaplacení/)).toBeVisible()
    await page.goto(centreUrl('jih', '/rules'))
    await expect(page.getByRole('heading', { level: 1, name: 'Provozní řád' })).toBeVisible()
    await expect(page.getByText(/^Vstup na kurty je povolen/)).toBeVisible()
    expect(dialogs).toEqual([])
  })

  test('sever shows its yellow look, Outfit headings and only the data it has (empty states)', async ({
    page,
    request,
  }) => {
    const context = await centreContext(request, 'sever')
    expect(context.look.palette.light.accent).toBe('#F5D547')
    await page.goto(centreUrl('sever', '/'))

    const heading = page.getByRole('heading', { level: 1, name: 'Sportcentrum Sever' })
    await expect(heading).toBeVisible()
    await expect(heading).toHaveCSS('font-family', /^"Outfit Variable"/)
    await expect(page.getByText('Severná 8')).toBeVisible()
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#F5D547')
    expect(await cssVar(page, '--mui-palette-primary-contrastText')).toBe(context.look.palette.light.onAccent)
    // TEN-3: the light yellow never draws text; the sign-in text button is the derived ink.
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCSS(
      'color',
      rgb(context.look.palette.light.accentInk),
    )
    // No logo: the initials mark on the accent fill with the derived on-accent text.
    await expect(page.locator('main img')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Photos of the centre' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Directions' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Terms and cancellation policy' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: '+421 220 900 100' })).toHaveAttribute('href', 'tel:+421220900100')

    await page.goto(centreUrl('sever', '/terms'))
    await expect(
      page.getByText('The centre has not published this text yet. Please ask at the reception.'),
    ).toBeVisible()
  })

  test('skript name and tagline stay text on the public home (XC-19)', async ({ page }) => {
    const dialogs = failOnDialog(page)
    await page.goto(centreUrl('skript', '/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Sportcentrum <script>alert(1)</script>' })).toBeVisible()
    await expect(page.getByText('</script><img src=x onerror=alert(1)>')).toBeVisible()
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
    await expect(page).toHaveTitle('Sportcentrum <script>alert(1)</script>')
    expect(dialogs).toEqual([])
  })

  for (const centre of Object.values(CENTRES)) {
    test(`${centre.slug} public home holds at phone, tablet and desktop (XC-24, TEN-1)`, async ({ page }) => {
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await page.goto(centreUrl(centre.slug, '/'))
        await expect(page.getByRole('heading', { level: 1, name: centre.name })).toBeVisible()
        await expectNoHorizontalScroll(page)
        await expectTargets(page.locator('#root'))
        await expectOnlyPaletteColours(page.locator('#root'))
      }
    })
  }

  test('skript public home holds at phone width with its long name (XC-24)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(centreUrl('skript', '/'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Přihlásit se' })).toBeInViewport({ ratio: 1 })
    await expectNoHorizontalScroll(page)
  })
})

test.describe('the look is in place before the first paint (TEN-4, ARC-4)', () => {
  test('a hard reload of jih after sever paints no frame in sever or base colours, nor a swap font', async ({
    page,
  }) => {
    // Records every animation frame from the first one: before the app renders, only the shared base canvas;
    // from the first frame with content on, jih's accent, its heading font already loaded, the ink on the text button.
    await page.addInitScript(() => {
      type Frame = {
        content: boolean
        primary: string
        heading: string | null
        fontLoaded: boolean | null
        ink: string | null
        html: string
      }
      const frames: Frame[] = []
      ;(window as unknown as { __frames: Frame[] }).__frames = frames
      const record = () => {
        const root = document.getElementById('root')
        const heading = document.querySelector('h1')
        const button = [...document.querySelectorAll('button')].find((b) => /Přihlásit se|Sign in/.test(b.textContent))
        const html = getComputedStyle(document.documentElement)
        const family = heading ? getComputedStyle(heading).fontFamily : null
        frames.push({
          content: Boolean(root && root.childElementCount > 0),
          html: html.backgroundColor,
          primary: html.getPropertyValue('--mui-palette-primary-main').trim(),
          heading: family,
          fontLoaded: family ? document.fonts.check(`700 32px ${family}`) : null,
          ink: button ? getComputedStyle(button).color : null,
        })
        if (frames.length < 400) requestAnimationFrame(record)
      }
      requestAnimationFrame(record)
    })

    await page.goto(centreUrl('sever', '/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Sportcentrum Sever' })).toBeVisible()
    await page.goto(centreUrl('jih', '/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Sportcentrum Jih' })).toBeVisible()
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Page.reload', { ignoreCache: true })
    await expect(page.getByRole('heading', { level: 1, name: 'Sportcentrum Jih' })).toBeVisible()
    await page.waitForTimeout(500)

    type Frame = {
      content: boolean
      primary: string
      heading: string | null
      fontLoaded: boolean | null
      ink: string | null
      html: string
    }
    const frames = await page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames)
    const withContent = frames.filter((frame) => frame.content)
    expect(withContent.length, 'frames recorded after the app rendered').toBeGreaterThan(0)
    for (const frame of frames.filter((f) => !f.content)) {
      // Before the bundle renders: the boot shell's base canvas, the same for every centre.
      expect(frame.html).toBe(BASE.canvas)
    }
    for (const frame of withContent) {
      expect(frame.primary).toBe('#0F7C6E')
      if (frame.heading !== null) {
        expect(frame.heading).toMatch(/^"Manrope Variable"/)
        expect(frame.fontLoaded, 'the heading font is loaded in the first painted frame').toBe(true)
      }
      if (frame.ink !== null) expect(frame.ink).toBe(rgb('#0F7C6E'))
    }
    expect(JSON.stringify(frames)).not.toContain('#F5D547')
    expect(JSON.stringify(frames)).not.toContain(rgb('#F5D547'))
    expect(JSON.stringify(frames)).not.toContain('Outfit')
  })
})

test.describe('look editor (ADM-3, TEN-2, TEN-3)', () => {
  test.afterEach(async ({ request }) => {
    await restoreSeed(request, 'sever')
  })

  test('sever admin refuses a hostile SVG, uploads a logo, takes the suggestion for an unreadable colour and publishes', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000)
    const dialogs = failOnDialog(page)
    await openAsStaff(page, 'sever', '/admin/look')
    await expect(page.getByRole('heading', { level: 1, name: 'Look' })).toBeVisible()
    const publish = page.getByRole('button', { name: 'Publish look' })
    await expect(publish).toBeDisabled()
    const logoInput = page.locator('input[type="file"]')

    // An SVG outside the allowlist is refused with the reason's own advice (SVG_NOT_SUPPORTED, details[0] = image).
    const refused = page.waitForResponse((r) => r.url().endsWith('/site/logo-uploads'))
    await logoInput.setInputFiles(fixture('logo-hostile-foreign.svg'))
    expect((await refused).status()).toBe(400)
    await expect(page.getByText('The logo contains an embedded image. Upload it as a PNG instead.')).toBeVisible()
    await expect(publish).toBeDisabled()

    // Script and event handlers are dropped by the sanitiser: stored and served as a PNG, nothing runs.
    const sanitised = page.waitForResponse((r) => r.url().endsWith('/site/logo-uploads'))
    await logoInput.setInputFiles(fixture('logo-hostile-script.svg'))
    const sanitisedBody = (await (await sanitised).json()) as { url: string }
    const served = await page.request.get(centreApi('sever', sanitisedBody.url.replace(/^\/api/, '')))
    expect(served.headers()['content-type']).toBe('image/png')
    expect(served.headers()['content-security-policy']).toBe("default-src 'none'; sandbox")

    // The PNG previews at once and becomes live only with the publish.
    const uploaded = page.waitForResponse((r) => r.url().endsWith('/site/logo-uploads'))
    await logoInput.setInputFiles(fixture('logo.png'))
    const logo = (await (await uploaded).json()) as { url: string }
    await expect(page.locator(`img[src="${logo.url}"]`).first()).toBeVisible()
    const guestBefore = await guestPage(browser, 'sever')
    await expect(guestBefore.getByRole('heading', { level: 1, name: 'Sportcentrum Sever' })).toBeVisible()
    await expect(guestBefore.locator(`img[src="${logo.url}"]`)).toHaveCount(0)
    await guestBefore.context().close()

    // TEN-3: #D9534F reaches neither 4.5:1 with white nor with the ink; the nearest readable shade is offered.
    await page.getByLabel('Main colour').fill('#d9534f')
    await expect(page.getByText('Cannot be used')).toBeVisible()
    await expect(page.getByText('You tried #D9534F')).toBeVisible()
    await expect(page.getByText(/^White text has a contrast of 3\.9\s:\s1, dark text 4\.3\s:\s1\./)).toBeVisible()
    await expect(publish).toBeDisabled()
    await page.getByRole('button', { name: 'Use #DD5652' }).click()
    await expect(page.getByText('Cannot be used')).toHaveCount(0)
    await expect(page.getByText(/^#DD5652 · dark mode #[0-9A-F]{6}$/)).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: /^Contrast OK 4\.5\s:\s1$/ })).toBeVisible()

    // Live preview: both phones take the checked palette in their own scope, the page itself stays sever's.
    await expect
      .poll(() =>
        page
          .locator('[data-look-preview="light"]')
          .evaluate((node) => getComputedStyle(node).getPropertyValue('--pv-light-palette-primary-main').trim()),
      )
      .toBe('#DD5652')
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#F5D547')

    await expect(publish).toBeEnabled()
    await publish.click()
    await expect(page.getByText('The look is published')).toBeVisible()
    // The admin's shell takes the published look without a reload.
    await expect.poll(() => cssVar(page, '--mui-palette-primary-main')).toBe('#DD5652')
    await expect(publish).toBeDisabled()

    // A customer reload shows the new accent and the logo.
    const guest = await guestPage(browser, 'sever')
    await expect(guest.getByRole('heading', { level: 1, name: 'Sportcentrum Sever' })).toBeVisible()
    expect(await cssVar(guest, '--mui-palette-primary-main')).toBe('#DD5652')
    await expect(guest.locator(`img[src="${logo.url}"]`).first()).toBeVisible()
    await guest.context().close()
    expect(dialogs).toEqual([])
  })

  for (const centre of Object.values(CENTRES)) {
    test(`${centre.slug} look editor matches screen-admin-look at phone, tablet and desktop (XC-24)`, async ({
      page,
      request,
    }) => {
      const context = await centreContext(request, centre.slug)
      await openAsStaff(page, centre.slug, '/admin/look')
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await expect(page.locator('[data-look-preview="light"]')).toBeVisible()
        await expect(page.locator('[data-look-preview="dark"]')).toBeAttached()
        expect(await cssVar(page, '--mui-palette-primary-main')).toBe(context.look.palette.light.accent)
        await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', new RegExp(`^${centre.heading}`))
        // Composition: settings and the 548 px preview column side by side on desktop, stacked below md.
        const settings = await page
          .getByText(centre.slug === 'jih' ? 'Barvy' : 'Colours')
          .first()
          .boundingBox()
        const preview = await page.locator('[data-look-preview="light"]').boundingBox()
        if (viewport.width >= 1280) {
          expect(preview?.x ?? 0).toBeGreaterThan((settings?.x ?? 0) + 200)
        } else {
          expect(preview?.y ?? 0).toBeGreaterThan(settings?.y ?? 0)
        }
        await expectNoHorizontalScroll(page)
        await expectTargets(page.locator('main'))
      }
    })
  }
})

test.describe('public details editor (ADM-3, TEN-6)', () => {
  test.afterEach(async ({ request }) => {
    await restoreSeed(request, 'sever')
  })

  test('sever admin adds, reorders and removes photos, sets the map point and publishes the terms', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(150_000)
    await openAsStaff(page, 'sever', '/admin/look/details')
    await expect(page.getByRole('heading', { level: 1, name: 'Public centre details' })).toBeVisible()

    // Photos: two uploads, tap-to-move (WCAG 2.5.7 alternative to dragging), order saved on the api.
    const photosInput = page.locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]')
    for (const count of [1, 2]) {
      const added = page.waitForResponse((r) => r.url().endsWith('/site/photos') && r.request().method() === 'POST')
      await photosInput.setInputFiles(fixture('photo.jpg'))
      expect((await added).status()).toBe(201)
      await expect(page.getByText(`${String(count)} of 12`)).toBeVisible()
    }
    const token = await adminToken(request, 'test-sever-admin')
    const photoIds = async () =>
      (
        (await (
          await request.get(centreApi('sever', '/site'), { headers: { authorization: `Bearer ${token}` } })
        ).json()) as { photos: { id: number }[] }
      ).photos.map((photo) => photo.id)
    const before = await photoIds()
    await page.getByRole('button', { name: 'Photo 1 of 2' }).click()
    await expect(page.getByRole('button', { name: 'Photo 1 of 2' })).toHaveAttribute('aria-pressed', 'true')
    const ordered = page.waitForResponse((r) => r.url().endsWith('/site/photos/order'))
    await page.getByRole('button', { name: 'Photo 2 of 2' }).click()
    expect((await ordered).status()).toBe(204)
    await expect(page.getByText('The photo is now in place 2.')).toBeVisible()
    await expect.poll(photoIds).toEqual([...before].reverse())

    // The guest home shows the photos in that order.
    const withPhotos = await guestPage(browser, 'sever')
    await expect(withPhotos.getByRole('img', { name: 'Photo of the centre 1 of 2' })).toBeVisible()
    await withPhotos.context().close()

    await page.getByRole('button', { name: 'Remove photo 1' }).click()
    await expect(page.getByText('1 of 12')).toBeVisible()
    await page.getByRole('button', { name: 'Remove photo 1' }).click()
    await expect(page.getByText('0 of 12')).toBeVisible()
    await expect.poll(photoIds).toEqual([])

    // Map point: the api renders a static OSM image on save.
    await page.getByLabel('Latitude').fill('48,1486')
    await page.getByLabel('Longitude').fill('17.1077')
    const saved = page.waitForResponse((r) => r.url().endsWith('/site/details') && r.request().method() === 'PUT')
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect((await saved).status()).toBe(200)
    await expect(page.getByRole('img', { name: "Map with the centre's location" })).toBeVisible()

    // Terms: a saved text is a new version.
    const termsRow = page.getByRole('button', { name: /^Terms and cancellation rules/ })
    await termsRow.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/^Saving creates version \d+\./)).toBeVisible()
    const nextVersion = Number(
      /version (\d+)/.exec((await dialog.getByText(/^Saving creates version/).textContent()) ?? '')?.[1],
    )
    await dialog
      .getByLabel('Text')
      .fill('1. Booking\nA booking is valid once paid.\n\n2. Cancellation\nFree until 24 hours before.')
    await dialog.getByRole('button', { name: 'Save text' }).click()
    await expect(page.getByText(`Saved as version ${String(nextVersion)}`)).toBeVisible()
    await expect(termsRow).toContainText(`Version ${String(nextVersion)} · edited`)

    // The guest home reflects the details: map with attribution, directions, the terms page with its version.
    const guest = await guestPage(browser, 'sever')
    await expect(guest.getByRole('img', { name: 'Map with the centre location' })).toBeVisible()
    await expect(guest.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/copyright',
    )
    await expect(guest.getByRole('link', { name: 'Directions' })).toHaveAttribute(
      'href',
      'https://mapy.com/fnc/v1/route?end=17.1077,48.1486',
    )
    await guest.getByRole('link', { name: 'Terms and cancellation policy' }).first().click()
    await guest.waitForURL(centreUrl('sever', '/terms'))
    await expect(guest.getByText(new RegExp(`^Version ${String(nextVersion)} · valid from `))).toBeVisible()
    await expect(guest.getByText(/A booking is valid once paid\./)).toBeVisible()
    await guest.context().close()
  })
})

test.describe('Keycloak pages in the centre look (TEN-2, ADR-0027 draft, XC-19, XC-24)', () => {
  const keycloakLook = (page: Page) =>
    page.evaluate(() => {
      const login = document.querySelector('#kc-login')
      const title = document.querySelector('.bts-title')
      return {
        page: document.documentElement.dataset.btsPage,
        fontPair: document.documentElement.dataset.btsFontPair ?? null,
        pending: document.documentElement.classList.contains('bts-look-pending'),
        button: login ? [getComputedStyle(login).backgroundColor, getComputedStyle(login).color] : null,
        titleFont: title ? getComputedStyle(title).fontFamily : null,
        names: [...document.querySelectorAll('[data-bts-centre-name]')].map((node) => node.textContent),
        logos: [...document.querySelectorAll('img')].map((img) => [img.getAttribute('src'), img.naturalWidth]),
        origin: sessionStorage.getItem('bts-centre-origin'),
      }
    })

  test('sever sign-in from a cleared session: yellow button, dark text, Outfit heading', async ({ page, request }) => {
    const context = await centreContext(request, 'sever')
    await page.goto(centreUrl('sever', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await page.evaluate(() => {
      sessionStorage.clear()
    })
    await page.reload()
    await expect(page.locator('#kc-login')).toBeVisible()
    await expect.poll(async () => (await keycloakLook(page)).pending).toBe(false)
    // The button's colour transition ends on the centre accent (the frames before are a separate known bug below).
    await expect(page.locator('#kc-login')).toHaveCSS('background-color', rgb(context.look.palette.light.accent))
    await expect(page.locator('#kc-login')).toHaveCSS('color', rgb(context.look.palette.light.onAccent))
    const look = await keycloakLook(page)
    expect(look).toMatchObject({
      page: 'login',
      fontPair: 'outfit_inter',
      button: [rgb(context.look.palette.light.accent), rgb(context.look.palette.light.onAccent)],
      names: ['Sportcentrum Sever', 'Sportcentrum Sever'],
      logos: [],
      origin: centreUrl('sever', '').replace(/\/$/, ''),
    })
    expect(look.titleFont).toMatch(/^"Outfit Variable"/)
    await expect(page.getByRole('link', { name: 'Forgot password' })).toHaveCSS(
      'color',
      rgb(context.look.palette.light.accentInk),
    )
  })

  test('no frame of the revealed sign-in page shows the base accent (TEN-4)', async ({ page }) => {
    await page.addInitScript(() => {
      if (location.port !== '8180') return
      const frames: string[] = []
      ;(window as unknown as { __kcFrames: string[] }).__kcFrames = frames
      const record = () => {
        const button = document.querySelector('#kc-login')
        const pending = document.documentElement.classList.contains('bts-look-pending')
        if (button && !pending) frames.push(getComputedStyle(button).backgroundColor)
        if (frames.length < 60) requestAnimationFrame(record)
      }
      requestAnimationFrame(record)
    })
    await page.goto(centreUrl('sever', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __kcFrames: string[] }).__kcFrames.length))
      .toBeGreaterThanOrEqual(30)
    const frames = await page.evaluate(() => (window as unknown as { __kcFrames: string[] }).__kcFrames)
    expect(new Set(frames)).toEqual(new Set([rgb('#F5D547')]))
  })

  test('jih sign-in shows the logo; skript name is text only (XC-19)', async ({ page }) => {
    const dialogs = failOnDialog(page)
    await page.goto(centreUrl('jih', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect.poll(async () => (await keycloakLook(page)).logos.length).toBe(2)
    const jih = await keycloakLook(page)
    expect(jih.logos).toEqual([
      [centreUrl('jih', '/api/files/d0c00000-0000-4000-8000-000000000001'), 1024],
      [centreUrl('jih', '/api/files/d0c00000-0000-4000-8000-000000000001'), 1024],
    ])
    expect(jih.names).toEqual(['Sportcentrum Jih', 'Sportcentrum Jih'])
    expect(jih.button?.[0]).toBe(rgb('#0F7C6E'))

    await page.context().clearCookies()
    await page.goto(centreUrl('skript', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect
      .poll(async () => (await keycloakLook(page)).names)
      .toEqual(['Sportcentrum <script>alert(1)</script>', 'Sportcentrum <script>alert(1)</script>'])
    expect(await page.locator('[data-bts-centre-name] *').count()).toBe(0)
    expect(dialogs).toEqual([])
  })

  test('an error page from a foreign redirect_uri and a bookmark without one stay on the base design', async ({
    page,
  }) => {
    const centreRequests: string[] = []
    // A sever page first stores sever as the origin of this tab.
    await page.goto(centreUrl('sever', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect
      .poll(async () => (await keycloakLook(page)).origin)
      .toBe(`http://sever.localhost:${new URL(centreUrl('sever', '/')).port}`)
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (url.hostname === 'evil.example' || url.pathname.endsWith('/centre-context')) centreRequests.push(r.url())
    })

    const foreign = new URL(KEYCLOAK_AUTH)
    foreign.search = new URLSearchParams({
      client_id: 'bookthesport-web',
      response_type: 'code',
      scope: 'openid',
      redirect_uri: 'https://evil.example/cb',
    }).toString()
    for (const url of [foreign.toString(), 'http://localhost:8180/realms/bookthesport/login-actions/authenticate']) {
      await page.goto(url)
      await expect(page.locator('.bts-title')).toBeVisible()
      const look = await keycloakLook(page)
      expect(look).toMatchObject({
        page: 'error',
        fontPair: null,
        names: [BASE.name, BASE.name],
        logos: [],
        origin: null,
      })
      expect(await cssVar(page, '--bts-accent')).toBe(BASE.accent)
    }
    expect(centreRequests).toEqual([])
  })

  // Dev aid (owner request): the dev realm (realm-export.json, btsTestGuide) lists the test accounts behind a "?".
  test('dev sign-in lists the test accounts in a modal panel that gives focus back', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto(centreUrl('jih', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    const launcher = page.getByRole('button', { name: /^(Testovací účty|Test accounts)$/ })
    await expectMinTarget(launcher)

    await launcher.click()

    const panel = page.getByRole('dialog', { name: /^(Testovací účty|Test accounts)$/ })
    await expect(panel).toBeVisible()
    await expect(panel.getByText('test-reception', { exact: true })).toBeVisible()
    await expect(panel.getByText('MJ2HGLLEMV3C25DPORYC25DFON2C24TFMNSXA5DJN5XA', { exact: true })).toBeVisible()
    await panel
      .getByRole('button', { name: /test-customer$/ })
      .first()
      .click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('test-customer')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(launcher).toBeFocused()
  })

  for (const slug of ['jih', 'sever'] as const) {
    test(`${slug} sign-in page holds at phone, tablet and desktop (XC-24)`, async ({ page }) => {
      await page.goto(centreUrl(slug, '/profile'))
      await page.waitForURL(KEYCLOAK_AUTH_URL)
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await expect(page.locator('#kc-login')).toBeVisible()
        expect((await keycloakLook(page)).names[0]).toBe(CENTRES[slug].name)
        await expectNoHorizontalScroll(page)
        await expectMinTarget(page.locator('#kc-login'))
      }
    })
  }
})

test.describe('profile settings follow the tap at once (owner report, cbb27a5)', () => {
  test('the language switches before the save answers and the marketing switch never flickers back', async ({
    page,
  }) => {
    await page.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(page, 'test-customer')
    await page.waitForURL(centreUrl('jih', '/profile'))
    await expect(page.getByRole('heading', { level: 1, name: 'Profil' })).toBeVisible()

    // Slow saves: the UI must not wait for them.
    for (const path of ['**/api/me/profile', '**/api/me/consents/marketing']) {
      await page.route(path, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.continue()
      })
    }

    const english = page.getByRole('radio', { name: 'English' })
    await english.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible({ timeout: 700 })
    await page.waitForTimeout(2500)
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible()
    await page.getByRole('radio', { name: 'Čeština' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Profil' })).toBeVisible({ timeout: 700 })

    const marketing = page.getByRole('switch', { name: 'Novinky a nabídky centra' })
    const initial = await marketing.isChecked()
    await marketing.evaluate((node) => {
      const states: string[] = []
      ;(window as unknown as { __marketing: string[] }).__marketing = states
      new MutationObserver(() => states.push(String((node as HTMLInputElement).checked))).observe(
        node.closest('label') ?? node.parentElement ?? node,
        { attributes: true, subtree: true },
      )
      node.addEventListener('change', () => states.push(String((node as HTMLInputElement).checked)))
    })
    await marketing.click()
    await expect(marketing).toBeChecked({ checked: !initial, timeout: 300 })
    await page.waitForTimeout(2500)
    await expect(marketing).toBeChecked({ checked: !initial })
    const seen = await page.evaluate(() => (window as unknown as { __marketing: string[] }).__marketing)
    expect(
      seen.filter((state) => state === String(initial)),
      'the switch never shows the old value again',
    ).toEqual([])
    await marketing.click()
    await expect(marketing).toBeChecked({ checked: initial, timeout: 300 })
    await page.unrouteAll({ behavior: 'wait' })
    await page.waitForTimeout(2000)
  })
})
