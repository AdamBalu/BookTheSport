import { readFileSync } from 'node:fs'

import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

import { expectNoRawKeys } from '../support/benefit.ts'
import { centreClient, expectApiError, expectThemeColour, SEED } from '../support/catalogue.ts'
import {
  clientOf,
  deleteDialog,
  DESK,
  ERIKA,
  figuresOf,
  JIH_ID,
  keycloakUserExists,
  type Login,
  myDataRow,
  needsThrowawayDatabase,
  newLogin,
  openDelete,
  passwordGrant,
  readDownload,
  registerAgain,
  scanFor,
  signInLogin,
  sweepLogins,
} from '../support/customer-data.ts'
import { ADMIN, qeLastName, qeWalkIn, RECEPTION, reseed } from '../support/customers.ts'
import { centreFingerprint, psqlOwner } from '../support/db.ts'
import { bookSomewhere, cancelMine, type Customer, runTask } from '../support/notifications.ts'
import { expectMinTarget, expectNoHorizontalScroll, pageSettled } from '../support/page.ts'
import { platformApi } from '../support/platform.ts'
import { openCalendar, panelOf, REFUND_RECEPTION } from '../support/reception.ts'
import { centreUrl, KEYCLOAK_AUTH_URL, signInStaff, signInThroughKeycloak } from '../support/stack.ts'

// GDPR-1, GDPR-2, GDPR-4, XC-3, XC-16, XC-17 on the real stack: design 2026-10-31-customer-data-gdpr, mockups
// screen-account-profile, screen-admin-customers, screen-reception-customer-card, screen-admin-staff, G-D1 to G-D5.
// Throwaway database only (support/customer-data.ts).

test.beforeEach(needsThrowawayDatabase)
test.afterAll(async ({ request }) => {
  await sweepLogins(request)
})

const SEVER_TENNIS = { activityId: SEED.severTennis, courts: [SEED.severCourt1], days: [2, 5] as [number, number] }
const customerAt = (login: Login, slug: string): Customer => ({
  email: login.email,
  password: login.password,
  profileId: login.profiles[slug] ?? '',
  client: clientOf(login, slug),
})
const isAnonymised = (profileId: string) =>
  psqlOwner(`SELECT anonymised_at IS NOT NULL FROM customer_profile WHERE id = '${profileId}'`) === 't'
const mirror = (accountId: string) =>
  psqlOwner(
    `SELECT email, first_name IS NULL, erased_at IS NOT NULL FROM identity_user_account WHERE id = '${accountId}'`,
  )
const HOME = `${new URL(centreUrl('jih', '/')).origin}/`
const expectNoDataKeys = async (page: Page) => {
  await expectNoRawKeys(page)
  await expect(page.locator('body')).not.toContainText(
    /\b(account\.data|customers\.(export|retention|anonymise))\.[a-zA-Z]+/,
  )
}
const SEVER_ID = 'a1b2c3d4-0000-4000-8000-000000000002'
// §2.1: what a per-centre erasure leaves naming the person: the other centre's own rows (her Sever booking's events
// carry the live account as actor) and the login's mirror.
const KEPT_ELSEWHERE = ['booking_event', 'customer_person', 'customer_profile', 'identity_user_account']
const accessCountOf = (profileIds: readonly string[]) =>
  psqlOwner(
    `SELECT count(*) FROM audit_personal_data_access WHERE customer_profile_id IN (${profileIds.map((id) => `'${id}'`).join(',')})`,
  )

test.describe('Moje data', () => {
  test.beforeAll(reseed)

  test('the copy holds this centre only, soft-deleted notes too, and logs no account (GDPR-1, XC-3)', async ({
    page,
  }) => {
    const exportRows = (actor: string) =>
      Number(
        psqlOwner(
          `SELECT count(*) FROM audit_personal_data_access WHERE customer_profile_id = '${ERIKA.jih}' AND kind = 'export' AND ${actor}`,
        ),
      )
    const anonymousBefore = exportRows('actor_account_id IS NULL')
    const withActorBefore = exportRows('actor_account_id IS NOT NULL')
    await signInLogin(page, 'jih', { email: ERIKA.user, password: ERIKA.user })
    await expect(page.getByRole('heading', { name: 'Moje data' })).toBeVisible()

    const [download] = await Promise.all([page.waitForEvent('download'), myDataRow(page, 'Stáhnout moje data').click()])
    expect(download.suggestedFilename()).toBe('book-a-sport-data-jih.json')
    const body = (await readDownload(download)).toString('utf8')
    const copy = JSON.parse(body) as Record<string, unknown[]> & {
      format: string
      centre: { slug: string }
      account: { email: string; firstName: string } | null
    }
    expect(copy.format).toBe('bookthesport.personal-data/1')
    expect(copy.centre.slug).toBe('jih')
    expect(copy.account?.email).toBe(ERIKA.email)
    expect(copy.profiles?.length).toBe(2)
    expect(copy.people?.length).toBe(2)
    expect(body).toContain(ERIKA.note)
    expect(body).toContain(ERIKA.deletedNote)
    expect(copy.bookings?.length).toBe(
      Number(
        psqlOwner(
          `SELECT count(*) FROM booking WHERE booker_profile_id IN ('${ERIKA.jih}', '${ERIKA.duplicate}') AND deleted_at IS NULL`,
        ),
      ),
    )
    // XC-3: nothing of Sever. No staff identity either (design §2.5).
    expect(body).not.toMatch(/Sever/i)
    expect(body).not.toContain(ERIKA.sever)
    for (const staff of psqlOwner(
      `SELECT a.email FROM identity_staff_member s JOIN identity_user_account a ON a.id = s.user_account_id WHERE s.centre_id = (SELECT id FROM centre WHERE slug = 'jih')`,
    ).split('\n')) {
      expect(body).not.toContain(staff)
    }
    expect(exportRows('actor_account_id IS NULL')).toBe(anonymousBefore + 1)
    expect(exportRows('actor_account_id IS NOT NULL')).toBe(withActorBefore)
  })

  test('blockers: this centre names the booking and the fee, everywhere names Sever with no link (GDPR-1, GDPR-4)', async ({
    page,
  }) => {
    await signInLogin(page, 'jih', { email: ERIKA.user, password: ERIKA.user })

    const here = await openDelete(page, 'centre')
    await expect(here.getByText(/Máte nadcházející rezervace \(1\)\. Nejdřív je zrušte\./)).toBeVisible()
    await expect(here.getByText(/Máte nezaplacený poplatek 300\s*Kč\. Domluvte se prosím s recepcí\./)).toBeVisible()
    await expect(here.getByText('Přihlášení zůstane, protože máte profil i v jiném centru.')).toBeVisible()
    await expect(here.getByRole('button', { name: 'Smazat', exact: true })).toBeDisabled()
    await expect(here.getByRole('link', { name: 'Moje rezervace' })).toHaveAttribute('href', '/bookings')
    await here.getByRole('button', { name: 'Zrušit' }).click()
    await expect(here).toBeHidden()

    const all = await openDelete(page, 'everywhere')
    await expect(all.getByText('Sportcentrum Sever')).toBeVisible()
    await expect(all.getByText('Dokud to nevyřešíte, nesmažeme nic.')).toBeVisible()
    await expect(all.getByText('Tím zmizí i vaše přihlášení.')).toBeVisible()
    await expect(all.getByRole('button', { name: 'Smazat', exact: true })).toBeDisabled()
    // The other centre's row: name only, no link (orchestrator decision 2); this centre's keeps its link.
    await expect(all.getByRole('link')).toHaveCount(1)
    expect(isAnonymised(ERIKA.jih)).toBe(false)
  })

  test('the last profile takes the login: toast, sign-in refused, a stale tab signed out, no ghost mirror (GDPR-4)', async ({
    page,
    context,
    request,
  }) => {
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    const stale = await context.newPage()
    await stale.goto(centreUrl('jih', '/profile'))
    await expect(stale.getByRole('heading', { name: 'Moje data' })).toBeVisible()

    const dialog = await openDelete(page, 'centre')
    await expect(dialog.getByText('Tím zmizí i vaše přihlášení.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet je smazaný i s přihlášením.')).toBeVisible()

    expect(isAnonymised(login.profiles.jih ?? '')).toBe(true)
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(false)
    expect(mirror(login.accountId)).toBe(`deleted+${login.accountId}@invalid|t|t`)

    // The stale tab's token is still valid: it is refused, signs out and re-creates nobody.
    await stale.reload()
    await expect(stale.getByRole('button', { name: 'Přihlásit se' })).toBeVisible({ timeout: 20_000 })
    await expectApiError(await customerAt(login, 'jih').client.send('GET', '/me'), 409, 'ACCOUNT_ERASURE_PENDING')
    expect(psqlOwner(`SELECT count(*) FROM identity_user_account WHERE email = '${login.email}'`)).toBe('0')

    await page.goto(centreUrl('jih', '/profile'))
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await signInThroughKeycloak(page, login.email, { password: login.password })
    await expect(page.getByText('Nesprávný e-mail nebo heslo.')).toBeVisible()
    await expect(page).toHaveURL(/\/realms\/bookthesport\//)
  })

  test('a profile at Sever keeps the login: toast, Sever untouched, jih asks for a new profile, stale tab harmless (GDPR-4)', async ({
    page,
    context,
    request,
  }) => {
    const login = await newLogin(request, ['jih', 'sever'])
    const severRow = () =>
      psqlOwner(
        `SELECT email_normalized, phone_e164, customer_number, anonymised_at FROM customer_profile WHERE id = '${login.profiles.sever ?? ''}'`,
      )
    const severBefore = severRow()
    await signInLogin(page, 'jih', login)
    const stale = await context.newPage()
    await stale.goto(centreUrl('jih', '/profile'))
    await expect(stale.getByRole('heading', { name: 'Moje data' })).toBeVisible()

    const dialog = await openDelete(page, 'centre')
    await expect(dialog.getByText('Přihlášení zůstane, protože máte profil i v jiném centru.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet v tomto centru je smazaný. Přihlášení zůstalo.')).toBeVisible()

    expect(isAnonymised(login.profiles.jih ?? '')).toBe(true)
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(true)
    expect(severRow()).toBe(severBefore)

    // The stale tab no longer finds the old profile: it asks for a new one, with a new number.
    await stale.reload()
    await expect(stale).toHaveURL(/\/profile\/complete|\/realms\//, { timeout: 20_000 })
    const again = await customerAt(login, 'jih').client.json<{ id: string; customerNumber: string }>(
      'POST',
      '/me/profile',
      201,
      {
        firstName: login.firstName,
        lastName: login.lastName,
        phone: login.phones.jih,
        language: 'cs',
        acceptTerms: true,
        marketingConsent: false,
      },
    )
    expect(again.id).not.toBe(login.profiles.jih)
    expect(again.customerNumber).not.toBe(login.numbers.jih)
  })

  test('Smazat všude: a booking at Sever refuses all of it, then everything goes with the login (GDPR-4)', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request, ['jih', 'sever'])
    const sever = customerAt(login, 'sever')
    const booked = await bookSomewhere(sever, SEVER_TENNIS)
    await signInLogin(page, 'jih', login)

    const refused = await openDelete(page, 'everywhere')
    await expect(refused.getByText('Sportcentrum Sever')).toBeVisible()
    await expect(refused.getByText(/Máte nadcházející rezervace \(1\)/)).toBeVisible()
    await expect(refused.getByText('Dokud to nevyřešíte, nesmažeme nic.')).toBeVisible()
    await expect(refused.getByRole('button', { name: 'Smazat', exact: true })).toBeDisabled()
    await expect(refused.getByRole('link')).toHaveCount(0)
    await refused.getByRole('button', { name: 'Zrušit' }).click()
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(false)
    expect(isAnonymised(login.profiles.sever ?? '')).toBe(false)

    await cancelMine(sever, booked.bookingId)
    const dialog = await openDelete(page, 'everywhere')
    await expect(dialog.getByText('Kopii svých údajů si stahujete v každém centru zvlášť.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet je smazaný i s přihlášením.')).toBeVisible()
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(true)
    expect(isAnonymised(login.profiles.sever ?? '')).toBe(true)
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(false)
  })

  test('a stale preview: booked in another tab, the delete is refused, the dialog stays and nobody is signed out (Review Focus 5)', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    const dialog = await openDelete(page, 'centre')
    const smazat = dialog.getByRole('button', { name: 'Smazat', exact: true })
    await expect(smazat).toBeEnabled()

    await bookSomewhere(customerAt(login, 'jih'))
    await smazat.click()
    await expect(dialog.getByText(/Máte nadcházející rezervace \(1\)/)).toBeVisible()
    await expect(smazat).toBeDisabled()
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/\/profile/)
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(false)
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(true)
  })

  test('a sign-in older than the limit: the dialog asks again and comes back to itself (§4.1)', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    // A real token with no auth_time stands in for an old sign-in: the api refuses both the same way, and it cannot be
    // made older without waiting. The E2E_REAUTH_WAIT test below does the real wait.
    const noAuthTime = await passwordGrant(request, login.email, login.password)
    let swapping = true
    await page.route('**/api/**', async (route) => {
      const headers = route.request().headers()
      const swap = swapping && headers.authorization !== undefined
      await route.continue({ headers: swap ? { ...headers, authorization: `Bearer ${noAuthTime}` } : headers })
    })
    const dialog = await openDelete(page, 'centre')
    await expect(
      dialog.getByText('Smazání je nevratné, proto se nejdřív znovu přihlaste. Pak se sem vrátíte.'),
    ).toBeVisible()
    const again = dialog.getByRole('button', { name: 'Přihlásit se znovu' })
    await expect(again).toBeEnabled()
    await expect(dialog.getByRole('button', { name: 'Smazat', exact: true })).toHaveCount(0)
    const client = customerAt(login, 'jih').client
    await expectApiError(await client.send('DELETE', '/me/profile'), 403, 'REAUTH_REQUIRED')
    await expectApiError(await client.send('DELETE', '/me/account'), 403, 'REAUTH_REQUIRED')

    swapping = false
    await again.click()
    await page.waitForURL(KEYCLOAK_AUTH_URL)
    await expect(page.locator('#password')).toBeVisible()
    await page.locator('#password').fill(login.password)
    if (await page.locator('#username').isVisible()) await page.locator('#username').fill(login.email)
    await page.locator('#kc-login').click()
    await page.waitForURL(/\/profile\?delete=centre/)
    const back = deleteDialog(page)
    await expect(back.getByRole('button', { name: 'Smazat', exact: true })).toBeEnabled()
    await expectMinTarget(back.getByRole('button', { name: 'Smazat', exact: true }))
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(false)
  })

  test('a real sign-in over 15 minutes old (only with E2E_REAUTH_WAIT, it really waits)', async ({ page, request }) => {
    test.skip(!process.env.E2E_REAUTH_WAIT, 'Waits 15.5 minutes: E2E_REAUTH_WAIT=1 runs it.')
    test.setTimeout(20 * 60_000)
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    await expect((await openDelete(page, 'centre')).getByRole('button', { name: 'Smazat', exact: true })).toBeEnabled()
    await page.waitForTimeout(15.5 * 60_000)
    await page.reload()
    const dialog = deleteDialog(page)
    await expect(dialog.getByRole('button', { name: 'Přihlásit se znovu' })).toBeVisible({ timeout: 20_000 })
    await expect(dialog.getByRole('button', { name: 'Smazat', exact: true })).toHaveCount(0)
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(false)
  })
})

const csvRows = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
const accessCount = (kind: string) =>
  Number(
    psqlOwner(`SELECT count(*) FROM audit_personal_data_access WHERE centre_id = '${JIH_ID}' AND kind = '${kind}'`),
  )
const auditEntries = (entity: string) =>
  psqlOwner(
    `SELECT entity_id, coalesce(new_values::text, ''), coalesce(old_values::text, ''), actor_kind FROM audit_log_entry WHERE entity_type = '${entity}' AND centre_id = '${JIH_ID}' ORDER BY created_at`,
  )
    .split('\n')
    .filter(Boolean)
const openCustomers = async (page: Page, user: string) => {
  await page.goto(centreUrl('jih', '/customers'))
  await signInStaff(page, user)
  await expect(page.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()
}
const cardMenu = async (page: Page) => {
  await page.getByRole('button', { name: 'Další akce' }).first().click()
  return page.getByRole('menu')
}
const openAnonymise = async (page: Page) => {
  await (await cardMenu(page)).getByRole('menuitem', { name: 'Anonymizovat zákazníka' }).click()
  const dialog = page.getByRole('dialog', { name: 'Anonymizovat zákazníka?' })
  await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Anonymizovat', exact: true })).toBeVisible()
  return dialog
}
const previewKeys = [
  'blockers',
  'creditMinor',
  'currency',
  'debtMinor',
  'hasLogin',
  'mergedProfiles',
  'passMinor',
  'payoutAllowed',
  'upcomingBookings',
]
const CARD_READY = 'Poznámky personálu'

test.describe('Staff exports (XC-16, XC-3)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  test('reception has neither the button nor the routes; a foreign customer or group is 404', async ({
    page,
    request,
  }) => {
    const reception = await centreClient(request, RECEPTION)
    await expectApiError(await reception.send('POST', '/customers/export', {}), 403, 'FORBIDDEN')
    await expectApiError(await reception.send('POST', `/customers/${DESK.marie}/data-export`), 403, 'FORBIDDEN')

    await openCustomers(page, RECEPTION)
    await expect(page.getByRole('button', { name: 'Exportovat' })).toHaveCount(0)
    await expect(page.getByText('Neaktivní zákazníky anonymizujeme po')).toHaveCount(0)
    await page.goto(centreUrl('jih', `/customers/${DESK.marie}`))
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const menu = await cardMenu(page)
    await expect(menu.getByRole('menuitem', { name: 'Stáhnout údaje zákazníka' })).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: 'Anonymizovat zákazníka' })).toHaveCount(0)

    const refund = await centreClient(request, REFUND_RECEPTION)
    expect((await refund.send('POST', `/customers/${ERIKA.sever}/data-export`)).status()).toBe(404)
    const severGroup = psqlOwner(
      `SELECT g.id FROM pricing_customer_group g JOIN centre c ON c.id = g.centre_id WHERE c.slug = 'sever' LIMIT 1`,
    )
    expect((await refund.send('POST', '/customers/export', { groupId: severGroup })).status()).toBe(404)
  })

  test('the list CSV: guarded cells, one row per live customer, one summary entry, an access row each', async ({
    page,
    request,
  }) => {
    // A name that a spreadsheet would run: the names route refuses it, so it is set directly here.
    psqlOwner(
      `UPDATE customer_person SET first_name = '=SUM(A1)', last_name = '@cmd' WHERE customer_profile_id = '${DESK.marie}'`,
    )
    const accessBefore = accessCount('export')
    const auditBefore = auditEntries('CustomerExport').length

    await openCustomers(page, REFUND_RECEPTION)
    const button = page.getByRole('button', { name: 'Exportovat' })
    await expectMinTarget(button)
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    expect(download.suggestedFilename()).toBe('book-a-sport-customers-jih.csv')
    const bytes = await readDownload(download)
    expect(bytes.subarray(0, 3).toString('hex'), 'UTF-8 BOM').toBe('efbbbf')
    const rows = csvRows(bytes.toString('utf8'))
    const live = Number(
      psqlOwner(
        `SELECT count(*) FROM customer_profile WHERE centre_id = '${JIH_ID}' AND merged_into_id IS NULL AND anonymised_at IS NULL AND deleted_at IS NULL`,
      ),
    )
    expect(rows.length - 1).toBe(live)
    await expect(page.getByText(new RegExp(`Export je hotový: ${String(live)} zákazn`))).toBeVisible()
    expect(rows[0]?.split(';').length).toBe(10)
    const marie = rows.find((row) => row.includes('marie.stala@example.com')) ?? ''
    expect(marie).toContain(`'=SUM(A1)`)
    expect(marie).toContain(`'@cmd`)
    expect(rows.join('\n')).not.toContain('Anonymizovaný')
    expect(rows.join('\n')).not.toContain('anon-')
    // The merged duplicate has its own number and phone: it is not a row of its own.
    expect(rows.join('\n')).not.toContain('+420604500901')

    // XC-16: one access row per exported profile with the actor, one summary entry with counts and no name.
    expect(accessCount('export') - accessBefore).toBe(live)
    const actor = psqlOwner(
      `SELECT count(*) FROM audit_personal_data_access WHERE kind = 'export' AND customer_profile_id = '${DESK.marie}' AND actor_account_id = (SELECT id FROM identity_user_account WHERE email = 'test-reception-refund@example.com')`,
    )
    expect(Number(actor)).toBeGreaterThan(0)
    const entries = auditEntries('CustomerExport')
    expect(entries.length - auditBefore).toBe(1)
    const entry = entries.at(-1) ?? ''
    expect(entry).toContain(`"rowCount": ${String(live)}`)
    expect(entry).not.toMatch(/Marie|Stálá|=SUM/)

    // The search text never narrows the file, and the caption says so.
    await page.getByRole('main').getByRole('textbox').first().fill('Marie')
    await expect(page.getByText('Export obsahuje všechny zákazníky. Hledaný text se do něj nepromítá.')).toBeVisible()

    // The group filter narrows it; no-store on the answer.
    const refund = await centreClient(request, REFUND_RECEPTION)
    const everyone = await refund.send('POST', '/customers/export', {})
    expect(everyone.headers()['cache-control']).toContain('no-store')
    const group = psqlOwner(
      `SELECT group_id FROM pricing_group_membership WHERE customer_profile_id = '${ERIKA.jih}' LIMIT 1`,
    )
    const filtered = await refund.send('POST', '/customers/export', { groupId: group })
    expect(filtered.status()).toBe(200)
    expect(csvRows(await filtered.text()).length).toBeLessThan(rows.length)
  })

  test('the card download: Export permission, no login section, the actor logged (GDPR-1, XC-16)', async ({ page }) => {
    await page.goto(centreUrl('jih', `/customers/${ERIKA.jih}`))
    await signInStaff(page, REFUND_RECEPTION)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const menu = await cardMenu(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      menu.getByRole('menuitem', { name: 'Stáhnout údaje zákazníka' }).click(),
    ])
    const body = (await readDownload(download)).toString('utf8')
    const copy = JSON.parse(body) as { account: unknown; centre: { slug: string } }
    expect(copy.account).toBeNull()
    expect(copy.centre.slug).toBe('jih')
    expect(body).not.toMatch(/Sever/i)
    await expect(page.getByText('Údaje zákazníka jsou stažené.')).toBeVisible()
    const entry = auditEntries('CustomerExport').at(-1) ?? ''
    expect(entry).toContain(ERIKA.jih)
    expect(entry).not.toMatch(new RegExp(`${ERIKA.firstName}|${ERIKA.lastName}`))
  })
})

test.describe('The retention period (GDPR-2)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  const retention = async (request: APIRequestContext) => {
    const admin = await centreClient(request, ADMIN)
    return admin.json<{ anonymiseAfterMonths: number; nextRunCount: number }>('GET', '/customer-data/retention', 200)
  }
  const field = (page: Page) => page.getByRole('button', { name: /^Doba do anonymizace/ })
  const pick = async (page: Page, option: string) => {
    await field(page).click()
    await page.getByRole('listbox', { name: 'Doba do anonymizace' }).getByRole('option', { name: option }).click()
  }

  test('a longer period saves by itself; a shorter one with people in it asks with the count; reception is refused', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    await admin.json('PUT', '/customer-data/retention', 200, { anonymiseAfterMonths: 36 })
    const reception = await centreClient(request, RECEPTION)
    await expectApiError(await reception.send('GET', '/customer-data/retention'), 403, 'FORBIDDEN')
    await expectApiError(
      await reception.send('PUT', '/customer-data/retention', { anonymiseAfterMonths: 60 }),
      403,
      'FORBIDDEN',
    )
    for (const months of [6, 11, 121]) {
      await expectApiError(
        await admin.send('PUT', '/customer-data/retention', { anonymiseAfterMonths: months }),
        400,
        'VALIDATION_FAILED',
      )
    }
    expect((await retention(request)).nextRunCount).toBe(1)

    await openCustomers(page, ADMIN)
    await expect(page.getByText('Neaktivní zákazníky anonymizujeme po')).toBeVisible()
    await expect(page.getByText('Příští běh: 1 zákazník', { exact: true })).toBeVisible()
    await expect(field(page)).toContainText('3 letech')
    await expectMinTarget(field(page))

    await pick(page, '5 letech')
    await expect(page.getByRole('status').filter({ hasText: 'Uloženo' })).toBeVisible()
    await expect.poll(async () => (await retention(request)).anonymiseAfterMonths).toBe(60)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.reload()
    await expect(field(page)).toContainText('5 letech')
    await expect(page.getByText(/^Příští běh: 0 zákazník/)).toBeVisible()

    // From 60 back to 36: Karel crosses it. Cancel leaves everything as it was.
    await pick(page, '3 letech')
    let dialog = page.getByRole('dialog', { name: 'Zkrátit dobu na 3 roky?' })
    await expect(dialog.getByText('Anonymizuje se 1 zákazník při příštím běhu. Nelze to vrátit.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Zrušit' }).click()
    await expect(dialog).toBeHidden()
    await expect(field(page)).toContainText('5 letech')
    expect((await retention(request)).anonymiseAfterMonths).toBe(60)

    // The count is the api's own impact for that period, and the one the next run then shows.
    const { affected } = await admin.json<{ affected: number }>('GET', '/customer-data/retention/impact?months=12', 200)
    await pick(page, '1 roce')
    dialog = page.getByRole('dialog', { name: 'Zkrátit dobu na 1 rok?' })
    await expect(
      dialog.getByText(new RegExp(`Anonymizuj.* ${String(affected)} zákazn.* při příštím běhu`)),
    ).toBeVisible()
    await dialog.getByRole('button', { name: 'Zkrátit', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(field(page)).toContainText('1 roce')
    expect(await retention(request)).toEqual({ anonymiseAfterMonths: 12, nextRunCount: affected })

    const entry = auditEntries('CentreSettings').at(-1) ?? ''
    expect(entry).toContain('anonymiseAfterMonths')
    await admin.json('PUT', '/customer-data/retention', 200, { anonymiseAfterMonths: 36 })
  })
})

test.describe('Anonymising at the desk (GDPR-1, XC-3)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  test('upcoming bookings refuse it, and the dialog says nothing of any other centre', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    const preview = await admin.json<Record<string, unknown>>('GET', `/customers/${ERIKA.jih}/erasure-preview`, 200)
    expect(Object.keys(preview).sort()).toEqual(previewKeys)
    expect(preview).toMatchObject({ upcomingBookings: 1, mergedProfiles: 1, hasLogin: true })
    const refused = await admin.send('POST', `/customers/${ERIKA.jih}/anonymise`, { acceptDebt: true })
    const refusal = await refused.text()
    expect(refused.status()).toBe(409)
    expect(refusal).toContain('ERASURE_BLOCKED')
    expect(refusal).not.toMatch(/Sever/i)

    await page.goto(centreUrl('jih', `/customers/${ERIKA.jih}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const dialog = await openAnonymise(page)
    await expect(dialog.getByText(/Zákazník má nadcházející rezervace \(1\)\. Nejdřív je zrušte\./)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Anonymizovat', exact: true })).toBeDisabled()
    await expect(dialog).not.toContainText(/Sever|jiné centrum|jiném centru/)
  })

  test('a debt must be left without a name on purpose; the card then is read-only with the badge', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    const ofAlena = () => auditEntries('CustomerErasure').filter((row) => row.includes(DESK.alena)).length
    const entriesBefore = ofAlena()
    const before = await admin.json<{ debtMinor: number; upcomingBookings: number }>(
      'GET',
      `/customers/${DESK.alena}/erasure-preview`,
      200,
    )
    expect(before.debtMinor).toBeGreaterThan(0)
    expect(before.upcomingBookings).toBe(0)
    await expectApiError(
      await admin.send('POST', `/customers/${DESK.alena}/anonymise`, { acceptDebt: false }),
      409,
      'ERASURE_BLOCKED',
    )

    await page.goto(centreUrl('jih', `/customers/${DESK.alena}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const dialog = await openAnonymise(page)
    await expect(
      dialog.getByText('Jméno a kontakty zmizí, poznámky a skupiny se smažou.', { exact: false }),
    ).toBeVisible()
    const confirm = dialog.getByRole('button', { name: 'Anonymizovat', exact: true })
    await expect(confirm).toBeDisabled()
    await dialog.getByText('Ponechat dluh bez jména').click()
    await expect(confirm).toBeEnabled()
    await expect(dialog.getByText('Zákazník se k tomuto profilu už nepřihlásí.')).toHaveCount(0)
    await confirm.click()
    await expect(page.getByText('Profil je anonymizovaný.')).toBeVisible()

    await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
    await expect(page.getByText('Anonymizováno', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Další akce' })).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0)
    const card = await admin.json<{
      phoneE164: unknown
      email: unknown
      customerNumber: string
      debt: { owedMinor: number } | null
    }>('GET', `/customers/${DESK.alena}/card`, 200)
    expect(card).toMatchObject({ phoneE164: null, email: null })
    expect(card.customerNumber).toBe(`anon-${DESK.alena}`)
    expect(card.debt?.owedMinor).toBe(before.debtMinor)
    await expectApiError(
      await admin.send('POST', `/customers/${DESK.alena}/notes`, { text: 'QE' }),
      409,
      'CUSTOMER_ANONYMISED',
    )
    // A retry changes nothing and writes no second entry.
    expect(ofAlena()).toBe(entriesBefore + 1)
    expect((await admin.send('POST', `/customers/${DESK.alena}/anonymise`, { acceptDebt: true })).status()).toBe(200)
    expect(ofAlena()).toBe(entriesBefore + 1)
  })

  test('a merged duplicate goes with its survivor, and the dialog counts it', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    const survivor = await qeWalkIn(admin, qeLastName('Sloucena'))
    await new Promise((resolve) => setTimeout(resolve, 5))
    const duplicate = await qeWalkIn(admin, qeLastName('Sloucenb'))
    await admin.json('POST', `/customers/${survivor.id}/merge`, 200, { duplicateId: duplicate.id })
    await expectApiError(
      await admin.send('POST', `/customers/${duplicate.id}/anonymise`, { acceptDebt: false }),
      409,
      'CUSTOMER_MERGED',
    )

    await page.goto(centreUrl('jih', `/customers/${survivor.id}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const dialog = await openAnonymise(page)
    await expect(dialog.getByText('Anonymizuje se i sloučený profil (1).')).toBeVisible()
    await dialog.getByRole('button', { name: 'Anonymizovat', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
    expect(isAnonymised(duplicate.id)).toBe(true)
    expect(scanFor([survivor.lastName, duplicate.lastName])).toEqual([])
  })

  test('the login line is the same whether the login goes or stays elsewhere: staff learn nothing (XC-3)', async ({
    page,
    request,
  }) => {
    const alone = await newLogin(request)
    const elsewhere = await newLogin(request, ['jih', 'sever'])
    await bookSomewhere(customerAt(elsewhere, 'sever'), SEVER_TENNIS)
    const admin = await centreClient(request, ADMIN)
    const previewOf = (login: Login) =>
      admin.json<Record<string, unknown>>('GET', `/customers/${login.profiles.jih ?? ''}/erasure-preview`, 200)
    expect(await previewOf(elsewhere)).toEqual(await previewOf(alone))
    expect(await previewOf(alone)).toMatchObject({ hasLogin: true, blockers: [], upcomingBookings: 0 })

    await page.goto(centreUrl('jih', `/customers/${elsewhere.profiles.jih ?? ''}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    let dialog = await openAnonymise(page)
    await expect(dialog.getByText('Zákazník se k tomuto profilu už nepřihlásí.')).toBeVisible()
    const text = await dialog.innerText()
    expect(text).not.toMatch(/Sever|jiné|zmizí i přihlášení|zůstane/)
    await dialog.getByRole('button', { name: 'Anonymizovat', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
    expect(await keycloakUserExists(request, elsewhere.keycloakId)).toBe(true)
    expect(isAnonymised(elsewhere.profiles.sever ?? '')).toBe(false)

    await page.goto(centreUrl('jih', `/customers/${alone.profiles.jih ?? ''}`))
    await expect(page.getByText(CARD_READY)).toBeVisible()
    dialog = await openAnonymise(page)
    await expect(dialog.getByText('Zákazník se k tomuto profilu už nepřihlásí.')).toBeVisible()
    const scrub = (shown: string, login: Login) =>
      shown
        .replaceAll(login.lastName, '')
        .replaceAll(login.email, '')
        .replace(/\+?[\d ]{9,}/g, '')
    expect(scrub(await dialog.innerText(), alone)).toBe(scrub(text, elsewhere))
    await dialog.getByRole('button', { name: 'Anonymizovat', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
    await expect.poll(() => keycloakUserExists(request, alone.keycloakId)).toBe(false)

    // Foreign centre: every route answers 404 for Sever's id, whoever asks at jih.
    const sever = elsewhere.profiles.sever ?? ''
    expect((await admin.send('GET', `/customers/${sever}/erasure-preview`)).status()).toBe(404)
    expect((await admin.send('POST', `/customers/${sever}/anonymise`, { acceptDebt: false })).status()).toBe(404)
    expect((await admin.send('POST', `/customers/${sever}/data-export`)).status()).toBe(404)
  })

  test('the calendar and the panel show the label; the anonymised booking keeps its place', async ({
    page,
    request,
  }) => {
    const reception = await centreClient(request, RECEPTION)
    const [id = '', day = ''] = psqlOwner(
      `SELECT id, to_char(starts_at AT TIME ZONE 'Europe/Prague', 'YYYY-MM-DD') FROM booking WHERE booker_profile_id = '${DESK.anonymised}' ORDER BY starts_at DESC LIMIT 1`,
    ).split('|')
    const panel = JSON.stringify(await panelOf(reception, id))
    expect(panel).toContain('Anonymizovaný')
    expect(panel).not.toContain('@')

    await openCalendar(page, RECEPTION, { date: day, activity: SEED.padel })
    await expect(page.getByText(/Anonymizovaný profil/).first()).toBeVisible()
  })
})

test.describe('An erased staff row (GDPR-4, decision 6)', () => {
  const addMember = (login: Login, deactivated: boolean) =>
    psqlOwner(`INSERT INTO identity_staff_member (id, centre_id, user_account_id, role, can_refund, can_export, deactivated_at, updated_at)
      VALUES (gen_random_uuid(), '${JIH_ID}', '${login.accountId}', 'reception', false, false, ${deactivated ? 'now()' : 'NULL'}, now()) RETURNING id`).split(
      '\n',
    )[0] ?? ''

  test('a deactivated member deleting everywhere leaves a nameless row with no menu, and it cannot come back', async ({
    page,
    browser,
    request,
  }) => {
    const login = await newLogin(request)
    const memberId = addMember(login, true)
    await signInLogin(page, 'jih', login)
    const dialog = await openDelete(page, 'everywhere')
    await expect(dialog.getByText('Tím zmizí i vaše přihlášení.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(false)

    const admin = await centreClient(request, ADMIN)
    const staff = await admin.json<{ data: { id: string; email: string | null; accountErased: boolean }[] }>(
      'GET',
      '/staff?pageSize=100',
      200,
    )
    expect(staff.data.find((member) => member.id === memberId)).toMatchObject({ email: null, accountErased: true })
    await expectApiError(
      await admin.send('PATCH', `/staff/${memberId}`, { deactivated: false }),
      409,
      'ACCOUNT_ERASURE_PENDING',
    )

    const context = await browser.newContext()
    const desk = await context.newPage()
    await desk.goto(centreUrl('jih', '/admin/staff'))
    await signInStaff(desk, ADMIN)
    const rows = desk.getByRole('row').filter({ hasText: 'Smazaný účet' })
    await expect(rows.first()).toBeVisible()
    for (const row of await rows.all()) {
      await expect(row).toContainText('Deaktivováno')
      await expect(row.getByRole('button')).toHaveCount(0)
      await expect(row).not.toContainText('Markerova')
      await expect(row).not.toContainText('invalid')
    }
    await context.close()

    // After 24 h the membership keeps the row as an anchor with no name, no e-mail and no subject (Choice 83).
    psqlOwner(
      `UPDATE identity_user_account SET erased_at = now() - interval '25 hours' WHERE id = '${login.accountId}'`,
    )
    expect((await runTask('account-erasure-finish')).code).toBe(0)
    expect(
      psqlOwner(
        `SELECT keycloak_subject, email, first_name IS NULL, last_name IS NULL FROM identity_user_account WHERE id = '${login.accountId}'`,
      ),
    ).toBe(`deleted:${login.accountId}|deleted+${login.accountId}@invalid|t|t`)
  })

  test('an active membership keeps the login, and says so', async ({ page, request }) => {
    const login = await newLogin(request)
    addMember(login, false)
    await signInLogin(page, 'jih', login)
    const dialog = await openDelete(page, 'centre')
    await expect(dialog.getByText('Přihlášení zůstane, protože máte roli v personálu centra.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet je smazaný. Přihlášení zůstalo kvůli roli v personálu centra.')).toBeVisible()
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(true)
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(true)
  })
})

test.describe('The privacy guarantee (GDPR-1, GDPR-4, design §2.1)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  // A person's day and month figures as staff see them, without the name: what a report sums must not move.
  const figuresSeenByStaff = async (request: APIRequestContext, days: readonly string[], months: readonly string[]) => {
    const admin = await centreClient(request, ADMIN)
    const seen: unknown[] = []
    for (const month of months) {
      seen.push(await admin.json('GET', `/benefit-report?month=${month}`, 200))
    }
    for (const day of days) {
      const answer = await admin.json<Record<string, unknown>>(
        'GET',
        `/reception/calendar/day?activityId=${SEED.squash}&date=${day}`,
        200,
      )
      // The clock and the change stamp move by themselves; the name is what the erasure changes on purpose.
      const { serverNow: _now, stamp: _stamp, ...day_ } = answer
      seen.push(
        JSON.parse(
          JSON.stringify(day_)
            .replaceAll(`${ERIKA.firstName} ${ERIKA.lastName}`, 'X')
            .replaceAll('Anonymizovaný profil', 'X'),
        ),
      )
    }
    return JSON.stringify(seen)
  }

  test('Erika at jih: every table scanned, nothing of hers remains at jih, figures and Sever unchanged', async ({
    page,
    request,
  }) => {
    const ids = [ERIKA.jih, ERIKA.duplicate]
    const [jihNumber = '', duplicateNumber = ''] = psqlOwner(
      `SELECT customer_number FROM customer_profile WHERE id IN ('${ERIKA.jih}', '${ERIKA.duplicate}') ORDER BY id DESC`,
    ).split('\n')
    expect(jihNumber).not.toBe(duplicateNumber)
    const accountId = psqlOwner(`SELECT id FROM identity_user_account WHERE email = '${ERIKA.email}'`)
    const subject = psqlOwner(`SELECT keycloak_subject FROM identity_user_account WHERE id = '${accountId}'`)

    // The blockers, handled: she cancels the booking; v1 has no route that settles a fee (T7), so its part goes by SQL.
    const client = await centreClient(request, ERIKA.user, 'jih', { staff: false })
    const upcoming = psqlOwner(
      `SELECT id FROM booking WHERE booker_profile_id = '${ERIKA.jih}' AND ends_at > now() AND status::text LIKE 'confirmed%'`,
    )
    const { cancellation } = await client.json<{ cancellation: { feeMinor: number } | null }>(
      'GET',
      `/me/bookings/${upcoming}`,
      200,
    )
    await client.json('POST', `/me/bookings/${upcoming}/cancel`, 200, { expectedFeeMinor: cancellation?.feeMinor ?? 0 })
    // The fee of that cancel is ledger money now: written off, so no debt blocks the erasure this test is about.
    const feeParts = psqlOwner(
      `SELECT id FROM sales_order_due_part WHERE purpose = 'fee' AND order_id IN (SELECT order_id FROM booking WHERE booker_profile_id = '${ERIKA.jih}')`,
    )
    const writer = await centreClient(request, ADMIN)
    for (const id of feeParts.split('\n').filter(Boolean))
      await writer.send('POST', `/due-parts/${id}/write-off`, { reason: 'goodwill' }).catch(() => undefined)

    const sever = () => centreFingerprint(SEVER_ID)
    const severBefore = sever()
    const days = psqlOwner(
      `SELECT DISTINCT to_char(starts_at AT TIME ZONE 'Europe/Prague', 'YYYY-MM-DD') FROM booking WHERE booker_profile_id = '${ERIKA.jih}' AND ends_at < now()`,
    ).split('\n')
    const months = [...new Set(days.map((day) => day.slice(0, 7)))]
    const figuresBefore = figuresOf(ids)
    const staffBefore = await figuresSeenByStaff(request, days, months)
    const accessBefore = accessCountOf(ids)
    const entriesBefore = auditEntries('CustomerErasure').length

    await signInLogin(page, 'jih', { email: ERIKA.user, password: ERIKA.user })
    const dialog = await openDelete(page, 'centre')
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet v tomto centru je smazaný. Přihlášení zůstalo.')).toBeVisible()

    // Nothing at jih, in any table, under any spelling: folded forms too, as the search keys hold them.
    const hits = scanFor([
      ERIKA.lastName,
      'mazalova',
      ERIKA.email,
      '+420604200109',
      '+420 604 200 109',
      '+420604500901',
      '+420 604 500 901',
      ERIKA.note,
      ERIKA.deletedNote,
      accountId,
      subject,
    ])
    expect(hits.filter((hit) => hit.centre === JIH_ID)).toEqual([])
    // What remains is Sever's own rows and the login's mirror, both named in §2.1.
    const elsewhere = [...new Set(hits.filter((hit) => hit.centre !== JIH_ID).map((hit) => hit.table))].sort()
    expect(elsewhere.filter((table) => !KEPT_ELSEWHERE.includes(table))).toEqual([])
    expect(
      psqlOwner(
        `SELECT customer_number FROM customer_profile WHERE id IN ('${ERIKA.jih}', '${ERIKA.duplicate}') ORDER BY id`,
      ),
    ).toBe(`anon-${ERIKA.jih}\nanon-${ERIKA.duplicate}`)
    for (const table of ['customer_note', 'pricing_group_membership', 'booking_watch']) {
      const rows = psqlOwner(
        `SELECT count(*) FROM ${table} WHERE customer_profile_id IN ('${ERIKA.jih}', '${ERIKA.duplicate}')`,
      )
      expect(rows, table).toBe('0')
    }
    expect(
      psqlOwner(
        `SELECT first_name, last_name, date_of_birth FROM customer_person WHERE customer_profile_id = '${ERIKA.jih}'`,
      ),
    ).toBe('Anonymizovaný|profil|')

    // Figures: every money row and report the same, to the byte (design §2.7).
    expect(figuresOf(ids)).toBe(figuresBefore)
    expect(await figuresSeenByStaff(request, days, months)).toBe(staffBefore)
    expect(sever()).toBe(severBefore)
    expect(accessCountOf(ids)).toBe(accessBefore)

    // Gone from the search, the list and the exports; an old QR shows nothing about her (Review Focus 4).
    const desk = await centreClient(request, REFUND_RECEPTION)
    for (const q of [ERIKA.lastName, 'Anonymizovaný', ERIKA.email]) {
      const found = await desk.json<{ total: number }>('POST', '/customers/search', 200, { q })
      expect(found.total, q).toBe(0)
    }
    await expectApiError(await desk.send('POST', `/customers/${ERIKA.jih}/data-export`), 409, 'CUSTOMER_ANONYMISED')
    const myCopy = await client.send('POST', '/me/data-export')
    expect(myCopy.status()).toBe(404)
    const panel = JSON.stringify(await panelOf(desk, upcoming))
    expect(panel).toContain('Anonymizovaný')
    expect(panel).not.toMatch(new RegExp(`${ERIKA.firstName}|${ERIKA.lastName}|${ERIKA.email}|604 200`))

    const qr = psqlOwner(`SELECT qr_token FROM booking WHERE id = '${upcoming}'`)
    const lookup = await desk.send('POST', '/reception/check-ins/lookup', { qr })
    expect(lookup.status()).toBe(200)
    expect(await lookup.text()).not.toMatch(new RegExp(`${ERIKA.firstName}|${ERIKA.lastName}|${ERIKA.email}|604 200`))

    // Audit and access entries: the id and an enum, never a name (ADR-0063), and on the log's own answer too.
    // One per profile, the duplicate too. Entries of earlier runs outlive the seed (T7), so these are the new ones.
    const entries = auditEntries('CustomerErasure').slice(entriesBefore)
    expect(entries).toHaveLength(ids.length)
    for (const entry of entries) {
      expect(entry).toContain('"trigger": "customer"')
      expect(entry).not.toMatch(new RegExp(`${ERIKA.firstName}|${ERIKA.lastName}|${ERIKA.email}|${accountId}`))
    }
    const admin = await centreClient(request, ADMIN)
    const log = JSON.stringify(await admin.json('GET', `/audit-log?pageSize=100&customerId=${ERIKA.jih}`, 200))
    expect(log).toContain('CustomerErasure')
    expect(log).not.toMatch(new RegExp(`${ERIKA.firstName}|${ERIKA.lastName}|${ERIKA.email}`))

    // The Sever profile still answers, the old booking QR shows nothing about her.
    const atSever = await centreClient(request, ERIKA.user, 'sever', { staff: false })
    const me = await atSever.json<{ profile: { id: string } | null }>('GET', '/me', 200)
    expect(me.profile?.id).toBe(ERIKA.sever)

    // No marker in the api's own log either (NFR-11).
    if (process.env.E2E_API_LOG) {
      const written = readFileSync(process.env.E2E_API_LOG, 'utf8')
      for (const marker of [ERIKA.lastName, ERIKA.email, '+420604200109', ERIKA.note, ERIKA.deletedNote]) {
        expect(written.includes(marker), `api log holds ${marker}`).toBe(false)
      }
    }
  })

  test('a person gone from every centre, 24 h later: no marker in any table at all (GDPR-4)', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request, ['jih', 'sever'])
    await signInLogin(page, 'jih', login)
    const dialog = await openDelete(page, 'everywhere')
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    const markers = [login.lastName, login.lastName.toLowerCase(), login.email, ...Object.values(login.phones)]
    expect(scanFor(markers)).toEqual([])
    expect(
      psqlOwner(
        `SELECT first_name, last_name FROM customer_person WHERE customer_profile_id = '${login.profiles.sever ?? ''}'`,
      ),
    ).toBe('Anonymised|profile')

    // Until the removal only the mirror holds the subject, so a stale token stays refused. Then nothing does.
    expect(scanFor([login.keycloakId, login.accountId]).map((hit) => hit.table)).toEqual([
      'identity_user_account',
      'identity_user_account',
    ])
    psqlOwner(
      `UPDATE identity_user_account SET erased_at = now() - interval '25 hours' WHERE id = '${login.accountId}'`,
    )
    expect((await runTask('account-erasure-finish')).code).toBe(0)
    expect(scanFor([login.keycloakId, login.accountId])).toEqual([])

    // Coming back with the same e-mail: a stranger (Review Focus 1).
    const back = await registerAgain(request, login.email, login.password)
    const me = await back.json<{ profile: unknown }>('GET', '/me', 200)
    expect(me.profile).toBeNull()
  })
})

test.describe('The nightly job (GDPR-2, XC-17)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  test('it takes exactly who the count said: 37 months yes, 35 no, a sign-in counts, the login follows', async ({
    request,
  }) => {
    const admin = await centreClient(request, ADMIN)
    await admin.json('PUT', '/customer-data/retention', 200, { anonymiseAfterMonths: 36 })
    // Other rows on the stack (an import, another spec) may be old too: the counts here are of what this test ages, and
    // the runs are held to the count the screen gave just before them.
    const counted = async () =>
      (await admin.json<{ nextRunCount: number }>('GET', '/customer-data/retention', 200)).nextRunCount
    const anonymisedAtJih = () =>
      Number(
        psqlOwner(`SELECT count(*) FROM customer_profile WHERE centre_id = '${JIH_ID}' AND anonymised_at IS NOT NULL`),
      )
    const before = await counted()

    // A login with only jih, old: the job takes it and its Keycloak user. One with Sever too loses only jih's profile.
    const alone = await newLogin(request)
    const both = await newLogin(request, ['jih', 'sever'])
    for (const login of [alone, both]) {
      psqlOwner(
        `UPDATE customer_profile SET created_at = now() - interval '5 years', last_activity_at = NULL WHERE id = '${login.profiles.jih ?? ''}'`,
      )
    }
    const nextRunCount = await counted()
    expect(nextRunCount).toBe(before + 2)

    // No test-* login may be old enough, or the run below would delete a test-* Keycloak user.
    expect(
      psqlOwner(
        `SELECT count(*) FROM customer_profile p JOIN identity_user_account a ON a.id = p.user_account_id
         WHERE p.created_at < now() - interval '11 months' AND a.email LIKE 'test-%'`,
      ),
    ).toBe('0')

    const anonymisedBefore = anonymisedAtJih()
    const run = await runTask('customer-anonymise')
    expect(run.code, run.output).toBe(0)
    expect(anonymisedAtJih() - anonymisedBefore, 'the run takes exactly the counted profiles').toBe(nextRunCount)
    for (const marker of ['Karel', 'Starý', alone.email, alone.lastName]) {
      expect(run.output.includes(marker), `the job logged ${marker}`).toBe(false)
    }
    expect(isAnonymised(DESK.karel)).toBe(true)
    expect(isAnonymised(DESK.marie)).toBe(false)
    expect(isAnonymised(DESK.pavel)).toBe(false)
    expect(isAnonymised(alone.profiles.jih ?? '')).toBe(true)
    expect(isAnonymised(both.profiles.jih ?? '')).toBe(true)
    expect(isAnonymised(both.profiles.sever ?? '')).toBe(false)
    expect(await keycloakUserExists(request, alone.keycloakId)).toBe(false)
    expect(await keycloakUserExists(request, both.keycloakId)).toBe(true)
    const entry = auditEntries('CustomerErasure').find((row) => row.includes(DESK.karel)) ?? ''
    expect(entry).toContain('inactivity')
    expect(entry).not.toMatch(/Karel|Starý/)
    expect(await counted()).toBe(0)

    // A second run takes nobody.
    const anonymised = psqlOwner(`SELECT count(*) FROM customer_profile WHERE anonymised_at IS NOT NULL`)
    expect((await runTask('customer-anonymise')).code).toBe(0)
    expect(psqlOwner(`SELECT count(*) FROM customer_profile WHERE anonymised_at IS NOT NULL`)).toBe(anonymised)

    // The shortest period takes Marie as well, and exactly what its impact said; Pavel's sign-in a month ago keeps him.
    await admin.json('PUT', '/customer-data/retention', 200, { anonymiseAfterMonths: 12 })
    const { affected } = await admin.json<{ affected: number }>('GET', '/customer-data/retention/impact?months=12', 200)
    expect(affected).toBeGreaterThanOrEqual(1)
    const anonymisedAt36 = anonymisedAtJih()
    expect((await runTask('customer-anonymise')).code).toBe(0)
    expect(anonymisedAtJih() - anonymisedAt36, 'the run takes exactly the impact count').toBe(affected)
    expect(isAnonymised(DESK.marie)).toBe(true)
    expect(isAnonymised(DESK.pavel)).toBe(false)
    await admin.json('PUT', '/customer-data/retention', 200, { anonymiseAfterMonths: 36 })
  })
})

test.describe('A restore re-applies erasures (design §2.8)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  test('snapshot, erase, restore: still anonymised, one entry, no mirror holding the e-mail, reactivation allowed', async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000)
    const api = await platformApi(request)
    const admin = await centreClient(request, ADMIN)
    const login = await newLogin(request)
    // This run's own snapshot: an earlier run's would not hold the person made above.
    const earlier = new Set((await api.snapshots(JIH_ID)).map((s) => s.id))
    const fresh = async () => (await api.snapshots(JIH_ID)).filter((s) => s.kind === 'manual' && !earlier.has(s.id))
    expect((await api.send('POST', `/platform/centres/${JIH_ID}/snapshots`)).status()).toBe(202)
    await expect.poll(async () => (await fresh()).map((s) => s.status), { timeout: 120_000 }).toContain('ready')
    const snapshot = (await fresh()).find((s) => s.status === 'ready')

    // After the snapshot: Karel at the desk, the fresh person by themselves.
    expect((await admin.send('POST', `/customers/${DESK.karel}/anonymise`, { acceptDebt: false })).status()).toBe(200)
    await signInLogin(page, 'jih', login)
    const dialog = await openDelete(page, 'centre')
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    expect(await keycloakUserExists(request, login.keycloakId)).toBe(false)
    const ofKarel = () => auditEntries('CustomerErasure').filter((row) => row.includes(DESK.karel)).length
    const karelEntries = ofKarel()
    expect(karelEntries).toBeGreaterThan(0)

    await api.setStatus(JIH_ID, 'suspend')
    try {
      const started = await api.send('POST', '/platform/restores', { snapshotId: snapshot?.id })
      expect(started.status(), await started.text()).toBe(202)
      const { id } = (await started.json()) as { id: string }
      await expect.poll(async () => (await api.restore(id)).status, { timeout: 180_000 }).not.toBe('running')
      expect(await api.restore(id)).toMatchObject({ status: 'completed', failureCode: null })
      expect((await api.centre('jih')).status).toBe('suspended')

      expect(isAnonymised(DESK.karel)).toBe(true)
      expect(isAnonymised(login.profiles.jih ?? '')).toBe(true)
      expect(isAnonymised(DESK.pavel)).toBe(false)
      expect(ofKarel()).toBe(karelEntries)
      expect(scanFor([login.lastName, login.email, 'Starý'])).toEqual([])
    } finally {
      await api.setStatus(JIH_ID, 'reactivate')
    }
    expect((await api.centre('jih')).status).toBe('active')
    expect(isAnonymised(DESK.karel)).toBe(true)
  })
})

test.describe('The audit log screen (XC-16)', () => {
  test('an export and an erasure show as their own rows, with no customer name', async ({ page, request }) => {
    const admin = await centreClient(request, ADMIN)
    const walkIn = await qeWalkIn(admin, qeLastName('Auditni'))
    expect((await admin.send('POST', `/customers/${walkIn.id}/anonymise`, { acceptDebt: false })).status()).toBe(200)
    expect((await admin.send('POST', '/customers/export', {})).status()).toBe(200)

    await page.goto(centreUrl('jih', '/admin/audit-log'))
    await signInStaff(page, ADMIN)
    await expect(page.getByText('Anonymizace zákazníka').first()).toBeVisible()
    await expect(page.getByText('Export zákazníků').first()).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(walkIn.lastName)
  })
})

test.describe('Moje data in English (sever)', () => {
  test('the section and the dialog follow the language, with no raw keys', async ({ page, request }) => {
    const login = await newLogin(request, ['sever'])
    await signInLogin(page, 'sever', login)
    await expect(page.getByRole('heading', { name: 'My data' })).toBeVisible()
    await expect(myDataRow(page, 'Download my data')).toBeVisible()
    await expect(myDataRow(page, 'Delete everywhere')).toBeVisible()
    await myDataRow(page, 'Delete account at this centre').click()
    const dialog = deleteDialog(page)
    await expect(dialog.getByText(/This cannot be undone\./)).toBeVisible()
    await expect(dialog.getByText('Your sign-in goes too.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled()
    await expectNoDataKeys(page)
  })
})

test.describe('Stubbed answers the real stack cannot give on demand (G-D1)', () => {
  test('the download fails: the toast, and the row is usable again; a slow delete shows its progress', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    await page.route('**/api/me/data-export', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500,"code":"INTERNAL"}' }),
    )
    const row = myDataRow(page, 'Stáhnout moje data')
    await row.click()
    await expect(page.getByText('Stažení se nepovedlo. Zkuste to znovu.')).toBeVisible()
    await expect(row).toBeEnabled()
    await page.unroute('**/api/me/data-export')

    // The hover state of the danger rows (G-D2).
    const danger = myDataRow(page, 'Smazat účet v tomto centru')
    await danger.hover()
    await expect(async () => {
      await expectThemeColour(danger, 'backgroundColor', 'palette-dangerTint')
    }).toPass({ timeout: 5_000 })

    // The real delete, held back a moment: "Mažeme…", then "Smazáno", then the sign-out.
    const dialog = await openDelete(page, 'centre')
    await page.route('**/api/me/profile', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800))
      await route.continue()
    })
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Mažeme…' })).toHaveAttribute('aria-busy', 'true')
    await expect(dialog.getByText('Smazáno')).toBeVisible()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(page.getByText('Účet je smazaný i s přihlášením.')).toBeVisible()
  })

  test('pending: the toast says the login is finishing; 503: nothing changed, the dialog stays', async ({
    page,
    request,
  }) => {
    const login = await newLogin(request)
    await signInLogin(page, 'jih', login)
    let dialog = await openDelete(page, 'centre')
    await page.route('**/api/me/profile', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'x' }),
          })
        : route.continue(),
    )
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText(
      'Smazání se nepovedlo a nic se nezměnilo. Zkuste to prosím za chvíli.',
    )
    await expect(page).toHaveURL(/\/profile/)
    await page.unroute('**/api/me/profile')
    await dialog.getByRole('button', { name: 'Zrušit' }).click()
    await expect(dialog).toBeHidden()

    dialog = await openDelete(page, 'centre')
    await page.route('**/api/me/profile', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ loginRemoved: false, loginOutcome: 'removed', pending: true }),
          })
        : route.continue(),
    )
    await dialog.getByRole('button', { name: 'Smazat', exact: true }).click()
    await page.waitForURL(HOME, { timeout: 20_000 })
    await expect(
      page.getByText('Účet je smazaný. Přihlášení dokončujeme na pozadí, už se jím nepřihlásíte.'),
    ).toBeVisible()
    expect(isAnonymised(login.profiles.jih ?? '')).toBe(false)
  })
})

test.describe('Fidelity, strict: 390 and 1440 px, light and dark (G-D1 to G-D5)', () => {
  test.beforeAll(reseed)
  test.afterAll(reseed)

  // Owner's decision: "Zrušit" is the app's shared paper button in every form dialog, not the text button G-D3 draws.
  test('the anonymise dialog cancels with the shared paper button', async ({ page }) => {
    await page.goto(centreUrl('jih', `/customers/${DESK.alena}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const dialog = await openAnonymise(page)
    const cancel = dialog.getByRole('button', { name: 'Zrušit' })
    await expectThemeColour(cancel, 'color', 'palette-text-primary')
    await expectThemeColour(cancel, 'backgroundColor', 'palette-background-default')
  })

  test('the debt is left on the flat card with the round check, under the warning tint (G-D3, dark)', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(centreUrl('jih', `/customers/${DESK.alena}`))
    await signInStaff(page, ADMIN)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.getByText(CARD_READY)).toBeVisible()
    const dialog = await openAnonymise(page)
    await expectThemeColour(
      dialog.locator('.MuiCard-root').filter({ hasText: 'Nezaplaceno' }),
      'backgroundColor',
      'palette-warningTint',
    )
    const choice = dialog.locator('label').filter({ hasText: 'Ponechat dluh bez jména' })
    await expectThemeColour(choice, 'backgroundColor', 'palette-background-default')
    const check = choice.locator(':scope > span[aria-hidden="true"]')
    await expect(check).toHaveCSS('border-radius', '50%')
    const [text, mark] = await Promise.all([
      dialog.getByText('Ponechat dluh bez jména').boundingBox(),
      check.boundingBox(),
    ])
    expect(mark?.x ?? 0).toBeGreaterThan(text?.x ?? 0)
  })

  test('the read-only card keeps its two columns level and says nothing of "yet" (G-D3)', async ({ page }) => {
    await page.goto(centreUrl('jih', `/customers/${DESK.anonymised}`))
    await signInStaff(page, ADMIN)
    await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
    // This profile keeps a debt, and its card opens the left column above "Rezervace", as on any card (G-C13): what stays
    // level is the top of the two columns, the children of the grid.
    const columnTop = (name: string) =>
      page.getByRole('heading', { name, exact: true }).evaluate((heading) => {
        let element: Element = heading
        while (element.parentElement && getComputedStyle(element.parentElement).display !== 'grid')
          element = element.parentElement
        return element.getBoundingClientRect().top
      })
    await pageSettled(page)
    expect(Math.abs((await columnTop('Rezervace')) - (await columnTop('Skupiny')))).toBeLessThanOrEqual(1)
    await expect(page.getByText('V žádné skupině', { exact: true })).toBeVisible()
    await expect(page.getByText('Žádné poznámky', { exact: true })).toBeVisible()
    await expect(page.getByText(/Zatím/)).toHaveCount(0)
  })

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`Moje data and the delete dialog at ${String(width)} px, ${scheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height })
        await page.emulateMedia({ colorScheme: scheme })
        await signInLogin(page, 'jih', { email: ERIKA.user, password: ERIKA.user })
        await page.emulateMedia({ colorScheme: scheme })
        const download = myDataRow(page, 'Stáhnout moje data')
        const danger = myDataRow(page, 'Smazat účet v tomto centru')
        await expect(download).toBeVisible()
        await expectThemeColour(danger, 'color', 'palette-error-main')
        await expectThemeColour(myDataRow(page, 'Smazat všude'), 'color', 'palette-error-main')
        await expectMinTarget(download)
        await expectMinTarget(danger)
        await expectNoHorizontalScroll(page)
        await expectNoDataKeys(page)
        await expect(page.getByRole('main')).not.toContainText(/online|kredit/i)

        const dialog = await openDelete(page, 'centre')
        // The sheet slides in: measure once it has stopped.
        await page.waitForTimeout(500)
        const box = await dialog.boundingBox()
        if (width === 390) {
          // A bottom sheet on the phone: full width, against the bottom edge.
          expect(Math.round(box?.width ?? 0)).toBe(width)
          expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(height)
        } else {
          expect(Math.round(box?.width ?? 0)).toBe(520)
        }
        const smazat = dialog.getByRole('button', { name: 'Smazat', exact: true })
        await expect(smazat).toBeDisabled()
        await expectThemeColour(smazat, 'color', 'palette-text-secondary')
        await expectThemeColour(smazat, 'backgroundColor', 'palette-controlDisabled')
        await expectMinTarget(smazat)
        await expectMinTarget(dialog.getByRole('button', { name: 'Zrušit' }))
        await expectThemeColour(dialog.getByRole('button', { name: 'Zrušit' }), 'color', 'palette-text-primary')
        await expectMinTarget(dialog.getByRole('link', { name: 'Moje rezervace' }))
        const notice = dialog.getByText(/Máte nezaplacený poplatek/).locator('xpath=ancestor-or-self::span[1]/..')
        await expectThemeColour(notice, 'backgroundColor', 'palette-warningTint')
        await expectThemeColour(dialog, 'backgroundColor', 'palette-background-paper')
        await expect(dialog).not.toContainText(/online|kredit|e-mailem/i)
        await expectNoHorizontalScroll(page)
        await page.screenshot({ path: test.info().outputPath(`moje-data-${String(width)}-${scheme}.png`) })
      })

      test(`the list, the card and the staff row at ${String(width)} px, ${scheme}`, async ({ page, request }) => {
        await page.setViewportSize({ width, height })
        await page.emulateMedia({ colorScheme: scheme })
        await openCustomers(page, ADMIN)
        await page.emulateMedia({ colorScheme: scheme })
        await expectMinTarget(page.getByRole('button', { name: 'Exportovat' }))
        const field = page.getByRole('button', { name: /^Doba do anonymizace/ })
        await expectMinTarget(field)
        await expectNoHorizontalScroll(page)
        await expectNoDataKeys(page)
        await page.screenshot({
          path: test.info().outputPath(`list-${String(width)}-${scheme}.png`),
          fullPage: true,
        })

        await page.goto(centreUrl('jih', `/customers/${DESK.alena}`))
        await expect(page.getByText(CARD_READY)).toBeVisible()
        const dialog = await openAnonymise(page)
        const confirm = dialog.getByRole('button', { name: 'Anonymizovat', exact: true })
        // Her debt holds it back: disabled, it reads muted like every disabled button; accepted, it is the danger colour.
        await expect(confirm).toBeDisabled()
        await expectThemeColour(confirm, 'color', 'palette-text-secondary')
        await dialog.getByText('Ponechat dluh bez jména').click()
        await expect(confirm).toBeEnabled()
        await pageSettled(page)
        await expectThemeColour(confirm, 'color', 'palette-error-main')
        await expectMinTarget(confirm)
        await expectMinTarget(dialog.getByRole('button', { name: 'Zrušit' }))
        await expectNoHorizontalScroll(page)
        await page.screenshot({ path: test.info().outputPath(`anonymise-${String(width)}-${scheme}.png`) })
        await dialog.getByRole('button', { name: 'Zrušit' }).click()

        await page.goto(centreUrl('jih', `/customers/${DESK.anonymised}`))
        await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()
        await expectNoHorizontalScroll(page)
        await expectNoDataKeys(page)
        await page.screenshot({
          path: test.info().outputPath(`anonymised-${String(width)}-${scheme}.png`),
          fullPage: true,
        })

        // The note caption of G-D5.
        await page.goto(centreUrl('jih', `/customers/${DESK.marie}`))
        await expect(page.getByText(CARD_READY)).toBeVisible()
        await page.getByRole('button', { name: 'Přidat', exact: true }).last().click()
        await expect(page.getByText('Zákazník si může své údaje vyžádat.')).toBeVisible()
        const admin = await centreClient(request, ADMIN)
        expect((await admin.send('GET', '/customer-data/retention')).status()).toBe(200)
      })
    }
  }
})
