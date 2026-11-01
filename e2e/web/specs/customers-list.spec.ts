import { expect, type Page, test } from '@playwright/test'

import { centreClient, expectApiError } from '../support/catalogue.ts'
import {
  ADMIN,
  DUP_CUSTOMER,
  evaCourtStillAhead,
  openCardSignedIn,
  PEOPLE,
  qeLastName,
  qePhone,
  qeWalkIn,
  RECEPTION,
  reseed,
  search,
  sweepWalkIns,
} from '../support/customers.ts'
import { expectMinTarget } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// The customers list, the duplicates banner and the merge (spec §4.7 CUS-4, CUS-6; ADR-0008; design §2.9, §11; mockups
// screen-admin-customers, G-L1, G-L2, G-M1). The banner shows the newest pair, so its flows use their own QE walk-ins
// with a shared phone (swept afterwards) and never depend on what else the shared dev database holds; the Černý pair is
// merged from its card, and the seed brings it back.

test.beforeAll(reseed)
test.afterAll(reseed)

type RowPage = {
  total: number
  pageCount: number
  centreTotal: number
  data: { id: string; firstName: string; lastName: string }[]
}
type DuplicatePage = {
  total: number
  data: { a: { id: string; firstName: string; lastName: string }; b: { id: string; lastName: string } }[]
}
type Preview = { allowed: boolean; refusal: string | null; moves: Record<string, number>; fills: string[] }
type Card = {
  bookings: { historyCount: number }
  duplicates: { id: string }[]
  groups: { groupId: string; groupName: string }[]
}

const openList = async (page: Page, user: string) => {
  await page.goto(centreUrl('jih', '/customers'))
  await signInStaff(page, user)
  await expect(page.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()
}

const banner = (page: Page) => page.getByRole('region', { name: 'Možné duplicity' })

test('the list: centre total, rows by name, paging, the audit caption, a row opens the card (G-L1, G-KC6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  const first = await client.json<RowPage>('POST', '/customers/list', 200, {})
  expect(first.total).toBeGreaterThan(50)

  await openList(page, ADMIN)
  await expect(page.getByText(`${first.centreTotal.toLocaleString('cs-CZ')} zákazníků`)).toBeVisible()
  await expect(page.getByText('Každé otevření karty zákazníka se zapisuje do audit logu.')).toBeVisible()
  for (const column of ['Zákazník', 'Skupiny', 'Kredit', 'Poslední návštěva', 'Rezervací']) {
    await expect(page.getByRole('columnheader', { name: column })).toBeVisible()
  }

  const rows = page.getByRole('table').getByRole('row')
  // The header row and 50 customers.
  await expect(rows).toHaveCount(51)
  await expect(rows.nth(1)).toContainText(`${first.data[0]?.firstName ?? ''} ${first.data[0]?.lastName ?? ''}`)
  await expect(page.getByText(`1–50 z ${first.total.toLocaleString('cs-CZ')}`)).toBeVisible()
  const pager = page.getByRole('navigation', { name: 'Stránkování' })
  await expect(pager.getByRole('button', { name: 'Předchozí stránka' })).toBeDisabled()
  const next = pager.getByRole('button', { name: 'Další stránka' })
  await expectMinTarget(next)
  await expectMinTarget(pager.getByRole('button', { name: 'Strana 1' }))
  await next.click()
  await page.waitForURL(centreUrl('jih', '/customers?page=2'))
  const second = await client.json<RowPage>('POST', '/customers/list', 200, { pageNumber: 1 })
  const secondFirst = `${second.data[0]?.firstName ?? ''} ${second.data[0]?.lastName ?? ''}`
  await expect(rows.nth(1)).toContainText(secondFirst)
  await expect(rows).toHaveCount(second.data.length + 1)

  // A reload and Back return to the same place.
  await page.reload()
  await expect(rows.nth(1)).toContainText(secondFirst)
  await page.goBack()
  await page.waitForURL(centreUrl('jih', '/customers'))
  await expect(rows.nth(1)).toContainText(`${first.data[0]?.firstName ?? ''} ${first.data[0]?.lastName ?? ''}`)

  // A page past the end lands on the last page.
  await page.goto(centreUrl('jih', '/customers?page=9999'))
  await page.waitForURL(centreUrl('jih', `/customers?page=${String(first.pageCount)}`))
  await expect(pager.getByRole('button', { name: `Strana ${String(first.pageCount)}` })).toHaveAttribute(
    'aria-current',
    'page',
  )

  await page.locator('[data-customer-search]').fill('svobodova')
  await page.waitForURL(centreUrl('jih', '/customers'))
  await page.getByRole('link', { name: /Eva Svobodová/ }).click()
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.eva}`))
  await expect(page.getByRole('heading', { name: 'Eva Svobodová' })).toBeVisible()
})

test('the group filter and the search narrow the table; an empty result offers to clear the filter (G-L1)', async ({
  page,
  request,
}) => {
  evaCourtStillAhead()
  const client = await centreClient(request, ADMIN)
  const eva = await client.json<Card>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  const studenti = eva.groups.find((group) => group.groupName === 'Studenti')
  const members = await client.json<RowPage>('POST', '/customers/list', 200, { groupId: studenti?.groupId })

  await openList(page, ADMIN)
  const filter = page.getByRole('button', { name: 'Skupina zákazníků: Všichni' })
  await expectMinTarget(filter)
  await filter.click()
  const options = page.getByRole('listbox', { name: 'Skupina zákazníků' }).getByRole('option')
  // The default group holds everyone, archived groups are not offered.
  await expect(options.filter({ hasText: 'Všichni' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'Junioři' })).toHaveCount(0)
  await options.filter({ hasText: 'Studenti' }).click()

  const table = page.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(members.total + 1)
  await expect(table.getByRole('row').filter({ hasText: 'Eva Svobodová' })).toContainText('Dluh 150 Kč')
  await expect(table.getByRole('row').filter({ hasText: 'Jana Nováková' })).toContainText('Studenti do')

  await page.locator('[data-customer-search]').fill('zzzqq')
  await expect(page.getByText('Ve skupině Studenti nikdo neodpovídá „zzzqq“')).toBeVisible()
  await page.getByRole('button', { name: 'Zrušit filtr skupiny' }).click()
  await expect(page.getByRole('button', { name: 'Skupina zákazníků: Všichni' })).toBeVisible()
  await expect(page.getByText('Nikoho jsme nenašli pro „zzzqq“')).toBeVisible()

  await page.locator('[data-customer-search]').fill('svobodova')
  await expect(table.getByRole('row').filter({ hasText: 'Eva Svobodová' })).toBeVisible()
  expect(page.url()).toBe(centreUrl('jih', '/customers'))
})

test('the banner names the newest pair and the count; "Není duplicita" dismisses it for good (G-L2)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  const phone = qePhone()
  const older = await qeWalkIn(client, qeLastName('Banner'), phone)
  const newer = await qeWalkIn(client, qeLastName('Dvojník'), phone)
  try {
    const { total } = await client.json<DuplicatePage>('GET', '/customers/duplicates?pageSize=1', 200)
    await openList(page, ADMIN)
    const region = banner(page)
    await expect(region).toContainText(`Našli jsme ${String(total)}`)
    const sentence = `QE ${older.lastName} a QE ${newer.lastName} mají stejné telefonní číslo`
    await expect(region).toContainText(sentence)
    await expect(region.getByRole('button', { name: 'Není duplicita' })).toBeVisible()
    await expectMinTarget(region.getByRole('button', { name: 'Sloučit' }))

    await region.getByRole('button', { name: 'Není duplicita' }).click()
    await expect(
      page.getByText(`QE ${older.lastName} a QE ${newer.lastName} už ke sloučení nenabídneme.`),
    ).toBeVisible()
    await expect(region).not.toContainText(sentence)
    await expect(region).toContainText(`Našli jsme ${String(total - 1)}`)

    const card = await client.json<Card>('GET', `/customers/${older.id}/card`, 200)
    expect(card.duplicates).toEqual([])
  } finally {
    await sweepWalkIns(client, [older.id, newer.id])
  }
})

test('"Sloučit" from the banner: neither has an account, staff pick who stays, and the other is gone (G-M1-choose)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, ADMIN)
  const phone = qePhone()
  const older = await qeWalkIn(client, qeLastName('Starší'), phone)
  const newer = await qeWalkIn(client, qeLastName('Novější'), phone)
  try {
    await openList(page, ADMIN)
    await expect(banner(page)).toContainText(`QE ${older.lastName} a QE ${newer.lastName}`)
    await banner(page).getByRole('button', { name: 'Sloučit' }).click()

    const dialog = page.getByRole('dialog', { name: 'Sloučit profily' })
    await expect(dialog.getByText('Ani jeden profil nemá účet. Vyberte, který zůstane.')).toBeVisible()
    const stays = dialog.getByRole('radio', { name: `QE ${newer.lastName}` })
    await stays.click({ force: true })
    await expect(dialog.getByText(`Do profilu QE ${newer.lastName} se přesune`)).toBeVisible()
    await expect(
      dialog.getByText(`Sloučení nelze vrátit. Profil QE ${older.lastName} pak už ve vyhledávání nenajdete.`),
    ).toBeVisible()
    await dialog.getByRole('button', { name: 'Sloučit profily' }).click()
    await expect(
      page.getByText(`Profil QE ${older.lastName} je sloučený do profilu QE ${newer.lastName}.`),
    ).toBeVisible()
    await expect(dialog).toBeHidden()

    expect((await search(client, `QE ${older.lastName}`)).total).toBe(0)
    expect((await search(client, `QE ${newer.lastName}`)).total).toBe(1)
    await expect(banner(page)).not.toContainText(older.lastName)
  } finally {
    await sweepWalkIns(client, [newer.id])
  }
})

test('the Černý pair: the account holder stays, the moves match, the desk profile answers with the survivor (CUS-4, ADR-0008)', async ({
  page,
  request,
}) => {
  const admin = await centreClient(request, ADMIN)
  const preview = await admin.json<Preview>(
    'GET',
    `/customers/${PEOPLE.tomasCerny}/merge-preview?duplicateId=${PEOPLE.tomasCernyDesk}`,
    200,
  )
  expect(preview).toMatchObject({ allowed: true, refusal: null })
  expect(preview.moves.bookings).toBe(2)
  expect(preview.moves.orders).toBe(2)
  const before = await admin.json<Card>('GET', `/customers/${PEOPLE.tomasCerny}/card`, 200)
  expect(before.duplicates.map((side) => side.id)).toEqual([PEOPLE.tomasCernyDesk])

  await openCardSignedIn(page, ADMIN, PEOPLE.tomasCernyDesk)
  await expect(page.getByText('Možný duplicitní profil')).toBeVisible()
  await page.getByRole('button', { name: 'Sloučit profily · Tomas Cerny' }).click()

  const dialog = page.getByRole('dialog', { name: 'Sloučit profily' })
  // One account: that side stays, locked (the dialog orients the pair even when opened from the desk card).
  await expect(dialog.getByRole('radio', { name: 'Tomas Cerny' })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: 'Tomas Cerny' })).toBeDisabled()
  await expect(dialog.getByRole('radio', { name: 'Tomáš Černý' })).toBeDisabled()
  await expect(
    dialog.getByText('Profil s účtem zůstane vždy, aby se zákazník dál přihlásil ke svým rezervacím.'),
  ).toBeVisible()
  await expect(dialog.getByText('Do profilu Tomas Cerny se přesune')).toBeVisible()
  for (const label of ['Permanentky', 'Členství', 'Zakoupené poukazy', 'Použité slevové kódy']) {
    await expect(dialog.getByText(label, { exact: true })).toBeVisible()
  }
  await expect(dialog.getByText('Kredit', { exact: true })).toBeVisible()
  await expect(
    dialog.getByText('Sloučení nelze vrátit. Profil Tomáš Černý pak už ve vyhledávání nenajdete.'),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Sloučit profily' }).click()
  await expect(page.getByText('Profil Tomáš Černý je sloučený do profilu Tomas Cerny.')).toBeVisible()

  // Merging the viewed profile away opens the survivor's card.
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.tomasCerny}`))
  await expect(page.getByRole('heading', { name: 'Tomas Cerny' })).toBeVisible()
  await expect(page.getByText('Možný duplicitní profil')).toHaveCount(0)

  const after = await admin.json<Card>('GET', `/customers/${PEOPLE.tomasCerny}/card`, 200)
  expect(after.bookings.historyCount).toBe(before.bookings.historyCount + (preview.moves.bookings ?? 0))

  // The desk profile's old link lands on the survivor with the toast (G-C1), the api says who survived.
  await page.goto(centreUrl('jih', `/customers/${PEOPLE.tomasCernyDesk}`))
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.tomasCerny}`))
  await expect(page.getByText('Profil byl sloučen do profilu Tomas Cerny')).toBeVisible()
  const merged = await admin.send('GET', `/customers/${PEOPLE.tomasCernyDesk}/card`)
  expect(merged.status()).toBe(409)
  expect(await merged.json()).toMatchObject({ code: 'CUSTOMER_MERGED', details: [PEOPLE.tomasCerny] })

  // A merged profile is written to no more, and leaves the name search.
  await expectApiError(
    await admin.send('POST', `/customers/${PEOPLE.tomasCernyDesk}/notes`, { text: 'QE po sloučení' }),
    409,
    'CUSTOMER_MERGED',
  )
  const found = await search(admin, 'tomas cerny')
  expect(found.items.map((hit) => hit.id)).toEqual([PEOPLE.tomasCerny])

  // The account holder sees the moved upcoming booking in their own list.
  const customer = await centreClient(request, DUP_CUSTOMER, 'jih', { staff: false })
  const mine = await customer.json<{ data: unknown[] }>('GET', '/me/bookings?scope=upcoming', 200)
  expect(mine.data.length).toBeGreaterThanOrEqual(2)

  // The seed restores the pair.
  reseed()
  const restored = await admin.json<Card>('GET', `/customers/${PEOPLE.tomasCerny}/card`, 200)
  expect(restored.duplicates.map((side) => side.id)).toEqual([PEOPLE.tomasCernyDesk])
})

test('two signed-in customers cannot be merged, and reception may merge a desk pair (§2.9, call 13)', async ({
  page,
  request,
}) => {
  const reception = await centreClient(request, RECEPTION)
  const preview = await reception.json<Preview>(
    'GET',
    `/customers/${PEOPLE.jana}/merge-preview?duplicateId=${PEOPLE.petrDvorak}`,
    200,
  )
  expect(preview).toMatchObject({ allowed: false, refusal: 'both_signed_in' })
  await expectApiError(
    await reception.send('POST', `/customers/${PEOPLE.jana}/merge`, { duplicateId: PEOPLE.petrDvorak }),
    409,
    'MERGE_BOTH_SIGNED_IN',
  )
  await expectApiError(
    await reception.send('POST', `/customers/${PEOPLE.tomasCernyDesk}/merge`, { duplicateId: PEOPLE.tomasCerny }),
    409,
    'MERGE_ACCOUNT_ON_DUPLICATE',
  )

  await openList(page, RECEPTION)
  await expect(banner(page).getByRole('button', { name: 'Sloučit' })).toBeVisible()
})
