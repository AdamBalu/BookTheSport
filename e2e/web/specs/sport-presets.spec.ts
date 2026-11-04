import { readFileSync } from 'node:fs'

import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import { bookUrl, day, signInCustomerAt } from '../support/booking.ts'
import { type CentreClient, centreClient, expectThemeColour, QE_PREFIX, SEED } from '../support/catalogue.ts'
import { expectMinTarget, expectNoHorizontalScroll, pageSettled } from '../support/page.ts'
import {
  defaultGroupId,
  deskQuote,
  expectQuote,
  expectUnpriced,
  H,
  LISTS_PATH,
  ordinaryDayFrom,
  PRICING,
  quoteRequest,
} from '../support/pricing.ts'
import { calendarUrl, dayGrid } from '../support/reception.ts'
import { centreUrl, hostApi, signInStaff } from '../support/stack.ts'

// Sport and surface presets (docs/superpowers/specs/2026-11-02-sport-presets-design.md, RES-9, RES-10; frames G-SP1 to
// G-SP9 in screen-admin-resources and screen-public-home) on the real stack, signed in through Keycloak. Every row this
// spec makes at jih is named with the QE prefix and archived after the test; sever's Tennis is put back.

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'
const SEVER_ADMIN = 'test-sever-admin'

type Activity = {
  id: string
  name: string
  sportPreset: string | null
  racket: boolean
  archivedAt: string | null
  bookable: boolean
}
type Resource = {
  id: string
  name: string
  activityIds: string[]
  surface: string | null
  surfaceName: string | null
  indoor: boolean
}
type Page200<T> = { data: T[] }

const CATALOGUE = '/catalogue/activities'
const RESOURCES = '/catalogue/resources'
const stamp = () => Date.now().toString(36)

// ---- The icon a row really draws, against the sprite of the frames, the drawings' one source (design §14) ----

const SPRITE = readFileSync(new URL('../../../docs/html/files/mockups.html', import.meta.url), 'utf8')

const spriteShape = (id: string) => {
  const shape = new RegExp(`<symbol id="i-${id}"[^>]*>(.*?)</symbol>`).exec(SPRITE)?.[1]
  expect(shape, `#i-${id} is in the sprite`).toBeTruthy()
  return shape ?? ''
}

const sportIconId = (preset: string | null) => (preset ? `sport-${preset.replace('_', '-')}` : 'sport-generic')

const expectDrawing = async (svg: Locator, id: string) => {
  const [actual, expected] = await svg.evaluate((element, shape) => {
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    probe.innerHTML = shape
    return [element.innerHTML, probe.innerHTML] as const
  }, spriteShape(id))
  expect(actual, `draws #i-${id}`).toBe(expected)
}

const expectSportIcon = (svg: Locator, preset: string | null) => expectDrawing(svg, sportIconId(preset))

// ---- What the spec leaves behind ----

const sweepJih = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  const resources = await api.json<Page200<Resource>>('GET', `${RESOURCES}?pageSize=200`, 200)
  for (const resource of resources.data.filter((r) => r.name.startsWith(QE_PREFIX)))
    await api.json('POST', `${RESOURCES}/${resource.id}/archive`, 200)
  const activities = await api.json<Page200<Activity>>('GET', `${CATALOGUE}?pageSize=200`, 200)
  for (const activity of activities.data.filter((a) => a.name.startsWith(QE_PREFIX) || a.name === 'Stolní tenis')) {
    const lists = await api.json<{ data: { id: string; status: string }[] }>(
      'GET',
      `${LISTS_PATH}?activityId=${activity.id}&pageSize=200`,
      200,
    )
    for (const list of lists.data.filter(({ status }) => status === 'published'))
      await api.json('POST', `${LISTS_PATH}/${list.id}/archive`, 200)
    await api.json('POST', `${CATALOGUE}/${activity.id}/archive`, 200)
  }
}

// ---- Screens ----

const openResources = async (page: Page) => {
  await page.goto(centreUrl('jih', '/admin/resources'))
  await signInStaff(page, ADMIN)
  await page.waitForURL(centreUrl('jih', '/admin/resources'))
}

const sportRow = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: 'Sporty' }).locator('label').filter({ hasText: name })

const selectSport = async (page: Page, name: string) => {
  await sportRow(page, name).getByRole('radio').check({ force: true })
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
}

const pickOption = async (page: Page, trigger: Locator, listbox: string, option: string) => {
  await trigger.click()
  await page.getByRole('listbox', { name: listbox }).getByRole('option', { name: option, exact: true }).click()
}

const pickSport = (page: Page, dialog: Locator, option: string) =>
  pickOption(page, dialog.getByRole('button', { name: /^Sport/ }), 'Sport', option)

const openEdit = async (page: Page) => {
  await page.getByRole('button', { name: /^Další akce/ }).click()
  await page.getByRole('menuitem', { name: 'Upravit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Upravit sport' })
  await expect(dialog).toBeVisible()
  return dialog
}

// A loader on its way to a sign-in page: the page waits for the identity provider's configuration, held back here.
const loaderAt = async (browser: Page, slug: string, path = '/profile') => {
  const page = await browser.context().newPage()
  await page.route('**/.well-known/openid-configuration', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await route.continue().catch(() => undefined)
  })
  await page.goto(centreUrl(slug, path))
  const loader = page.locator('[data-loader]').first()
  await expect(loader).toBeAttached()
  const variant = await loader.getAttribute('data-loader')
  await page.close()
  return variant
}

const offersOf = async (request: APIRequestContext, slug: string) => {
  const { url, headers } = hostApi(`${slug}.localhost`, '/centre-context')
  const response = await request.get(url, { headers })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { offers: { racketSport: boolean } }).offers
}

test.describe('A centre admin picks a sport (RES-9)', () => {
  test.beforeAll(async ({ request }) => {
    await sweepJih(request)
  })
  test.afterEach(async ({ request }) => {
    await sweepJih(request)
  })

  test('adds one from a preset without typing a name, renames it, and it keeps its icon and racket mark', async ({
    page,
    request,
  }) => {
    await openResources(page)
    await page.getByRole('button', { name: 'Nový sport' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nový sport' })

    // Nothing picked: the field says so and nothing is sent.
    const posts: string[] = []
    page.on('request', (sent) => {
      if (sent.method() === 'POST' && sent.url().endsWith(`/api${CATALOGUE}`)) posts.push(sent.postData() ?? '')
    })
    await dialog.getByRole('button', { name: 'Vytvořit sport' }).click()
    await expect(dialog.getByText('Vyberte sport.')).toBeVisible()
    expect(posts).toEqual([])

    // The open list: every preset with its own icon, sorted for the viewer, Jiný sport last.
    await dialog.getByRole('button', { name: /^Sport/ }).click()
    const list = page.getByRole('listbox', { name: 'Sport' })
    const options = list.getByRole('option')
    await expect(options).toHaveCount(25)
    await expect(options.first()).toHaveText('Badminton')
    await expect(options.last()).toHaveText('Jiný sport')
    await expectSportIcon(options.first().locator('svg').first(), 'badminton')
    await expectSportIcon(options.last().locator('svg').first(), null)
    await expectMinTarget(options.first())
    await list.getByRole('option', { name: 'Padel', exact: true }).click()

    // A pick fills an untouched name, a later pick replaces it, and a typed name stays.
    const name = dialog.getByRole('textbox', { name: 'Název' })
    await expect(name).toHaveValue('Padel')
    await pickSport(page, dialog, 'Stolní tenis')
    await expect(name).toHaveValue('Stolní tenis')
    await dialog.getByRole('button', { name: 'Vytvořit sport' }).click()
    await expect(dialog).toBeHidden()
    expect(JSON.parse(posts[0] ?? '{}')).toMatchObject({ name: 'Stolní tenis', sportPreset: 'table_tennis' })
    expect(JSON.parse(posts[0] ?? '{}')).not.toHaveProperty('racket')

    await expect(page.getByRole('heading', { level: 2, name: 'Stolní tenis', exact: true })).toBeVisible()
    await expectSportIcon(sportRow(page, 'Stolní tenis').locator('svg').first(), 'table_tennis')

    // Upravit: the same sport under another name.
    const renamed = `${QE_PREFIX}Pingpong hala ${stamp()}`
    const edit = await openEdit(page)
    await expect(edit.getByRole('button', { name: /^Sport/ })).toContainText('Stolní tenis')
    await edit.getByRole('textbox', { name: 'Název' }).fill(renamed)
    const patch = page.waitForRequest((sent) => sent.method() === 'PATCH')
    await edit.getByRole('button', { name: 'Uložit' }).click()
    expect((await patch).postDataJSON()).toEqual({ name: renamed })
    await expect(edit).toBeHidden()
    await expectSportIcon(sportRow(page, renamed).locator('svg').first(), 'table_tennis')

    const api = await centreClient(request, ADMIN)
    const activities = await api.json<Page200<Activity>>('GET', `${CATALOGUE}?pageSize=200`, 200)
    expect(activities.data.find((a) => a.name === renamed)).toMatchObject({
      sportPreset: 'table_tennis',
      racket: true,
    })
  })

  test('adds a custom sport with the racket switch and the generic icon; a preset then clears the switch; archived it is muted', async ({
    page,
    request,
  }) => {
    await openResources(page)
    await page.getByRole('button', { name: 'Nový sport' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nový sport' })
    const name = dialog.getByRole('textbox', { name: 'Název' })

    // An untouched default goes with Jiný sport and the caret lands in the name; a typed name would stay.
    await pickSport(page, dialog, 'Squash')
    await expect(name).toHaveValue('Squash')
    await expect(dialog.getByRole('switch', { name: /^Raketový sport/ })).toBeHidden()
    await pickSport(page, dialog, 'Jiný sport')
    await expect(name).toHaveValue('')
    await expect(name).toBeFocused()

    const custom = `${QE_PREFIX}Speedminton ${stamp()}`
    await name.fill(custom)
    await pickSport(page, dialog, 'Padel')
    await expect(name).toHaveValue(custom)
    await pickSport(page, dialog, 'Jiný sport')
    await expect(name).toHaveValue(custom)

    const racket = dialog.getByRole('switch', { name: /^Raketový sport/ })
    await expect(racket).not.toBeChecked()
    await expect(dialog.getByText('Centrum s raketovým sportem ukazuje při načítání rakety a míček.')).toBeVisible()
    await racket.click()
    await expect(racket).toBeChecked()
    const post = page.waitForRequest((sent) => sent.method() === 'POST' && sent.url().endsWith(`/api${CATALOGUE}`))
    await dialog.getByRole('button', { name: 'Vytvořit sport' }).click()
    expect((await post).postDataJSON()).toMatchObject({ name: custom, sportPreset: null, racket: true })
    await expect(dialog).toBeHidden()
    await expectSportIcon(sportRow(page, custom).locator('svg').first(), null)

    // It opens on Jiný sport with its racket value; a preset takes over the mark, the name stays.
    const edit = await openEdit(page)
    await expect(edit.getByRole('button', { name: /^Sport/ })).toContainText('Jiný sport')
    await expect(edit.getByRole('switch', { name: /^Raketový sport/ })).toBeChecked()
    await pickSport(page, edit, 'Bowling')
    await expect(edit.getByRole('switch', { name: /^Raketový sport/ })).toBeHidden()
    await expect(edit.getByRole('textbox', { name: 'Název' })).toHaveValue(custom)
    await edit.getByRole('button', { name: 'Uložit' }).click()
    await expect(edit).toBeHidden()
    await expectSportIcon(sportRow(page, custom).locator('svg').first(), 'bowling')

    const api = await centreClient(request, ADMIN)
    const activities = await api.json<Page200<Activity>>('GET', `${CATALOGUE}?pageSize=200`, 200)
    expect(activities.data.find((a) => a.name === custom)).toMatchObject({ sportPreset: 'bowling', racket: false })

    // Archived: its own icon, in the row's muted colour (design §9.6).
    await page.getByRole('button', { name: /^Další akce/ }).click()
    await page.getByRole('menuitem', { name: /^Archivovat/ }).click()
    const row = sportRow(page, custom)
    await expect(row.getByText('Archivováno')).toBeVisible()
    await expectSportIcon(row.locator('svg').first(), 'bowling')
    await expectThemeColour(row.locator('svg').first(), 'color', 'palette-text-secondary')
    await expectThemeColour(sportRow(page, 'Squash').locator('svg').first(), 'color', 'palette-text-primary')
  })
})

test('at a centre in English the list reads in English, and a pick fills the name in the centre language', async ({
  page,
}) => {
  await page.goto(centreUrl('sever', '/admin/resources'))
  await signInStaff(page, SEVER_ADMIN)
  await page.waitForURL(centreUrl('sever', '/admin/resources'))
  await page.getByRole('button', { name: 'New sport' }).click()
  const dialog = page.getByRole('dialog', { name: 'New sport' })
  await dialog.getByRole('button', { name: /^Sport/ }).click()
  const options = page.getByRole('listbox', { name: 'Sport' }).getByRole('option')
  await expect(options).toHaveCount(25)
  await expect(options.last()).toHaveText('Another sport')
  await options.filter({ hasText: 'Table tennis' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Table tennis')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
})

test.describe('A named surface (RES-10)', () => {
  test.beforeAll(async ({ request }) => {
    await sweepJih(request)
  })
  test.afterEach(async ({ request }) => {
    await sweepJih(request)
  })

  // A sport of the spec's own with a clay court, so the surface filter shows, and a list on `other` only.
  const arrange = async (request: APIRequestContext, api: CentreClient, suffix: string) => {
    const activity = await api.json<Activity>('POST', CATALOGUE, 201, {
      name: `${QE_PREFIX}Víceúčel ${suffix}`,
      slotMinutes: 60,
      sportPreset: 'volleyball',
    })
    const court = (name: string, surface: string, surfaceName: string | null) =>
      api.json<Resource>('POST', RESOURCES, 201, {
        name: `${QE_PREFIX}${name}`,
        activityIds: [activity.id],
        surface,
        surfaceName,
        indoor: true,
        floodlights: false,
        season: null,
      })
    const clay = await court(`Antuka ${suffix}`, 'clay', null)
    const rubber = await court(`Guma ${suffix}`, 'other', 'Gumoasfalt')
    const list = await api.json<{ id: string }>('POST', LISTS_PATH, 201, {
      activityId: activity.id,
      supersedesId: null,
      name: `${QE_PREFIX}Jiný ${suffix}`,
      validFrom: day(0),
      validTo: null,
      unit: 'per_hour',
      vatRateBp: 2100,
      surfaceFilter: 'other',
      indoorFilter: null,
      rows: [
        {
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          publicHoliday: false,
          startMinute: H(7),
          endMinute: H(22),
          cells: [{ groupId: await defaultGroupId(request), amountMinor: 33300 }],
        },
      ],
      surcharges: [],
    })
    await api.json('POST', `${LISTS_PATH}/${list.id}/publish`, 200)
    return { activity, clay, rubber }
  }

  test('an admin names it, the customer and reception read the name, filters and a list on Jiný keep reading the enum', async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(180_000)
    const suffix = stamp()
    const admin = await centreClient(request, ADMIN)
    const { activity, clay, rubber } = await arrange(request, admin, suffix)
    const tartan = `${QE_PREFIX}Tartan ${suffix}`

    await openResources(page)
    await selectSport(page, activity.name)
    await page.getByRole('button', { name: 'Přidat kurt' }).click()
    const dialog = page.getByRole('dialog', { name: 'Přidat kurt' })
    await dialog.getByRole('textbox', { name: 'Název', exact: true }).fill(tartan)

    // Povrch: nine rows, every surface with its own icon, Neuvedeno none, all of them showing.
    await dialog.getByRole('button', { name: /^Povrch/ }).click()
    const surfaces = page.getByRole('listbox', { name: 'Povrch' }).getByRole('option')
    await expect(surfaces).toHaveCount(9)
    await expect(surfaces.first().locator('.lead svg')).toHaveCount(0)
    for (const [text, drawing] of [
      ['Beton', 'surface-concrete'],
      ['Dřevo', 'surface-wood'],
      ['Umělá tráva', 'surface-grass'],
      ['Písek', 'surface-sand'],
      ['Jiný', 'surface-other'],
    ] as const) {
      const option = page.getByRole('listbox', { name: 'Povrch' }).getByRole('option', { name: text, exact: true })
      await expect(option).toBeInViewport()
      await expectDrawing(option.locator('svg').first(), drawing)
    }
    await page.getByRole('option', { name: 'Jiný', exact: true }).click()

    // The name is refused with markup, at the field; the shipped hint says who sees it.
    const named = dialog.getByRole('textbox', { name: 'Název povrchu' })
    await expect(dialog.getByText('Nepovinné. Zákazník ho uvidí u kurtu.')).toBeVisible()
    await named.fill('<b>x')
    await dialog.getByRole('button', { name: 'Uložit' }).click()
    await expect(dialog.getByText('Název povrchu nesmí obsahovat znaky < a >.')).toBeVisible()
    await named.fill('Tartan')
    await dialog.getByRole('button', { name: 'Uložit' }).click()
    await expect(dialog).toBeHidden()

    const courts = page.getByRole('region', { name: new RegExp(`^Kurty pro`) })
    await expect(courts.getByRole('button', { name: new RegExp(`^${tartan}`) })).toContainText('Tartan')
    const resources = await admin.json<Page200<Resource>>('GET', `${RESOURCES}?pageSize=200`, 200)
    const tartanCourt = resources.data.find((r) => r.name === tartan)
    expect(tartanCourt).toMatchObject({ surface: 'other', surfaceName: 'Tartan' })
    const tartanId = tartanCourt?.id ?? ''

    // Reception: the day grid's head and the week's court select name the surface.
    const date = ordinaryDayFrom(day(9))
    const desk = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
    const deskPage = await desk.newPage()
    await deskPage.goto(calendarUrl({ activity: activity.id, date }))
    await signInStaff(deskPage, RECEPTION)
    const grid = dayGrid(deskPage, activity.name)
    await expect(grid).toBeVisible()
    await expect(grid.getByRole('img', { name: 'Tartan', exact: true })).toBeVisible()
    await expect(grid.getByRole('img', { name: 'Gumoasfalt', exact: true })).toBeVisible()
    await expect(grid.getByRole('img', { name: 'Antuka', exact: true })).toBeVisible()
    await deskPage.getByText('Týden', { exact: true }).click()
    await deskPage.getByRole('button', { name: /^Kurt:/ }).click()
    const weekCourts = deskPage.getByRole('listbox', { name: 'Kurt' })
    await expect(
      weekCourts.getByRole('option', { name: new RegExp(`^${tartan}`) }).getByRole('img', { name: 'Tartan' }),
    ).toBeVisible()
    await expectDrawing(
      weekCourts
        .getByRole('option', { name: new RegExp(`^${tartan}`) })
        .getByRole('img', { name: 'Tartan' })
        .locator('svg'),
      'surface-other',
    )
    await deskPage.keyboard.press('Escape')

    // The list on Jiný prices both differently named courts, not the clay one; moved to clay, a court leaves it and its name goes.
    const deskApi = await centreClient(request, RECEPTION)
    for (const resourceId of [tartanId, rubber.id])
      expectQuote(
        await deskQuote(deskApi, { activityId: activity.id, resourceId, date, minute: H(10) }),
        33300,
        ['Všichni'],
        [33300],
      )
    const quoteOf = (resourceId: string) =>
      deskApi.send('POST', '/pricing/desk-quotes', {
        ...quoteRequest({ activityId: activity.id, resourceId, date, minute: H(10) }),
        customerProfileId: null,
      })
    await expectUnpriced(await quoteOf(clay.id), 'no_price_list')
    await desk.close()

    // The admin's price list reads the enum label, whatever the courts are called.
    await page.goto(centreUrl('jih', '/admin/price-lists'))
    await page.getByRole('button', { name: /^Sport:/ }).click()
    await page.getByRole('option', { name: activity.name }).click()
    await expect(page.getByRole('button', { name: new RegExp(`${QE_PREFIX}Jiný ${suffix}`) })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Povrch: Jiný' })).toBeVisible()
    await expect(page.getByText(`Odpovídající kurty: ${rubber.name}, ${tartan}`)).toBeVisible()

    // The customer: the name beside the court, the group filter stays Jiný.
    const customerContext = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' })
    const customer = await customerContext.newPage()
    await signInCustomerAt(customer, 'test-customer', bookUrl(activity.id, date, 'calendar'))
    await expect(customer.getByRole('img', { name: 'Tartan', exact: true }).first()).toBeVisible()
    await customer.goto(bookUrl(activity.id, date, 'time_slots'))
    await customer.getByRole('button', { name: /^Povrch/ }).click()
    const filter = customer.getByRole('listbox', { name: 'Povrch' }).getByRole('option')
    await expect(filter).toHaveText([/^Všechny/, 'Antuka', 'Jiný'])
    await customer.keyboard.press('Escape')
    await customerContext.close()

    // Moved away from Jiný: the name is gone and the list no longer prices it.
    const moved = await admin.json<Resource>('PATCH', `${RESOURCES}/${tartanId}`, 200, { surface: 'clay' })
    expect(moved).toMatchObject({ surface: 'clay', surfaceName: null })
    await expectUnpriced(await quoteOf(tartanId), 'no_price_list')
  })
})

test.describe('The sport a reader names', () => {
  test('every dropdown and tile of a seeded sport draws that sport', async ({ page }) => {
    // Price list and booking rules options.
    await page.goto(centreUrl('jih', '/admin/price-lists'))
    await signInStaff(page, ADMIN)
    const sport = page.getByRole('button', { name: /^Sport:/ })
    await sport.click()
    const options = page.getByRole('listbox', { name: 'Sport' })
    await expect(options.getByRole('option')).toHaveText([
      'Squash',
      'Badminton',
      'Padel',
      'Tenis',
      'Beach volejbal',
      'Nohejbal',
    ])
    for (const [name, preset] of [
      ['Squash', 'squash'],
      ['Badminton', 'badminton'],
      ['Padel', 'padel'],
      ['Tenis', 'tennis'],
      ['Beach volejbal', 'beach_volleyball'],
      ['Nohejbal', 'nohejbal'],
    ] as const)
      await expectSportIcon(options.getByRole('option', { name, exact: true }).locator('svg').first(), preset)
    await options.getByRole('option', { name: 'Tenis', exact: true }).click()
    await expectSportIcon(sport.locator('svg').first(), 'tennis')

    await page.goto(centreUrl('jih', '/admin/booking-rules'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.getByRole('button', { name: 'Upravit platbu později podle sportu' }).click()
    const rules = page.getByRole('dialog', { name: 'Platba později · podle sportu' })
    await expect(rules).toBeVisible()
    await expectSportIcon(
      rules.getByText('Tenis', { exact: true }).locator('xpath=..').locator('svg').first(),
      'tennis',
    )
  })
})

test.describe('The loader (design §8)', () => {
  test('rally at a centre with a racket sport, dots at one with none and on the console', async ({ page }) => {
    expect(await loaderAt(page, 'jih')).toBe('rally')
    expect(await loaderAt(page, 'vychod')).toBe('dots')
    expect(await loaderAt(page, 'skript')).toBe('dots')
    expect(await loaderAt(page, 'platform', '/')).toBe('dots')
  })

  // Sever's Tennis is its only racket sport. Archiving it is refused while bookings are still to come, and other specs
  // book at sever, so the spec turns it into a sport without a racket and back: the same rule (design §8), its own row.
  test('rally turns to dots on the next load when the last racket sport stops being one, and back again', async ({
    page,
    request,
  }) => {
    const admin = await centreClient(request, SEVER_ADMIN, 'sever')
    const tennis = `${CATALOGUE}/${SEED.severTennis}`
    try {
      expect((await offersOf(request, 'sever')).racketSport).toBe(true)
      expect(await loaderAt(page, 'sever')).toBe('rally')
      await admin.json('PATCH', tennis, 200, { sportPreset: 'volleyball' })
      expect((await offersOf(request, 'sever')).racketSport).toBe(false)
      expect(await loaderAt(page, 'sever')).toBe('dots')
    } finally {
      await admin.json('PATCH', tennis, 200, { sportPreset: 'tennis' })
    }
    expect((await offersOf(request, 'sever')).racketSport).toBe(true)
    expect(await loaderAt(page, 'sever')).toBe('rally')
  })
})

test.describe('Every existing centre keeps its data', () => {
  test('jih keeps each sport and court name, prices and surface filter; vychod draws bowling, the pennant and a named lane', async ({
    page,
    request,
  }) => {
    const api = await centreClient(request, ADMIN)
    const activities = await api.json<Page200<Activity>>('GET', `${CATALOGUE}?pageSize=200`, 200)
    const seeded = activities.data
      .filter((a) => !a.name.startsWith(QE_PREFIX))
      .map(({ name, sportPreset, racket, bookable }) => ({ name, sportPreset, racket, bookable }))
    expect(seeded).toEqual([
      { name: 'Squash', sportPreset: 'squash', racket: true, bookable: true },
      { name: 'Badminton', sportPreset: 'badminton', racket: true, bookable: true },
      { name: 'Padel', sportPreset: 'padel', racket: true, bookable: true },
      { name: 'Tenis', sportPreset: 'tennis', racket: true, bookable: true },
      { name: 'Beach volejbal', sportPreset: 'beach_volleyball', racket: false, bookable: true },
      { name: 'Nohejbal', sportPreset: 'nohejbal', racket: false, bookable: true },
      { name: 'Sauna', sportPreset: 'sauna', racket: false, bookable: false },
    ])
    const resources = await api.json<Page200<Resource>>(
      'GET',
      `${RESOURCES}?activityId=${SEED.tenis}&pageSize=200`,
      200,
    )
    expect(
      resources.data
        .filter((r) => !r.name.startsWith(QE_PREFIX) && r.activityIds.includes(SEED.tenis))
        .map(({ name, surface, surfaceName }) => ({ name, surface, surfaceName })),
    ).toEqual([
      { name: 'Kurt 1', surface: 'clay', surfaceName: null },
      { name: 'Kurt 2', surface: 'clay', surfaceName: null },
      { name: 'Kurt 3', surface: 'carpet', surfaceName: null },
      { name: 'Kurt 4', surface: 'concrete', surfaceName: null },
      { name: 'Kurt 5', surface: 'concrete', surfaceName: null },
    ])
    // The pinned prices of Squash, and the seeded lists still filter Tenis by surface.
    const desk = await centreClient(request, RECEPTION)
    const squash = (date: string, minute: number) => ({
      activityId: SEED.squash,
      resourceId: SEED.squashKurt1,
      date,
      minute,
    })
    expectQuote(await deskQuote(desk, squash('2026-11-02', H(9)), PRICING.jihCustomer), 22000, ['Studenti'], [22000])
    expectQuote(await deskQuote(desk, squash('2026-11-17', H(9))), 40000, ['Všichni'], [40000])
    const { url, headers } = hostApi(
      'jih.localhost',
      `/booking/day?activityId=${SEED.tenis}&date=${day(8)}&surface=clay`,
    )
    const clayCourts = (await (await request.get(url, { headers })).json()) as { resources: { name: string }[] }
    expect(clayCourts.resources.map((r) => r.name)).toEqual(['Kurt 1', 'Kurt 2'])

    await page.goto(centreUrl('vychod', '/'))
    const bowling = page.getByRole('link', { name: 'Rezervovat Bowling' })
    const minigolf = page.getByRole('link', { name: 'Rezervovat Minigolf' })
    await expectSportIcon(bowling.locator('svg').first(), 'bowling')
    await expectSportIcon(minigolf.locator('svg').first(), null)
    await bowling.click()
    await expectSportIcon(
      page
        .getByRole('button', { name: /Bowling/ })
        .locator('svg')
        .first(),
      'bowling',
    )
    await page
      .getByRole('radio', { name: 'Časy' })
      .or(page.getByRole('button', { name: 'Časy' }))
      .first()
      .click()
    await expect(page.getByRole('region', { name: 'Mapa kurtů' }).getByText('Syntetická dráha').first()).toBeVisible()
  })
})

type TodayState = 'free' | 'sold_out' | 'closed'

// The public activity list as the api answers it, with today's state of the named sports set by the test.
const pinTodayStates = (page: Page, states: Record<string, TodayState>) =>
  page.route('**/api/booking/activities', async (route) => {
    // Node does not resolve the centre host, so the call goes to the stack's address with the centre's Host.
    const { url, headers } = hostApi(new URL(route.request().url()).hostname, '/booking/activities')
    const response = await route.fetch({ url, headers: { ...route.request().headers(), ...headers } })
    const activities = (await response.json()) as { name: string; today: { state: string; freeCount: number } }[]
    const json = activities.map((a) => {
      const state = states[a.name]
      return state ? { ...a, today: { state, freeCount: state === 'free' ? Math.max(a.today.freeCount, 1) : 0 } } : a
    })
    await route.fulfill({ response, json })
  })

test.describe('Fidelity at phone and desktop, both themes', () => {
  for (const scheme of ['light', 'dark'] as const)
    test(`the pickers and icons run on tokens with 44 px targets (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await openResources(page)
      // Whether a sport is free today follows the clock and other bookings, so the test pins today's state on the real
      // public list for the tiles below: Squash free, Beach volejbal closed.
      await pinTodayStates(page, { Squash: 'free', 'Beach volejbal': 'closed' })
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
        await page.goto(centreUrl('jih', '/admin/resources'))
        await page.getByRole('button', { name: 'Nový sport' }).click()
        const dialog = page.getByRole('dialog', { name: 'Nový sport' })
        await pageSettled(page)
        const trigger = dialog.getByRole('button', { name: /^Sport/ })
        await expectMinTarget(trigger)
        await trigger.click()
        const list = page.getByRole('listbox', { name: 'Sport' })
        await expect(list).toBeVisible()
        await pageSettled(page)
        const option = list.getByRole('option').first()
        await expectMinTarget(option)
        await expectThemeColour(option.locator('svg').first(), 'color', 'palette-text-secondary')
        await list.getByRole('option', { name: 'Jiný sport', exact: true }).click()
        if (width === 390) await page.getByRole('button', { name: /^Potvrdit/ }).click()
        const racket = dialog.getByRole('switch', { name: /^Raketový sport/ })
        await expect(racket).toBeVisible()
        await expectNoHorizontalScroll(page)
        await expectThemeColour(
          dialog
            .getByRole('button', { name: /^Sport/ })
            .locator('svg')
            .first(),
          'color',
          'palette-text-secondary',
        )
        await dialog.getByRole('button', { name: 'Zrušit' }).click()

        await page.getByRole('button', { name: 'Přidat kurt' }).click()
        const court = page.getByRole('dialog', { name: 'Přidat kurt' })
        const surface = court.getByRole('button', { name: /^Povrch/ })
        await expectMinTarget(surface)
        await surface.click()
        const surfaces = page.getByRole('listbox', { name: 'Povrch' })
        await pageSettled(page)
        await expectMinTarget(surfaces.getByRole('option').first())
        await surfaces.getByRole('option', { name: 'Jiný', exact: true }).click()
        if (width === 390) await page.getByRole('button', { name: /^Potvrdit/ }).click()
        await expectMinTarget(court.getByRole('textbox', { name: 'Název povrchu' }).locator('..'))
        await expectNoHorizontalScroll(page)
        await court.getByRole('button', { name: 'Zrušit' }).click()

        // The tiles: each sport's own drawing, muted when it is not free today (a closed Beach volejbal), accent otherwise.
        await page.goto(centreUrl('jih', '/'))
        const squash = page.getByRole('link', { name: 'Rezervovat Squash' })
        const beach = page.getByRole('link', { name: 'Rezervovat Beach volejbal' })
        await pageSettled(page)
        await expect(squash).toHaveAccessibleDescription(/Dnes \d+ voln/)
        await expect(beach).toHaveAccessibleDescription(/Dnes zavřeno/)
        await expectSportIcon(squash.locator('svg').first(), 'squash')
        await expectSportIcon(beach.locator('svg').first(), 'beach_volleyball')
        await expectThemeColour(squash.locator('svg').first(), 'color', 'palette-accentStrong')
        await expectThemeColour(beach.locator('svg').first(), 'color', 'palette-text-secondary')
        await expectMinTarget(squash)
        await expectNoHorizontalScroll(page)
      }
    })
})
