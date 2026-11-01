import { type Browser, expect, type Locator, type Page, test } from '@playwright/test'

import { devTotpSecret, totp, totpWith } from '../../support/totp.ts'
import {
  addDays,
  centreClient,
  centreToday,
  dayCell,
  expectApiError,
  expectThemeColour,
  QE_PREFIX,
  SEED,
} from '../support/catalogue.ts'
import { ADMIN, PEOPLE, RECEPTION } from '../support/customers.ts'
import { keycloakTurn } from '../support/keycloak-turn.ts'
import { actionLink, waitForMail } from '../support/mailpit.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { platformApi, platformUrl, signInPlatform } from '../support/platform.ts'
import { defaultGroupId, H, LISTS_PATH, type PriceList, sweepQeLists } from '../support/pricing.ts'
import { accessToken, centreUrl, hostApi, signInStaff, signInThroughKeycloak, uniqueEmail } from '../support/stack.ts'

// Centre administration (docs/superpowers/specs/2026-10-31-centre-administration-design.md; spec ADM-1, ADM-2, ADM-3,
// ADM-5, XC-3, XC-16, XC-26; mockups screen-admin-audit-log, screen-admin-staff, screen-platform-centres, G-A1, G-A2),
// strict fidelity, on the real stack.
//
// Precondition: the api's database holds the latest seed (`audit-log.seed.ts`; instants are relative to the run, so a
// seed older than a few days loses rows from the default window). This spec never reruns the seed: on the shared dev
// database that needs the owner's OK, because the seed archives a hand-made price list there. Run it on a throwaway
// database. It only adds rows: its exports' own entries, card views, and one invited person per run, who ends
// deactivated. Totals are read from the api, because real rows sit beside the seeded ones.
//
// The authenticator reset runs on that invited person only, never on a `test-*` user (plan decision P1).

const LOG_URL = centreUrl('jih', '/admin/audit-log')
const STAFF_URL = centreUrl('jih', '/admin/staff')
const REFUND_RECEPTION = 'test-reception-refund'
const SEVER_ADMIN = 'test-sever-admin'
const JAKUB = 'Jakub B.'
const EVA = 'Eva Svobodová'
const RADEK = 'Radek Šimek'
const SEVER_CUSTOMER = PEOPLE.severCustomer
const WINDOW_LIMIT_DAYS = 92
const RESET_ITEM = 'Obnovit dvoufázové přihlášení'
const PLATFORM_RESET_ITEM = 'Obnovit dvoufázové přihlášení správce'
const RATE_LIMITED_TEXT = 'Odkaz jsme právě poslali. Další můžete poslat za minutu.'
const SLOT_MS = 61_000
const SIGN_IN_RETRIES = 3
const CARD_VIEW_WINDOW_MS = 5.5 * 60 * 1000
const SIGN_IN_LOCK_MS = 6_000

type Row = {
  id: string
  at: string
  category: string
  action: string
  actor: { kind: string; name: string | null }
  object: { type: string; id: string; label: string | null; deleted: boolean }
  changes: { field: string; kind: string; from: string | null; to: string | null }[]
}
type Page50 = { data: Row[]; total: number }
type Actor = { accountId: string; name: string | null; deactivated: boolean }
type Member = { id: string; email: string; deactivatedAt: string | null; twoFactorActive: boolean }

// "1–50 z 248" over the pager, "2 z 2 záznamů" for a list of one page.
const shownCount = (page: Page) => page.getByText(/^(\d+–\d+ z [\d\s]+|\d+ z \d+ záznam.*)$/)
const czech = (value: number) => value.toLocaleString('cs-CZ').replace(/\s/gu, '\\s')
const expectTotal = (page: Page, total: number) =>
  expect(shownCount(page)).toHaveText(
    total > 50 ? new RegExp(`^1–50 z ${czech(total)}$`) : new RegExp(`^${String(total)} z ${String(total)} záznam`),
  )
const nextPage = (page: Page) => page.getByRole('button', { name: 'Další stránka' })
// The dev-only "Jak testovat" button floats over the end of the pager; it is no part of the product.
const hideGuide = (page: Page) => page.addStyleTag({ content: '[aria-label="Jak testovat"] { display: none }' })
const logRows = (page: Page) => page.getByRole('table', { name: 'Audit log' }).locator('tbody tr')
const chip = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Kategorie' }).getByRole('button', { name, exact: true })
// The newest rows come first and this run's own writes push the seeded rows down: pages on until `row` is there.
const reveal = async (page: Page, row: Locator) => {
  const next = nextPage(page)
  await expect(shownCount(page)).toBeVisible()
  await hideGuide(page)
  await expect(async () => {
    if (!(await row.first().isVisible())) {
      if (await next.isEnabled()) await next.click()
      await expect(row.first()).toBeVisible({ timeout: 1000 })
    }
  }).toPass()
}
const staffSelect = (page: Page) => page.getByRole('button', { name: /^Personál:/ })
const clearFilters = (page: Page) => page.getByRole('button', { name: /^Zrušit filtry \(\d+\)$/ })

// Keycloak refuses a second sign-in of one account within the same second, as "Kód nesouhlasí", and the test
// users are shared with other runs: the code is entered again after the short lock.
const signInAt = async (page: Page, url: string, user: string) => {
  await page.goto(url)
  await signInStaff(page, user)
  for (let attempt = 0; attempt < SIGN_IN_RETRIES; attempt += 1) {
    if (
      await page.waitForURL(url, { timeout: 5_000 }).then(
        () => true,
        () => false,
      )
    )
      return
    await page.waitForTimeout(SIGN_IN_LOCK_MS)
    await keycloakTurn(user)
    await page.locator('#otp').fill(totp(devTotpSecret(user)))
  }
  await page.waitForURL(url)
}

const openLog = async (page: Page) => {
  await signInAt(page, LOG_URL, ADMIN)
  await expect(shownCount(page)).toBeVisible()
}

const adminClient = (request: Parameters<typeof centreClient>[0]) => centreClient(request, ADMIN)

const rowsOf = async (client: Awaited<ReturnType<typeof centreClient>>, query: string) =>
  client.json<Page50>('GET', `/audit-log?pageSize=100&${query}`, 200)

const accountOf = async (client: Awaited<ReturnType<typeof centreClient>>, name: string) => {
  const actors = await client.json<Actor[]>('GET', '/audit-log/actors', 200)
  const actor = actors.find((candidate) => candidate.name === name)
  if (!actor) throw new Error(`${name} is not among the log's actors`)
  return actor
}

const pickCustomer = async (page: Page, query: string, name: string) => {
  await page.getByRole('combobox', { name: 'Hledat zákazníka' }).fill(query)
  await page.getByRole('listbox', { name: 'Výsledky hledání' }).getByRole('option').filter({ hasText: name }).click()
  await expect(page.getByLabel('Zákazník', { exact: true })).toHaveValue(name)
}

// Picks a day in a DatePickerField of the filter row, paging from the field's month to the day's.
const pickFilterDate = async (page: Page, label: 'Od' | 'Do', iso: string, paging = 'Předchozí měsíc') => {
  await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  const popup = page.getByRole('dialog', { name: label })
  const { grid, cell } = dayCell(popup, iso)
  for (let step = 0; step < 12 && !(await grid.isVisible()); step += 1) {
    await popup.getByRole('button', { name: paging }).click()
  }
  await cell.click()
  await expect(popup).toBeHidden()
}

test.describe('the audit log on seeded rows (ADM-5, XC-26, XC-16)', () => {
  test('reads the price row with who, when and values, and pages through the rows', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    const { total } = await rowsOf(client, '')

    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible()
    await expect(page.getByText('Záznamy nelze upravit ani smazat')).toBeVisible()
    for (const column of ['Čas', 'Personál', 'Akce', 'Objekt']) {
      await expect(page.getByRole('columnheader', { name: column })).toBeVisible()
    }
    expect(total).toBeGreaterThanOrEqual(40)
    await expectTotal(page, total)

    await expect(logRows(page)).toHaveCount(50)
    const price = logRows(page).filter({ hasText: 'Squash · Squash 2026/27' }).first()
    await reveal(page, price)
    await expect(price).toContainText('Změna ceníku')
    await expect(price).toContainText('Cena: 300 Kč → 350 Kč')
    await expect(price).toContainText('Test C.')
    await expect(price.locator('td').first()).toHaveText(/^\d{1,2}\. \d{1,2}\. \d{1,2}:\d{2}$/)

    const onPage = await page
      .getByRole('navigation', { name: 'Stránkování' })
      .locator('[aria-current="page"]')
      .innerText()
    await hideGuide(page)
    await nextPage(page).click()
    const from = Number(onPage) * 50 + 1
    await expect(shownCount(page)).toHaveText(new RegExp(`^${czech(from)}–\\d+[\\s\\d]* z ${czech(total)}$`))
    await expect(logRows(page)).not.toHaveCount(0)

    // Review focus 5: a filter change starts the list again from its first page, with the new count.
    const money = await rowsOf(client, 'category=money')
    await chip(page, 'Peníze').click()
    await expectTotal(page, money.total)
    await expect(logRows(page)).toHaveCount(money.total)
  })

  test('"Peníze" holds fees and waivers; the categories split the log without a gap', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    const all = await rowsOf(client, '')
    const counts: Record<string, number> = {}
    for (const [label, category] of [
      ['Rezervace', 'bookings'],
      ['Peníze', 'money'],
      ['Zákazníci', 'customers'],
      ['Nastavení', 'settings'],
    ] as const) {
      const { total, data } = await rowsOf(client, `category=${category}`)
      counts[category] = total
      expect(data.every((row) => row.category === category)).toBe(true)
      await chip(page, label).click()
      await expect(chip(page, label)).toHaveAttribute('aria-pressed', 'true')
      await expect(chip(page, 'Vše')).toHaveAttribute('aria-pressed', 'false')
      await expectTotal(page, total)
    }
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(all.total)

    await chip(page, 'Peníze').click()
    const waiver = logRows(page).filter({ hasText: 'Prominutí poplatku' }).first()
    await expect(waiver).toContainText('150 Kč')
    await expect(waiver).toContainText(`${RADEK} · rezervace`)
    // The seed's own no-show row. Other seeds add no-shows of their own, depending on the hour they ran.
    await reveal(page, logRows(page).filter({ hasText: 'Nedostavení se' }).filter({ hasText: '300 Kč' }))
    await expect(page.locator('main')).not.toContainText(/refund/i)

    await clearFilters(page).click()
    await expect(chip(page, 'Vše')).toHaveAttribute('aria-pressed', 'true')
    await expectTotal(page, all.total)
  })

  test('"Personál" lists a deactivated member, filters to Jakub and clears', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    const jakub = await accountOf(client, JAKUB)
    expect(jakub.deactivated).toBe(true)
    const his = await rowsOf(client, `actorAccountId=${jakub.accountId}`)
    expect(his.total).toBeGreaterThanOrEqual(6)
    const { total } = await rowsOf(client, '')

    await staffSelect(page).click()
    const list = page.getByRole('listbox', { name: 'Personál' })
    await expect(list.getByRole('option', { name: 'Všichni' })).toBeVisible()
    // Two "Test R." read in full, so they can be told apart; "Test C." alone stays short.
    await expect(list.getByRole('option', { name: 'Test Reception', exact: true })).toBeVisible()
    await expect(list.getByRole('option', { name: 'Test ReceptionRefund', exact: true })).toBeVisible()
    await expect(list.getByRole('option', { name: 'Test C.', exact: true })).toBeVisible()
    const option = list.getByRole('option').filter({ hasText: JAKUB })
    await expect(option).toContainText('deaktivováno')
    await option.click()
    await expectTotal(page, his.total)
    await expect(logRows(page)).toHaveCount(his.total)
    for (const row of await logRows(page).all()) await expect(row.locator('td').nth(1)).toHaveText(JAKUB)

    await expect(page.getByRole('button', { name: 'Zrušit filtry (1)' })).toBeVisible()
    await clearFilters(page).click()
    await expectTotal(page, total)
    await expect(staffSelect(page)).toContainText('Všichni')
  })

  test("the customer filter narrows to Eva's history, support rows included, and an empty result clears", async ({
    page,
    request,
  }) => {
    await openLog(page)
    const client = await adminClient(request)
    const hers = await rowsOf(client, `customerId=${PEOPLE.eva}`)
    const { total } = await rowsOf(client, '')
    expect(hers.total).toBeGreaterThanOrEqual(10)

    await pickCustomer(page, 'Svobodová', EVA)
    await expectTotal(page, hers.total)
    await expect(logRows(page)).toHaveCount(hers.total)
    for (const row of await logRows(page).all()) await expect(row.locator('td').nth(3)).toContainText(EVA)

    // Views, a contact edit with field names only, a booking, and support's views under its own name (XC-20).
    await expect(logRows(page).filter({ hasText: 'Změněno: telefon' })).toHaveCount(1)
    await expect(
      logRows(page)
        .filter({ hasText: `${EVA} · rezervace` })
        .first(),
    ).toBeVisible()
    const support = logRows(page).filter({ hasText: 'Podpora BookTheSport' }).first()
    await expect(support).toContainText('Zobrazení karty zákazníka')
    await expect(support).toContainText('Přístup podpory')

    // Two filters count as two; the settings of the centre are not about Eva: one line, one action.
    await chip(page, 'Nastavení').click()
    await expect(page.getByText('Filtrům neodpovídá žádný záznam')).toBeVisible()
    await page.getByRole('button', { name: 'Zrušit filtry (2)' }).click()
    await expectTotal(page, total)
    await expect(page.getByRole('combobox', { name: 'Hledat zákazníka' })).toHaveValue('')
  })

  test('a move reads where and when it went', async ({ page }) => {
    await openLog(page)
    await pickCustomer(page, 'Šimek', RADEK)
    const row = logRows(page).filter({ hasText: 'Přesun rezervace' })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(/Kurt 1 → Kurt 2, 1[67]:00/)
  })

  test('the window is at most 92 days, in the fields and on the api', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    const today = centreToday()
    const { total } = await rowsOf(client, '')

    // Too long: the message and the marked field; the last result stays.
    await pickFilterDate(page, 'Od', addDays(today, -WINDOW_LIMIT_DAYS))
    await expect(page.getByRole('alert')).toHaveText('Vyberte období nejvýše 92 dní.')
    await expectTotal(page, total)

    // Exactly the limit is accepted, both days included.
    await pickFilterDate(page, 'Od', addDays(today, 1 - WINDOW_LIMIT_DAYS), 'Další měsíc')
    await expect(page.getByRole('alert')).toHaveCount(0)
    const longest = await rowsOf(client, `from=${addDays(today, 1 - WINDOW_LIMIT_DAYS)}&to=${today}`)
    await expectTotal(page, longest.total)

    // Swapped dates.
    await pickFilterDate(page, 'Do', addDays(today, -WINDOW_LIMIT_DAYS))
    await expect(page.getByRole('alert')).toHaveText('Datum „Do“ nesmí být před datem „Od“.')
    await expectTotal(page, longest.total)

    // One day; "Zrušit filtry" returns to the default window.
    await pickFilterDate(page, 'Do', addDays(today, 1 - WINDOW_LIMIT_DAYS), 'Další měsíc')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await clearFilters(page).click()
    await expectTotal(page, total)

    const tooLong = await client.send('GET', `/audit-log?from=${addDays(today, -WINDOW_LIMIT_DAYS)}&to=${today}`)
    await expectApiError(tooLong, 400, 'VALIDATION_FAILED')
    await expectApiError(await client.send('GET', '/audit-log?from=2020-01-01&to=2020-12-31'), 400, 'VALIDATION_FAILED')
    await expectApiError(
      await client.send('GET', `/audit-log?from=${today}&to=${addDays(today, -1)}`),
      400,
      'VALIDATION_FAILED',
    )
    expect((await client.send('GET', `/audit-log?from=${today}&to=${today}`)).status()).toBe(200)
    for (const bad of ['category=foo', 'from=bad', 'nope=1', 'pageSize=101']) {
      await expectApiError(await client.send('GET', `/audit-log?${bad}`), 400, 'VALIDATION_FAILED')
    }
    await expectApiError(await client.send('POST', '/audit-log/export', { nope: 1 }), 400, 'VALIDATION_FAILED')
  })

  test('a row opens its object; a customer row logs the real card view it causes', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)

    await pickCustomer(page, 'Svobodová', EVA)
    await logRows(page).filter({ hasText: 'Zobrazení karty zákazníka' }).first().getByRole('link').click()
    await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.eva}`))
    await expect(page.getByRole('heading', { name: EVA })).toBeVisible()
    // Card views coalesce per actor and profile over 5 minutes (CARD_VIEW_COALESCE_MS), so an earlier run's row may be
    // the one: the newest is this admin's, from within that window.
    await expect
      .poll(async () => {
        const { data } = await rowsOf(client, `customerId=${PEOPLE.eva}&category=customers`)
        const newest = data[0]
        return (
          newest?.action === 'View.card_view' &&
          newest.actor.name === 'Test C.' &&
          Date.now() - new Date(newest.at).getTime() < CARD_VIEW_WINDOW_MS
        )
      })
      .toBe(true)

    await page.goto(LOG_URL)
    await expect(shownCount(page)).toBeVisible()
    await chip(page, 'Nastavení').click()
    const priceRow = logRows(page).filter({ hasText: 'Squash · Squash 2026/27' })
    await reveal(page, priceRow)
    await priceRow.first().getByRole('link').click()
    await page.waitForURL(centreUrl('jih', '/admin/price-lists'))

    await page.goto(LOG_URL)
    await expect(shownCount(page)).toBeVisible()
    await chip(page, 'Nastavení').click()
    const staffRow = logRows(page).filter({ hasText: 'Deaktivováno: ne → ano' })
    await reveal(page, staffRow)
    await staffRow.first().getByRole('link').click()
    await page.waitForURL(STAFF_URL)

    await page.goto(LOG_URL)
    await expect(shownCount(page)).toBeVisible()
    await chip(page, 'Peníze').click()
    await logRows(page).filter({ hasText: 'Prominutí poplatku' }).first().getByRole('link').click()
    await page.waitForURL(/\/calendar|\/reception/)
    const opened = new URL(page.url()).searchParams
    expect(opened.get('booking')).toMatch(/^[\da-f-]{36}$/)
    // The grid opens on the booking's day and activity, so it agrees with the panel.
    expect(opened.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(opened.get('activity')).toMatch(/^[\da-f-]{36}$/)
    await expect(page.getByText(RADEK).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Sport:/ })).toContainText('Padel')
    await expect(page.getByRole('group', { name: 'Rozpis dne: Padel' })).toBeVisible()

    // A row whose object has no page of its own has no link.
    await page.goto(LOG_URL)
    await expect(shownCount(page)).toBeVisible()
    await chip(page, 'Nastavení').click()
    await expect(logRows(page).filter({ hasText: 'Držení rezervace' }).first().getByRole('link')).toHaveCount(0)
  })

  test('an invitation row names no deleted record while the invited person exists', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    const { data } = await rowsOf(client, 'category=settings')
    const resent = data.find((row) => row.changes.some((change) => change.field === 'invitationResent'))
    expect(resent, 'the seed holds a resent invitation').toBeDefined()
    await chip(page, 'Nastavení').click()
    const row = logRows(page).filter({ hasText: 'Pozvánka znovu odeslána' }).first()
    await reveal(page, row)
    await expect(row).not.toContainText('Smazaný záznam')
    await expect(row).not.toContainText('@')
    expect(resent?.object).toMatchObject({ type: 'staff', deleted: false })
    await row.getByRole('link', { name: 'Pozvaná osoba' }).click()
    await page.waitForURL(STAFF_URL)
  })

  test('a row reads Czech: no enum value or field name in English', async ({ page }) => {
    await openLog(page)
    await chip(page, 'Nastavení').click()
    await reveal(page, logRows(page).filter({ hasText: 'Změna ceníku' }))
    await expect(page.locator('main')).not.toContainText('draft → published')
    await chip(page, 'Zákazníci').click()
    const customerExport = logRows(page).filter({ hasText: 'Export zákazníků' }).first()
    await expect(customerExport).toContainText(/CSV · \d+ řádk/)
    await expect(customerExport).not.toContainText('Format:')
  })

  test('on a phone the rows are cards, each the link to its object', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openLog(page)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expectNoHorizontalScroll(page)
    const card = page
      .getByRole('link')
      .filter({ hasText: 'Cena: 300 Kč → 350 Kč' })
      .filter({ hasText: 'Squash · Squash 2026/27' })
      .first()
    await reveal(page, card)
    await expect(card).toContainText('Změna ceníku')
    await expect(card).toContainText('Squash · Squash 2026/27')
    await expect(card).toContainText('Test C.')
    await expectMinTarget(card)
    await card.click()
    await page.waitForURL(centreUrl('jih', '/admin/price-lists'))
  })

  test('the file names no customer and writes one AuditLogExport entry', async ({ page, request }) => {
    await openLog(page)
    const client = await adminClient(request)
    await chip(page, 'Zákazníci').click()
    const before = await rowsOf(client, 'category=settings')
    const customers = await rowsOf(client, 'category=customers')

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Stáhnout' }).click()
    const file = await download
    const today = centreToday()
    expect(file.suggestedFilename()).toBe(`audit-log-${addDays(today, -29)}-${today}.csv`)
    const stream = await file.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    const bytes = Buffer.concat(chunks)
    expect(bytes.subarray(0, 3).toString('hex')).toBe('efbbbf')
    const text = bytes.toString('utf8').slice(1)
    const lines = text.trimEnd().split('\r\n')
    expect(lines[0]).toBe('time;actor;action;objectType;objectId;customerNumber;changes')
    expect(lines.length - 1).toBe(customers.total)

    // Names of the customers on the screen are not in the file, however they are spelled.
    const names = new Set(customers.data.map((row) => row.object.label).filter((label) => label !== null))
    names.add(EVA)
    for (const name of names) expect(text).not.toContain(name)
    expect(text).not.toMatch(/@example\.com|\+420/)

    // Its own entry, once, with the filters and the count; the list shows it without a reload.
    const after = await rowsOf(client, 'category=settings')
    expect(after.total).toBe(before.total + 1)
    const entry = after.data[0]
    expect(entry?.action).toBe('AuditLogExport.created')
    expect(entry?.actor.name).toBe('Test C.')
    const values = Object.fromEntries((entry?.changes ?? []).map((change) => [change.field, change.to]))
    expect(values).toMatchObject({ category: 'customers', rowCount: String(customers.total), to: today })
    await chip(page, 'Nastavení').click()
    // Leads with its number of rows, not a date.
    await expect(logRows(page).filter({ hasText: 'Stažení audit logu' }).first()).toContainText(/\d+ řád/)

    // The api side of the same file: uncacheable, an attachment.
    const answer = await client.send('POST', '/audit-log/export', { category: 'money' })
    expect(answer.status()).toBe(200)
    expect(answer.headers()['cache-control']).toBe('no-store')
    expect(answer.headers()['content-type']).toContain('text/csv')
    expect(answer.headers()['content-disposition']).toContain('attachment')
  })
})

test.describe('who may read the log (§2.2, XC-3)', () => {
  test('reception sees no entry and is refused, with Refund and Export too', async ({ page, request }) => {
    await signInAt(page, LOG_URL, RECEPTION)
    await expect(page.getByText('K této stránce nemáte přístup')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Personál' })).toHaveCount(0)
    await expect(shownCount(page)).toHaveCount(0)

    for (const user of [RECEPTION, REFUND_RECEPTION]) {
      const client = await centreClient(request, user)
      await expectApiError(await client.send('GET', '/audit-log'), 403, 'FORBIDDEN')
      await expectApiError(await client.send('GET', '/audit-log/actors'), 403, 'FORBIDDEN')
      await expectApiError(await client.send('POST', '/audit-log/export', {}), 403, 'FORBIDDEN')
      await expectApiError(await client.send('POST', `/staff/${SEVER_CUSTOMER}/two-factor-reset`), 403, 'FORBIDDEN')
    }
    const anonymous = await centreClient(request, null)
    expect((await anonymous.send('GET', '/audit-log')).status()).toBe(401)
  })

  test("another centre's staff get 404, and no centre sees another's rows", async ({ request }) => {
    const foreign = await centreClient(request, SEVER_ADMIN)
    for (const [method, path] of [
      ['GET', '/audit-log'],
      ['GET', '/audit-log/actors'],
      ['POST', '/audit-log/export'],
    ] as const) {
      expect((await foreign.send(method, path, method === 'POST' ? {} : undefined)).status()).toBe(404)
    }

    const admin = await adminClient(request)
    await expectApiError(await admin.send('GET', `/audit-log?customerId=${SEVER_CUSTOMER}`), 404, 'NOT_FOUND')
    const severHome = await centreClient(request, SEVER_ADMIN, 'sever')
    const severRows = await severHome.json<Page50>('GET', '/audit-log?pageSize=100', 200)
    const jihRows = await rowsOf(admin, '')
    const jihIds = new Set(jihRows.data.map((row) => row.id))
    expect(severRows.data.filter((row) => jihIds.has(row.id))).toEqual([])
    const severActors = await severHome.json<Actor[]>('GET', '/audit-log/actors', 200)
    expect(severActors.map((actor) => actor.name)).not.toContain(JAKUB)

    // An actor of the other centre answers an empty page here, never that person's rows.
    const severAdmin = severActors[0]
    expect(severAdmin).toBeDefined()
    const empty = await rowsOf(admin, `actorAccountId=${severAdmin?.accountId ?? ''}`)
    expect(empty.total).toBe(0)

    // A member of the other centre cannot be reset from here.
    const severStaff = await severHome.json<{ data: Member[] }>('GET', '/staff?pageSize=100', 200)
    const member = severStaff.data[0]
    expect(member).toBeDefined()
    await expectApiError(await admin.send('POST', `/staff/${member?.id ?? ''}/two-factor-reset`), 404, 'NOT_FOUND')
  })

  test('the log has no write route', async ({ request }) => {
    const admin = await adminClient(request)
    for (const method of ['PATCH', 'PUT', 'DELETE'] as const) {
      expect((await admin.send(method, '/audit-log')).status()).toBe(404)
    }
  })
})

const staffRow = (page: Page, email: string) => page.getByRole('row').filter({ hasText: email })

const menuOf = async (row: Locator) => {
  await row.getByRole('button', { name: /^Další akce/ }).click()
  return row.page().getByRole('menu')
}

const closeMenu = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

// The link from an e-mail in a browser of its own: enrols a new authenticator from the manual key. Returns the base32.
const enrolFromLink = async (browser: Browser, link: string, password?: string) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(link)
  await page
    .getByRole('link', { name: 'Pokračovat' })
    .or(page.getByRole('button', { name: 'Pokračovat' }))
    .click()
  await expect(page.getByRole('heading', { name: 'Nastavení ověřovací aplikace' })).toBeVisible()
  const secret = ((await page.getByTestId('totp-secret').textContent()) ?? '').replace(/\s/g, '')
  await page.locator('#totp').fill(totpWith(secret, { encoding: 'base32' }))
  await page.getByRole('button', { name: 'Dokončit nastavení' }).click()
  if (password !== undefined) {
    await page.locator('#password-new').fill(password)
    await page.locator('#password-confirm').fill(password)
    await page.getByRole('button', { name: 'Uložit heslo' }).click()
  }
  await expect(page.getByText('Váš účet byl aktualizován')).toBeVisible()
  await context.close()
  return secret
}

const KEYCLOAK_TOKEN_URL = `${process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8180'}/realms/bookthesport/protocol/openid-connect/token`

test.describe('the authenticator reset (design §2.4, G-A2)', () => {
  test('the row menu offers it only for an activated colleague; the api refuses the rest', async ({
    page,
    request,
  }) => {
    await signInAt(page, STAFF_URL, ADMIN)
    const client = await adminClient(request)
    const { data: members } = await client.json<{ data: Member[] }>('GET', '/staff?pageSize=100', 200)
    const memberOf = (email: string) => {
      const member = members.find((candidate) => candidate.email === email)
      if (!member) throw new Error(`${email} is not on jih's staff`)
      return member
    }

    // A colleague has the item. Only opening the menu: never press it on a `test-*` user.
    const colleague = await menuOf(staffRow(page, `${RECEPTION}@example.com`))
    await expect(colleague.getByRole('menuitem', { name: RESET_ITEM })).toBeVisible()
    await closeMenu(page)

    // Own row: no menu item, and the api refuses it.
    const own = staffRow(page, `${ADMIN}@example.com`)
    await expect(own.getByRole('button', { name: /^Další akce/ })).toHaveCount(0)
    await expectApiError(
      await client.send('POST', `/staff/${memberOf(`${ADMIN}@example.com`).id}/two-factor-reset`),
      409,
      'OWN_ACCESS_CHANGE',
    )

    // Deactivated: only "Znovu aktivovat"; the api answers as if the member were gone.
    const jakubEmail = 'jakub.byvaly@example.com'
    const deactivated = await menuOf(staffRow(page, jakubEmail))
    await expect(deactivated.getByRole('menuitem', { name: 'Znovu aktivovat' })).toBeVisible()
    await expect(deactivated.getByRole('menuitem', { name: RESET_ITEM })).toHaveCount(0)
    await closeMenu(page)
    await expectApiError(
      await client.send('POST', `/staff/${memberOf(jakubEmail).id}/two-factor-reset`),
      404,
      'NOT_FOUND',
    )

    // Not yet activated: the resend, not the reset.
    const invitedEmail = 'test-invited-reception@example.com'
    const pending = await menuOf(staffRow(page, invitedEmail))
    await expect(pending.getByRole('menuitem', { name: 'Poslat znovu pozvánku' })).toBeVisible()
    await expect(pending.getByRole('menuitem', { name: RESET_ITEM })).toHaveCount(0)
    await closeMenu(page)
    await expectApiError(
      await client.send('POST', `/staff/${memberOf(invitedEmail).id}/two-factor-reset`),
      409,
      'STAFF_NOT_ACTIVATED',
    )
  })

  test('the dialog fits a phone, in both themes, and offers every target at 44 px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await signInAt(page, STAFF_URL, ADMIN)
    // The dev-only "Jak testovat" button floats over a row's menu; it is no part of the product.
    await page.addStyleTag({ content: '[aria-label="Jak testovat"] { display: none }' })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // Only opening it: never press it on a `test-*` user.
      await (
        await menuOf(staffRow(page, `${RECEPTION}@example.com`))
      )
        .getByRole('menuitem', { name: RESET_ITEM })
        .click()
      const dialog = page.getByRole('dialog', { name: 'Obnovit dvoufázové přihlášení?' })
      await expect(dialog.getByText(`${RECEPTION}@example.com`)).toBeVisible()
      for (const name of ['Zavřít', 'Zrušit', 'Obnovit']) await expectMinTarget(dialog.getByRole('button', { name }))
      await expectThemeColour(
        dialog.getByRole('button', { name: 'Obnovit' }),
        'backgroundColor',
        'palette-primary-main',
      )
      await expectNoHorizontalScroll(page)
      await dialog.getByRole('button', { name: 'Zrušit' }).click()
      await expect(dialog).toHaveCount(0)
    }
  })

  test('a dedicated invited member: rate limit, reset, sign-out, new enrolment, the log, and the platform path', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(420_000)
    const email = uniqueEmail('e2e-admin-reset')
    const password = 'Recepce-e2e-2026'
    const admin = await adminClient(request)

    // Invited, enrolled and activated in their own browser.
    const invitedAt = new Date()
    const invited = await admin.json<Member>('POST', '/staff', 201, {
      email,
      firstName: 'Iva',
      lastName: 'Ztracená',
      role: 'reception',
      canRefund: false,
      canExport: false,
    })
    // The slot starts when the api claims it, after Keycloak answered: up to seconds after `invitedAt` under load.
    const slotKnownAt = Date.now()
    const invitation = await waitForMail(request, email, invitedAt)
    const oldSecret = await enrolFromLink(browser, actionLink(invitation), password)
    const invitee = await browser.newContext()
    const inviteePage = await invitee.newPage()
    await inviteePage.goto(centreUrl('jih', '/start'))
    await signInThroughKeycloak(inviteePage, email, { password, otp: { base32: oldSecret } })
    await inviteePage.waitForURL(centreUrl('jih', '/admin'))
    await invitee.close()

    const grant = async (otp: string | null) =>
      request.post(KEYCLOAK_TOKEN_URL, {
        form: {
          grant_type: 'password',
          client_id: 'bookthesport-web',
          scope: 'openid',
          username: email,
          password,
          ...(otp === null ? {} : { totp: otp }),
        },
      })
    // Keycloak locks an account for a moment after quick failures: leave room between attempts of the same user.
    const session = await grant(totpWith(oldSecret, { encoding: 'base32' }))
    expect(session.status(), 'the old code signs in before the reset').toBe(200)
    const { refresh_token: refreshToken } = (await session.json()) as { refresh_token: string }

    try {
      await signInAt(page, STAFF_URL, ADMIN)
      const row = staffRow(page, email)
      await expect(row).toContainText('Aktivní')

      // The dialog, as drawn: the person, the consequence, every centre.
      await (await menuOf(row)).getByRole('menuitem', { name: RESET_ITEM }).click()
      const dialog = page.getByRole('dialog', { name: 'Obnovit dvoufázové přihlášení?' })
      await expect(dialog.getByText('Iva Ztracená').or(dialog.getByText('Iva Z.')).first()).toBeVisible()
      await expect(dialog.getByText(email)).toBeVisible()
      await expect(
        dialog.getByText(
          'Zruší se současný ověřovací kód a všechna přihlášení. Na e-mail přijde odkaz pro nové nastavení. Platí to ve všech centrech.',
        ),
      ).toBeVisible()
      await expectMinTarget(dialog.getByRole('button', { name: 'Obnovit' }))
      const submit = dialog.getByRole('button', { name: 'Obnovit' })

      // The invitation took the one-a-minute slot: the state in place, the dialog open, nothing changed.
      expect(Date.now() - invitedAt.getTime()).toBeLessThan(SLOT_MS - 5_000)
      await submit.click()
      await expect(dialog.getByText(RATE_LIMITED_TEXT)).toBeVisible()
      await expect(dialog).toBeVisible()
      const unchanged = await grant(totpWith(oldSecret, { encoding: 'base32' }))
      expect(unchanged.status(), 'a refused reset leaves the code working').toBe(200)

      // After the minute, the same press goes through.
      await page.waitForTimeout(Math.max(0, SLOT_MS - (Date.now() - slotKnownAt)))
      const resetAt = new Date()
      await submit.click()
      await expect(page.getByText(`Odkaz pro nové nastavení jsme poslali na ${email}.`)).toBeVisible()
      await expect(dialog).toHaveCount(0)

      // A second press within the minute: refused by the api, in the dialog too.
      await expectApiError(await admin.send('POST', `/staff/${invited.id}/two-factor-reset`), 429, 'RATE_LIMITED')
      await (await menuOf(row)).getByRole('menuitem', { name: RESET_ITEM }).click()
      await submit.click()
      await expect(dialog.getByText(RATE_LIMITED_TEXT)).toBeVisible()
      await dialog.getByRole('button', { name: 'Zrušit' }).click()

      // The sessions are gone, the old code is gone, and the setup e-mail is Keycloak's own.
      const refreshed = await request.post(KEYCLOAK_TOKEN_URL, {
        form: { grant_type: 'refresh_token', client_id: 'bookthesport-web', refresh_token: refreshToken },
      })
      expect(refreshed.status(), 'the session ended').toBe(400)
      const oldCode = await grant(totpWith(oldSecret, { encoding: 'base32' }))
      expect(oldCode.status(), 'the old code no longer signs in').toBe(401)

      const setup = await waitForMail(request, email, resetAt)
      expect(setup.Text).toContain('Konfigurace OTP')
      expect(setup.Text).not.toContain('Aktualizace hesla')
      const newSecret = await enrolFromLink(browser, actionLink(setup))
      expect(newSecret).not.toBe(oldSecret)
      const fresh = await browser.newContext()
      const freshPage = await fresh.newPage()
      await freshPage.goto(centreUrl('jih', '/start'))
      await signInThroughKeycloak(freshPage, email, { password, otp: { base32: newSecret } })
      await freshPage.waitForURL(centreUrl('jih', '/admin'))
      await fresh.close()

      // The log: who and what, no e-mail or name in the values (ADR draft A).
      const settings = await rowsOf(admin, 'category=settings')
      const entry = settings.data.find(
        (candidate) =>
          candidate.object.id === invited.id && candidate.changes.some((change) => change.field === 'twoFactorReset'),
      )
      expect(entry?.actor.name).toBe('Test C.')
      expect(entry?.object.label).toBe('Iva Z.')
      expect(JSON.stringify(entry?.changes)).not.toContain(email)
      expect(JSON.stringify(entry?.changes)).not.toContain('Ztracená')
      await page.goto(LOG_URL)
      await expect(shownCount(page)).toBeVisible()
      await chip(page, 'Nastavení').click()
      const logged = logRows(page).filter({ hasText: 'Obnova dvoufázového přihlášení: ano' }).first()
      await expect(logged).toContainText('Změna člena personálu')
      await expect(logged).toContainText('Iva Z.')

      // A sole admin who lost the phone: the platform path, on the same person made an admin here.
      await admin.json('PATCH', `/staff/${invited.id}`, 200, { role: 'centre_admin' })
      const platform = await platformApi(request)
      const jih = await platform.centre('jih')
      const consoleContext = await browser.newContext()
      const consolePage = await consoleContext.newPage()
      await signInPlatform(consolePage)
      await expect(consolePage).toHaveURL(platformUrl('/centres'))
      const centreRow = consolePage.getByRole('row').filter({ hasText: 'Sportcentrum Jih' })
      await (await menuOf(centreRow)).getByRole('menuitem', { name: PLATFORM_RESET_ITEM }).click()
      const consoleDialog = consolePage.getByRole('dialog', { name: PLATFORM_RESET_ITEM })
      await expect(consoleDialog.getByText('Totožnost správce ověřte předem mimo systém')).toBeVisible()
      await expect(consoleDialog.getByText('Platí to ve všech centrech.')).toBeVisible()

      // A wrong e-mail: the field is marked, no Keycloak call, no mail.
      const wrong = uniqueEmail('e2e-nobody')
      const field = consoleDialog.getByLabel('E-mail správce')
      await field.fill(wrong)
      const confirm = consoleDialog.getByRole('button', { name: 'Obnovit' })
      await confirm.click()
      await expect(consoleDialog.getByRole('alert')).toHaveText('V tomto centru není aktivní správce s tímto e-mailem.')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      // test-reception is active here but no admin: refused the same way, and their code is untouched.
      await field.fill(`${RECEPTION}@example.com`)
      await expect(consoleDialog.getByRole('alert')).toHaveCount(0)
      await confirm.click()
      await expect(consoleDialog.getByRole('alert')).toHaveText('V tomto centru není aktivní správce s tímto e-mailem.')
      expect(
        (await platform.send('POST', `/platform/centres/${jih.id}/admin-two-factor-reset`, { email: wrong })).status(),
      ).toBe(404)

      await centreClient(request, RECEPTION)

      // The right one; the slot of the staff reset may still hold, so wait it out.
      await consolePage.waitForTimeout(Math.max(0, SLOT_MS - (Date.now() - resetAt.getTime())))
      await field.fill(email)
      const platformResetAt = new Date()
      await confirm.click()
      await expect(consolePage.getByText(`Odkaz pro nové nastavení jsme poslali na ${email}.`)).toBeVisible()
      await consoleContext.close()
      const platformMail = await waitForMail(request, email, platformResetAt)
      expect(platformMail.Text).toContain('Konfigurace OTP')

      // The centre sees that the platform did it.
      const afterPlatform = await rowsOf(admin, 'category=settings')
      const byPlatform = afterPlatform.data.find(
        (candidate) =>
          candidate.object.id === invited.id &&
          candidate.actor.kind === 'platform_admin' &&
          candidate.changes.some((change) => change.field === 'twoFactorReset'),
      )
      expect(byPlatform).toBeDefined()
      await page.reload()
      await expect(shownCount(page)).toBeVisible()
      await chip(page, 'Nastavení').click()
      // Earlier runs left their own such rows, so the row of this person is proven above by its id.
      await expect(
        logRows(page).filter({ hasText: 'Podpora BookTheSport' }).filter({ hasText: 'Obnova dvoufázového' }).first(),
      ).toBeVisible()

      // The platform route is the platform's: a centre admin gets the unknown route, on either host.
      const { url, headers } = hostApi('platform.localhost', `/platform/centres/${jih.id}/admin-two-factor-reset`)
      const token = await accessToken(request, ADMIN, { staff: true })
      const asCentreAdmin = await request.post(url, {
        headers: { ...headers, authorization: `Bearer ${token}` },
        data: { email },
      })
      expect(asCentreAdmin.status()).toBe(404)
      const platformOnCentre = await admin.send('POST', `/platform/centres/${jih.id}/admin-two-factor-reset`, { email })
      expect(platformOnCentre.status()).toBe(404)
    } finally {
      // The person stays in Keycloak, as every invited e2e user does, with no active membership here.
      await admin.send('PATCH', `/staff/${invited.id}`, { deactivated: true })
    }
  })
})

// Rows this run writes through the admin's own screens, nothing seeded. The log is read last, by its api and its screen,
// for who, when and both values.
test.describe('real changes read back from the log (ADM-5, XC-26)', () => {
  const OLD_PRICE = 30_000
  const NEW_PRICE = 35_000
  const PRICE_FIELD = 'rows.0.cells.0.amountMinor'
  const ACTOR = 'Test C.'
  const ROW_TIME = /^\d{1,2}\. \d{1,2}\. \d{1,2}:\d{2}$/
  const PRICE_LISTS_URL = centreUrl('jih', '/admin/price-lists')

  type Client = Awaited<ReturnType<typeof adminClient>>

  // The newest entry of one object that changed `field`, as the log answers it.
  const entryOf = async (client: Client, objectId: string, field: string) => {
    const { data } = await rowsOf(client, 'category=settings')
    const row = data.find(
      (candidate) => candidate.object.id === objectId && candidate.changes.some((change) => change.field === field),
    )
    if (!row) throw new Error(`The log has no change of ${field} on ${objectId}`)
    return row
  }

  const expectWrittenBy = (row: Row, startedAt: number) => {
    expect(row.actor).toMatchObject({ kind: 'staff', name: ACTOR })
    expect(new Date(row.at).getTime()).toBeGreaterThanOrEqual(startedAt)
    expect(new Date(row.at).getTime()).toBeLessThanOrEqual(Date.now())
  }

  const expectOnScreen = async (page: Page, action: string, values: string, object: string) => {
    await page.goto(LOG_URL)
    await chip(page, 'Nastavení').click()
    const row = logRows(page).filter({ hasText: values }).filter({ hasText: object }).first()
    await reveal(page, row)
    await expect(row).toContainText(action)
    await expect(row).toContainText(ACTOR)
    await expect(row.locator('td').first()).toHaveText(ROW_TIME)
  }

  test.afterEach(({ request }) => sweepQeLists(request))

  test('a price change on "Ceníky" reads who, when, the old and the new price', async ({ page, request }) => {
    test.setTimeout(120_000)
    const admin = await adminClient(request)
    await sweepQeLists(request)
    const name = `${QE_PREFIX}Audit ${Date.now().toString(36)}`
    const predecessor = await admin.json<PriceList>('POST', LISTS_PATH, 201, {
      activityId: SEED.beach,
      supersedesId: null,
      name,
      validFrom: addDays(centreToday(), -7),
      validTo: null,
      unit: 'per_hour',
      vatRateBp: 2100,
      surfaceFilter: null,
      indoorFilter: null,
      rows: [
        {
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          publicHoliday: false,
          startMinute: H(7),
          endMinute: H(22),
          cells: [{ groupId: await defaultGroupId(request), amountMinor: OLD_PRICE }],
        },
      ],
      surcharges: [],
    })
    await admin.json('POST', `${LISTS_PATH}/${predecessor.id}/publish`, 200)

    const startedAt = Date.now()
    await signInAt(page, PRICE_LISTS_URL, ADMIN)
    const main = page.getByRole('main')
    // The editor has loaded (the selects re-render until then).
    await expect(main.getByText('Zákazník zaplatí', { exact: true })).toBeVisible()
    await main.getByRole('button', { name: /^Sport:/ }).click()
    await page
      .getByRole('listbox', { name: 'Sport' })
      .getByRole('option', { name: 'Beach volejbal', exact: true })
      .click()
    await expect(main.getByRole('button', { name: /^Ceník \(období\):/ })).toHaveAccessibleName(
      `Ceník (období): ${name}`,
    )
    await page.getByRole('textbox', { name: 'Po–Ne 7–22, Všichni' }).fill('350')
    await main.getByRole('button', { name: 'Zveřejnit změny' }).click()
    await page
      .getByRole('dialog', { name: `Zveřejnit ceník · ${name}` })
      .getByRole('button', { name: 'Zveřejnit' })
      .click()
    await expect(page.getByText(`Ceník ${name} je zveřejněný.`)).toBeVisible()

    const { data: lists } = await admin.json<{ data: PriceList[] }>(
      'GET',
      `${LISTS_PATH}?activityId=${SEED.beach}&includeArchived=true&pageSize=200`,
      200,
    )
    const successor = lists.find((list) => list.supersedesId === predecessor.id)
    if (!successor) throw new Error('The edit made no superseding list')

    const row = await entryOf(admin, successor.id, PRICE_FIELD)
    expect(row.action).toBe('PriceList.changed')
    expectWrittenBy(row, startedAt)
    expect(row.object).toMatchObject({ type: 'price_list', label: `Beach volejbal · ${name}` })
    expect(row.changes).toContainEqual({
      field: PRICE_FIELD,
      kind: 'money',
      from: String(OLD_PRICE),
      to: String(NEW_PRICE),
    })
    await expectOnScreen(page, 'Změna ceníku', 'Cena: 300 Kč → 350 Kč', name)
  })

  test('a role change on "Personál" reads who, when, the old and the new role', async ({ page, request }) => {
    test.setTimeout(120_000)
    const admin = await adminClient(request)
    const email = uniqueEmail('e2e-admin-role')
    const invited = await admin.json<Member>('POST', '/staff', 201, {
      email,
      firstName: 'Iva',
      lastName: 'Povýšená',
      role: 'reception',
      canRefund: false,
      canExport: false,
    })
    try {
      const startedAt = Date.now()
      await signInAt(page, STAFF_URL, ADMIN)
      const member = staffRow(page, email)
      await expect(member).toContainText('Recepce')
      await (await menuOf(member)).getByRole('menuitem', { name: 'Upravit' }).click()
      const edit = page.getByRole('dialog', { name: 'Upravit člena personálu' })
      await edit.getByText('Správce centra', { exact: true }).click()
      await edit.getByRole('button', { name: 'Uložit' }).click()
      await expect(page.getByText('Změny jsou uložené.')).toBeVisible()
      await expect(member).toContainText('Správce centra')

      const row = await entryOf(admin, invited.id, 'role')
      expect(row.action).toBe('StaffMember.changed')
      expectWrittenBy(row, startedAt)
      expect(row.changes).toEqual([{ field: 'role', kind: 'text', from: 'reception', to: 'centre_admin' }])
      await expectOnScreen(page, 'Změna člena personálu', 'Role: Recepce → Správce centra', 'Pozvaná osoba')
    } finally {
      // The person stays in Keycloak, as every invited e2e user does, with no active membership here.
      await admin.send('PATCH', `/staff/${invited.id}`, { deactivated: true })
    }
  })
})

test.describe('the admin area already met by other cards (ADM-1, ADM-2, ADM-3)', () => {
  test('every settings entry opens its screen; reception has none', async ({ page }) => {
    await openLog(page)
    for (const [entry, path, heading] of [
      ['Sporty a kurty', '/admin/resources', /Sporty a kurty/],
      ['Otevírací doba', '/admin/opening-hours', /Otevírací doba/],
      ['Ceníky', '/admin/price-lists', /Ceníky/],
      ['Skupiny zákazníků', '/admin/customer-groups', /Skupiny zákazníků/],
      ['Pravidla rezervací', '/admin/booking-rules', /Pravidla rezervací/],
      ['Benefitní karty', '/admin/benefit-cards', /Benefitní karty/],
      ['Vzhled', '/admin/look', /Vzhled/],
      ['Personál', '/admin/staff', /Personál/],
      ['Přístup podpory', '/admin/support-access', /Přístup podpory/],
      ['Audit log', '/admin/audit-log', /Audit log/],
    ] as const) {
      await page.getByRole('navigation', { name: 'Hlavní navigace' }).getByRole('link', { name: entry }).click()
      await page.waitForURL(centreUrl('jih', path))
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    }
    // "Audit log" comes right after "Přístup podpory", as drawn.
    const entries = await page.getByRole('navigation', { name: 'Hlavní navigace' }).getByRole('link').allInnerTexts()
    expect(entries.at(-1)?.trim()).toBe('Audit log')
    expect(entries.at(-2)?.trim()).toBe('Přístup podpory')
  })

  test('ADM-2: roles and grants write the log; ADM-3: look and public details answer', async ({ request }) => {
    const admin = await adminClient(request)
    const { data } = await admin.json<{ data: Member[] }>('GET', '/staff?pageSize=100', 200)
    expect(data.length).toBeGreaterThanOrEqual(4)
    const seeded = await rowsOf(admin, 'category=settings')
    const fields = seeded.data.flatMap((row) => row.changes.map((change) => change.field))
    expect(fields).toEqual(expect.arrayContaining(['role', 'canExport', 'deactivated']))
    expect(JSON.stringify(seeded.data.filter((row) => row.action.startsWith('StaffMember')))).not.toContain('@')
    const reception = await centreClient(request, RECEPTION)
    expect((await reception.send('GET', '/staff')).status()).toBe(403)
    expect((await admin.send('GET', '/site')).status()).toBe(200)
  })
})

test.describe('strict fidelity (CLAUDE.md "FE visual fidelity")', () => {
  for (const [width, height] of [
    [1440, 1000],
    [375, 812],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`the 8 items at ${String(width)} px, ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.setViewportSize({ width, height })
        await openLog(page)
        await expectNoHorizontalScroll(page)

        // 4 Colour: the pressed category and the action resolve to the theme's variables, not literals.
        const active = chip(page, 'Vše')
        await expectThemeColour(active, 'backgroundColor', 'palette-primary-main')
        await expectThemeColour(page.getByRole('button', { name: 'Stáhnout' }), 'color', 'palette-text-primary')
        await expectThemeColour(page.locator('body'), 'backgroundColor', 'palette-background-default')
        await chip(page, 'Peníze').click()
        await expectThemeColour(page.getByText('150 Kč', { exact: true }).first(), 'color', 'palette-text-secondary')
        await chip(page, 'Vše').click()
        await expect(shownCount(page)).toBeVisible()
        // 5 Typography: the family the theme gives, on the title and a row.
        const family = await page
          .getByRole('heading', { level: 1 })
          .evaluate((node) => getComputedStyle(node).fontFamily)
        expect(family.length).toBeGreaterThan(0)
        expect(family).not.toMatch(/^(serif|Times)/)

        // 8 Touch targets: the filters, the categories, the file, a row.
        const controls: Locator[] = [
          page.getByRole('button', { name: /^Od:/ }),
          page.getByRole('button', { name: /^Do:/ }),
          staffSelect(page),
          page.getByRole('combobox', { name: 'Hledat zákazníka' }).locator('xpath=..'),
          page.getByRole('button', { name: 'Stáhnout' }),
          nextPage(page),
        ]
        for (const name of ['Vše', 'Rezervace', 'Peníze', 'Zákazníci', 'Nastavení']) controls.push(chip(page, name))
        for (const control of controls) await expectMinTarget(control)

        if (width === 1440) {
          // 1 Composition: the four columns of the drawing, full width of the content.
          await expect(page.getByRole('columnheader')).toHaveCount(4)
          const box = await page.getByRole('table', { name: 'Audit log' }).boundingBox()
          expect(box?.width ?? 0).toBeGreaterThan(1000)
          await expectMinTarget(logRows(page).first())
        } else {
          await expect(page.getByRole('table')).toHaveCount(0)
          const download = await page.getByRole('button', { name: 'Stáhnout' }).boundingBox()
          expect(download?.width ?? 0).toBeGreaterThan(width - 40)
          const priceCard = page.getByRole('link').filter({ hasText: 'Změna ceníku' }).first()
          await reveal(page, priceCard)
          await expectMinTarget(priceCard)
        }

        // 7 Copy: no key or raw token on the screen, over every page of the list.
        await hideGuide(page)
        for (;;) {
          const text = await page.locator('main').innerText()
          expect(text).not.toMatch(/auditLog\.|View\.|Booking\.|[A-Z][a-z]+\.(changed|created|deleted)|Minor\b/)
          expect(text).not.toMatch(/\brows\.\d|undefined|null\b/)
          if (!(await nextPage(page).isEnabled())) break
          await nextPage(page).click()
          await page.waitForTimeout(400)
        }
        await expectNoHorizontalScroll(page)
      })
    }
  }

  test('6 States: skeleton, failed load with retry, failed file', async ({ page }) => {
    await openLog(page)
    // Slow answer: the skeleton after 300 ms, never the old rows under a new filter.
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/audit-log?*', async (route) => {
      await held
      await route.continue()
    })
    await chip(page, 'Peníze').click()
    await expect(page.getByText('Načítám záznamy')).toBeAttached()
    await expect(page.locator('.MuiSkeleton-root').first()).toBeVisible()
    await expect(logRows(page)).toHaveCount(0)
    release()
    await expect(logRows(page).first()).toBeVisible()
    await page.unroute('**/api/audit-log?*')

    // Failed load, and the retry.
    await page.route('**/api/audit-log?*', (route) => route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } }))
    await chip(page, 'Zákazníci').click()
    await expect(page.getByText('Záznamy se nepodařilo načíst')).toBeVisible({ timeout: 20_000 })
    await page.unroute('**/api/audit-log?*')
    await page.getByRole('button', { name: 'Zkusit znovu' }).click()
    await expect(logRows(page).first()).toBeVisible()

    // Failed file: a toast, the list stays.
    await page.route('**/api/audit-log/export', (route) =>
      route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } }),
    )
    await page.getByRole('button', { name: 'Stáhnout' }).click()
    await expect(page.getByText('Stažení se nepovedlo. Zkuste to znovu.')).toBeVisible()
    await expect(logRows(page).first()).toBeVisible()
    await page.unroute('**/api/audit-log/export')
  })
})
