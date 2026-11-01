import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, type Page, test } from '@playwright/test'

import {
  centreUrl,
  KEYCLOAK_AUTH_URL,
  signInThroughKeycloak,
  signOutAndExpectPassword,
  signUpCustomer,
  uniqueEmail,
} from '../support/stack.ts'

// Accounts and sign-in (docs/superpowers/plans/2026-10-29-accounts-sign-in.md, Task 9) on the real stack: Keycloak
// sign-up with `prompt=create` and Mailpit verification, in-app onboarding with the consents (AUTH-1, AUTH-2,
// GDPR-3), one login with a profile per centre (AUTH-1), the language stored in the account (NFR-7), the claim of a
// desk profile by verified e-mail and the phone hint (AUTH-5, ADR-0008), sign-out, and a failed sign-in callback.
// Seed: api `npm run seed` (test-customer at jih + sever, desk profiles "Petr Novák" and test-claimer's "Klára").

// The tests share test-customer's profile language and the claim fixture: one worker, in order.
test.describe.configure({ mode: 'default' })

const PASSWORD = 'Heslo-e2e-2026'
const API_DIR = fileURLToPath(new URL('../../../api', import.meta.url))

const PROFILE_HEADING = { cs: 'Profil', en: 'Profile' } as const

const profileHeading = (page: Page, language: 'cs' | 'en') =>
  page.getByRole('heading', { level: 1, name: PROFILE_HEADING[language] })

const signUp = (page: Page, email: string, firstName: string, lastName: string) =>
  signUpCustomer(page, 'jih', { email, password: PASSWORD, firstName, lastName })

test.describe('sign-up and onboarding (AUTH-1, AUTH-2, GDPR-3)', () => {
  test('a new customer signs up, verifies the e-mail and completes the profile with the consents', async ({ page }) => {
    const email = uniqueEmail('e2e-signup')
    await signUp(page, email, 'Eva', 'Testová')

    await expect(page.getByRole('heading', { level: 1, name: 'Dokončení registrace' })).toBeVisible()
    await expect(page.getByText('Ještě pár údajů pro profil v centru Sportcentrum Jih.')).toBeVisible()
    // AUTH-2: names from the sign-up and a phone, nothing else (no date of birth, no address).
    await expect(page.getByLabel('Jméno', { exact: true })).toHaveValue('Eva')
    await expect(page.getByLabel('Příjmení')).toHaveValue('Testová')
    await expect(page.getByRole('textbox')).toHaveCount(3)
    await expect(page.getByText(/narození|adresa/i)).toHaveCount(0)

    // GDPR-3: terms are required, marketing is optional and unticked by default.
    const terms = page.getByRole('checkbox', { name: /Souhlasím s obchodními podmínkami/ })
    const marketing = page.getByRole('checkbox', { name: /novinky a nabídky/ })
    await expect(terms).not.toBeChecked()
    await expect(marketing).not.toBeChecked()
    await page.getByLabel('Telefon').fill('603 111 222')
    await page.getByRole('button', { name: 'Dokončit registraci' }).click()
    await expect(page.getByText('Bez souhlasu s podmínkami profil nezaložíme.')).toBeVisible()
    await expect(page).toHaveURL(centreUrl('jih', '/profile/complete'))

    await terms.check({ force: true })
    await marketing.check({ force: true })
    await page.getByRole('button', { name: 'Dokončit registraci' }).click()

    await page.waitForURL(centreUrl('jih', '/profile'))
    await expect(page.getByText('Profil je připravený.')).toBeVisible()
    await expect(profileHeading(page, 'cs')).toBeVisible()
    await expect(page.getByRole('main').getByText('Eva Testová')).toBeVisible()
    await expect(page.getByText(`${email} · +420 603 111 222`)).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Novinky a nabídky centra' })).toBeChecked()

    // AUTH-1: the same login at another centre asks for no password, only for that centre's profile.
    await page.goto(centreUrl('sever', '/profile'))
    await page.waitForURL(centreUrl('sever', '/profile/complete'))
    await expect(page.getByRole('heading', { level: 1, name: 'Finish signing up' })).toBeVisible()
    await expect(page.getByText('A few more details for your profile at Sportcentrum Sever.')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /terms/i })).not.toBeChecked()
  })
})

test.describe('one login, a profile per centre (AUTH-1, NFR-7)', () => {
  test('test-customer sees the jih profile at jih and the sever profile at sever', async ({ page }) => {
    await page.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(page, 'test-customer')
    await page.waitForURL(centreUrl('jih', '/profile'))
    await expect(page.getByRole('main').getByText('Jana Nováková')).toBeVisible()
    await expect(page.getByText('test-customer@example.com · +420 604 123 456')).toBeVisible()

    await page.goto(centreUrl('sever', '/profile'))
    await page.waitForURL(centreUrl('sever', '/profile'))
    await expect(profileHeading(page, 'en')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('main').getByText('Jana Novakova')).toBeVisible()
    await expect(page.getByText('test-customer@example.com · +421 905 123 456')).toBeVisible()
    await expect(page.getByText('+420 604 123 456')).toHaveCount(0)
  })

  test('the language choice is stored in the account and wins on another device', async ({ page, browser }) => {
    await page.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(page, 'test-customer')
    await page.waitForURL(centreUrl('jih', '/profile'))
    const language = page.getByRole('radiogroup', { name: 'Jazyk' })
    // A previous run that failed half-way may have left English.
    if ((await page.locator('html').getAttribute('lang')) === 'en') {
      await page.getByRole('radio', { name: 'Čeština' }).click()
    }
    await expect(profileHeading(page, 'cs')).toBeVisible()

    const saved = page.waitForResponse(
      (response) => response.url().endsWith('/api/me/profile') && response.request().method() === 'PATCH',
    )
    await language.getByRole('radio', { name: 'English' }).click()
    expect((await saved).status()).toBe(200)
    await expect(profileHeading(page, 'en')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    expect(await page.evaluate(() => localStorage.getItem('bts-language'))).toBe('en')

    await page.reload()
    await expect(profileHeading(page, 'en')).toBeVisible()

    // A fresh browser (no `bts-language` on the device) gets English from the profile.
    const other = await browser.newContext()
    const otherPage = await other.newPage()
    await otherPage.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(otherPage, 'test-customer')
    await otherPage.waitForURL(centreUrl('jih', '/profile'))
    await expect(profileHeading(otherPage, 'en')).toBeVisible()
    await expect(otherPage.locator('html')).toHaveAttribute('lang', 'en')
    await other.close()

    // Back to the seeded Czech.
    await page.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: 'Čeština' }).click()
    await expect(profileHeading(page, 'cs')).toBeVisible()
  })
})

test.describe('desk profiles (AUTH-5, ADR-0008)', () => {
  test('test-claimer claims the desk profile with the same verified e-mail', async ({ page }) => {
    // The seed unlinks the claim fixture on every run.
    execSync('npm run -s seed', { cwd: API_DIR, stdio: 'pipe' })

    await page.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(page, 'test-claimer')
    await page.waitForURL(centreUrl('jih', '/profile/complete'))
    await expect(
      page.getByText('Na recepci už váš profil s tímto e-mailem mají. Po dokončení ho propojíme s vaším účtem.'),
    ).toBeVisible()
    await page.getByRole('checkbox', { name: /Souhlasím s obchodními podmínkami/ }).check({ force: true })
    await page.getByRole('button', { name: 'Dokončit registraci' }).click()

    await page.waitForURL(centreUrl('jih', '/profile'))
    await expect(page.getByText('Propojili jsme váš profil z recepce s vaším účtem.')).toBeVisible()
    // The desk names are kept.
    await expect(page.getByText('Klára Dvořáková')).toBeVisible()
  })

  test('a sign-up with the phone of a desk profile only gets a hint, nothing is linked', async ({ page }) => {
    const email = uniqueEmail('e2e-phone')
    await signUp(page, email, 'Petra', 'Telefonní')
    await page.getByLabel('Telefon').fill('+420 777 123 456')
    await page.getByRole('checkbox', { name: /Souhlasím s obchodními podmínkami/ }).check({ force: true })
    await page.getByRole('button', { name: 'Dokončit registraci' }).click()

    await page.waitForURL(centreUrl('jih', '/profile'))
    await expect(page.getByText('Profil je připravený.')).toBeVisible()
    await expect(
      page.getByText('Na recepci evidují profil se stejným telefonem. Požádejte recepci, ať ho s vaším účtem propojí.'),
    ).toBeVisible()
    await expect(page.getByRole('main').getByText('Petra Telefonní')).toBeVisible()
    await expect(page.getByText('Petr Novák')).toHaveCount(0)
    await expect(page.getByRole('switch', { name: 'Novinky a nabídky centra' })).not.toBeChecked()
  })
})

test.describe('sign-in edges', () => {
  test('sign-out ends the Keycloak session: the next visit asks for the password again', async ({ page }) => {
    await page.goto(centreUrl('jih', '/profile'))
    await signInThroughKeycloak(page, 'test-customer')
    await page.waitForURL(centreUrl('jih', '/profile'))

    await signOutAndExpectPassword(page, centreUrl('jih', '/profile'))
  })

  test('a failed sign-in callback offers a retry instead of redirecting again', async ({ page }) => {
    const redirects: string[] = []
    page.on('framenavigated', (frame) => {
      if (KEYCLOAK_AUTH_URL.test(frame.url())) redirects.push(frame.url())
    })
    await page.goto(centreUrl('jih', '/?error=access_denied&state=e2e'))

    await expect(page.getByRole('heading', { name: 'Přihlášení se nedokončilo' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(redirects).toEqual([])
    expect(new URL(page.url()).host).toBe(new URL(centreUrl('jih', '/')).host)

    await page.getByRole('button', { name: 'Přihlásit se znovu' }).click()
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect(page.locator('#username')).toBeVisible()
  })

  test('a code in the field before the page is ready offers the button: nothing to submit it otherwise', async ({
    page,
  }) => {
    // The repo's script, not the one the shared Keycloak serves from its own checkout.
    const script = readFileSync(
      fileURLToPath(new URL('../../../keycloak/themes/bookthesport/login/resources/js/code-field.js', import.meta.url)),
      'utf8',
    )
    await page.route('**/code-field.js', (route) => route.fulfill({ body: script, contentType: 'text/javascript' }))
    // What a password manager, or a fast automation, does between the parsing of the field and the script's start.
    await page.addInitScript(() => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          const otp = document.querySelector<HTMLInputElement>('#otp')
          if (otp) otp.value = '123456'
        },
        { capture: true, once: true },
      )
    })
    await page.goto(centreUrl('jih', '/start'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await page.locator('#username').fill('test-reception')
    await page.locator('#password').fill('test-reception')
    await page.locator('#kc-login').click()
    await expect(page.locator('#otp')).toHaveValue('123456')
    await expect(page.locator('[data-bts-code-fallback] button')).toBeVisible()
  })
})
