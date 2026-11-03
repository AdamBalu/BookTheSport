import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import {
  addDays,
  centreClient,
  centreToday,
  expectApiError,
  expectThemeColour,
  pickDayMonth,
  QE_PREFIX,
  SEED,
  switchTrack,
} from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// screen-admin-resources "Sporty a kurty" (docs/superpowers/plans/2026-10-30-resources-opening-hours.md, QE; design
// §10 QE, §10.1) on the real stack, signed in through Keycloak: the seeded sports and courts (RES-1, RES-3, RES-8),
// booking lengths and horizon (RES-4), add-ons (RES-5), the pick modes (BKG-14 admin half), archive instead of delete
// (XC-26), and centre_admin-only writes. Writes go to Padel (settings) and to QE-named courts and add-ons, which the
// spec archives; Padel's seed settings are put back after every test.

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'

type Activity = {
  id: string
  name: string
  horizonDays: number
  offeredMinutes: number[]
  defaultPickMode: 'calendar' | 'time_slots'
  calendarModeEnabled: boolean
  timeSlotsModeEnabled: boolean
}
type Resource = {
  id: string
  name: string
  activityIds: string[]
  season: { startMmdd: number; endMmdd: number } | null
}
type AddOn = { id: string; name: string; priceMinor: number; onlineEnabled: boolean; archivedAt: string | null }
type Page200<T> = { data: T[]; total: number }

// Padel as seeded (design §9): 30 · 60/90 · 60, 90 · 14 · time_slots, both modes on.
const PADEL_SEED = {
  slotMinutes: 30,
  minMinutes: 60,
  maxMinutes: 90,
  offeredMinutes: [60, 90],
  horizonDays: 14,
  defaultPickMode: 'time_slots',
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
}

// Every element of `locator` in order has the accessible name of the same index.
const expectNames = async (locator: Locator, names: readonly string[]) => {
  await expect(locator).toHaveCount(names.length)
  for (const [index, name] of names.entries()) await expect(locator.nth(index)).toHaveAccessibleName(name)
}

const stamp = () => Date.now().toString(36)

// Archives every live QE court and add-on an earlier, interrupted run left, and puts Padel back to its seed values.
const sweep = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  const activities = await api.json<Page200<Activity>>('GET', '/catalogue/activities?pageSize=200', 200)
  for (const activity of activities.data.filter((a) => a.name.startsWith(QE_PREFIX)))
    await api.json('POST', `/catalogue/activities/${activity.id}/archive`, 200)
  const resources = await api.json<Page200<Resource>>('GET', '/catalogue/resources?pageSize=200', 200)
  for (const resource of resources.data.filter((r) => r.name.startsWith(QE_PREFIX)))
    await api.json('POST', `/catalogue/resources/${resource.id}/archive`, 200)
  for (const activityId of [SEED.tenis, SEED.padel]) {
    const addOns = await api.json<Page200<AddOn>>(
      'GET',
      `/catalogue/activities/${activityId}/add-ons?pageSize=200`,
      200,
    )
    for (const addOn of addOns.data.filter((a) => a.name.startsWith(QE_PREFIX)))
      await api.json('POST', `/catalogue/add-ons/${addOn.id}/archive`, 200)
  }
  await api.json('PATCH', `/catalogue/activities/${SEED.padel}`, 200, PADEL_SEED)
}

const openResources = async (page: Page, user = ADMIN) => {
  await page.goto(centreUrl('jih', '/admin/resources'))
  await signInStaff(page, user)
  await page.waitForURL(centreUrl('jih', '/admin/resources'))
}

const selectSport = async (page: Page, name: string) => {
  await page
    .getByRole('radiogroup', { name: 'Sporty' })
    .getByRole('radio', { name: new RegExp(`^${name} `) })
    .check({
      force: true,
    })
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
}

test.describe('Sporty a kurty as the centre admin', () => {
  test.beforeAll(async ({ request }) => {
    await sweep(request)
  })
  test.afterEach(async ({ request }) => {
    await sweep(request)
  })

  test('lists the seeded sports and Tenis with its 5 courts and captions (RES-1, RES-3, RES-8)', async ({ page }) => {
    await openResources(page)
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: 'Sporty a kurty' })).toBeVisible()
    await expect(main.getByText('7 sportů · 19 kurtů', { exact: true })).toBeVisible()

    const sports = main.getByRole('radiogroup', { name: 'Sporty' }).getByRole('radio')
    await expectNames(sports, [
      'Squash 6 kurtů · slot 30 min',
      'Badminton 4 kurty · slot 30 min',
      'Padel 2 kurty · slot 30 min',
      'Tenis 5 kurtů · slot 60 min',
      'Beach volejbal 2 kurty · sezóna 1. 5.–30. 9.',
      'Nohejbal 1 kurt · slot 60 min',
      'Sauna Bez rezervací',
    ])

    await selectSport(page, 'Tenis')
    const courts = main.getByRole('region', { name: 'Kurty pro Tenis' })
    await expectNames(courts.getByRole('button', { name: /^Kurt/ }), [
      'Kurt 1 Venkovní · antuka · osvětlení · celoročně',
      'Kurt 2 Venkovní · antuka · osvětlení · celoročně',
      'Kurt 3 Krytý · koberec · celoročně',
      'Kurt 4 Krytý · beton · celoročně',
      'Kurt 5 Víceúčelový · beton · celoročně Tenis Nohejbal',
    ])
    await expect(
      courts.getByText(
        'Víceúčelový kurt patří k více sportům. Rezervace jednoho sportu ho blokuje pro všechny ostatní.',
      ),
    ).toBeVisible()
    // The multi-purpose court's sport badges are the accent badge (mockup b-paid).
    const badge = courts.getByRole('button', { name: /^Kurt 5/ }).getByText('Nohejbal', { exact: true })
    await expectThemeColour(badge, 'backgroundColor', 'palette-accentTint')

    // RES-3: a seasonal sport shows its season, its courts the "Sezónní" badge (neutral).
    await selectSport(page, 'Beach volejbal')
    const beach = main.getByRole('region', { name: 'Kurty pro Beach volejbal' })
    await expectNames(beach.getByRole('button', { name: /^Kurt/ }), [
      'Kurt 1 Venkovní · písek · sezóna 1. 5.–30. 9. Sezónní',
      'Kurt 2 Venkovní · písek · sezóna 1. 5.–30. 9. Sezónní',
    ])
    await expectThemeColour(beach.getByText('Sezónní').first(), 'color', 'palette-text-secondary')

    // Fidelity: the selected sport and the on switches in the accent; 44 px targets; no sideways scroll.
    const calendarMode = main.getByRole('switch', { name: /^Povolit režim Kalendář/ })
    await expect(calendarMode).toBeChecked()
    await expectThemeColour(switchTrack(calendarMode), 'backgroundColor', 'palette-primary-main')
    for (const control of [
      main.getByRole('button', { name: 'Nový sport' }),
      main.getByRole('button', { name: 'Přidat kurt' }),
      main.getByRole('button', { name: 'Přidat doplněk' }),
      main.getByRole('button', { name: /^Další akce/ }),
      beach.getByRole('button', { name: /^Kurt 1/ }),
      main.getByRole('button', { name: /^Rezervovat dopředu/ }),
    ])
      await expectMinTarget(control)
    await expectNoHorizontalScroll(page)
  })

  test('changes a sport horizon and offered lengths, which survive a reload (RES-4)', async ({ page, request }) => {
    await openResources(page)
    await selectSport(page, 'Padel')
    const save = page.getByRole('button', { name: 'Uložit změny' })
    await expect(save).toBeDisabled()

    await page.getByRole('button', { name: /^Rezervovat dopředu/ }).click()
    await page.getByRole('listbox', { name: 'Rezervovat dopředu' }).getByRole('option', { name: '21 dní' }).click()
    const offered = page.getByRole('group', { name: 'Nabízené délky' })
    await expectNames(offered.getByRole('button'), ['60 min', '90 min'])
    await offered.getByRole('button', { name: '90 min' }).click()
    await expect(offered.getByRole('button', { name: '90 min' })).toHaveAttribute('aria-pressed', 'false')
    await expect(save).toBeEnabled()
    await save.click()
    await expect(page.getByText('Nastavení sportu Padel je uložené.')).toBeVisible()
    await expect(save).toBeDisabled()

    await page.reload()
    await selectSport(page, 'Padel')
    await expect(page.getByRole('button', { name: 'Rezervovat dopředu: 21 dní' })).toBeVisible()
    await expect(offered.getByRole('button', { name: '60 min' })).toHaveAttribute('aria-pressed', 'true')
    await expect(offered.getByRole('button', { name: '90 min' })).toHaveAttribute('aria-pressed', 'false')

    const api = await centreClient(request, ADMIN)
    const padel = await api.json<Activity>('GET', `/catalogue/activities/${SEED.padel}`, 200)
    expect(padel).toMatchObject({ horizonDays: 21, offeredMinutes: [60] })
  })

  test('switches the pick modes; the default mode cannot be switched off (BKG-14)', async ({ page, request }) => {
    await openResources(page)
    await selectSport(page, 'Padel')
    const card = page.getByRole('region', { name: 'Jak zákazník vybírá termín' })
    await expect(card.getByRole('radio', { name: 'Časy' })).toBeChecked()

    const calendar = card.getByRole('switch', { name: /^Povolit režim Kalendář/ })
    await calendar.click()
    await expect(calendar).not.toBeChecked()
    await page.getByRole('button', { name: 'Uložit změny' }).click()
    await expect(page.getByText('Nastavení sportu Padel je uložené.')).toBeVisible()

    await page.reload()
    await selectSport(page, 'Padel')
    await expect(card.getByRole('switch', { name: /^Povolit režim Kalendář/ })).not.toBeChecked()
    await expectThemeColour(
      switchTrack(card.getByRole('switch', { name: /^Povolit režim Časy/ })),
      'backgroundColor',
      'palette-primary-main',
    )

    const api = await centreClient(request, ADMIN)
    expect(await api.json<Activity>('GET', `/catalogue/activities/${SEED.padel}`, 200)).toMatchObject({
      defaultPickMode: 'time_slots',
      calendarModeEnabled: false,
      timeSlotsModeEnabled: true,
    })
    // The default mode must stay on (CHECK + 400 PICK_MODE_DISABLED).
    await expectApiError(
      await api.send('PATCH', `/catalogue/activities/${SEED.padel}`, { timeSlotsModeEnabled: false }),
      400,
      'PICK_MODE_DISABLED',
    )
  })

  test('adds a court serving two sports with a season, then archives it (RES-1, RES-3, XC-26)', async ({
    page,
    request,
  }) => {
    const name = `${QE_PREFIX}Kurt ${stamp()}`
    await openResources(page)
    await selectSport(page, 'Tenis')
    await page.getByRole('button', { name: 'Přidat kurt' }).click()
    const dialog = page.getByRole('dialog', { name: 'Přidat kurt' })
    await dialog.getByRole('textbox', { name: 'Název' }).fill(name)
    await dialog.getByRole('button', { name: /^Sporty:/ }).click()
    await page.getByRole('listbox', { name: 'Sporty' }).getByRole('option', { name: 'Nohejbal' }).click()
    await page.keyboard.press('Escape')
    await expect(dialog.getByRole('button', { name: 'Sporty: Tenis, Nohejbal' })).toBeVisible()
    await dialog.getByRole('switch', { name: /^Jen v sezóně/ }).click()
    await pickDayMonth(page, dialog, 'Sezóna od', 'duben', '1. dubna')
    await pickDayMonth(page, dialog, 'Sezóna do', 'říjen', '31. října')
    await dialog.getByRole('button', { name: 'Uložit' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(`Kurt ${name} je přidaný.`)).toBeVisible()

    const row = page
      .getByRole('region', { name: 'Kurty pro Tenis' })
      .getByRole('button', { name: `${name} Víceúčelový · sezóna 1. 4.–31. 10. Sezónní Tenis Nohejbal` })
    await expect(row).toBeVisible()
    await expect(page.getByText('7 sportů · 20 kurtů', { exact: true })).toBeVisible()
    await selectSport(page, 'Nohejbal')
    await expect(page.getByRole('region', { name: 'Kurty pro Nohejbal' }).getByRole('button', { name })).toBeVisible()

    const api = await centreClient(request, ADMIN)
    const created = (await api.json<Page200<Resource>>('GET', '/catalogue/resources?pageSize=200', 200)).data.find(
      (r) => r.name === name,
    )
    expect(created?.season).toEqual({ startMmdd: 401, endMmdd: 1031 })
    expect([...(created?.activityIds ?? [])].sort()).toEqual([SEED.tenis, SEED.nohejbal].sort())

    await selectSport(page, 'Tenis')
    await row.click()
    const edit = page.getByRole('dialog', { name: `Upravit kurt · ${name}` })
    await edit.getByRole('button', { name: 'Archivovat' }).click()
    await expect(page.getByText(`Kurt ${name} je archivovaný.`)).toBeVisible()
    await expect(row).toBeHidden()
    await expect(page.getByText('7 sportů · 19 kurtů', { exact: true })).toBeVisible()
    // Archived, never deleted: still readable by id.
    const archived = await api.json<Resource & { archivedAt: string | null }>(
      'GET',
      `/catalogue/resources/${created?.id ?? ''}`,
      200,
    )
    expect(archived.archivedAt).not.toBeNull()
  })

  test('adds a desk-only add-on, offers it online by tap, then archives it (RES-5)', async ({ page, request }) => {
    const name = `${QE_PREFIX}Ručník ${stamp()}`
    await openResources(page)
    await selectSport(page, 'Tenis')
    const addOns = page.getByRole('region', { name: 'Doplňky' })
    await addOns.getByRole('button', { name: 'Přidat doplněk' }).click()
    const dialog = page.getByRole('dialog', { name: 'Přidat doplněk · Tenis' })
    await dialog.getByRole('textbox', { name: 'Název' }).fill(name)
    await dialog.getByRole('textbox', { name: 'Cena' }).fill('30')
    const online = dialog.getByRole('switch', { name: /^Nabízet online/ })
    await expect(online).toBeChecked()
    await online.click()
    await dialog.getByRole('button', { name: 'Uložit' }).click()
    await expect(dialog).toBeHidden()

    await expect(addOns.getByRole('button', { name: `${name} Jen na recepci 30 Kč` })).toBeVisible()
    const toggle = addOns.getByRole('switch', { name: `Nabízet online · ${name}` })
    await expect(toggle).not.toBeChecked()
    const api = await centreClient(request, ADMIN)
    const listed = async () =>
      (
        await api.json<Page200<AddOn>>('GET', `/catalogue/activities/${SEED.tenis}/add-ons?pageSize=200`, 200)
      ).data.find((a) => a.name === name)
    expect(await listed()).toMatchObject({ priceMinor: 3000, onlineEnabled: false, archivedAt: null })

    // The row switch applies on tap (no Save).
    await toggle.click()
    await expect(addOns.getByRole('button', { name: `${name} Online i na recepci 30 Kč` })).toBeVisible()
    await expect.poll(async () => (await listed())?.onlineEnabled).toBe(true)

    await addOns.getByRole('button', { name: new RegExp(`^${name} `) }).click()
    const edit = page.getByRole('dialog', { name: 'Upravit doplněk · Tenis' })
    await expect(edit.getByRole('textbox', { name: 'Název' })).toHaveValue(name)
    await edit.getByRole('button', { name: 'Archivovat' }).click()
    await expect(edit).toBeHidden()
    await expect(page.getByText(`Doplněk ${name} je archivovaný.`)).toBeVisible()
    await expect(addOns.getByRole('button', { name: new RegExp(`^${name} `) })).toBeHidden()
    expect(await listed()).toBeUndefined()
    const archived = (
      await api.json<Page200<AddOn>>(
        'GET',
        `/catalogue/activities/${SEED.tenis}/add-ons?pageSize=200&includeArchived=true`,
        200,
      )
    ).data.find((a) => a.name === name)
    expect(archived?.archivedAt).toEqual(expect.any(String))
  })

  test('creates a sport with the create defaults and archives it (G2-new, G2-nocourts, G5, XC-26)', async ({
    page,
    request,
  }) => {
    const name = `${QE_PREFIX}Sport ${stamp()}`
    await openResources(page)
    await page.getByRole('button', { name: 'Nový sport' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nový sport' })
    await dialog.getByRole('button', { name: 'Sport: Vyberte sport' }).click()
    await page.getByRole('option', { name: 'Jiný sport' }).click()
    await dialog.getByRole('textbox', { name: 'Název' }).fill(name)
    await expect(dialog.getByRole('button', { name: 'Délka slotu: 30 min' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Vytvořit sport' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(`Sport ${name} je vytvořený.`)).toBeVisible()

    // Selected, with the create defaults (design §2.1) and the empty courts and add-ons cards.
    await expect(page.getByRole('radio', { name: new RegExp(`^${name} `) })).toBeChecked()
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
    await expect(page.getByText('8 sportů · 19 kurtů', { exact: true })).toBeVisible()
    await expect(page.getByText('Tento sport zatím nemá žádný kurt.')).toBeVisible()
    await expect(page.getByText('Zatím žádné doplňky.')).toBeVisible()
    for (const label of ['Délka slotu: 30 min', 'Nejkratší rezervace: 30 min', 'Nejdelší rezervace: 120 min'])
      await expect(page.getByRole('button', { name: label })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Rezervovat dopředu: 14 dní' })).toBeVisible()
    const offered = page.getByRole('group', { name: 'Nabízené délky' })
    await expect(offered.getByRole('button', { pressed: true })).toHaveAccessibleName('60 min')
    await expect(
      page.getByRole('radiogroup', { name: 'Výchozí zobrazení' }).getByRole('radio', { name: 'Kalendář' }),
    ).toBeChecked()

    // ⋯ → Archivovat: hidden behind "Archivované (N)" with the badge, never deleted.
    await page.getByRole('button', { name: `Další akce · ${name}` }).click()
    await page.getByRole('menuitem', { name: 'Archivovat' }).click()
    await expect(page.getByText(`Sport ${name} je archivovaný.`)).toBeVisible()
    await expect(page.getByText('7 sportů · 19 kurtů', { exact: true })).toBeVisible()
    const api = await centreClient(request, ADMIN)
    const archived = (
      await api.json<Page200<Activity & { archivedAt: string | null }>>(
        'GET',
        '/catalogue/activities?pageSize=200&includeArchived=true',
        200,
      )
    ).data.find((a) => a.name === name)
    expect(archived?.archivedAt).toEqual(expect.any(String))
  })
})

test.describe('Sporty a kurty for reception', () => {
  test('shows no Nastavení links, and the admin screens answer with the forbidden view', async ({ page }) => {
    await page.goto(centreUrl('jih', '/'))
    await openResources(page, RECEPTION)
    await expect(page.getByRole('heading', { name: 'K této stránce nemáte přístup.' })).toBeVisible()
    const nav = page.getByRole('complementary')
    await expect(nav.getByText('Recepce', { exact: true })).toBeVisible()
    for (const link of ['Sporty a kurty', 'Otevírací doba', 'Vzhled', 'Personál'])
      await expect(nav.getByRole('link', { name: link })).toHaveCount(0)
    await expect(nav.getByText('Nastavení', { exact: true })).toHaveCount(0)

    await page.goto(centreUrl('jih', '/admin/opening-hours'))
    await expect(page.getByRole('heading', { name: 'K této stránce nemáte přístup.' })).toBeVisible()
  })
})

test.describe('catalogue api on the real stack (design §10.1)', () => {
  test('reception reads but cannot write; no token is 401; a customer gets the unknown route', async ({ request }) => {
    const reception = await centreClient(request, RECEPTION)
    const list = await reception.json<Page200<Activity>>('GET', '/catalogue/activities?pageSize=200', 200)
    expect(list.data.map((a) => a.name)).toEqual([
      'Squash',
      'Badminton',
      'Padel',
      'Tenis',
      'Beach volejbal',
      'Nohejbal',
      'Sauna',
    ])
    expect(list.data.find((a) => a.name === 'Tenis')).toMatchObject({ surfaces: ['clay', 'carpet', 'concrete'] })
    expect(list.data.find((a) => a.name === 'Squash')).toMatchObject({ surfaces: ['wood'] })

    for (const [method, path, body] of [
      ['POST', '/catalogue/activities', { name: `${QE_PREFIX}zakázaný`, slotMinutes: 30 }],
      ['PATCH', `/catalogue/activities/${SEED.padel}`, { horizonDays: 21 }],
      ['POST', `/catalogue/activities/${SEED.padel}/archive`, undefined],
      ['PATCH', `/catalogue/resources/${SEED.hriste}`, { floodlights: true }],
      [
        'POST',
        `/catalogue/activities/${SEED.tenis}/add-ons`,
        { name: 'x', priceMinor: 1, unit: 'per_booking', onlineEnabled: true },
      ],
    ] as const)
      await expectApiError(await reception.send(method, path, body), 403, 'FORBIDDEN')

    const guest = await centreClient(request, null)
    await expectApiError(await guest.send('GET', '/catalogue/activities'), 401, 'UNAUTHORIZED')
  })

  test("sever's records on the jih host answer 404 (XC-3)", async ({ request }) => {
    const api = await centreClient(request, ADMIN)
    for (const [method, path, body] of [
      ['GET', `/catalogue/activities/${SEED.severTennis}`, undefined],
      ['PATCH', `/catalogue/activities/${SEED.severTennis}`, { horizonDays: 20 }],
      ['GET', `/catalogue/resources/${SEED.severCourt1}`, undefined],
      ['POST', `/catalogue/resources/${SEED.severCourt1}/archive`, undefined],
      ['GET', `/catalogue/activities/${SEED.severTennis}/add-ons`, undefined],
      ['GET', `/catalogue/resources?activityId=${SEED.severTennis}`, undefined],
      [
        'POST',
        '/catalogue/resources',
        {
          name: `${QE_PREFIX}cizí`,
          activityIds: [SEED.severTennis],
          surface: null,
          indoor: true,
          floodlights: false,
          season: null,
        },
      ],
    ] as const)
      await expectApiError(await api.send(method, path, body), 404, 'NOT_FOUND')
  })

  test('rejects invalid booking lengths and unknown fields (RES-4, §10.1 whitelist)', async ({ request }) => {
    const api = await centreClient(request, ADMIN)
    await expectApiError(
      await api.send('PATCH', `/catalogue/activities/${SEED.squash}`, { offeredMinutes: [45] }),
      400,
      'INVALID_BOOKING_LENGTHS',
    )
    await expectApiError(
      await api.send('PATCH', `/catalogue/activities/${SEED.squash}`, { minMinutes: 120, maxMinutes: 60 }),
      400,
      'INVALID_BOOKING_LENGTHS',
    )
    for (const extra of [{ centreId: SEED.squash }, { archivedAt: null }, { sortOrder: 0 }, { vatRateBp: 2100 }])
      await expectApiError(
        await api.send('PATCH', `/catalogue/activities/${SEED.squash}`, extra),
        400,
        'VALIDATION_FAILED',
      )
    const squash = await api.json<Activity>('GET', `/catalogue/activities/${SEED.squash}`, 200)
    expect(squash.offeredMinutes).toEqual([30, 60, 90, 120])
  })

  test('Beach volejbal is out of season in October and bookable in June (RES-3)', async ({ request }) => {
    const reception = await centreClient(request, RECEPTION)
    type Availability = {
      days: { date: string; resources: { inSeason: boolean; open: unknown[]; bookable: { startsAt: string }[] }[] }[]
    }
    const day = async (date: string) =>
      (
        await reception.json<Availability>(
          'GET',
          `/catalogue/availability?from=${date}&to=${date}&activityId=${SEED.beach}`,
          200,
        )
      ).days[0]?.resources ?? []
    const october = await day('2026-10-31')
    expect(october).toHaveLength(2)
    for (const court of october) expect(court).toMatchObject({ inSeason: false, open: [], bookable: [] })
    const june = await day('2027-06-10')
    expect(june).toHaveLength(2)
    // Thursday: the weekday hours 7:00–22:00 CEST (design deviation T4).
    for (const court of june)
      expect(court).toMatchObject({
        inSeason: true,
        bookable: [{ startsAt: '2027-06-10T05:00:00.000Z', endsAt: '2027-06-10T20:00:00.000Z' }],
      })
  })

  test('customers are limited to the 14-day horizon, staff are not (RES-4)', async ({ request }) => {
    const reception = await centreClient(request, RECEPTION)
    const today = centreToday()
    const to = addDays(today, 20)
    type Availability = { days: { date: string; resources: { resourceId: string; bookable: unknown[] }[] }[] }
    const bookableDays = async (audience: 'customer' | 'staff') => {
      const answer = await reception.json<Availability>(
        'GET',
        `/catalogue/availability?from=${today}&to=${to}&activityId=${SEED.squash}&resourceId=${SEED.squashKurt1}&audience=${audience}`,
        200,
      )
      return answer.days.filter((d) => d.resources.some((r) => r.bookable.length > 0)).map((d) => d.date)
    }
    const customer = await bookableDays('customer')
    expect(customer.at(-1)).toBe(addDays(today, 14))
    expect(customer.every((date) => date <= addDays(today, 14))).toBe(true)
    const staff = await bookableDays('staff')
    expect(staff.at(-1)).toBe(to)
    // A customer must name the activity.
    await expectApiError(
      await reception.send('GET', `/catalogue/availability?from=${today}&to=${today}&audience=customer`),
      400,
      'VALIDATION_FAILED',
    )
  })
})
