import { expect, type Page, test } from '@playwright/test'

import { actionLink, waitForMail } from '../support/mailpit.ts'
import { deleteCustomers, needsThrowawayDatabase, uniqueAddress } from '../support/notifications.ts'
import { centreUrl, KEYCLOAK_AUTH_URL } from '../support/stack.ts'

// NOT-1, NOT-3: Keycloak sends sign-up and password reset itself (ADR-0019) through the theme keycloak/themes/
// bookthesport/email (design §2.7). Both e-mails, both languages, on the shared realm, from the app's own sign-in page.

const PASSWORD = 'Heslo-e2e-2026'

const COPY = {
  cs: {
    create: 'Vytvořit účet',
    verifySubject: 'Ověřte svůj e-mail',
    verifyBody: 'Potvrďte prosím svou adresu odkazem.',
    verifyHeading: 'Ověřte e-mail',
    forgot: 'Zapomenuté heslo',
    resetSubject: 'Nastavení nového hesla',
    resetBody: 'Nové heslo si nastavíte odkazem.',
  },
  en: {
    create: 'Create account',
    verifySubject: 'Verify your e-mail',
    verifyBody: 'Please confirm your address with the link.',
    verifyHeading: 'Verify your e-mail',
    forgot: 'Forgot password',
    resetSubject: 'Set a new password',
    resetBody: 'You can set a new password with the link.',
  },
} as const

test.beforeEach(needsThrowawayDatabase)
test.afterAll(({ request }) => deleteCustomers(request))

// The app's redirect to the sign-in page, in `locale`, as the language menu on that page leaves it.
const signInPage = async (page: Page, locale: string, extra: Record<string, string> = {}) => {
  await page.goto(centreUrl('jih', '/profile'))
  await page.waitForURL(KEYCLOAK_AUTH_URL)
  const url = new URL(page.url())
  url.searchParams.set('ui_locales', locale)
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value)
  await page.goto(url.toString())
}

const signUp = async (page: Page, locale: 'cs' | 'en', email: string) => {
  const copy = COPY[locale]
  await signInPage(page, locale, { prompt: 'create' })
  await expect(page.getByRole('heading', { name: copy.create })).toBeVisible()
  await page.locator('#firstName').fill('QE')
  await page.locator('#lastName').fill('Notifikace')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: copy.create }).click()
}

const requestReset = async (page: Page, locale: 'cs' | 'en', email: string) => {
  const copy = COPY[locale]
  await signInPage(page, locale)
  await page.getByRole('link', { name: copy.forgot }).click()
  await page.locator('#username').fill(email)
  await page.locator('[type=submit]').first().click()
}

for (const locale of ['cs', 'en'] as const) {
  const copy = COPY[locale]

  test(`sign-up and reset in ${locale}: subject, body and a working link (NOT-1, NOT-3)`, async ({
    browser,
    page,
    request,
  }) => {
    const email = uniqueAddress(`kc${locale}`)
    const started = new Date()
    await signUp(page, locale, email)
    const verify = await waitForMail(request, email, started)
    expect(verify.Subject).toBe(copy.verifySubject)
    expect(verify.Text).toContain(copy.verifyBody)

    await page.goto(actionLink(verify))
    await page.waitForURL(centreUrl('jih', '/profile/complete'))

    // Someone who forgot the password has no session in this browser: a browser of its own.
    const guest = await browser.newPage()
    const before = new Date()
    await requestReset(guest, locale, email)
    const reset = await waitForMail(request, email, before)
    expect(reset.Subject).toBe(copy.resetSubject)
    expect(reset.Text).toContain(copy.resetBody)
    expect(reset.Text).toMatch(
      locale === 'cs'
        ? /Odkaz platí .*Pokud žádost nepochází od vás/s
        : /The link is valid for .*did not come from you/s,
    )
    await guest.goto(actionLink(reset))
    await expect(guest.locator('#password-new')).toBeVisible()
    await guest.close()
  })
}

// The T6 open question against NOT-3, recorded: Keycloak stores the locale at sign-up, and it beats the page later on.
test('a reset from an English page, on an account that signed up in Czech, comes in English (NOT-3)', async ({
  browser,
  page,
  request,
}) => {
  test.fail(true, 'BUG NT-QE (open question T6): the stored sign-up locale beats the page; the e-mail comes in Czech.')
  const email = uniqueAddress('kcmix')
  const started = new Date()
  await signUp(page, 'cs', email)
  await page.goto(actionLink(await waitForMail(request, email, started)))
  await page.waitForURL(centreUrl('jih', '/profile/complete'))
  const guest = await browser.newPage()
  const before = new Date()
  await requestReset(guest, 'en', email)
  const reset = await waitForMail(request, email, before)
  await guest.close()
  expect(reset.Subject).toBe(COPY.en.resetSubject)
})
