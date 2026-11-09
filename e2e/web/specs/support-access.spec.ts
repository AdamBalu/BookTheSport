import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test'

import { type CentreClient, centreClient, expectApiError } from '../support/catalogue.ts'
import { ADMIN, PEOPLE, resultPanel, searchField } from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { platformApi, platformUrl, signInPlatform } from '../support/platform.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// Support access across hosts (spec XC-20, XC-16; design §2.11, §8.5; mockups screen-admin-support-access, G-S1 to
// G-S3): a platform admin asks on the platform host, the centre admin approves on the centre host, support reads
// customers read-only on the centre host, every read is logged with the grant, and revoking or running out ends it with
// the unknown-route 404. Grants stay in the dev database as history; each test ends with nothing open.

const PLATFORM_ADMIN = 'test-platform-admin'
const REASON = 'QE ověřuje přístup podpory ke kartě zákazníka.'

type Grant = { id: string; state: string; validUntil: string | null }
type Request = { id: string }

const supportReads = (customerId: string) =>
  [
    ['POST', '/customers/search', { q: 'svobodova' }],
    ['POST', '/customers/list', {}],
    ['GET', `/customers/${customerId}/card`, undefined],
    ['GET', `/customers/${customerId}/bookings?scope=upcoming`, undefined],
  ] as const

const expectReads = async (client: CentreClient, status: number) => {
  for (const [method, path, body] of supportReads(PEOPLE.eva)) {
    const response = await client.send(method, path, body)
    expect(response.status(), `${method} ${path}`).toBe(status)
  }
}

// Ends whatever earlier runs left open, so a new request is allowed.
const closeOpenGrants = async (admin: CentreClient) => {
  const grants = await admin.json<Grant[]>('GET', '/support-grants', 200)
  for (const grant of grants) {
    if (grant.state === 'pending') await admin.json('POST', `/support-grants/${grant.id}/decline`, 200)
    if (grant.state === 'active') await admin.json('POST', `/support-grants/${grant.id}/revoke`, 200)
  }
}

const requestAccess = async (request: APIRequestContext) => {
  const api = await platformApi(request)
  const centre = await api.centre('jih')
  const created = await api.send('POST', `/platform/centres/${centre.id}/support-requests`, { reason: REASON })
  expect(created.status(), await created.text()).toBe(201)
  return ((await created.json()) as Request).id
}

const newPage = async (browser: Browser) => (await browser.newContext()).newPage()

const signInAdminOnSupportScreen = async (page: Page) => {
  await page.goto(centreUrl('jih', '/admin/support-access'))
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { level: 1, name: 'Přístup podpory' })).toBeVisible()
}

test('request, approve, read-only reads with the log, revoke, the ended state (XC-20, G-S1 to G-S3)', async ({
  page: platform,
  browser,
  request,
}) => {
  test.setTimeout(180_000)
  const admin = await centreClient(request, ADMIN)
  await closeOpenGrants(admin)
  const support = await centreClient(request, PLATFORM_ADMIN)

  // No grant: the unknown-route 404 on all four reads.
  await expectReads(support, 404)

  // The platform host: the request, with the reason the centre will see.
  await signInPlatform(platform)
  await platform.getByRole('button', { name: /^Další akce: Sportcentrum Jih/ }).click()
  await platform.getByRole('menuitem', { name: 'Požádat o přístup k zákazníkům' }).click()
  const dialog = platform.getByRole('dialog', { name: 'Požádat o přístup k zákazníkům' })
  await expect(dialog.getByText(/Důvod uvidí správce centra\./)).toBeVisible()
  await dialog.getByLabel('Důvod').fill(REASON)
  await dialog.getByRole('button', { name: 'Odeslat žádost' }).click()
  await expect(platform.getByText(/^Žádost čeká na schválení správcem centra/)).toBeVisible()

  await platform.goto(platformUrl('/support-requests'))
  const mine = platform.getByRole('table', { name: 'Moje žádosti' }).getByRole('row').filter({ hasText: REASON })
  await expect(mine.first()).toContainText('Čeká na schválení')
  await expect(mine.first()).toContainText('propadne')
  await expect(mine.first().getByRole('link', { name: 'Otevřít centrum' })).toHaveCount(0)

  // Pending is still no access.
  await expectReads(support, 404)

  // The centre host: the admin sees who asks and why, and approves for 24 h.
  const adminPage = await newPage(browser)
  await signInAdminOnSupportScreen(adminPage)
  await expect(adminPage.getByText(`„${REASON}“`).first()).toBeVisible()
  await expect(adminPage.getByText('Čeká na schválení')).toBeVisible()
  await expect(adminPage.getByText('Bez odpovědi žádost po 24 hodinách propadne.')).toBeVisible()
  await adminPage.getByRole('button', { name: 'Schválit' }).click()
  const approve = adminPage.getByRole('dialog', { name: 'Schválit přístup podpory' })
  await expect(approve).toContainText('jen pro čtení')
  await approve.getByRole('button', { name: 'Schválit na 24 h' }).click()
  await expect(adminPage.getByText(/^Přístup pro .* je schválený\.$/)).toBeVisible()
  await expect(adminPage.getByText(/^Platí do /)).toBeVisible()
  await expect(adminPage.getByRole('button', { name: 'Zrušit přístup' })).toBeVisible()

  const grant = (await admin.json<Grant[]>('GET', '/support-grants', 200)).find((row) => row.state === 'active')
  expect(grant).toBeDefined()
  const grantId = grant?.id ?? ''
  await expectReads(support, 200)

  // "Otevřít centrum" opens the customers on the centre's own host; Keycloak's session carries the sign-in over.
  await platform.reload()
  const row = platform.getByRole('table', { name: 'Moje žádosti' }).getByRole('row').filter({ hasText: 'Schváleno' })
  await expect(row.first()).toContainText('platí do')
  const openCentre = row.first().getByRole('link', { name: 'Otevřít centrum' })
  await expect(openCentre).toHaveAttribute('href', centreUrl('jih', '/customers'))

  await openCentre.click()
  await expect(platform.getByText(/Přístup podpory · jen čtení · do /)).toBeVisible()
  await expect(platform.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()
  await expect(platform.getByText('Podpora BookTheSport')).toBeVisible()
  await expect(platform.getByRole('region', { name: 'Možné duplicity' })).toHaveCount(0)
  await expect(platform.getByText('Každé zobrazení zákazníka zaznamenáváme.')).toBeVisible()
  await expect(platform.getByRole('navigation', { name: 'Recepce' }).getByRole('link')).toHaveCount(1)

  // Under a grant the centre's customer pages do not say "no role here": the platform admin line stays away.
  await expect(platform.getByRole('link', { name: 'Otevřít konzoli' })).toHaveCount(0)
  const me = platform.waitForResponse((response) => response.url().endsWith('/api/me'))
  await platform.goto(centreUrl('jih', '/'))
  await me
  await platform.waitForLoadState('networkidle')
  await expect(platform.getByRole('link', { name: 'Otevřít konzoli' })).toHaveCount(0)
  await platform.goto(centreUrl('jih', '/customers'))
  await expect(platform.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()

  const logged = (profile: string) =>
    Number(
      psql(
        `select count(*) from audit_personal_data_access where support_grant_id = '${grantId}' and customer_profile_id = '${profile}' and kind = 'support_view'`,
      ),
    )
  const beforeBrowser = logged(PEOPLE.eva)
  expect(beforeBrowser, 'the api reads above were logged per profile').toBeGreaterThan(0)

  // Search in the list, open Eva: the read-only card (G-C13).
  await platform.locator('[data-customer-search]').fill('svobodova')
  await platform.getByRole('link', { name: /Eva Svobodová/ }).click()
  await expect(platform.getByRole('heading', { name: 'Eva Svobodová' })).toBeVisible()
  await expect(platform.getByText('Poznámky personálu')).toBeVisible()
  await expect(platform.getByText('Preferuje kurt 6')).toBeVisible()
  await expect(platform.getByText(/Přístup podpory · jen čtení · do /)).toBeVisible()
  for (const name of [
    'Upravit kontakt',
    'Přidat do skupiny',
    'Ověřit: Studenti',
    'Zrušit omezení',
    'Přidat',
    'Další akce',
    'Odblokovat',
    'Sloučit profily',
  ]) {
    await expect(platform.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(platform.getByRole('button', { name: /^Další akce ·/ })).toHaveCount(0)

  // The card's panel: support cannot start a new customer.
  await searchField(platform).fill('novak')
  await expect(resultPanel(platform).getByRole('option').first()).toContainText('Jiří Novák')
  await expect(resultPanel(platform).getByRole('option', { name: /Nový zákazník/ })).toHaveCount(0)
  await platform.keyboard.press('Escape')

  // Every read is logged, never coalesced.
  await expect.poll(() => logged(PEOPLE.eva)).toBeGreaterThan(beforeBrowser)
  const atReload = logged(PEOPLE.eva)
  await platform.reload()
  await expect(platform.getByText('Poznámky personálu')).toBeVisible()
  await expect.poll(() => logged(PEOPLE.eva)).toBeGreaterThan(atReload)

  // Mutations stay staff-only: the unknown-route 404 even with the grant.
  await expectApiError(
    await support.send('PATCH', `/customers/${PEOPLE.eva}`, { phone: '+420799000000' }),
    404,
    'NOT_FOUND',
  )
  await expectApiError(
    await support.send('POST', `/customers/${PEOPLE.eva}/notes`, { text: 'QE podpora' }),
    404,
    'NOT_FOUND',
  )
  await expectApiError(await support.send('GET', '/customers/duplicates'), 404, 'NOT_FOUND')
  await expectApiError(await support.send('GET', '/support-grants'), 404, 'NOT_FOUND')

  // The admin revokes: history, and the next read on the support side says it ended.
  await adminPage.getByRole('button', { name: 'Zrušit přístup' }).click()
  await expect(adminPage.getByText('Přístup podpory je zrušený.')).toBeVisible()
  const history = adminPage.getByRole('table', { name: 'Historie' }).getByRole('row').filter({ hasText: REASON })
  await expect(history.first()).toContainText('Zrušeno')
  await expect(adminPage.getByRole('button', { name: 'Zrušit přístup' })).toHaveCount(0)

  await expectReads(support, 404)
  await searchField(platform).fill('jana')
  await expect(platform.getByText('Přístup podpory skončil')).toBeVisible()
  await expect(platform.getByText(/O nový přístup požádejte v konzoli platformy\./)).toBeVisible()
  await expect(platform.getByText('Preferuje kurt 6')).toHaveCount(0)
  await expect(platform.getByRole('link', { name: 'Zákazníci' })).toHaveCount(0)

  await platform.goto(platformUrl('/support-requests'))
  const ended = platform
    .getByRole('table', { name: 'Moje žádosti' })
    .getByRole('row')
    .filter({ hasText: 'Zrušeno centrem' })
  await expect(ended.first()).toBeVisible()
  await adminPage.context().close()
})

test('a grant that runs out answers 404 and the open session says it ended (XC-20)', async ({
  page: platform,
  request,
}) => {
  test.setTimeout(120_000)
  const admin = await centreClient(request, ADMIN)
  await closeOpenGrants(admin)
  const support = await centreClient(request, PLATFORM_ADMIN)
  const requestId = await requestAccess(request)
  const grants = await admin.json<Grant[]>('GET', '/support-grants', 200)
  expect(grants.find((row) => row.id === requestId)?.state).toBe('pending')
  const approved = await admin.json<Grant>('POST', `/support-grants/${requestId}/approve`, 200, { hours: 24 })
  expect(approved.state).toBe('active')
  await expectReads(support, 200)

  // The expiry is set directly on the shared dev database and put back afterwards: 24 h cannot be waited out here.
  const shorten = (when: string) =>
    psql(`update centre_support_grant set valid_until = ${when} where id = '${requestId}' returning valid_until`)
  try {
    shorten(`now() + interval '25 seconds'`)
    await platform.goto(centreUrl('jih', '/customers'))
    await signInStaff(platform, PLATFORM_ADMIN)
    await expect(platform.getByText(/Přístup podpory · jen čtení · do /)).toBeVisible()
    await expect(platform.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()

    // The session re-reads /me when the grant's time is up, with nobody touching the page.
    await expect(platform.getByText('Přístup podpory skončil')).toBeVisible({ timeout: 40_000 })
    await expectReads(support, 404)
    const listed = (await admin.json<Grant[]>('GET', '/support-grants', 200)).find((row) => row.id === requestId)
    expect(listed?.state).toBe('expired')

    // A fresh visit after the end is the unknown desk, not a support layout.
    await platform.reload()
    await expect(platform.getByText(/Přístup podpory · jen čtení/)).toHaveCount(0)
    await expect(platform.getByRole('heading', { level: 1, name: 'Zákazníci' })).toHaveCount(0)
  } finally {
    shorten(`approved_at + interval '24 hours'`)
    const revoked = await admin.send('POST', `/support-grants/${requestId}/revoke`)
    expect(revoked.status(), await revoked.text()).toBe(200)
  }
  await expectReads(support, 404)
})

test('declining a request leaves no access and shows in both histories (G-S1, G-S2)', async ({ page, request }) => {
  const admin = await centreClient(request, ADMIN)
  await closeOpenGrants(admin)
  const support = await centreClient(request, PLATFORM_ADMIN)
  const api = await platformApi(request)
  const requestId = await requestAccess(request)

  // One open request per centre and platform admin.
  const centre = await api.centre('jih')
  await expectApiError(
    await api.send('POST', `/platform/centres/${centre.id}/support-requests`, { reason: REASON }),
    409,
    'SUPPORT_REQUEST_OPEN',
  )

  await signInAdminOnSupportScreen(page)
  await page.getByRole('button', { name: 'Zamítnout' }).click()
  await expect(page.getByText('Žádost je zamítnutá.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Zamítnout' })).toHaveCount(0)
  await expect(
    page.getByRole('table', { name: 'Historie' }).getByRole('row').filter({ hasText: 'Zamítnuto' }).first(),
  ).toBeVisible()
  await expectReads(support, 404)
  await expectApiError(
    await admin.send('POST', `/support-grants/${requestId}/approve`, { hours: 24 }),
    409,
    'SUPPORT_GRANT_NOT_PENDING',
  )
  await expectApiError(
    await admin.send('POST', `/support-grants/${requestId}/approve`, { hours: 12 }),
    400,
    'VALIDATION_FAILED',
  )
})
