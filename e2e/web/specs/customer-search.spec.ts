import { expect, type Page, test } from '@playwright/test'

import { centreClient, expectThemeColour } from '../support/catalogue.ts'
import {
  ADMIN,
  hitRow,
  openCardSignedIn,
  PEOPLE,
  qeLastName,
  qePhone,
  RECEPTION,
  reseed,
  resultPanel,
  search,
  searchField,
  sweepWalkIns,
} from '../support/customers.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// The desk's customer search (spec §4.7 CUS-1, CUS-6, NFR-1, AUTH-5; design §2.2, §11; mockups
// screen-reception-customer-search, G-Q1 to G-Q7): "/" from anywhere, the floating panel and its keyboard, the ranking,
// the no-match path into a new customer, a phone someone already has and EMAIL_TAKEN. test-reception, seeded jih.

test.beforeAll(reseed)

const typeQuery = async (page: Page, query: string) => {
  await searchField(page).fill(query)
}

test('"/" focuses the search from the card and the panel floats over the page without moving it', async ({ page }) => {
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  const header = page.getByRole('heading', { name: 'Eva Svobodová' })
  const before = await header.boundingBox()

  await page.keyboard.press('/')
  await expect(searchField(page)).toBeFocused()
  // One character is not a search: the panel stays closed (G-Q5).
  await page.keyboard.type('n')
  await expect(resultPanel(page)).toBeHidden()
  await page.keyboard.type('ová')

  const panel = resultPanel(page)
  await expect(panel).toBeVisible()
  expect(await header.boundingBox()).toEqual(before)
  // The matched part of the name is marked, ignoring diacritics and case (mockup .rc-hl).
  await expect(hitRow(panel, 'Jiří Novák').getByText('Nová', { exact: true })).toBeVisible()
  await expectMinTarget(panel.getByRole('option').first())

  // Esc closes, the query stays; an outside click closes too.
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(searchField(page)).toHaveValue('nová')
  await page.keyboard.press('ArrowDown')
  await expect(panel).toBeVisible()
  await page.mouse.click(1200, 600)
  await expect(panel).toBeHidden()
})

test('"/" from a screen without the field opens the customers page with its field focused', async ({ page }) => {
  await page.goto(centreUrl('jih', '/admin/resources'))
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('link', { name: 'Zákazníci' })).toBeVisible()
  await page.keyboard.press('/')
  await page.waitForURL(centreUrl('jih', '/customers'))
  await expect(page.getByRole('heading', { level: 1, name: 'Zákazníci' })).toBeVisible()
  await expect(page.locator('[data-customer-search]')).toBeFocused()
})

test('the calendar has the panel: "/" focuses it and it floats over the calendar with "Nový zákazník" (mockup)', async ({
  page,
}) => {
  await page.goto(centreUrl('jih', '/calendar'))
  await signInStaff(page, RECEPTION)
  await expect(searchField(page)).toBeVisible()
  await page.keyboard.press('/')
  await expect(searchField(page)).toBeFocused()
  const main = await page.getByRole('main').boundingBox()
  await page.keyboard.type('novak')
  const panel = resultPanel(page)
  await expect(hitRow(panel, 'Jiří Novák')).toBeVisible()
  await expect(panel.getByRole('option', { name: /Nový zákazník/ })).toBeVisible()
  expect(await page.getByRole('main').boundingBox()).toEqual(main)
  await page.keyboard.press('Enter')
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.jiriNovak}`))
})

test('novak: 8 ranked rows and the refine line, the today booking first, keyboard opens a card (CUS-6)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const { total } = await search(client, 'novak')
  expect(total, 'the seed has 14 of the Novák family').toBeGreaterThanOrEqual(14)

  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await page.keyboard.press('/')
  await page.keyboard.type('novak')
  const panel = resultPanel(page)
  const rows = panel.getByRole('option')
  await expect(panel.getByText(`Zobrazeno 8 z ${String(total)} · upřesněte hledání`)).toBeVisible()
  // 8 hits and the "Nový zákazník" row.
  await expect(rows).toHaveCount(9)
  await expect(rows.nth(0)).toContainText('Jiří Novák')
  await expect(rows.nth(1)).toContainText('Jana Nováková')
  await expect(rows.last()).toContainText('Nový zákazník')

  // The first row is the highlighted one; ↓ moves it, ↑ back, Enter opens that row's card.
  await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.jana}`))
  await expect(page.getByRole('heading', { name: 'Jana Nováková' })).toBeVisible()
  await expect(panel).toBeHidden()
})

test('"Celý seznam" carries the query to the list in router state, never in the URL (design §11)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const { total } = await search(client, 'novak')
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await page.keyboard.press('/')
  await page.keyboard.type('novak')
  await resultPanel(page).getByRole('button', { name: 'Celý seznam' }).click()
  await page.waitForURL(centreUrl('jih', '/customers'))
  await expect(page.locator('[data-customer-search]')).toHaveValue('novak')
  await expect(page.getByText(`${String(total)} zákazníků pro „novak“`)).toBeVisible()
})

test('every identifier finds its customer: phone, fragment, e-mail, number, QR, folded name, with the badges', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)

  // api level: what the panel is fed. The shared database may hold leftovers with these phones; the seeded person is
  // first by name within the exact tier.
  const phone = await search(client, '+420 777 123 456')
  expect(phone.items[0]).toMatchObject({ firstName: 'Petr', lastName: 'Novák', exact: true, matchedBy: 'phone' })
  const fragment = await search(client, '777 123')
  for (const name of ['Petr', 'Jiří', 'Marta']) {
    expect(fragment.items.map((hit) => hit.firstName)).toContain(name)
  }
  const email = await search(client, 'pavel.novak@example.com')
  expect(email.items[0]).toMatchObject({ id: PEOPLE.pavelNovak, exact: true })
  const card = await client.json<{ customerNumber: string }>('GET', `/customers/${PEOPLE.eva}/card`, 200)
  expect((await search(client, card.customerNumber)).items[0]).toMatchObject({ id: PEOPLE.eva, exact: true })
  const qr = psql(
    `select qr_token from booking where booker_profile_id = '${PEOPLE.jiriNovak}' and qr_token is not null limit 1`,
  )
  expect((await search(client, qr)).items[0]).toMatchObject({ id: PEOPLE.jiriNovak, exact: true })

  // Personal data never travels in a URL: search is a POST with the query in the body.
  const urls: string[] = []
  page.on('request', (sent) => urls.push(sent.url()))

  await openCardSignedIn(page, RECEPTION, PEOPLE.jana)
  await typeQuery(page, 'SVOBODOVA')
  const panel = resultPanel(page)
  const eva = hitRow(panel, 'Eva Svobodová')
  await expect(eva).toContainText('Omezená online rezervace')
  await expect(eva).toContainText('Dluh 150 Kč')
  await expectThemeColour(eva.getByText('Dluh 150 Kč'), 'color', 'palette-warning-main')

  await typeQuery(page, 'dvorak')
  await expect(hitRow(panel, 'Petr Dvořák')).toContainText('Blokace rezervací')

  await typeQuery(page, '+420 777 123 456')
  await expect(panel.getByRole('option').first()).toContainText('Petr Novák')
  await expect(panel.getByRole('option').first()).toContainText('bez účtu')
  expect(
    urls.filter((url) => new URL(url).pathname.startsWith('/api/') && /novak|svobodova|dvorak|777/i.test(url)),
  ).toEqual([])
})

test('a phone query with no match prefills the phone of the new customer (G-Q4)', async ({ page }) => {
  const phone = qePhone()
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await typeQuery(page, phone)
  await expect(resultPanel(page).getByText(`Nikoho jsme nenašli pro „${phone}“`)).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })
  await expect(dialog.getByLabel('Telefon')).toHaveValue(phone)
  await expect(dialog.getByLabel('Jméno', { exact: true })).toHaveValue('')
})

test('no match: the row opens the dialog prefilled from the name, and the new card opens', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const lastName = qeLastName('Nikdo')
  const query = `QE ${lastName}`
  const phone = qePhone()

  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await typeQuery(page, query)
  const panel = resultPanel(page)
  await expect(panel.getByText(`Nikoho jsme nenašli pro „${query}“`)).toBeVisible()
  await expect(panel.getByRole('option', { name: /Nový zákazník/ })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')

  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })
  await expect(dialog.getByLabel('Jméno', { exact: true })).toHaveValue('QE')
  await expect(dialog.getByLabel('Příjmení')).toHaveValue(lastName)
  await dialog.getByLabel('Telefon').fill(phone)
  await dialog.getByRole('button', { name: 'Vytvořit zákazníka' }).click()

  await expect(page.getByText('Zákazník je založený.')).toBeVisible()
  await expect(page.getByRole('heading', { name: query })).toBeVisible()
  await expect(page.getByText(/Bez účtu · vytvořen na recepci/)).toBeVisible()
  const id = new URL(page.url()).pathname.split('/').pop() ?? ''
  await sweepWalkIns(client, [id])
})

test('a phone someone already has is pointed out with their card, an e-mail someone has is refused on the field', async ({
  page,
}) => {
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  const query = `QE ${qeLastName('Telefon')}`
  await typeQuery(page, query)
  await expect(resultPanel(page).getByText(`Nikoho jsme nenašli pro „${query}“`)).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })

  // EMAIL_TAKEN (G-Q4): on the field, nothing created, the dialog stays. A free phone first, so no notice in the way.
  await dialog.getByLabel('Telefon').fill(qePhone())
  await dialog.getByLabel('E-mail (nepovinné)').fill('pavel.novak@example.com')
  await dialog.getByRole('button', { name: 'Vytvořit zákazníka' }).click()
  await expect(dialog.getByText('Tento e-mail už má v centru jiný zákazník.')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe(`/customers/${PEOPLE.eva}`)

  // A malformed phone is refused on the field as well.
  await dialog.getByLabel('E-mail (nepovinné)').fill('')
  await dialog.getByLabel('Telefon').fill('12')
  await dialog.getByRole('button', { name: 'Vytvořit zákazníka' }).click()
  await expect(dialog.getByText('Telefonní číslo není platné.')).toBeVisible()

  // The phone of Jiří Novák: the notice names him while typing, "Otevřít kartu" opens him and creates nothing.
  await dialog.getByLabel('Telefon').fill('+420 777 123 789')
  await expect(dialog.getByText('Tento telefon už má Jiří Novák')).toBeVisible()
  await dialog.getByRole('button', { name: 'Otevřít kartu' }).click()
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.jiriNovak}`))
  await expect(page.getByRole('heading', { name: 'Jiří Novák' })).toBeVisible()
})

// BUG (low): the list's own field (T10) replaced the panel on /customers and has no new-customer path, while the
// empty result says nobody was found (T8's evidence ran this on /customers). The calendar's and the card's panels have it.
test.fail(
  'reception on the customers page can start a new customer from a search with no match (CUS-6)',
  async ({ page }) => {
    await page.goto(centreUrl('jih', '/customers'))
    await signInStaff(page, RECEPTION)
    const query = `QE ${qeLastName('Nikdo')}`
    await page.locator('[data-customer-search]').fill(query)
    await expect(page.getByText(`Nikoho jsme nenašli pro „${query}“`)).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Nový zákazník' }).or(page.getByRole('option', { name: /Nový zákazník/ })),
    ).toBeVisible({ timeout: 3000 })
  },
)

// BUG (high): Enter acts on the previous query's rows until the new query has settled (150 ms debounce + the round trip;
// keepPreviousData keeps the old rows and Enter does not look at `settling`). A scanner or a fast typist opens the wrong
// customer's card, which also writes a personal-data view of that customer. Repro: type "novak", wait for the rows, type
// "svobodova" and press Enter at once: Jiří Novák opens. The same stale query also prefills NewCustomerDialog.
test.fail('Enter right after a new query never opens a row of the previous query', async ({ page }) => {
  await openCardSignedIn(page, RECEPTION, PEOPLE.jana)
  await typeQuery(page, 'novak')
  await expect(hitRow(resultPanel(page), 'Jiří Novák')).toBeVisible()
  await typeQuery(page, 'svobodova')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1000)
  expect(new URL(page.url()).pathname).not.toBe(`/customers/${PEOPLE.jiriNovak}`)
})

// BUG (medium): a QR scan (the characters and Enter in one burst, CUS-1) into an empty field does nothing: Enter comes
// before the first results and is dropped, so the desk must press Enter a second time.
test.fail('a scanned booking QR followed by Enter opens that customer', async ({ page }) => {
  const qr = psql(
    `select qr_token from booking where booker_profile_id = '${PEOPLE.jiriNovak}' and qr_token is not null limit 1`,
  )
  await openCardSignedIn(page, RECEPTION, PEOPLE.jana)
  await searchField(page).click()
  await page.keyboard.insertText(qr)
  await page.keyboard.press('Enter')
  await page.waitForURL(centreUrl('jih', `/customers/${PEOPLE.jiriNovak}`), { timeout: 3000 })
})

// BUG (medium): NewCustomerDialog invalidates no search or list query, so for the 30 s staleTime the same query still
// answers "Nikoho jsme nenašli" although the api finds the new customer: an invitation to create a duplicate.
test.fail('a customer just created is found by the search that did not find them', async ({ page, request }) => {
  const client = await centreClient(request, RECEPTION)
  const query = `QE ${qeLastName('Nalezený')}`
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await typeQuery(page, query)
  await expect(resultPanel(page).getByText(`Nikoho jsme nenašli pro „${query}“`)).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })
  await dialog.getByLabel('Telefon').fill(qePhone())
  await dialog.getByRole('button', { name: 'Vytvořit zákazníka' }).click()
  await expect(page.getByRole('heading', { name: query })).toBeVisible()
  const id = new URL(page.url()).pathname.split('/').pop() ?? ''
  try {
    expect((await search(client, query)).total).toBe(1)
    await typeQuery(page, query)
    await expect(hitRow(resultPanel(page), query)).toBeVisible({ timeout: 3000 })
  } finally {
    await sweepWalkIns(client, [id])
  }
})

// BUG (low): G-Q4 draws name and phone queries; an e-mail query lands in "Jméno" (first word of a "name") and the e-mail
// field stays empty.
test.fail('an e-mail query prefills the e-mail field of the new customer', async ({ page }) => {
  const email = `${qeLastName('nikdo')}@example.com`
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await typeQuery(page, email)
  await expect(resultPanel(page).getByText(`Nikoho jsme nenašli pro „${email}“`)).toBeVisible()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Nový zákazník' })
  await expect(dialog.getByLabel('E-mail (nepovinné)')).toHaveValue(email, { timeout: 3000 })
})

test('tablet width: the panel floats over the card within the page (G-Q7)', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await openCardSignedIn(page, RECEPTION, PEOPLE.eva)
  await typeQuery(page, 'novak')
  await expect(resultPanel(page)).toBeVisible()
  const box = await resultPanel(page).boundingBox()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(768)
  await expectNoHorizontalScroll(page)
})
