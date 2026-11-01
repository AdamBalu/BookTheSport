import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import {
  addDays,
  centreClient,
  centreToday,
  dayMonthYear,
  expectApiError,
  expectThemeColour,
  nextWeekday,
  pickDate,
  pickDayMonth,
  QE_PREFIX,
  SEED,
} from '../support/catalogue.ts'
import { psql, psqlOwner } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import {
  type CustomerGroup,
  deskQuote,
  expectQuote,
  type GroupImpact,
  GROUPS_PATH,
  H,
  listGroups,
  PRICING,
  validity,
} from '../support/pricing.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// screen-admin-customer-groups "Skupiny zákazníků" (docs/superpowers/plans/2026-10-30-pricing.md T6, design §7, G9,
// G10) on the real stack, signed in through Keycloak: the seeded groups with their way in, validity and today's members
// (PRC-3), the locked default group, creating, archiving and restoring a group, and editing a group in use with the
// impact preview (XC-26: new members only by default, the recompute only on request and never for a document's
// expiry). Created groups are named with the QE prefix and archived afterwards; the seeded Studenti and Členové rules
// (and Členové's recomputed membership) are put back through the api after every test.

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'
const ROUTE = '/admin/customer-groups'

const stamp = () => Date.now().toString(36)

// Archives every live QE group and puts the seeded rules back: Studenti follows the document, Členové is permanent
// (recomputed for its members, so test-customer's membership is open-ended again) and a membership group again.
const sweep = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  const groups = await listGroups(api)
  for (const group of groups.filter((g) => g.archivedAt === null && g.name.startsWith(QE_PREFIX)))
    await api.json('POST', `${GROUPS_PATH}/${group.id}/archive`, 200)
  const byId = (id: string) => groups.find((g) => g.id === id)
  if (byId(PRICING.studenti)?.validity.kind !== 'document')
    await api.json('PATCH', `${GROUPS_PATH}/${PRICING.studenti}`, 200, { validity: validity('document') })
  if (byId(PRICING.clenove)?.validity.kind !== 'permanent')
    await api.json('PATCH', `${GROUPS_PATH}/${PRICING.clenove}`, 200, {
      validity: validity('permanent'),
      applyToExisting: true,
    })
  psqlOwner(`UPDATE pricing_customer_group SET join_rule = 'membership' WHERE id = '${PRICING.clenove}'`)
}

const openGroups = async (page: Page, user = ADMIN) => {
  await page.goto(centreUrl('jih', ROUTE))
  await signInStaff(page, user)
  await page.waitForURL(centreUrl('jih', ROUTE))
}

const groupsTable = (page: Page) => page.getByRole('table', { name: 'Skupiny zákazníků' })
const groupRow = (page: Page, name: string) =>
  groupsTable(page)
    .getByRole('row')
    .filter({ has: page.getByText(name, { exact: true }) })

// The cells of a group's row: name (with "Výchozí"), way in, validity, members.
const expectRow = async (row: Locator, cells: readonly (string | RegExp)[]) => {
  for (const [index, text] of cells.entries()) await expect(row.getByRole('cell').nth(index)).toHaveText(text)
}

const openEdit = async (page: Page, name: string) => {
  await page.getByRole('button', { name: `Upravit skupinu ${name}` }).click()
  const dialog = page.getByRole('dialog', { name: `Upravit skupinu · ${name}` })
  await expect(dialog).toBeVisible()
  return dialog
}

const chooseValidity = async (page: Page, dialog: Locator, kind: string) => {
  await dialog.getByRole('button', { name: /^Platnost členství ve skupině:/ }).click()
  await page.getByRole('listbox', { name: 'Platnost členství ve skupině' }).getByRole('option', { name: kind }).click()
}

const impactOf = async (request: APIRequestContext, groupId: string, query: string) =>
  (await centreClient(request, ADMIN)).json<GroupImpact>('GET', `${GROUPS_PATH}/${groupId}/impact?${query}`, 200)

test.describe('Skupiny zákazníků as the centre admin', () => {
  test.beforeAll(async ({ request }) => {
    await sweep(request)
  })
  test.afterEach(async ({ request }) => {
    await sweep(request)
  })

  test('lists the seeded groups with their way in, validity and members; the default is locked (PRC-3, PRC-4)', async ({
    page,
    request,
  }) => {
    const members = new Map(
      (await listGroups(await centreClient(request, ADMIN))).map((group) => [group.name, String(group.memberCount)]),
    )
    await openGroups(page)
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: 'Skupiny zákazníků' })).toBeVisible()
    await expect(main.getByText('Každá skupina je sloupec v ceníku', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Skupiny zákazníků' })).toBeVisible()

    const header = groupsTable(page).getByRole('columnheader')
    await expect(header).toHaveText(['Skupina', 'Jak se do ní zákazník dostane', 'Platnost', 'Členů', ''])
    const seeded = [
      ['Všichni', 'VšichniVýchozí', 'Automaticky každý zákazník', 'Trvale'],
      ['Studenti', 'Studenti', 'Ověření na recepciRecepce zkontroluje doklad', 'Do konce platnosti dokladu'],
      ['Členové', 'Členové', /^ČlenstvímZákazník koupí členství$/, 'Podle členství'],
      ['VŠ liga', 'VŠ liga', 'RučněPřiřazuje správce nebo recepce', 'Do 30. 6. 2027'],
      ['Senioři 65+', 'Senioři 65+', 'Ověření na recepciRecepce zkontroluje doklad', 'Trvale'],
    ] as const
    for (const [name, ...cells] of seeded) await expectRow(groupRow(page, name), [...cells, members.get(name) ?? '?'])
    // The default group comes first and has no edit button (DEFAULT_GROUP_LOCKED).
    await expect(groupsTable(page).getByRole('row').nth(1)).toContainText('Všichni')
    await expect(page.getByRole('button', { name: 'Upravit skupinu Všichni' })).toHaveCount(0)

    // Fidelity: badges in theme tokens (mockup b-paid / b-neutral), 44 px targets, no sideways scroll.
    await expectThemeColour(
      groupRow(page, 'Studenti').getByText('Ověření na recepci'),
      'backgroundColor',
      'palette-accentTint',
    )
    await expectThemeColour(
      groupRow(page, 'VŠ liga').getByText('Ručně', { exact: true }),
      'backgroundColor',
      'palette-background-default',
    )
    for (const control of [
      main.getByRole('button', { name: 'Nová skupina' }),
      main.getByRole('button', { name: 'Upravit skupinu Studenti' }),
      main.getByRole('button', { name: 'Upravit skupinu Senioři 65+' }),
    ])
      await expectMinTarget(control)
    await expectNoHorizontalScroll(page)
  })

  test('creates a manual group with a month validity, archives and restores it (PRC-3, XC-26)', async ({
    page,
    request,
  }) => {
    const name = `${QE_PREFIX}Junioři ${stamp()}`
    await openGroups(page)
    await page.getByRole('button', { name: 'Nová skupina' }).click()
    const create = page.getByRole('dialog', { name: 'Nová skupina' })
    await expect(create.getByRole('radio', { name: /^Ručně/ })).toBeChecked()
    await expect(create.getByText('Způsob nejde po vytvoření skupiny změnit.')).toBeVisible()
    await expect(create.getByRole('button', { name: 'Archivovat skupinu' })).toHaveCount(0)

    // A taken name (case-insensitive) is refused on the field.
    await create.getByRole('textbox', { name: 'Název' }).fill('studenti')
    await create.getByRole('button', { name: 'Vytvořit skupinu' }).click()
    await expect(create.getByText('Skupina s tímto názvem už v centru je.')).toBeVisible()

    await create.getByRole('textbox', { name: 'Název' }).fill(name)
    await chooseValidity(page, create, 'Počet měsíců od přidání')
    await create.getByRole('textbox', { name: 'Počet měsíců' }).fill('12')
    await create.getByRole('button', { name: 'Vytvořit skupinu' }).click()
    await expect(create).toBeHidden()
    await expect(page.getByText(`Skupina ${name} je vytvořená.`)).toBeVisible()
    await expectRow(groupRow(page, name), [name, 'RučněPřiřazuje správce nebo recepce', '12 měsíců od přidání', '0'])

    const api = await centreClient(request, ADMIN)
    const created = (await listGroups(api)).find((group) => group.name === name)
    expect(created).toMatchObject({ joinRule: 'manual', validity: validity('months', { months: 12 }), memberCount: 0 })

    // A group without members changes its rule with no impact question.
    const edit = await openEdit(page, name)
    await chooseValidity(page, edit, 'Trvale')
    await expect(edit.getByText('Dříve: 12 měsíců od přidání')).toBeVisible()
    await expect(edit.getByText(/^Týká se/)).toHaveCount(0)
    await edit.getByRole('button', { name: 'Archivovat skupinu' }).click()
    await expect(edit).toBeHidden()
    await expect(page.getByText(`Skupina ${name} je archivovaná.`)).toBeVisible()
    await expect(groupRow(page, name)).toHaveCount(0)

    // G10: the archived tail, then "Obnovit".
    await page.getByRole('button', { name: /^Archivované \(\d+\)$/ }).click()
    await expect(page.getByText('Ručně · 12 měsíců od přidání · 0 členů').last()).toBeVisible()
    const restore = page.getByRole('button', { name: `Obnovit skupinu ${name}` })
    await expectMinTarget(restore)
    await restore.click()
    await expect(page.getByText(`Skupina ${name} je obnovená.`)).toBeVisible()
    await expectRow(groupRow(page, name), [name, 'RučněPřiřazuje správce nebo recepce', '12 měsíců od přidání', '0'])
    expect((await api.json<CustomerGroup>('GET', `${GROUPS_PATH}/${created?.id ?? ''}`, 200)).archivedAt).toBeNull()

    // XC-26 audit: create, archive, restore — and the dialog's archive did not save the unsaved rule change.
    const audit = psql(
      `SELECT coalesce(old_values::text, '-') || ' → ' || new_values::text FROM audit_log_entry WHERE entity_type = 'CustomerGroup' AND entity_id = '${created?.id ?? ''}' ORDER BY id`,
    ).split('\n')
    expect(audit).toHaveLength(3)
    expect(audit[0]).toContain(`"validityKind": "months"`)
    expect(audit[1]).toMatch(/^\{"archivedAt": null\} → \{"archivedAt": "/)
    expect(audit[2]).toMatch(/ → \{"archivedAt": null\}$/)
  })

  test('edits a group in use: the impact preview, new members only by default (XC-26)', async ({ page, request }) => {
    const impact = await impactOf(request, PRICING.studenti, 'kind=yearly&untilMmdd=630')
    expect(impact.recomputable).toBe(true)
    await openGroups(page)
    const dialog = await openEdit(page, 'Studenti')
    await expect(dialog.getByText(/^Týká se/)).toHaveCount(0)
    await chooseValidity(page, dialog, 'Každý rok do')
    await pickDayMonth(page, dialog, 'Den a měsíc', 'červen', '30. června')
    await expect(dialog.getByText('Dříve: do konce platnosti dokladu')).toBeVisible()

    const title = dialog.getByText(`Týká se ${String(impact.memberCount)} zákazníků ve skupině`)
    await expect(title).toBeVisible()
    await expectThemeColour(title.locator('xpath=../*[name()="svg"]'), 'color', 'palette-warning-main')
    const newOnly = dialog.getByRole('radio', { name: /^Jen pro nové členy/ })
    const recompute = dialog.getByRole('radio', { name: /^Přepočítat i stávajícím/ })
    await expect(newOnly).toBeChecked()
    // The seeded students joined with different ends, so a common new end is not guaranteed (ImpactCard.tsx).
    const outcome = impact.uniformValidUntil
      ? `se platnost změní na ${dayMonthYear(impact.uniformValidUntil)}`
      : 'se platnost přepočítá podle nového pravidla'
    const earlier =
      impact.endEarlierCount > 0 ? `; ${String(impact.endEarlierCount)} z nich tím skupinu ztratí dříve` : ''
    await expect(recompute).toHaveAccessibleName(
      `Přepočítat i stávajícím Všem ${String(impact.memberCount)} ${outcome}${earlier}`,
    )
    await expect(recompute).toBeEnabled()
    await expect(
      dialog.getByText('Hotové rezervace, prodané permanentky a členství se nemění. Změna se zapíše do audit logu.'),
    ).toBeVisible()

    await dialog.getByRole('button', { name: 'Uložit změny' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Skupina Studenti je uložená.')).toBeVisible()
    await expectRow(groupRow(page, 'Studenti'), [
      'Studenti',
      'Ověření na recepciRecepce zkontroluje doklad',
      'Do 30. 6. každého roku',
      String(impact.memberCount),
    ])

    // Existing members keep their end: Eva is still a student only until 31. 12. 2026.
    const desk = await centreClient(request, RECEPTION)
    const squash = (date: string) => ({ activityId: SEED.squash, resourceId: SEED.squashKurt1, date, minute: H(9) })
    expectQuote(await deskQuote(desk, squash('2027-01-04'), PRICING.eva), 24000, ['Členové'], [24000])
    expect(
      psql(
        `SELECT valid_until FROM pricing_group_membership WHERE group_id = '${PRICING.studenti}' AND customer_profile_id = '${PRICING.eva}'`,
      ),
    ).toBe('2026-12-31')
  })

  test('cannot recompute existing members to a document expiry (G9)', async ({ page, request }) => {
    // Studenti starts from a rule other than the document, so choosing the document is a change.
    await (
      await centreClient(request, ADMIN)
    ).json('PATCH', `${GROUPS_PATH}/${PRICING.studenti}`, 200, {
      validity: validity('permanent'),
    })
    await openGroups(page)
    const dialog = await openEdit(page, 'Studenti')
    await chooseValidity(page, dialog, 'Do konce platnosti dokladu')
    await expect(dialog.getByText('Dříve: trvale')).toBeVisible()
    const recompute = dialog.getByRole('radio', { name: /^Přepočítat i stávajícím/ })
    await expect(recompute).toBeDisabled()
    await expect(recompute).toHaveAccessibleName(
      'Přepočítat i stávajícím Platnost by se řídila doklady stávajících členů',
    )
    await expect(dialog.getByRole('radio', { name: /^Jen pro nové členy/ })).toBeChecked()
    await expect(
      dialog.getByText('Platnost dokladu zadává recepce při ověření, stávajícím ji proto nejde přepočítat.'),
    ).toBeVisible()
    // The api refuses the recompute too.
    await expectApiError(
      await (
        await centreClient(request, ADMIN)
      ).send('PATCH', `${GROUPS_PATH}/${PRICING.studenti}`, {
        validity: validity('document'),
        applyToExisting: true,
      }),
      409,
      'INVALID_GROUP_VALIDITY',
    )
    await dialog.getByRole('button', { name: 'Zrušit' }).click()
    await expect(dialog).toBeHidden()
  })

  test('recomputes existing members on request, and the price follows the new end (XC-26, PRC-4)', async ({
    page,
    request,
  }) => {
    // test-customer is a member (permanent) and a student (no cell after 15:00): on Mondays 15–22 they pay the
    // member price 320 while the membership holds, the default 400 after it ends. A membership group states no validity of
    // its own, so this runs on the group as a manual one; the sweep makes it a membership group again.
    psqlOwner(`UPDATE pricing_customer_group SET join_rule = 'manual' WHERE id = '${PRICING.clenove}'`)
    const end = nextWeekday(centreToday(), 1)
    const impact = await impactOf(request, PRICING.clenove, `kind=until_date&untilDate=${end}`)
    expect(impact).toMatchObject({ uniformValidUntil: end, recomputable: true })
    expect(impact.endEarlierCount).toBe(impact.memberCount)

    await openGroups(page)
    const dialog = await openEdit(page, 'Členové')
    await chooseValidity(page, dialog, 'Do data')
    await pickDate(page, dialog, 'Datum', end)
    await expect(dialog.getByText('Dříve: trvale')).toBeVisible()
    const recompute = dialog.getByRole('radio', { name: /^Přepočítat i stávajícím/ })
    const count = String(impact.memberCount)
    await expect(recompute).toHaveAccessibleName(
      `Přepočítat i stávajícím Všem ${count} se platnost změní na ${dayMonthYear(end)}; ${count} z nich tím skupinu ztratí dříve`,
    )
    await dialog.getByText('Přepočítat i stávajícím', { exact: true }).click()
    await expect(recompute).toBeChecked()
    await dialog.getByRole('button', { name: 'Uložit změny' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Skupina Členové je uložená.')).toBeVisible()
    await expect(groupRow(page, 'Členové').getByRole('cell').nth(2)).toHaveText(`Do ${dayMonthYear(end)}`)

    const desk = await centreClient(request, RECEPTION)
    const evening = (date: string) => ({ activityId: SEED.squash, resourceId: SEED.squashKurt1, date, minute: H(16) })
    expectQuote(await deskQuote(desk, evening(end), PRICING.jihCustomer), 32000, ['Členové'], [32000])
    expect((await deskQuote(desk, evening(addDays(end, 7)), PRICING.jihCustomer)).totalMinor).toBe(40000)
    const audit = psql(
      `SELECT new_values::text FROM audit_log_entry WHERE entity_type = 'CustomerGroup' AND entity_id = '${PRICING.clenove}' ORDER BY id DESC LIMIT 1`,
    )
    expect(audit).toContain('"appliedToExisting": true')

    // Put back through the api (the sweep would too) and the member price returns.
    await sweep(request)
    expectQuote(await deskQuote(desk, evening(addDays(end, 7)), PRICING.jihCustomer), 32000, ['Členové'], [32000])
  })
})

test('reception has no customer-groups screen and cannot change a group (§2.2)', async ({ page, request }) => {
  await openGroups(page, RECEPTION)
  await expect(page.getByText('K této stránce nemáte přístup.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Skupiny zákazníků' })).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'Skupiny zákazníků' })).toHaveCount(0)

  const reception = await centreClient(request, RECEPTION)
  expect((await listGroups(reception)).length).toBeGreaterThanOrEqual(5)
  await expectApiError(
    await reception.send('PATCH', `${GROUPS_PATH}/${PRICING.studenti}`, { validity: validity('permanent') }),
    403,
    'FORBIDDEN',
  )
  await expectApiError(await reception.send('POST', `${GROUPS_PATH}/${PRICING.studenti}/restore`), 403, 'FORBIDDEN')
})
