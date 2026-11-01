import { expect, type Locator, type Page, test } from '@playwright/test'

import {
  centreClient,
  centreToday,
  dayMonth,
  dayMonthYear,
  expectApiError,
  expectThemeColour,
  pickDate,
  SEED,
} from '../support/catalogue.ts'
import {
  ADMIN,
  BLOCKED_CUSTOMER,
  openCard,
  openCardSignedIn,
  PEOPLE,
  qePhone,
  RECEPTION,
  reseed,
  search,
  searchField,
} from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// The customer card (spec §4.7 CUS-2, CUS-3, CUS-5, CUS-7, STU-1, XC-3, XC-16; design §2.3–2.8, §2.10; mockups
// screen-reception-customer-card, G-C1 to G-C11), each flow as the real desk user on seeded jih. The seed restores what
// a test changes on its fixtures (Eva's groups and limit, Petr Dvořák's block, the desk contacts); the hooks run it.

test.beforeAll(reseed)
test.afterAll(reseed)

type Membership = { id: string; groupId: string; groupName: string; revocable: boolean }
type Card = {
  customerNumber: string
  groups: Membership[]
  grantableGroups: { groupId: string; name: string }[]
  limit: { limited: boolean; strikes: number; count: number; liftedAt: string | null }
  debt: { owedMinor: number; items: unknown[] } | null
  bookings: { historyCount: number }
  trustedPayLater: boolean
}
type DayAnswer = { me: { blocked: { reason: string } | null } | null }

const openGroupOptions = async (page: Page, dialog: Locator) => {
  await dialog.getByRole('button', { name: /^Skupina:/ }).click()
  return page.getByRole('listbox', { name: 'Skupina' }).getByRole('option')
}

test("Eva's card shows what the seed gave her: groups, debt, limit, bookings, note (CUS-2, strict)", async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const card = await client.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)

  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await expect(page.getByRole('heading', { level: 1, name: 'Eva Svobodová' })).toBeVisible()
  await expect(page.getByText(/Bez účtu · vytvořen na recepci/)).toBeVisible()
  await expect(page.getByText('+420 605 987 654')).toBeVisible()
  await expect(page.getByText(`č. ${card.customerNumber}`)).toBeVisible()

  // Header badges in G-C3's order: groups, then the debt.
  await expect(page.getByText('Studenti do 31. 12. 2026')).toBeVisible()
  const debtBadge = page.getByText('Dluh 150 Kč')
  await expect(debtBadge).toBeVisible()
  await expectThemeColour(debtBadge, 'color', 'palette-warning-main')

  // Debt: the amount, the fee line with the rate, the caption (G-C4).
  await expect(page.getByText('Nezaplaceno', { exact: true })).toBeVisible()
  await expect(page.getByText('Storno poplatek 75 %')).toBeVisible()
  await expect(page.getByText(/Pozdní zrušení · .* · platba na místě/)).toBeVisible()
  await expect(page.getByText('Dokud dluh nezaplatí, nemůže rezervovat online.')).toBeVisible()
  expect(card.debt?.owedMinor).toBe(15000)

  // Groups: Studenti with the verify action, Členové permanent.
  await expect(page.getByText(/^do 31\. 12\. 2026 · ověřeno/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ověřit: Studenti' })).toBeVisible()
  await expect(page.getByText(/^trvale · přidáno/)).toBeVisible()

  // BKG-7: limited, in the no-credit copy.
  const limit = page.getByRole('region', { name: 'Pozdní storna a nedostavení' })
  await expect(limit.getByText('2 z 2')).toBeVisible()
  await expect(limit.getByText('Omezená online rezervace')).toBeVisible()
  await expect(limit.getByText(/záloh|kredit/i)).toHaveCount(0)
  await expect(limit.getByText('Nedostavení: 0 · Pozdní storna: 2')).toBeVisible()
  await expectMinTarget(limit.getByRole('button', { name: 'Zrušit omezení' }))

  // Bookings: the two seeded upcoming rows and the history link with the count from the card.
  await expect(page.getByText(/Squash · Kurt 2 · 60 min/).first()).toBeVisible()
  await expect(page.getByText(/Squash · Kurt 6 · 60 min/).first()).toBeVisible()
  await page.getByRole('button', { name: `Historie rezervací (${String(card.bookings.historyCount)})` }).click()
  const history = page.getByRole('dialog', { name: 'Historie rezervací' })
  await history.getByRole('radio', { name: 'Proběhlé' }).click()
  await expect(history.getByText(/Zrušeno · storno/).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()

  // Note, and no money that did not come from the card: no credit stat and no action row until those cards land (D2, D3).
  await expect(page.getByText('Preferuje kurt 6')).toBeVisible()
  await expect(page.getByText('Kredit')).toHaveCount(0)
  await expectMinTarget(page.getByRole('button', { name: 'Další akce', exact: true }))
  await expectMinTarget(page.getByRole('button', { name: 'Upravit kontakt' }))
  await expectMinTarget(page.getByRole('button', { name: 'Přidat do skupiny' }))
})

test('opening a card is one logged view per 5 minutes, searching logs nothing (CUS-5, XC-16)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const actor = `(select id from identity_user_account where email = 'test-reception@example.com')`
  const views = (profile: string, window = "and created_at > timezone('utc', now()) - interval '5 minutes'") =>
    Number(
      psql(
        `select count(*) from audit_personal_data_access where customer_profile_id = '${profile}' and actor_account_id = ${actor} and kind = 'card_view' ${window}`,
      ),
    )
  const jiriViews = views(PEOPLE.jiriNovak, '')
  const answer = await client.send('GET', `/customers/${PEOPLE.jiriNovak}/bookings?scope=upcoming`)
  expect(answer.headers()['cache-control']).toContain('no-store')

  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await expect.poll(() => views(PEOPLE.eva)).toBe(1)
  await page.reload()
  await expect(page.getByText('Poznámky personálu')).toBeVisible()
  await openCard(page, PEOPLE.jana)
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Eva Svobodová' })).toBeVisible()
  expect(views(PEOPLE.eva)).toBe(1)

  // A search that lists Jiří, in the panel and through the api, writes no row for him.
  await searchField(page).fill('novak')
  await expect(page.getByRole('option').filter({ hasText: 'Jiří Novák' })).toBeVisible()
  await search(client, 'Jiří Novák')
  expect(views(PEOPLE.jiriNovak, '')).toBe(jiriViews)

  // The row carries who, whose and when, nothing else about the customer.
  const row = psql(
    `select row_to_json(x)::text from (select kind, support_grant_id from audit_personal_data_access where customer_profile_id = '${PEOPLE.eva}' and actor_account_id = ${actor} order by id desc limit 1) x`,
  )
  expect(JSON.parse(row)).toEqual({ kind: 'card_view', support_grant_id: null })
})

test('notes: add through the composer, shown as plain text with author and date, delete own (G-C11)', async ({
  page,
}) => {
  const text = `QE <b>poznámka</b> ${String(Date.now())}`
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await page.getByRole('button', { name: 'Přidat', exact: true }).click()
  await page.getByLabel('Nová poznámka').fill(text)
  await page.getByRole('button', { name: 'Uložit poznámku' }).click()
  await expect(page.getByText('Poznámka je uložená.')).toBeVisible()
  await expect(page.getByText(text, { exact: true })).toBeVisible()
  await expect(page.getByText(`Test R. · ${dayMonthYear(centreToday())}`).first()).toBeVisible()

  // Newest first: the first note's menu is this note's.
  await page.getByRole('button', { name: 'Další akce · poznámka' }).first().click()
  await page.getByRole('menuitem', { name: 'Smazat poznámku' }).click()
  const confirm = page.getByRole('dialog', { name: 'Smazat poznámku?' })
  await expect(confirm).toContainText(text)
  await confirm.getByRole('button', { name: 'Smazat' }).click()
  await expect(page.getByText('Poznámka je smazaná.')).toBeVisible()
  await expect(page.getByText(text, { exact: true })).toHaveCount(0)
})

test('"Ověřit: Studenti" renews Studenti to the entered card expiry (STU-1, D4, renew)', async ({ page, request }) => {
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await page.getByRole('button', { name: 'Ověřit: Studenti' }).click()
  const dialog = page.getByRole('dialog', { name: 'Ověřit: Studenti' })
  await expect(dialog.getByText('Zkontrolujte fotku a jméno na dokladu')).toBeVisible()
  await pickDate(page, dialog, 'Doklad platí do', '2027-06-30')
  await expect(
    dialog.getByText(/Cena skupiny Studenti platí ihned\. Znovu se ptát nebudeme do 30\. 6\. 2027\./),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Uložit ověření' }).click()
  await expect(page.getByText('Skupina Studenti platí do 30. 6. 2027.')).toBeVisible()
  await expect(page.getByText(/^do 30\. 6\. 2027 · ověřeno/)).toBeVisible()
  await expect(page.getByText('Studenti do 30. 6. 2027')).toBeVisible()

  const client = await centreClient(request, RECEPTION)
  const card = await client.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  expect(card.groups.filter((group) => group.groupName === 'Studenti')).toHaveLength(1)
})

test('"Zrušit omezení" lifts the limit: the customer may book online again and the card says so (BKG-7)', async ({
  page,
  request,
}) => {
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  const limit = page.getByRole('region', { name: 'Pozdní storna a nedostavení' })
  await limit.getByRole('button', { name: 'Zrušit omezení' }).click()
  await expect(page.getByText('Omezení je zrušené.')).toBeVisible()
  await expect(limit.getByText(`Omezení zrušeno ${dayMonth(centreToday())}`)).toBeVisible()
  await expect(limit.getByRole('button', { name: 'Zrušit omezení' })).toHaveCount(0)
  await expect(limit.getByText('Omezená online rezervace')).toHaveCount(0)

  const client = await centreClient(request, RECEPTION)
  const card = await client.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  expect(card.limit.limited).toBe(false)
  expect(card.limit.liftedAt).not.toBeNull()
})

test('reception grants a desk-verified group, renews it and revokes it; manual groups are not offered (CUS-3)', async ({
  page,
  request,
}) => {
  // An interrupted run may have left the membership: the seed does not own Jiří's groups.
  const client = await centreClient(request, RECEPTION)
  const before = await client.json<Card>('GET', `/customers/${PEOPLE.jiriNovak}/card`, 200)
  for (const group of before.groups) {
    await client.json('POST', `/customers/${PEOPLE.jiriNovak}/group-memberships/${group.id}/revoke`, 200)
  }

  await openCardSignedIn(page, RECEPTION, PEOPLE.jiriNovak)
  await page.getByRole('button', { name: 'Přidat do skupiny' }).click()
  const dialog = page.getByRole('dialog', { name: 'Přidat do skupiny' })
  const options = await openGroupOptions(page, dialog)
  await expect(options.filter({ hasText: 'Studenti' })).toBeVisible()
  await expect(options.filter({ hasText: 'Členové' })).toHaveCount(0)
  await expect(options.filter({ hasText: 'VŠ liga' })).toHaveCount(0)
  await options.filter({ hasText: 'Senioři 65+' }).click()
  await dialog.getByRole('button', { name: 'Přidat', exact: true }).click()
  await expect(page.getByText(/^Přidáno do skupiny Senioři 65\+/)).toBeVisible()
  const seniorsMenu = page.getByRole('button', { name: 'Další akce · Senioři 65+' })
  await expect(seniorsMenu).toHaveCount(1)

  // The same group again is a renewal (G-C6): the dialog says so and no second row appears.
  await page.getByRole('button', { name: 'Přidat do skupiny' }).click()
  const again = page.getByRole('dialog', { name: 'Přidat do skupiny' })
  await (await openGroupOptions(page, again)).filter({ hasText: 'Senioři 65+' }).click()
  await expect(again.getByText(/^Už je ve skupině/)).toBeVisible()
  await again.getByRole('button', { name: 'Prodloužit' }).click()
  await expect(page.getByText(/^Skupina Senioři 65\+ (je obnovená|platí do)/)).toBeVisible()
  await expect(seniorsMenu).toHaveCount(1)

  await seniorsMenu.click()
  await page.getByRole('menuitem', { name: 'Odebrat ze skupiny' }).click()
  const confirm = page.getByRole('dialog', { name: 'Odebrat ze skupiny Senioři 65+?' })
  await expect(confirm).toContainText('Už potvrzené rezervace si svou cenu ponechají.')
  await confirm.getByRole('button', { name: 'Odebrat' }).click()
  await expect(page.getByText('Odebráno ze skupiny Senioři 65+.')).toBeVisible()
  await expect(seniorsMenu).toHaveCount(0)
  await expect(page.getByText('Zatím v žádné skupině')).toBeVisible()
})

test('contact: every field on a desk profile, phone only on an account profile (G-C10, §2.7)', async ({
  page,
  request,
}) => {
  const phone = qePhone()
  await openCardSignedIn(page, RECEPTION, PEOPLE.janNovak)
  await page.getByRole('button', { name: 'Upravit kontakt' }).click()
  const desk = page.getByRole('dialog', { name: 'Upravit kontakt' })
  await expect(desk.getByLabel('Jméno', { exact: true })).toHaveValue('Jan')
  await desk.getByLabel('Telefon').fill(phone)
  await desk.getByLabel('E-mail (nepovinné)').fill('pavel.novak@example.com')
  await desk.getByRole('button', { name: 'Uložit' }).click()
  await expect(desk.getByText('Tento e-mail už má v centru jiný zákazník.')).toBeVisible()
  await desk.getByLabel('E-mail (nepovinné)').fill('')
  await desk.getByRole('button', { name: 'Uložit' }).click()
  await expect(page.getByText('Kontakt je uložený.')).toBeVisible()
  const client = await centreClient(request, RECEPTION)
  const updated = await client.json<{ phoneE164: string }>('GET', `/customers/${PEOPLE.janNovak}/card`, 200)
  expect(updated.phoneE164).toBe(phone)

  await openCard(page, PEOPLE.jana)
  await page.getByRole('button', { name: 'Upravit kontakt' }).click()
  const account = page.getByRole('dialog', { name: 'Upravit kontakt' })
  await expect(account.getByText('Jméno a e-mail si zákazník mění ve svém účtu.')).toBeVisible()
  await expect(account.getByLabel('Telefon')).toBeVisible()
  await expect(account.getByLabel('Jméno', { exact: true })).toHaveCount(0)
  await expect(account.getByLabel('E-mail (nepovinné)')).toHaveCount(0)
  await expectApiError(
    await client.send('PATCH', `/customers/${PEOPLE.jana}`, { firstName: 'QE' }),
    409,
    'CUSTOMER_FIELD_OWNED_BY_ACCOUNT',
  )
})

test('Petr Dvořák: refused online at jih, fine at sever, served at the desk; unblock and block again, audited (CUS-7)', async ({
  page,
  request,
}) => {
  const reason = 'Opakované neplacení'
  const reception = await centreClient(request, RECEPTION)
  const petr = await centreClient(request, BLOCKED_CUSTOMER, 'jih', { staff: false })
  const petrSever = await centreClient(request, BLOCKED_CUSTOMER, 'sever', { staff: false })
  const date = centreToday()
  const blockOf = async () =>
    (await petr.json<DayAnswer>('GET', `/booking/day?activityId=${SEED.squash}&date=${date}`, 200)).me?.blocked ?? null
  const auditBefore = psql(`select coalesce(max(id), 0) from audit_log_entry where entity_id = '${PEOPLE.petrDvorak}'`)

  expect(await blockOf()).toMatchObject({ reason: 'staff_block' })
  const sever = await petrSever.json<DayAnswer>('GET', `/booking/day?activityId=${SEED.severTennis}&date=${date}`, 200)
  expect(sever.me?.blocked ?? null).toBeNull()

  // The reason is staff-internal: the customer's answer never carries it.
  expect(JSON.stringify(await blockOf())).not.toContain(reason)

  // The desk still serves him.
  const note = await reception.json<{ id: string }>('POST', `/customers/${PEOPLE.petrDvorak}/notes`, 201, {
    text: 'QE volal kvůli dluhu',
  })
  expect((await reception.send('DELETE', `/customers/${PEOPLE.petrDvorak}/notes/${note.id}`)).status()).toBe(204)

  await openCardSignedIn(page, RECEPTION, PEOPLE.petrDvorak)
  const banner = page.getByRole('status', { name: 'Online rezervace jsou zablokované' })
  await expect(banner).toContainText(reason)
  await expect(banner).toContainText('Test C.')
  await expect(page.getByText('Blokace rezervací')).toBeVisible()
  await expectThemeColour(page.getByText('Blokace rezervací'), 'color', 'palette-error-main')

  await banner.getByRole('button', { name: 'Odblokovat' }).click()
  await expect(page.getByText('Online rezervace jsou zase povolené.')).toBeVisible()
  await expect(banner).toHaveCount(0)
  await expect(page.getByText('Blokace rezervací')).toHaveCount(0)
  expect(await blockOf()).toBeNull()

  await page.getByRole('button', { name: 'Další akce', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Zablokovat online rezervace' }).click()
  const dialog = page.getByRole('dialog', { name: 'Zablokovat online rezervace' })
  await expect(dialog.getByText('Důvod uvidí jen personál centra.')).toBeVisible()
  await expect(dialog.getByText(/Na recepci zákazníka dál obsloužíte\./)).toBeVisible()
  await dialog.getByLabel('Důvod').fill(reason)
  await dialog.getByRole('button', { name: 'Zablokovat' }).click()
  await expect(page.getByText('Online rezervace jsou zablokované.')).toBeVisible()
  await expect(banner).toContainText(reason)
  await expect(banner).toContainText('Test R.')
  await expect.poll(blockOf).toMatchObject({ reason: 'staff_block' })

  // Both are audited, with neither the reason nor a name in the values (ADR draft E).
  const entries = psql(
    `select new_values::text from audit_log_entry where entity_id = '${PEOPLE.petrDvorak}' and id > ${auditBefore} order by id`,
  )
  expect(entries).toContain('"blocked": false')
  expect(entries).toContain('"blocked": true')
  expect(entries).not.toContain(reason)
})

test("another centre's customer answers not found on this centre (XC-3, G-C1)", async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  await expectApiError(await client.send('GET', `/customers/${PEOPLE.severCustomer}/card`), 404, 'NOT_FOUND')

  await page.goto(centreUrl('jih', `/customers/${PEOPLE.severPetrDvorak}`))
  await signInStaff(page, RECEPTION)
  await expect(page.getByText('Tohoto zákazníka jsme nenašli.')).toBeVisible()
  await page
    .getByRole('link', { name: 'Seznam zákazníků' })
    .or(page.getByRole('button', { name: 'Seznam zákazníků' }))
    .click()
  await page.waitForURL(centreUrl('jih', '/customers'))
})

test("reception role limits: admin-only controls are hidden and the api refuses them (architect's calls 15, 24)", async ({
  page,
  request,
}) => {
  const reception = await centreClient(request, RECEPTION)
  const admin = await centreClient(request, ADMIN)
  const asAdmin = await admin.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  const manual = asAdmin.grantableGroups.find((group) => group.name === 'VŠ liga')
  expect(manual).toBeDefined()
  // A manual group's row, which only an admin may end. Ended again below.
  await admin.json('POST', `/customers/${PEOPLE.eva}/group-memberships`, 201, { groupId: manual?.groupId })
  const granted = await admin.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  const members = granted.groups.find((group) => group.groupName === 'VŠ liga')
  expect(members).toBeDefined()

  // An admin's note on a customer without notes: reception reads it and cannot delete it.
  const note = await admin.json<{ id: string }>('POST', `/customers/${PEOPLE.petrNovak}/notes`, 201, {
    text: 'QE poznámka správce',
  })
  try {
    await openCardSignedIn(page, RECEPTION, PEOPLE.petrNovak)
    await expect(page.getByText('QE poznámka správce')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Další akce · poznámka' })).toHaveCount(0)
    await expectApiError(
      await reception.send('DELETE', `/customers/${PEOPLE.petrNovak}/notes/${note.id}`),
      403,
      'FORBIDDEN',
    )
  } finally {
    const removed = await admin.send('DELETE', `/customers/${PEOPLE.petrNovak}/notes/${note.id}`)
    expect(removed.status()).toBe(204)
  }

  await openCard(page, PEOPLE.eva)
  await page.getByRole('button', { name: 'Další akce', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Zablokovat online rezervace' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Povolit platbu později' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Další akce · VŠ liga' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Další akce · Studenti' })).toBeVisible()

  await expectApiError(
    await reception.send('PUT', `/customers/${PEOPLE.eva}/pay-later`, { trusted: true }),
    403,
    'FORBIDDEN',
  )
  await expectApiError(
    await reception.send('POST', `/customers/${PEOPLE.eva}/group-memberships`, { groupId: manual?.groupId }),
    403,
    'FORBIDDEN',
  )
  const revoke = `/customers/${PEOPLE.eva}/group-memberships/${members?.id ?? ''}/revoke`
  await expectApiError(await reception.send('POST', revoke), 403, 'FORBIDDEN')
  await admin.json('POST', revoke, 200)
  await expectApiError(await reception.send('GET', '/support-grants'), 403, 'FORBIDDEN')

  // The nav has no admin screen, and a typed URL does not open one.
  await expect(page.getByRole('link', { name: 'Přístup podpory' })).toHaveCount(0)
  await page.goto(centreUrl('jih', '/admin/support-access'))
  await expect(page.getByRole('heading', { name: 'Přístup podpory' })).toHaveCount(0)
})

test('centre admin: pay later is on the menu and on the card, and goes off again (BKG-5, G-C9)', async ({ page }) => {
  await openCardSignedIn(page, ADMIN, PEOPLE.jiriNovak)
  await page.getByRole('button', { name: 'Další akce', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Povolit platbu později' }).click()
  await expect(page.getByText('Platba později je povolená.')).toBeVisible()
  await expect(page.getByText('Platba později povolena')).toBeVisible()
  await page.getByRole('button', { name: 'Další akce', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Zrušit platbu později' }).click()
  await expect(page.getByText('Platba později je zrušená.')).toBeVisible()
  await expect(page.getByText('Platba později povolena')).toHaveCount(0)
})
