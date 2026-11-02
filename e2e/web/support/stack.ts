import { type APIRequestContext, expect, type Page } from '@playwright/test'

import { devTotpSecret, totp, totpWith } from '../../support/totp.ts'
import { keycloakTurn } from './keycloak-turn.ts'
import { actionLink, waitForMail } from './mailpit.ts'

// The real local stack (CLAUDE.md "QA / E2E verification doctrine"): the web dev server on E2E_WEB_PORT proxies /api
// to the running api; Keycloak (realm bookthesport) on E2E_KEYCLOAK_URL. Test users: password = username, staff OTP
// secret `bts-dev-totp-<username>` (keycloak/realm-export.json).

const PORT = process.env.E2E_WEB_PORT ?? '5173'
const KEYCLOAK = process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8180'
const REALM_URL = `${KEYCLOAK}/realms/bookthesport`

export const centreUrl = (slug: string | null, path: string) =>
  `http://${slug ? `${slug}.` : ''}localhost:${PORT}${path}`

export const KEYCLOAK_AUTH_URL = /\/realms\/bookthesport\/protocol\/openid-connect\/auth/

// A unique, valid e-mail per run, so the specs never collide with what an earlier run left in Keycloak.
export const uniqueEmail = (prefix: string) =>
  `${prefix}-${Date.now().toString()}-${Math.floor(Math.random() * 1e6).toString()}@example.com`

type Otp = { user: string } | { base32: string }

const otpCode = (otp: Otp) =>
  'user' in otp ? totp(devTotpSecret(otp.user)) : totpWith(otp.base32, { encoding: 'base32' })

// A seeded user's password is right, so a refusal means another run on this realm signed the account in at that moment
// and the short lock is on: wait it out and send it again. Other accounts are refused for real.
const LOCK_WAIT_MS = 5500
const PASSWORD_ATTEMPTS = 4
const OUTCOME_TIMEOUT_MS = 15_000

const submitPassword = async (page: Page, login: string, password: string) => {
  const refused = page.locator('#password[aria-invalid="true"]')
  for (let attempt = 1; ; attempt += 1) {
    await page.locator('#password').fill(password)
    await keycloakTurn(login)
    await page.locator('#kc-login').click()
    if (!login.startsWith('test-') || attempt === PASSWORD_ATTEMPTS) return
    const wasRefused = await Promise.race([
      refused.waitFor({ timeout: OUTCOME_TIMEOUT_MS }).then(
        () => true,
        () => false,
      ),
      page
        .locator('#otp')
        .waitFor({ timeout: OUTCOME_TIMEOUT_MS })
        .then(
          () => false,
          () => false,
        ),
      page
        .waitForURL((url) => !url.pathname.startsWith('/realms/'), { timeout: OUTCOME_TIMEOUT_MS })
        .then(
          () => false,
          () => false,
        ),
    ])
    if (!wasRefused) return
    await page.waitForTimeout(LOCK_WAIT_MS)
  }
}

// Fills the Keycloak sign-in page the app redirected to; with `otp`, also the second step (staff).
export const signInThroughKeycloak = async (
  page: Page,
  login: string,
  { password = login, otp }: { password?: string; otp?: Otp } = {},
) => {
  await page.waitForURL(KEYCLOAK_AUTH_URL)
  await page.locator('#username').fill(login)
  await submitPassword(page, login, password)
  if (otp) {
    await expect(page.locator('#otp')).toBeVisible()
    await page.waitForLoadState() // A code in before code-field.js attaches is never auto-submitted.
    await keycloakTurn(login)
    // The sixth digit submits (keycloak/.../code-field.js); the button shows only for a submit that hangs.
    await page.locator('#otp').fill(otpCode(otp))
  }
}

// Signs out from the app shell: Keycloak ends the session and returns to the centre's public home (a guest page since
// centre-look), from where `protectedUrl` must ask for the password again.
export const signOutAndExpectPassword = async (page: Page, protectedUrl: string) => {
  const home = new URL(page.url())
  // The staff sidebar has it in the profile menu, the customer's profile as a plain button.
  const plain = page.getByRole('button', { name: 'Odhlásit se' })
  const profile = page.locator('aside [aria-haspopup="menu"]')
  await plain.or(profile).first().waitFor()
  if (await profile.isVisible()) {
    await profile.click()
    await page.getByRole('menuitem', { name: 'Odhlásit se' }).click()
  } else await plain.click()
  await page.waitForURL(`${home.origin}/`)
  await expect(page.getByRole('button', { name: 'Přihlásit se' })).toBeVisible()
  await page.goto(protectedUrl)
  await page.waitForURL(KEYCLOAK_AUTH_URL)
  await expect(page.locator('#password')).toBeVisible()
}

// A seeded staff user signs in at a centre with password and OTP.
export const signInStaff = (page: Page, user: string) => signInThroughKeycloak(page, user, { otp: { user } })

// A guest at `slug` opens the app's own sign-in request with `prompt=create` (what `useAuthActions().signUp`
// sends), registers on the Keycloak page and verifies the e-mail from Mailpit in the same page, so the pending sign-in
// continues back into the app (onboarding, `/profile/complete`).
export const signUpCustomer = async (
  page: Page,
  slug: string,
  { email, password, firstName, lastName }: { email: string; password: string; firstName: string; lastName: string },
) => {
  await page.goto(centreUrl(slug, '/profile'))
  await page.waitForURL(KEYCLOAK_AUTH_URL)
  const url = new URL(page.url())
  url.searchParams.set('prompt', 'create')
  await page.goto(url.toString())

  await expect(page.getByRole('heading', { name: 'Vytvořit účet' })).toBeVisible()
  await page.locator('#firstName').fill(firstName)
  await page.locator('#lastName').fill(lastName)
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  const since = new Date()
  await page.getByRole('button', { name: 'Vytvořit účet' }).click()
  await expect(page.getByRole('heading', { name: 'Ověřte e-mail' })).toBeVisible()
  await page.goto(actionLink(await waitForMail(page.request, email, since)))
  await page.waitForURL(centreUrl(slug, '/profile/complete'))
}

// Access token of a test user from the dev realm's direct grant (`bts direct grant`: staff need `totp`).
export const accessToken = async (request: APIRequestContext, user: string, { staff = false } = {}) => {
  await keycloakTurn(user)
  const response = await request.post(`${REALM_URL}/protocol/openid-connect/token`, {
    form: {
      grant_type: 'password',
      client_id: 'bookthesport-web',
      scope: 'openid',
      username: user,
      password: user,
      ...(staff ? { totp: totp(devTotpSecret(user)) } : {}),
    },
  })
  expect(response.ok(), `token for ${user}`).toBe(true)
  return ((await response.json()) as { access_token: string }).access_token
}

// The address Node reaches the web dev server on (Node does not see E2E_HOST_RESOLVER_RULES): set E2E_WEB_ADDRESS
// to the server's bind address when it is not on localhost (e.g. 127.0.0.13).
const NODE_WEB_ORIGIN = `http://${process.env.E2E_WEB_ADDRESS ?? 'localhost'}:${PORT}`

// The api through the web dev server's /api proxy, the centre named by the dev-only path prefix `/c/<slug>`
// (Node cannot resolve `<slug>.localhost`, the browser can).
export const centreApi = (slug: string, path: string) => `${NODE_WEB_ORIGIN}/api/c/${slug}${path}`

// The api through the same proxy, addressed to a host name instead of the path prefix: Node cannot resolve
// `*.localhost`, so the request goes to the proxy's address with that host in the Host header, which the proxy keeps.
// Needed for the platform host (no path prefix exists for it) and to resolve a centre by its address.
export const hostApi = (host: string, path: string) => ({
  url: `${NODE_WEB_ORIGIN}/api${path}`,
  headers: { host: `${host}:${PORT}` },
})
