import { expect, type Locator, type Page, test } from '@playwright/test'

import { actionLink, waitForMail } from '../support/mailpit.ts'
import { cssVar, expectMinTarget, expectNoHorizontalScroll, failOnDialog, hexToRgb } from '../support/page.ts'
import {
  centreBody,
  centreHostGet,
  PLATFORM_HOST,
  platformApi,
  platformUrl,
  signInPlatform,
  uniqueSlug,
} from '../support/platform.ts'
import { accessToken, centreUrl, hostApi, signInStaff, signInThroughKeycloak, uniqueEmail } from '../support/stack.ts'

// Platform console, centres (PLT-1 create, PLT-2 suspend/reactivate, XC-20 default half) on the real stack
// (docs/superpowers/specs/2026-10-30-platform-administration-design.md §7, §9, §12; screen-platform-centres).
// test-platform-admin signs in on http://platform.localhost:<port> with password + OTP. Seed: api `npm run seed`
// (jih, sever, skript active; zapad suspended since 1. 10. 2026). Every centre a run creates (`qe-…`) is left
// suspended in the dev database, the convention of the earlier `testovaci` and `ostrov`.

const SEEDED = ['Sportcentrum Jih', 'Sportcentrum Sever', 'Sportcentrum Západ']
const ZAPAD = 'Sportcentrum Západ'
// Names and e-mails of seeded customers (api prisma/seed): none may ever reach the platform console (XC-20).
const CUSTOMER_TRACES = ['Nováková', 'Novakova', 'Novák', 'Dvořáková', 'Test Customer', 'test-customer', '@']

const centreRow = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name })
const filter = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Stav centra' }).getByRole('button', { name })
const dataRows = (page: Page) => page.getByRole('table', { name: 'Centra' }).locator('tbody tr')

const openRowMenu = async (page: Page, name: string) => {
  await page.getByRole('button', { name: `Další akce: ${name}` }).click()
  return page.getByRole('menu')
}

// A token-styled element resolves to the theme's `--mui-*` custom property (MUI cssVariables), not a literal.
const expectToken = async (locator: Locator, property: string, variable: string) => {
  const page = locator.page()
  await expect(locator).toHaveCSS(property, hexToRgb(await cssVar(page, variable)))
}

// The console's own content (sidebar and main). A toast may echo the e-mail the platform admin just typed as the
// first admin's address, which is the platform admin's input, not customer data.
const expectNoCustomerData = async (page: Page) => {
  const text = (await page.locator('aside, main').allInnerTexts()).join(' ')
  for (const trace of CUSTOMER_TRACES) expect(text, `the console shows "${trace}"`).not.toContain(trace)
}

test.describe('platform console: list (PLT-1, PLT-2, XC-20, screen-platform-centres)', () => {
  test('the platform admin signs in with TOTP and sees the seeded centres, zapad suspended since 1. 10. 2026', async ({
    page,
    request,
  }) => {
    const dialogs = failOnDialog(page)
    await signInPlatform(page)
    const api = await platformApi(request)
    const listed = await api.centres()

    // Header: "N center · bez přístupu k osobním údajům zákazníků" with N = what the api lists.
    await expect(page.getByText(/^\d+ (centrum|centra|center) · bez přístupu k osobním údajům zákazníků$/)).toHaveText(
      new RegExp(`^${String(listed.length)} `),
    )
    await expect(dataRows(page)).toHaveCount(listed.length)
    for (const name of SEEDED) await expect(centreRow(page, name)).toBeVisible()

    const zapad = centreRow(page, ZAPAD)
    await expect(zapad.getByText('Pozastaveno', { exact: true })).toBeVisible()
    await expect(zapad.getByText('od 1. 10. 2026', { exact: true })).toBeVisible()
    await expect(zapad.getByRole('button', { name: 'Obnovit provoz' })).toBeVisible()
    await expect(zapad.getByText('zapad.localhost')).toBeVisible()
    const jih = centreRow(page, 'Sportcentrum Jih')
    await expect(jih.getByText('Aktivní', { exact: true })).toBeVisible()
    await expect(jih.getByText('CZK · čeština · Europe/Prague')).toBeVisible()
    await expect(jih.getByText('sportcentrum-jih.test')).toBeVisible()
    await expect(jih.getByText('Vlastní doména')).toBeVisible()
    await expect(centreRow(page, 'Sportcentrum Sever').getByText('EUR · angličtina · Europe/Bratislava')).toBeVisible()

    // Stat tiles from /summary and /health.
    const active = listed.filter((c) => c.status === 'active').length
    await expect(page.getByText('Aktivní centra').locator('xpath=..')).toContainText(String(active))
    await expect(page.getByText('Pozastavená', { exact: true }).first().locator('xpath=..')).toContainText(
      String(listed.length - active),
    )
    await expect(page.getByText('Vše v pořádku')).toBeVisible()
    await expect(page.getByText('Osobní údaje zákazníků zde nevidíte.')).toBeVisible()

    // Fidelity (strict): tokens through --mui-* (badges, primary button), mockup type scale, 44 px targets.
    expect(await cssVar(page, '--mui-palette-primary-main')).toBe('#0F7C6E')
    const activeBadge = jih.getByText('Aktivní', { exact: true })
    await expectToken(activeBadge, 'color', '--mui-palette-success-main')
    await expectToken(activeBadge, 'background-color', '--mui-palette-successSoft')
    const suspendedBadge = zapad.getByText('Pozastaveno', { exact: true })
    await expectToken(suspendedBadge, 'color', '--mui-palette-warning-main')
    await expectToken(suspendedBadge, 'background-color', '--mui-palette-warningTint')
    await expect(activeBadge).toHaveCSS('font-size', '12px')
    await expect(activeBadge).toHaveCSS('height', '24px')
    const create = page.getByRole('button', { name: 'Nové centrum' })
    await expectToken(create, 'background-color', '--mui-palette-primary-main')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '22px')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-weight', '700')
    await expect(page.getByRole('columnheader', { name: 'Centrum' })).toHaveCSS('padding', '12px 14px')
    for (const target of [
      create,
      jih.getByRole('button', { name: 'Pozastavit' }),
      jih.getByRole('button', { name: /^Další akce/ }),
      filter(page, 'Všechna'),
      page.getByRole('link', { name: 'Centra' }),
    ])
      await expectMinTarget(target)
    // Full-bleed: the sidebar starts at the top-left corner and runs the full page height.
    const sidebar = await page.getByRole('complementary').boundingBox()
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)
    expect([Math.round(sidebar?.x ?? -1), Math.round(sidebar?.y ?? -1)]).toEqual([0, 0])
    expect(Math.round(sidebar?.height ?? 0)).toBe(pageHeight)
    await expectNoHorizontalScroll(page)

    // XC-20: neither the page nor the api it reads carries a customer name or e-mail.
    await expectNoCustomerData(page)
    expect(JSON.stringify(listed)).not.toContain('@')
    expect(dialogs).toEqual([])
  })

  test('the status filter and the search narrow the list', async ({ page }) => {
    await signInPlatform(page)
    await expect(filter(page, 'Všechna')).toHaveAttribute('aria-pressed', 'true')

    await filter(page, 'Pozastavená').click()
    await expect(filter(page, 'Pozastavená')).toHaveAttribute('aria-pressed', 'true')
    await expect(centreRow(page, ZAPAD)).toBeVisible()
    await expect(centreRow(page, 'Sportcentrum Jih')).toHaveCount(0)
    for (const row of await dataRows(page).all()) await expect(row).toContainText('Pozastaveno')

    await filter(page, 'Aktivní').click()
    await expect(centreRow(page, 'Sportcentrum Jih')).toBeVisible()
    await expect(centreRow(page, ZAPAD)).toHaveCount(0)
    for (const row of await dataRows(page).all()) await expect(row).toContainText('Aktivní')

    await filter(page, 'Všechna').click()
    const search = page.getByRole('searchbox', { name: 'Hledat centrum' })
    await search.fill('SEVER')
    await expect(dataRows(page)).toHaveCount(1)
    await expect(centreRow(page, 'Sportcentrum Sever')).toBeVisible()
    // The custom domain is searched too.
    await search.fill('sportcentrum-jih.test')
    await expect(dataRows(page)).toHaveCount(1)
    await expect(centreRow(page, 'Sportcentrum Jih')).toBeVisible()
    // Search and filter combine; nothing matching shows the empty state.
    await filter(page, 'Pozastavená').click()
    await expect(page.getByText('Nic nenalezeno')).toBeVisible()
    await search.fill('')
    await filter(page, 'Všechna').click()
    await expect(centreRow(page, ZAPAD)).toBeVisible()
  })

  test('the ⋯ menu: restore only for a suspended centre, "Pozvat správce" only without an active admin', async ({
    page,
  }) => {
    await signInPlatform(page)
    // jih has an active admin (test-centre-admin) and is active.
    const jihMenu = await openRowMenu(page, 'Sportcentrum Jih')
    await expect(jihMenu.getByRole('menuitem', { name: 'Exportovat data' })).toBeEnabled()
    await expect(jihMenu.getByRole('menuitem', { name: /Obnovit ze zálohy/ })).toBeDisabled()
    await expect(jihMenu.getByText('Nejprve pozastavte centrum')).toBeVisible()
    await expect(jihMenu.getByRole('menuitem', { name: 'Pozvat správce' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // zapad has no admin and is suspended.
    const zapadMenu = await openRowMenu(page, ZAPAD)
    await expect(zapadMenu.getByRole('menuitem', { name: 'Obnovit ze zálohy' })).toBeEnabled()
    await expect(zapadMenu.getByRole('menuitem', { name: 'Pozvat správce' })).toBeVisible()
    // The menu grows in (MUI Grow); measure once it has settled.
    await expect(zapadMenu).toHaveCSS('opacity', '1')
    await expect(zapadMenu).toHaveCSS('transform', 'none')
    for (const item of await zapadMenu.getByRole('menuitem').all()) await expectMinTarget(item)
    await zapadMenu.getByRole('menuitem', { name: 'Pozvat správce' }).click()
    const invite = page.getByRole('dialog', { name: 'Pozvat správce' })
    await expect(invite.getByText('Centrum Sportcentrum Západ')).toBeVisible()
    await invite.getByRole('button', { name: 'Zrušit' }).click()
    await expect(invite).toHaveCount(0)
  })
})

test.describe('platform console: create, suspend, reactivate (PLT-1, PLT-2)', () => {
  test('creates a centre with the first admin invited, suspends it (503 + suspended page) and reactivates it', async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(120_000)
    const slug = uniqueSlug('qe')
    const name = `QE centrum ${slug}`
    const email = uniqueEmail('spravce-qe')
    await signInPlatform(page)

    await page.getByRole('button', { name: 'Nové centrum' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nové centrum' })
    await expect(dialog).toHaveCSS('width', '600px')
    // The mockup's footer caption and the always-visible subdomain with the base-domain suffix.
    await expect(dialog.getByText('Centrum dostane základní vzhled.', { exact: false })).toBeVisible()
    await expect(dialog.getByText('.localhost', { exact: true })).toBeVisible()
    await dialog.getByLabel('Název centra').fill(name)
    await dialog.getByLabel('Ulice a číslo').fill('Zkušební 12')
    await dialog.getByLabel('PSČ').fill('602 00')
    await dialog.getByLabel('Město').fill('Brno')
    await dialog.getByLabel('Subdoména').fill(slug)
    await dialog.getByLabel('E-mail prvního správce').fill(email)
    await expect(dialog.getByRole('radio', { name: 'Jen subdoména' })).toBeChecked()
    await expect(dialog.getByRole('radio', { name: 'CZK' })).toBeChecked()
    await expect(dialog.getByRole('button', { name: 'Jazyk: Čeština' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Časové pásmo: Europe/Prague' })).toBeVisible()
    const since = new Date()
    await dialog.getByRole('button', { name: 'Vytvořit centrum' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText(`Centrum ${name} je vytvořené. Pozvánku jsme poslali na ${email}.`)).toBeVisible()

    const row = centreRow(page, name)
    await expect(row.getByText('Aktivní', { exact: true })).toBeVisible()
    await expect(row.getByText(`${slug}.localhost`)).toBeVisible()

    // The invitation reaches Mailpit; its Keycloak action token returns to the new centre's own address.
    const mail = await waitForMail(request, email, since)
    const token = new URL(actionLink(mail)).searchParams.get('key') ?? ''
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { reduri: string }
    expect(payload.reduri).toBe(centreUrl(slug, '/'))

    // An invited (not yet active) admin still offers "Pozvat správce".
    const menu = await openRowMenu(page, name)
    await expect(menu.getByRole('menuitem', { name: 'Pozvat správce' })).toBeVisible()
    await page.keyboard.press('Escape')

    // The new centre answers on its own host.
    expect((await centreHostGet(request, slug, '/site/public')).status()).toBe(200)

    // Suspend: the api answers 503 on that host, its web shows the suspended page.
    await row.getByRole('button', { name: 'Pozastavit' }).click()
    await expect(page.getByText(`Centrum ${name} je pozastavené.`)).toBeVisible()
    await expect(row.getByText('Pozastaveno', { exact: true })).toBeVisible()
    await expect(row.getByText(/^od \d{1,2}\. \d{1,2}\. \d{4}$/)).toBeVisible()
    const suspended = await centreHostGet(request, slug, '/site/public')
    expect(suspended.status()).toBe(503)
    expect(((await suspended.json()) as { code: string }).code).toBe('CENTRE_SUSPENDED')
    const visitor = await browser.newPage()
    await visitor.goto(centreUrl(slug, '/'))
    await expect(visitor.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(visitor.getByText('Rezervace v tomto centru jsou nyní nedostupné.')).toBeVisible()

    // Reactivate: 200 again on the next request, and the web is the centre's public home again.
    await row.getByRole('button', { name: 'Obnovit provoz' }).click()
    await expect(page.getByText(`Centrum ${name} je znovu v provozu.`)).toBeVisible()
    await expect(row.getByText('Aktivní', { exact: true })).toBeVisible()
    expect((await centreHostGet(request, slug, '/site/public')).status()).toBe(200)
    await visitor.reload()
    await expect(visitor.getByText('Rezervace v tomto centru jsou nyní nedostupné.')).toHaveCount(0)
    await visitor.close()

    // Leave the run's centre suspended (dev data convention).
    const api = await platformApi(request)
    await api.setStatus((await api.centre(slug)).id, 'suspend')
    await expectNoCustomerData(page)
  })

  test('the api refuses a taken slug with 409 CENTRE_SLUG_TAKEN', async ({ request }) => {
    // BUG (QE platform-administration, reported): on real PostgreSQL the duplicate answers 409 with the generic code
    // CONFLICT, because uniqueViolationFields (api src/common/exceptions/unique-violation.ts) finds no column list in
    // the pg driver adapter's P2002 (PGlite's adapter reports one, so the api e2e suite passes). The create dialog
    // then cannot put the error on the Subdoména field. Remove test.fail once fixed.
    test.fail()
    const api = await platformApi(request)
    const taken = await api.send('POST', '/platform/centres', centreBody('jih'))
    expect(taken.status()).toBe(409)
    expect(((await taken.json()) as { code: string }).code).toBe('CENTRE_SLUG_TAKEN')
  })

  test('the api refuses the platform host as a custom domain (400)', async ({ request }) => {
    const api = await platformApi(request)
    // The platform host as a custom domain, in upper case (Review Focus 5); nothing is created.
    const platformDomain = await api.send(
      'POST',
      '/platform/centres',
      centreBody(uniqueSlug('qe-dom'), { customDomain: PLATFORM_HOST.toUpperCase() }),
    )
    expect(platformDomain.status()).toBe(400)
    expect(((await platformDomain.json()) as { code: string }).code).toBe('CENTRE_DOMAIN_NOT_ALLOWED')
  })
})

test.describe('platform access (design §2, §12)', () => {
  test('a customer signed in on the platform host gets the not-found view', async ({ page }) => {
    await page.goto(platformUrl('/'))
    await signInThroughKeycloak(page, 'test-customer')
    await expect(page.getByRole('heading', { name: 'Stránka nenalezena' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Odhlásit se' })).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    await expectNoCustomerData(page)
  })

  test('a centre admin (staff, with OTP) signed in on the platform host gets the not-found view', async ({ page }) => {
    await page.goto(platformUrl('/'))
    await signInStaff(page, 'test-centre-admin')
    await expect(page.getByRole('heading', { name: 'Stránka nenalezena' })).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
  })

  test('the api: no token 401, a centre token 404, a platform token on a centre host 404', async ({ request }) => {
    const { url, headers } = hostApi(PLATFORM_HOST, '/platform/centres')
    expect((await request.get(url, { headers })).status()).toBe(401)

    const centreAdmin = await accessToken(request, 'test-centre-admin', { staff: true })
    const foreign = await request.get(url, { headers: { ...headers, authorization: `Bearer ${centreAdmin}` } })
    expect(foreign.status()).toBe(404)
    expect(await foreign.json()).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Cannot GET /platform/centres',
    })

    const platform = await accessToken(request, 'test-platform-admin', { staff: true })
    const onCentre = hostApi('jih.localhost', '/platform/centres')
    const pinned = await request.get(onCentre.url, {
      headers: { ...onCentre.headers, authorization: `Bearer ${platform}` },
    })
    expect(pinned.status()).toBe(404)
    const own = await request.get(url, { headers: { ...headers, authorization: `Bearer ${platform}` } })
    expect(own.status()).toBe(200)
  })
})
