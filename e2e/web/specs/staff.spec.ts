import { createHash } from 'node:crypto'

import { type Browser, expect, type Locator, type Page, test } from '@playwright/test'

import { devTotpSecret, totp, totpWith } from '../../support/totp.ts'
import { actionLink, waitForMail } from '../support/mailpit.ts'
import {
  accessToken,
  centreApi,
  centreUrl,
  KEYCLOAK_AUTH_URL,
  signInStaff,
  signInThroughKeycloak,
  signUpCustomer,
  uniqueEmail,
} from '../support/stack.ts'

// Staff sign-in and staff management (docs/superpowers/plans/2026-10-29-accounts-sign-in.md, Task 9) on the real
// stack: two factors always (AUTH-4, XC-15), enrolment only through the invitation, a password reset that keeps the
// OTP, authenticator changes need a fresh sign-in, foreign centre 404 (XC-3), reception forbidden on the staff screen,
// the staff screen itself (ADM-2, screen-admin-staff) with Refund/Export as grants (§2.2).
// Seed: api `npm run seed` (jih staff: test-centre-admin, test-reception, test-reception-refund, test-invited-reception).

const KEYCLOAK_ADMIN_ACTIONS = /Váš administrátor Vás požádal o provedení následujících akcí/
const MIN_TARGET = 44

const staffRow = (page: Page, email: string) => page.getByRole('row').filter({ hasText: email })

const openRowMenu = async (row: Locator, item: string) => {
  await row.getByRole('button', { name: /^Další akce/ }).click()
  await row.page().getByRole('menuitem', { name: item }).click()
}

const signInAdmin = async (page: Page) => {
  await page.goto(centreUrl('jih', '/'))
  await signInStaff(page, 'test-centre-admin')
  await page.waitForURL(centreUrl('jih', '/admin/staff'))
  await expect(page.getByRole('table')).toBeVisible()
}

// The invitee opens the e-mailed link in a browser of their own, sets up the authenticator from the manual key and a
// password. Returns the base32 key for the later sign-ins.
const completeInvitation = async (browser: Browser, link: string, password: string) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(link)
  await expect(page.getByRole('heading', { name: 'Dokončete nastavení účtu' })).toBeVisible()
  await expect(page.getByText('Nastavit heslo, Nastavit ověřovací aplikaci, Ověřit e-mail')).toBeVisible()
  await page
    .getByRole('link', { name: 'Pokračovat' })
    .or(page.getByRole('button', { name: 'Pokračovat' }))
    .click()
  await expect(page.getByRole('heading', { name: 'Nastavení ověřovací aplikace' })).toBeVisible()
  const secret = (await page.getByTestId('totp-secret').textContent()) ?? ''
  expect(secret.replace(/\s/g, '')).toMatch(/^[A-Z2-7]+$/)
  await page.locator('#totp').fill(totpWith(secret, { encoding: 'base32' }))
  await page.getByRole('button', { name: 'Dokončit nastavení' }).click()
  await page.locator('#password-new').fill(password)
  await page.locator('#password-confirm').fill(password)
  await page.getByRole('button', { name: 'Uložit heslo' }).click()
  await expect(page.getByText('Váš účet byl aktualizován')).toBeVisible()
  await context.close()
  return secret
}

test.describe('staff sign-in (AUTH-4, XC-15)', () => {
  test('a centre admin signs in with password and TOTP and lands on the staff screen', async ({ page }) => {
    await page.goto(centreUrl('jih', '/'))
    await signInThroughKeycloak(page, 'test-centre-admin')
    // The password alone never ends the sign-in of staff.
    await expect(page.locator('#otp')).toBeVisible()
    expect(new URL(page.url()).host).toBe('localhost:8180')
    await page.locator('#otp').fill(totp(devTotpSecret('test-centre-admin')))
    await page.locator('#kc-login').click()
    await page.waitForURL(centreUrl('jih', '/admin/staff'))

    // screen-admin-staff: header, table, role cards; Refund and Export as grants on a reception row (§2.2).
    await expect(page.getByRole('heading', { level: 1, name: 'Personál' })).toBeVisible()
    await expect(page.getByText(/^\d+ (lidí|lidé) · přihlášení vždy dvěma faktory$/)).toBeVisible()
    for (const column of ['Jméno', 'Role', 'Oprávnění navíc', 'Dvoufázové ověření', 'Poslední přihlášení']) {
      await expect(page.getByRole('columnheader', { name: column })).toBeVisible()
    }
    const own = staffRow(page, 'test-centre-admin@example.com')
    await expect(own).toContainText('Správce centra')
    await expect(own).toContainText('Vše')
    await expect(own).toContainText('Aktivní')
    const refund = staffRow(page, 'test-reception-refund@example.com')
    await expect(refund).toContainText('Refundace')
    await expect(refund).toContainText('Export')
    await expect(staffRow(page, 'test-reception@example.com')).toContainText('—')
    await expect(staffRow(page, 'test-invited-reception@example.com')).toContainText('Čeká na nastavení')
    await expect(page.getByText(/^Rezervace, check-in, zákazníci/)).toBeVisible()
    await expect(page.getByText(/^Vše jako recepce a navíc nastavení/)).toBeVisible()

    // Strict fidelity: the accent comes from the theme variables, controls are at least 44 px.
    const invite = page.getByRole('button', { name: 'Pozvat člena personálu' })
    const accent = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--mui-palette-primary-main').trim(),
    )
    expect(accent).toBe('#0F7C6E')
    await expect(invite).toHaveCSS('background-color', 'rgb(15, 124, 110)')
    for (const control of [invite, ...(await page.getByRole('button', { name: /^Další akce/ }).all())]) {
      const box = await control.boundingBox()
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
      expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
    }
  })

  test('changing the authenticator needs a fresh sign-in, even inside a live session', async ({ page }) => {
    await signInAdmin(page)
    // max_auth_age 0 compares whole seconds: step past the second of the sign-in.
    await page.waitForTimeout(1500)
    const aia = new URL(page.url())
    const authUrl = new URL('http://localhost:8180/realms/bookthesport/protocol/openid-connect/auth')
    authUrl.search = new URLSearchParams({
      client_id: 'bookthesport-web',
      redirect_uri: `${aia.origin}/`,
      response_type: 'code',
      scope: 'openid',
      // The web client requires PKCE; any challenge will do, the flow never reaches the token exchange.
      code_challenge: createHash('sha256').update('e2e-aia-verifier-0123456789-0123456789-0123').digest('base64url'),
      code_challenge_method: 'S256',
      kc_action: 'CONFIGURE_TOTP',
    }).toString()
    await page.goto(authUrl.toString())
    await expect(page.locator('#password')).toBeVisible()
    await expect(page.getByTestId('totp-secret')).toHaveCount(0)
  })

  test('sign-out from the staff shell ends the session: the next visit asks for the password', async ({ page }) => {
    await signInAdmin(page)
    await page.getByRole('button', { name: 'Odhlásit se' }).click()
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await page.goto(centreUrl('jih', '/admin/staff'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect(page.locator('#password')).toBeVisible()
  })
})

test.describe('staff access per centre and role (XC-3, ADM-2)', () => {
  test('reception lands on the staff home and is forbidden on the staff screen', async ({ page }) => {
    await page.goto(centreUrl('jih', '/'))
    await signInStaff(page, 'test-reception')
    await page.waitForURL(centreUrl('jih', '/admin'))
    await expect(page.getByRole('heading', { name: 'Jste přihlášeni' })).toBeVisible()
    await expect(page.getByText('Recepce · Sportcentrum Jih. Pro vaši roli tu zatím nic není.')).toBeVisible()

    await page.goto(centreUrl('jih', '/admin/staff'))
    await expect(page.getByText('K této stránce nemáte přístup.')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
  })

  test('jih staff at sever see a page that does not exist, and the api answers like an unknown route', async ({
    page,
    request,
  }) => {
    await page.goto(centreUrl('sever', '/admin/staff'))
    await signInStaff(page, 'test-reception')
    await page.waitForURL(centreUrl('sever', '/admin/staff'))
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)

    const token = await accessToken(request, 'test-centre-admin', { staff: true })
    const foreign = await request.get(centreApi('sever', '/staff'), { headers: { authorization: `Bearer ${token}` } })
    const unknown = await request.get(centreApi('sever', '/no-such-route'), {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(foreign.status()).toBe(404)
    expect(unknown.status()).toBe(404)
    expect(((await foreign.json()) as { code: string }).code).toBe(((await unknown.json()) as { code: string }).code)
    const own = await request.get(centreApi('jih', '/staff'), { headers: { authorization: `Bearer ${token}` } })
    expect(own.status()).toBe(200)
  })
})

test.describe('staff invitation (ADM-2, AUTH-4, §2.2)', () => {
  test('an invitee sets up TOTP and a password from the e-mail, signs in, and the admin manages the member', async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000)
    const email = uniqueEmail('e2e-staff')
    const password = 'Recepce-e2e-2026'
    await signInAdmin(page)

    // Invite through the dialog.
    await page.getByRole('button', { name: 'Pozvat člena personálu' }).click()
    const dialog = page.getByRole('dialog', { name: 'Pozvat člena personálu' })
    await dialog.getByLabel('Jméno a příjmení').fill('Iva Pozvaná')
    await dialog.getByLabel('E-mail').fill(email)
    await expect(dialog.getByText('Při prvním přihlášení si nastaví dvoufázové ověření.')).toBeVisible()
    const since = new Date()
    await dialog.getByRole('button', { name: 'Poslat pozvánku' }).click()
    await expect(page.getByText(`Pozvánku jsme poslali na ${email}.`)).toBeVisible()
    const row = staffRow(page, email)
    await expect(row).toContainText('Recepce')
    await expect(row).toContainText('Čeká na nastavení')
    await expect(row).toContainText(/Pozvánka odeslána/)

    // The e-mail asks for password, authenticator and e-mail verification; the link itself opens no app session.
    const mail = await waitForMail(page.request, email, since)
    expect(mail.Text).toMatch(KEYCLOAK_ADMIN_ACTIONS)
    const secret = await completeInvitation(browser, actionLink(mail), password)

    // The invitee signs in with the new password and the authenticator.
    const invitee = await browser.newContext()
    const inviteePage = await invitee.newPage()
    await inviteePage.goto(centreUrl('jih', '/'))
    await signInThroughKeycloak(inviteePage, email, { password, otp: { base32: secret } })
    await inviteePage.waitForURL(centreUrl('jih', '/admin'))
    await expect(inviteePage.getByRole('heading', { name: 'Jste přihlášeni' })).toBeVisible()
    await invitee.close()

    await page.reload()
    await expect(row).toContainText('Aktivní')
    await expect(row).toContainText('Iva P.')
    await expect(row).toContainText(/Dnes \d{1,2}:\d{2}/)

    // §2.2: Refund is a grant on top of the reception role.
    await openRowMenu(row, 'Upravit')
    const edit = page.getByRole('dialog', { name: 'Upravit člena personálu' })
    await expect(edit.getByText(email)).toBeVisible()
    await edit.getByRole('switch', { name: /Refundace/ }).click()
    await edit.getByRole('button', { name: 'Uložit' }).click()
    await expect(page.getByText('Změny jsou uložené.')).toBeVisible()
    await expect(row).toContainText('Refundace')
    await expect(row).not.toContainText('Export')

    await openRowMenu(row, 'Deaktivovat')
    await expect(page.getByText('Přístup je deaktivovaný.')).toBeVisible()
    await expect(row).toContainText('Deaktivován')
    await openRowMenu(row, 'Znovu aktivovat')
    await expect(page.getByText('Přístup je znovu aktivní.')).toBeVisible()
    await expect(row).toContainText('Aktivní')

    // A password reset by e-mail keeps the OTP and asks for it (no password-only staff session).
    const reset = await browser.newContext()
    const resetPage = await reset.newPage()
    await resetPage.goto(centreUrl('jih', '/'))
    await resetPage.waitForURL(KEYCLOAK_AUTH_URL)
    await resetPage.getByRole('link', { name: 'Zapomenuté heslo' }).click()
    await resetPage.locator('#username').fill(email)
    const resetSince = new Date()
    await resetPage.locator('button[name="send"]').click()
    await resetPage.goto(actionLink(await waitForMail(resetPage.request, email, resetSince)))
    await expect(resetPage.locator('#otp')).toBeVisible()
    await resetPage.locator('#otp').fill(totpWith(secret, { encoding: 'base32' }))
    await resetPage.locator('#kc-login').click()
    const newPassword = 'Recepce-e2e-2027'
    await resetPage.locator('#password-new').fill(newPassword)
    await resetPage.locator('#password-confirm').fill(newPassword)
    await resetPage.getByRole('button', { name: 'Uložit heslo' }).click()
    await resetPage.waitForURL(centreUrl('jih', '/admin'))
    await reset.close()

    const again = await browser.newContext()
    const againPage = await again.newPage()
    await againPage.goto(centreUrl('jih', '/'))
    await signInThroughKeycloak(againPage, email, { password: newPassword })
    await expect(againPage.locator('#otp')).toBeVisible()
    await again.close()
  })

  test('staff without an authenticator are denied at sign-in and pointed at the invitation', async ({
    page,
    browser,
    request,
  }) => {
    // An existing customer (password, verified e-mail) invited as staff has no OTP until they use the invitation.
    const email = uniqueEmail('e2e-customer-staff')
    const password = 'Zakaznik-e2e-2026'
    await signUpCustomer(page, 'jih', { email, password, firstName: 'Ondřej', lastName: 'Zákazník' })

    const token = await accessToken(request, 'test-centre-admin', { staff: true })
    const since = new Date()
    const invited = await request.post(centreApi('jih', '/staff'), {
      headers: { authorization: `Bearer ${token}` },
      data: { email, firstName: 'Ondřej', lastName: 'Zákazník', role: 'reception', canRefund: false, canExport: false },
    })
    expect(invited.status()).toBe(201)
    const mail = await waitForMail(request, email, since)
    expect(mail.Text).toContain('Konfigurace OTP')
    expect(mail.Text).not.toContain('Aktualizace hesla')

    const context = await browser.newContext()
    const denied = await context.newPage()
    await denied.goto(centreUrl('jih', '/'))
    await signInThroughKeycloak(denied, email, { password })
    await expect(denied.getByText('Dokončete nastavení přes odkaz z pozvánky.')).toBeVisible()
    await expect(denied.getByTestId('totp-secret')).toHaveCount(0)
    expect(new URL(denied.url()).host).toBe('localhost:8180')
    await context.close()
  })
})
