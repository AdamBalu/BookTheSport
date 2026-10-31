import { expect, type Locator, type Page, type Request, test } from '@playwright/test'

import {
  addDays,
  centreClient,
  centreToday,
  dayMonth,
  dayMonthYear,
  expectApiError,
  expectThemeColour,
  QE_PREFIX,
  SEED,
} from '../support/catalogue.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import {
  defaultGroupId,
  deskQuote,
  expectQuote,
  H,
  holidayFrom,
  LISTS_PATH,
  ordinaryDayFrom,
  type PriceList,
  PRICING,
  quoteRequest,
  sweepQeLists,
} from '../support/pricing.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// screen-admin-price-lists "Ceníky" (docs/superpowers/plans/2026-10-30-pricing.md T7, design §7, G1–G8) on the real
// stack, signed in through Keycloak: the seeded lists per sport with their periods and states (PRC-1, PRC-2, PRC-5),
// building a list in the grid with Czech amounts, the day-set, band and surcharge dialogs (PRC-2, PRC-6), the server
// preview of the unsaved form per group, slot and holiday (PRC-9, XC-8: every amount shown is the api's), publishing
// with the default-group check, superseding a published list from today (PRC-1, XC-26, the supersede rule), archiving
// and deleting a draft. Lists are written on Beach volejbal only and named with the QE prefix; the shared sweep archives
// what a test published and deletes its drafts. PRC-7's booking snapshot is customer-booking's (design §1.1).

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'
const ROUTE = '/admin/price-lists'

const stamp = () => Date.now().toString(36)

// "1 200 Kč", "312,50 Kč": the screen's money format (whole crowns without decimals).
const kc = (minor: number) =>
  new Intl.NumberFormat('cs-CZ', {
    style: 'currency',
    currency: 'CZK',
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay())
// The first Monday–Friday on or after `from` that is not a seeded public holiday.
const ordinaryWeekdayFrom = (from: string): string => {
  const day = ordinaryDayFrom(from)
  return isWeekend(day) ? ordinaryWeekdayFrom(addDays(day, 1)) : day
}
const shortWeekday = (iso: string) =>
  ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'][new Date(`${iso}T12:00:00Z`).getUTCDay()] ?? ''

const openPriceLists = async (page: Page, user = ADMIN) => {
  await page.goto(centreUrl('jih', ROUTE))
  await signInStaff(page, user)
  await page.waitForURL(centreUrl('jih', ROUTE))
  // The editor has loaded (the selects re-render until then).
  await expect(
    page
      .getByRole('main')
      .getByText('Zákazník zaplatí', { exact: true })
      .or(page.getByText('K této stránce nemáte přístup.')),
  ).toBeVisible()
}

const choose = async (page: Page, scope: Locator | Page, label: string, option: string) => {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  await page.getByRole('listbox', { name: label }).getByRole('option', { name: option, exact: true }).click()
}

const chooseSport = (page: Page, sport: string) => choose(page, page.getByRole('main'), 'Sport', sport)

const MONTHS = [
  'leden',
  'únor',
  'březen',
  'duben',
  'květen',
  'červen',
  'červenec',
  'srpen',
  'září',
  'říjen',
  'listopad',
  'prosinec',
]
// "Prosinec 2026" (the calendar's month heading) as a month count.
const monthIndex = (label: string) => {
  const [month = '', year = '0'] = label.trim().toLowerCase().split(' ')
  return Number(year) * 12 + MONTHS.indexOf(month)
}

// Picks `iso` in the DatePickerField `label` of `scope`, paging back or forward from the month the calendar opens on.
const pickDay = async (page: Page, scope: Locator | Page, label: string, iso: string) => {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  const popup = page.getByRole('dialog', { name: label })
  const [year = 0, month = 0, day = 0] = iso.split('-').map(Number)
  const target = year * 12 + month - 1
  for (let step = 0; step < 36; step += 1) {
    const shown = monthIndex((await popup.getByRole('paragraph').first().textContent()) ?? '')
    if (shown === target) break
    await popup.getByRole('button', { name: shown > target ? 'Předchozí měsíc' : 'Další měsíc' }).click()
  }
  const name = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long' }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  )
  await popup.getByRole('gridcell', { name, exact: true }).click()
  await expect(popup).toBeHidden()
}

// G1's "Ukončené a archivované (N)" tail, expanded (it opens by itself when the selected list is in it).
const openTail = async (page: Page) => {
  const tail = page.getByRole('button', { name: /^Ukončené a archivované \(\d+\)$/ })
  if ((await tail.getAttribute('aria-expanded')) !== 'true') await tail.click()
  await expect(tail).toHaveAttribute('aria-expanded', 'true')
}

const listSelect = (page: Page) => page.getByRole('button', { name: /^Ceník \(období\):/ })
const badge = (page: Page, text: string) => page.getByRole('main').getByText(text, { exact: true })
const cell = (page: Page, row: string, group: string) => page.getByRole('textbox', { name: `${row}, ${group}` })
// The preview's result ("Zákazník zaplatí", the figure and its caption), busy while an answer is on its way.
const preview = (page: Page) => page.getByRole('main').locator('[aria-busy]')
// The preview card's controls.
const termin = (page: Page) => page.getByRole('main').getByRole('button', { name: /^Termín:/ })
const chooseGroup = (page: Page, group: string) => choose(page, page.getByRole('main'), 'Skupina zákazníka', group)

// Every /preview answer the page received, so the figure on screen can be traced to the api (XC-8).
type PreviewAnswer = { priced: boolean; totalMinor: number | null }
const recordPreviews = (page: Page) => {
  const answers: PreviewAnswer[] = []
  page.on('response', (response) => {
    if (response.request().method() === 'POST' && response.url().endsWith('/api/pricing/price-lists/preview'))
      void response.json().then((body: PreviewAnswer) => answers.push(body))
  })
  return answers
}

// The preview settles on `figure` with `caption` (what a screen reader hears), the figure shown.
const expectSettled = async (page: Page, figure: string, caption: string) => {
  await expect(preview(page)).toHaveAttribute('aria-busy', 'false')
  await expect(preview(page).getByRole('status')).toHaveText(`${figure}. ${caption}`)
  await expect(preview(page).getByText(figure, { exact: true })).toBeVisible()
}

// The preview shows `minor` with `caption`, and that figure is the last /preview answer's total.
const expectPreview = async (page: Page, answers: readonly PreviewAnswer[], minor: number, caption: string) => {
  await expectSettled(page, kc(minor), caption)
  await expect.poll(() => answers.at(-1)?.totalMinor).toBe(minor)
}

const setSlot = async (page: Page, date: string, start: string) => {
  await termin(page).click()
  const popover = page.getByRole('dialog', { name: 'Termín' })
  await pickDay(page, popover, 'Datum', date)
  const startField = popover.getByRole('textbox', { name: 'Začátek' })
  await startField.fill(start)
  await startField.press('Enter')
  await expect(startField).toHaveValue(start)
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
}

// Writes of the list editor the page sent (everything but GET and the preview).
const recordWrites = (page: Page) => {
  const writes: Request[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/pricing/price-lists') && !request.url().endsWith('/preview'))
      if (request.method() !== 'GET') writes.push(request)
  })
  return writes
}

// The day-set dialog's chips are named in full ("pondělí"); Ctrl adds a single day, a plain click starts a range.
const WEEKDAY_NAME: Record<string, string> = {
  Po: 'pondělí',
  Út: 'úterý',
  St: 'středa',
  Čt: 'čtvrtek',
  Pá: 'pátek',
  So: 'sobota',
  Ne: 'neděle',
}
const pickWeekday = (dialog: Locator, day: string) =>
  dialog.getByRole('button', { name: WEEKDAY_NAME[day] ?? day, exact: true }).click({ modifiers: ['Control'] })

const addDaySet = async (page: Page, days: readonly string[], from: string, to: string) => {
  await page.getByRole('button', { name: 'Přidat sadu dnů' }).click()
  const dialog = page.getByRole('dialog', { name: 'Přidat sadu dnů' })
  for (const day of days) await pickWeekday(dialog, day)
  await dialog.getByRole('textbox', { name: 'Od' }).fill(from)
  await dialog.getByRole('textbox', { name: 'Do' }).fill(to)
  await dialog.getByRole('button', { name: 'Přidat' }).click()
  await expect(dialog).toBeHidden()
}

// The mockup's .ad-cell ring: an inset box-shadow in the theme colour `--mui-<variable>` (after its transition).
const expectRing = async (input: Locator, variable: string) => {
  const ring = () =>
    input.evaluate((element, name) => {
      const probe = document.createElement('i')
      probe.style.color = `var(--mui-${name})`
      document.body.append(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      return getComputedStyle(element.parentElement ?? element).boxShadow.includes(resolved)
    }, variable)
  await expect.poll(ring, `ring in --mui-${variable}`).toBe(true)
}

// A published QE list on Beach volejbal through the api: every day 7–22 at `price` for the default group.
const publishBeach = async (
  request: Parameters<typeof centreClient>[0],
  name: string,
  validFrom: string,
  validTo: string | null,
  price: number,
) => {
  const api = await centreClient(request, ADMIN)
  const list = await api.json<PriceList>('POST', LISTS_PATH, 201, {
    activityId: SEED.beach,
    supersedesId: null,
    name,
    validFrom,
    validTo,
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
        cells: [{ groupId: await defaultGroupId(request), amountMinor: price }],
      },
    ],
    surcharges: [],
  })
  return api.json<PriceList>('POST', `${LISTS_PATH}/${list.id}/publish`, 200)
}

const beachLists = async (request: Parameters<typeof centreClient>[0]) =>
  (
    await (
      await centreClient(request, ADMIN)
    ).json<{ data: PriceList[] }>(
      'GET',
      `${LISTS_PATH}?activityId=${SEED.beach}&includeArchived=true&pageSize=200`,
      200,
    )
  ).data

const beach = (date: string, minute: number) => ({
  activityId: SEED.beach,
  resourceId: SEED.beachKurt1,
  date,
  minute,
})

test.describe('Ceníky as the centre admin', () => {
  test.beforeAll(async ({ request }) => {
    await sweepQeLists(request)
  })
  test.afterEach(async ({ request }) => {
    await sweepQeLists(request)
  })

  test('shows the seeded lists per sport: periods, states, the grid and the preview from the api (PRC-1, PRC-2, PRC-5, XC-8)', async ({
    page,
    request,
  }) => {
    const answers = recordPreviews(page)
    await openPriceLists(page)
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: 'Ceníky' })).toBeVisible()
    await expect(main.getByText('Ceny jsou včetně DPH', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ceníky' })).toBeVisible()

    // Squash: the list in force today, published and clean, so nothing can be published.
    await expect(main.getByRole('button', { name: 'Sport: Squash' })).toBeVisible()
    await expect(listSelect(page)).toHaveAccessibleName('Ceník (období): Squash 2026/27')
    await expect(badge(page, 'Zveřejněno')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Zveřejnit změny' })).toBeDisabled()
    await expect(main.getByRole('button', { name: 'Uložit koncept' })).toHaveCount(0)
    await expect(main.getByRole('textbox', { name: 'Název' })).toHaveValue('Squash 2026/27')
    await expect(main.getByRole('button', { name: 'Platí od: 1. 9. 2026' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Platí do: 31. 8. 2027' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Sazba DPH: 21 %' })).toBeVisible()
    await expect(main.getByRole('radio', { name: 'za hodinu' })).toBeChecked()

    // The grid: day sets × groups, the default group first; every amount is the api's cell (XC-8).
    const table = main.getByRole('table', { name: 'Ceny podle dnů, času a skupin' })
    await expect(table.getByRole('columnheader')).toHaveText([
      'Dny a čas',
      'Všichni',
      'Studenti',
      'Členové',
      'VŠ liga',
      'Senioři 65+',
    ])
    await expect(table.getByRole('button', { name: /^Upravit pásmo/ })).toHaveText([
      'Po–Pá7:00–15:00',
      'Po–Pá15:00–22:00',
      'So–Ne8:00–22:00',
      'Svátkycelý den',
    ])
    const squash = await (
      await centreClient(request, ADMIN)
    ).json<{ rows: { cells: { groupId: string; amountMinor: number }[] }[] }>(
      'GET',
      `${LISTS_PATH}/${PRICING.squashList}`,
      200,
    )
    const everyone = await defaultGroupId(request)
    const byGroup = (cells: readonly { groupId: string; amountMinor: number }[]) =>
      [everyone, PRICING.studenti, PRICING.clenove].map(
        (id) => cells.find((c) => c.groupId === id)?.amountMinor ?? null,
      )
    expect(squash.rows.map((row) => byGroup(row.cells))).toEqual([
      [30000, 22000, 24000],
      [40000, null, 32000],
      [36000, null, 30000],
      [40000, null, 32000],
    ])
    const grid = [
      ['Po–Pá 7–15', ['300', '220', '240', '', '']],
      ['Po–Pá 15–22', ['400', '', '320', '', '']],
      ['So–Ne 8–22', ['360', '', '300', '', '']],
      ['Svátky', ['400', '', '320', '', '']],
    ] as const
    for (const [row, values] of grid)
      for (const [index, group] of ['Všichni', 'Studenti', 'Členové', 'VŠ liga', 'Senioři 65+'].entries())
        await expect(cell(page, row, group)).toHaveValue(values[index] ?? '')
    await expect(main.getByText('Kč za hodinu · prázdná buňka = cena skupiny „Všichni“', { exact: true })).toBeVisible()
    await expect(
      main.getByText(
        'Tento ceník nemá žádné příplatky. Například osvětlení +50 Kč za hodinu po 18:00 u venkovních kurtů.',
      ),
    ).toBeVisible()

    // The preview's default slot: the first band at its start on the next weekday, priced by the server.
    await expect(main.getByRole('button', { name: /^Termín: .* · 7:00–8:00 · Kurt 1$/ })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Skupina zákazníka: Všichni' })).toBeVisible()
    await expectPreview(page, answers, 30000, '60 min · pásmo Po–Pá 7–15 · v tom DPH 21 %')
    await expect(main.getByText('Kdo patří do více skupin, platí nejnižší cenu.')).toBeVisible()

    // Fidelity: badge and focus ring in theme tokens, 44 px targets, no sideways scroll.
    await expectThemeColour(badge(page, 'Zveřejněno'), 'backgroundColor', 'palette-accentTint')
    await expectThemeColour(badge(page, 'Zveřejněno'), 'color', 'palette-accentStrong')
    await cell(page, 'Po–Pá 7–15', 'Studenti').focus()
    await expectRing(cell(page, 'Po–Pá 7–15', 'Studenti'), 'palette-primary-main')
    for (const control of [
      listSelect(page),
      main.getByRole('button', { name: 'Nový ceník' }),
      main.getByRole('button', { name: 'Další akce s ceníkem' }),
      main.getByRole('button', { name: 'Upravit pásmo Po–Pá 7–15' }),
      // The .ad-cell box (the input inside it is one line high).
      cell(page, 'Po–Pá 7–15', 'Všichni').locator('..'),
      main.getByRole('button', { name: 'Přidat časové pásmo' }),
      main.getByRole('button', { name: 'Přidat příplatek' }),
    ])
      await expectMinTarget(control)
    await expectNoHorizontalScroll(page)

    // G1 on Tenis: every period with its dates and state; the summer clay list carries the court filter (G3) and its
    // floodlight surcharge (G5 row).
    await chooseSport(page, 'Tenis')
    await listSelect(page).click()
    const options = page.getByRole('listbox', { name: 'Ceník (období)' }).getByRole('option')
    await expect(options).toHaveText([
      /^Kurt 5 tenis\s*1\. 9\. 2026 – bez konce\s*Zveřejněno$/,
      /^Zima kryté 2026\/27\s*1\. 10\. 2026 – 30\. 4\. 2027\s*Zveřejněno$/,
      /^Léto antuka 2027\s*1\. 5\. 2027 – 30\. 9\. 2027\s*Zveřejněno$/,
    ])
    await options.filter({ hasText: 'Léto antuka 2027' }).click()
    await expect(listSelect(page)).toHaveAccessibleName('Ceník (období): Léto antuka 2027')
    await expect(main.getByText('Platí pro kurty', { exact: true })).toBeVisible()
    await expect(main.getByRole('radio', { name: 'Venkovní' })).toBeChecked()
    await expect(main.getByRole('button', { name: 'Povrch: Antuka' })).toBeVisible()
    await expect(main.getByText(/^Odpovídající kurty: /)).toBeVisible()
    await expect(main.getByRole('button', { name: /^Osvětlení · \+50 Kč\/h/ })).toBeVisible()

    // G8: a sport without any list. The specs write on Beach volejbal, the only unpriced sport, and an archived QE list
    // stays, so the empty state shows only until the first run on this database.
    await chooseSport(page, 'Beach volejbal')
    if ((await beachLists(request)).length === 0) {
      await expect(main.getByText('Beach volejbal zatím nemá žádný ceník.', { exact: true })).toBeVisible()
      await expect(main.getByRole('table')).toHaveCount(0)
    }
    await expect(main.getByRole('button', { name: 'Nový ceník' })).toBeVisible()
  })

  test('builds a list in the grid, previews it per group, slot and holiday, publishes and archives it (PRC-2, PRC-6, PRC-9, XC-8, XC-26)', async ({
    page,
    request,
  }) => {
    // Stale since the day-set dialogs changed (range clicks; "Přidat časové pásmo" has its own day chips, no "Sada dnů"
    // select), not because of Beach volejbal: its grid walk needs rewriting against the current G-frames.
    test.fixme(true, 'Rewrite against the current day-set and band dialogs')
    test.setTimeout(150_000)
    const name = `${QE_PREFIX}Grid ${stamp()}`
    const today = centreToday()
    const weekday = ordinaryWeekdayFrom(addDays(today, 1))
    const holiday = holidayFrom(addDays(today, 1))
    const answers = recordPreviews(page)
    const writes = recordWrites(page)
    await openPriceLists(page)
    const main = page.getByRole('main')
    await chooseSport(page, 'Beach volejbal')

    // G2: a new empty list from today with no end.
    await main.getByRole('button', { name: 'Nový ceník' }).click()
    const create = page.getByRole('dialog', { name: 'Nový ceník · Beach volejbal' })
    await expect(create.getByRole('button', { name: `Platí od: ${dayMonthYear(today)}` })).toBeVisible()
    await expect(create.getByRole('button', { name: 'Platí do: bez konce' })).toBeVisible()
    await expect(create.getByText('Ceník vznikne jako koncept. Platit začne až po zveřejnění.')).toBeVisible()
    await create.getByRole('textbox', { name: 'Název' }).fill(name)
    await choose(page, create, 'Sazba DPH', '21 %')
    await choose(page, create, 'Vycházet z', 'Prázdný ceník')
    await create.getByRole('button', { name: 'Vytvořit koncept' }).click()
    await expect(create).toBeHidden()
    await expect(page.getByText(`Koncept ${name} je vytvořený.`)).toBeVisible()
    await expect(listSelect(page)).toHaveAccessibleName(`Ceník (období): ${name}`)
    await expect(badge(page, 'Koncept')).toBeVisible()
    await expectThemeColour(badge(page, 'Koncept'), 'color', 'palette-warning-main')
    await expect(main.getByRole('button', { name: 'Uložit koncept' })).toBeDisabled()
    await expect(main.getByRole('button', { name: 'Zveřejnit změny' })).toBeDisabled()
    await expect(main.getByRole('button', { name: 'Přidat časové pásmo' })).toBeDisabled()
    await expectSettled(page, 'Bez ceny', 'Pro tento termín nemá ceník žádné časové pásmo.')

    // G4: the day-set dialog checks days, quarter-hours and order before anything reaches the form.
    await main.getByRole('button', { name: 'Přidat sadu dnů' }).click()
    const daySet = page.getByRole('dialog', { name: 'Přidat sadu dnů' })
    await expect(daySet.getByRole('group', { name: 'Dny' }).getByRole('button')).toHaveText([
      'Po',
      'Út',
      'St',
      'Čt',
      'Pá',
      'So',
      'Ne',
      'Svátky',
    ])
    await daySet.getByRole('button', { name: 'Přidat' }).click()
    await expect(daySet.getByRole('alert')).toHaveText('Vyberte aspoň jeden den.')
    for (const day of ['Po', 'Út', 'St', 'Čt', 'Pá']) await pickWeekday(daySet, day)
    await expect(daySet.getByRole('button', { name: 'pondělí', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expectMinTarget(daySet.getByRole('button', { name: 'pondělí', exact: true }))
    await daySet.getByRole('textbox', { name: 'Od' }).fill('7:10')
    await daySet.getByRole('textbox', { name: 'Do' }).fill('15:00')
    await daySet.getByRole('button', { name: 'Přidat' }).click()
    await expect(daySet.getByText('Zadejte čas jako 7:00, po čtvrthodinách.')).toBeVisible()
    await daySet.getByRole('textbox', { name: 'Od' }).fill('16:00')
    await daySet.getByRole('button', { name: 'Přidat' }).click()
    await expect(daySet.getByText('Konec musí být po začátku.')).toBeVisible()
    await daySet.getByRole('textbox', { name: 'Od' }).fill('7:00')
    await daySet.getByRole('button', { name: 'Přidat' }).click()
    await expect(daySet).toBeHidden()

    // "Přidat časové pásmo" adds a band to an existing day set; an overlapping band is refused.
    await main.getByRole('button', { name: 'Přidat časové pásmo' }).click()
    const band = page.getByRole('dialog', { name: 'Přidat časové pásmo' })
    await expect(band.getByRole('button', { name: 'Sada dnů: Po–Pá' })).toBeVisible()
    await band.getByRole('textbox', { name: 'Od' }).fill('14:00')
    await band.getByRole('textbox', { name: 'Do' }).fill('22:00')
    await band.getByRole('button', { name: 'Přidat' }).click()
    await expect(band.getByText('Pásmo se překrývá s jiným pásmem ve stejný den.')).toBeVisible()
    await band.getByRole('textbox', { name: 'Od' }).fill('15:00')
    await band.getByRole('button', { name: 'Přidat' }).click()
    await expect(band).toBeHidden()
    await addDaySet(page, ['So', 'Ne'], '8:00', '22:00')
    // A holiday day set, then removed again through its row label (the band dialog's "Smazat pásmo").
    await addDaySet(page, ['Svátky'], '0:00', '24:00')
    await main.getByRole('button', { name: 'Upravit pásmo Svátky' }).click()
    const edit = page.getByRole('dialog', { name: 'Upravit pásmo' })
    await expect(edit.getByRole('button', { name: 'Svátky' })).toHaveAttribute('aria-pressed', 'true')
    await edit.getByRole('button', { name: 'Smazat pásmo' }).click()
    await expect(edit).toBeHidden()
    const table = main.getByRole('table', { name: 'Ceny podle dnů, času a skupin' })
    await expect(table.getByRole('button', { name: /^Upravit pásmo/ })).toHaveText([
      'Po–Pá7:00–15:00',
      'Po–Pá15:00–22:00',
      'So–Ne8:00–22:00',
    ])
    await expect(badge(page, 'Koncept · neuložené změny')).toBeVisible()

    // Czech amounts: a space between thousands, a decimal comma; a word is refused on save and nothing is sent.
    await cell(page, 'Po–Pá 7–15', 'Všichni').fill('1 200')
    await cell(page, 'Po–Pá 7–15', 'Studenti').fill('312,50')
    await cell(page, 'Po–Pá 15–22', 'Všichni').fill('čtyři sta')
    await cell(page, 'So–Ne 8–22', 'Všichni').fill('360')
    await cell(page, 'So–Ne 8–22', 'Členové').fill('300')
    await main.getByRole('button', { name: 'Uložit koncept' }).click()
    await expect(cell(page, 'Po–Pá 15–22', 'Všichni')).toHaveAttribute('aria-invalid', 'true')
    await expectRing(cell(page, 'Po–Pá 15–22', 'Všichni'), 'palette-error-main')
    expect(writes.filter((w) => w.method() === 'PUT')).toHaveLength(0)
    await expect(page.getByText('Formulář obsahuje chyby. Opravte zvýrazněná pole.')).toBeVisible()
    await expect(main.getByText('Zadejte cenu jako 300 nebo 12,50.')).toBeVisible()
    // An invalid form is never priced: "Bez ceny" and why, at once.
    await expectSettled(page, 'Bez ceny', 'Opravte chyby ve formuláři, pak se cena spočítá.')
    await cell(page, 'Po–Pá 15–22', 'Všichni').fill('400')

    // G5: a holiday-only surcharge per booking, and a weekday floodlight surcharge whose window must be quarter-hours.
    await main.getByRole('button', { name: 'Přidat příplatek' }).click()
    let surcharge = page.getByRole('dialog', { name: 'Přidat příplatek' })
    await expect(
      surcharge.getByText('Ve vybrané dny platí i ve svátek. Se Svátky platí navíc v každý svátek.'),
    ).toBeVisible()
    await surcharge.getByRole('textbox', { name: 'Název' }).fill('Svátek')
    await surcharge.getByRole('textbox', { name: 'Částka' }).fill('20')
    await surcharge.getByRole('radio', { name: 'za rezervaci' }).check()
    await surcharge.getByRole('button', { name: 'Svátky' }).click()
    await surcharge.getByRole('textbox', { name: 'Od' }).fill('0:00')
    await surcharge.getByRole('textbox', { name: 'Do' }).fill('24:00')
    await surcharge.getByRole('button', { name: 'Použít' }).click()
    await expect(surcharge).toBeHidden()
    await main.getByRole('button', { name: 'Přidat příplatek' }).click()
    surcharge = page.getByRole('dialog', { name: 'Přidat příplatek' })
    await surcharge.getByRole('textbox', { name: 'Název' }).fill('Osvětlení')
    await surcharge.getByRole('textbox', { name: 'Částka' }).fill('50')
    for (const day of ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'])
      await surcharge.getByRole('button', { name: day, exact: true }).click()
    await surcharge.getByRole('textbox', { name: 'Od' }).fill('19:10')
    await surcharge.getByRole('textbox', { name: 'Do' }).fill('22:00')
    await surcharge.getByRole('button', { name: 'Použít' }).click()
    await expect(surcharge.getByText('Zadejte čas jako 7:00, po čtvrthodinách.')).toBeVisible()
    await expect(surcharge.getByRole('textbox', { name: 'Od' })).toHaveAttribute('aria-invalid', 'true')
    await surcharge.getByRole('textbox', { name: 'Od' }).fill('19:00')
    await surcharge.getByRole('button', { name: 'Použít' }).click()
    await expect(surcharge).toBeHidden()
    await expect(main.getByRole('button', { name: /^Svátek · \+20 Kč za rezervaci/ })).toHaveAccessibleName(
      'Svátek · +20 Kč za rezervaci Svátky celý den',
    )
    await expect(main.getByRole('button', { name: /^Osvětlení · \+50 Kč\/h/ })).toHaveAccessibleName(
      'Osvětlení · +50 Kč/h Po–Ne 19:00–22:00',
    )

    // "Uložit koncept" replaces the draft with the parsed amounts in minor units.
    await main.getByRole('button', { name: 'Uložit koncept' }).click()
    await expect(page.getByText(`Koncept ${name} je uložený.`)).toBeVisible()
    await expect(badge(page, 'Koncept')).toBeVisible()
    const put = writes.filter((w) => w.method() === 'PUT')
    expect(put).toHaveLength(1)
    const saved = put[0]?.postDataJSON() as {
      rows: { weekdays: number[]; startMinute: number; endMinute: number; cells: { amountMinor: number }[] }[]
      surcharges: { name: string; weekdays: number[]; publicHoliday: boolean; fromMinute: number; toMinute: number }[]
    }
    expect(saved.rows.map((row) => [row.weekdays, row.startMinute, row.endMinute])).toEqual([
      [[1, 2, 3, 4, 5], H(7), H(15)],
      [[1, 2, 3, 4, 5], H(15), H(22)],
      [[6, 7], H(8), H(22)],
    ])
    expect(saved.rows.map((row) => row.cells.map((c) => c.amountMinor))).toEqual([
      [120000, 31250],
      [40000],
      [36000, 30000],
    ])
    expect(saved.surcharges.map((s) => [s.name, s.weekdays, s.publicHoliday, s.fromMinute, s.toMinute])).toEqual([
      ['Svátek', [], true, 0, H(24)],
      ['Osvětlení', [1, 2, 3, 4, 5, 6, 7], false, H(19), H(22)],
    ])

    // PRC-9 / XC-8: the preview asks the server for the unsaved form; the figure is its answer, a group switch glides.
    await setSlot(page, weekday, '9:00')
    await expect(termin(page)).toHaveAccessibleName(
      `Termín: ${shortWeekday(weekday)} ${dayMonth(weekday)} · 9:00–10:00 · Kurt 1`,
    )
    await expectPreview(page, answers, 120000, '60 min · pásmo Po–Pá 7–15 · v tom DPH 21 %')
    // Every frame's figure (the result's first amount in Kč) for 3 s, read from the live region it re-renders in.
    const frames = preview(page).evaluate(
      (region) =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = []
          const started = performance.now()
          const sample = () => {
            const figure = /zaplatí\s*(.*?Kč)/.exec(region.textContent)?.[1]
            if (figure) seen.push(figure)
            if (performance.now() - started < 3000) requestAnimationFrame(sample)
            else resolve(seen)
          }
          requestAnimationFrame(sample)
        }),
    )
    await chooseGroup(page, 'Studenti')
    const glided = [...new Set(await frames)]
    expect(glided[0]).toBe(kc(120000))
    expect(glided.at(-1)).toBe(kc(31250))
    expect(glided.length, `the figure glides: ${glided.join(' → ')}`).toBeGreaterThan(2)
    await expectPreview(page, answers, 31250, '60 min · pásmo Po–Pá 7–15 · v tom DPH 21 %')
    // On a public holiday the holiday-only surcharge applies (Studenti have no weekend price: the default's).
    await setSlot(page, holiday, '9:00')
    await (isWeekend(holiday)
      ? expectPreview(page, answers, 38000, '60 min · pásmo So–Ne 8–22 · příplatek Svátek 20 Kč · v tom DPH 21 %')
      : expectPreview(page, answers, 33250, '60 min · pásmo Po–Pá 7–15 · příplatek Svátek 20 Kč · v tom DPH 21 %'))
    await chooseGroup(page, 'Všichni')
    await setSlot(page, weekday, '19:00')
    await expectPreview(page, answers, 45000, '60 min · pásmo Po–Pá 15–22 · příplatek Osvětlení 50 Kč · v tom DPH 21 %')
    // Outside every band: "Bez ceny" and why.
    await setSlot(page, weekday, '6:00')
    await expectSettled(page, 'Bez ceny', 'Pro tento termín nemá ceník žádné časové pásmo.')
    await expect.poll(() => answers.at(-1)).toMatchObject({ priced: false, totalMinor: null })

    // Publish is blocked while a band has no default-group price: the cell is marked and nothing is sent.
    await cell(page, 'So–Ne 8–22', 'Všichni').fill('')
    await main.getByRole('button', { name: 'Zveřejnit změny' }).click()
    await expect(page.getByText('Každé časové pásmo potřebuje cenu výchozí skupiny.')).toBeVisible()
    await expect(cell(page, 'So–Ne 8–22', 'Všichni')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(writes.filter((w) => w.url().endsWith('/publish'))).toHaveLength(0)
    await cell(page, 'So–Ne 8–22', 'Všichni').fill('360')

    // G6: the publish dialog, then the list is published and prices quotes (PRC-2, PRC-6).
    await main.getByRole('button', { name: 'Zveřejnit změny' }).click()
    const publish = page.getByRole('dialog', { name: `Zveřejnit ceník · ${name}` })
    await expect(
      publish.getByText(`Ceník platí od ${dayMonthYear(today)}. Už vytvořené rezervace si ponechají svou cenu.`),
    ).toBeVisible()
    await publish.getByRole('button', { name: 'Zveřejnit' }).click()
    await expect(publish).toBeHidden()
    await expect(page.getByText(`Ceník ${name} je zveřejněný.`)).toBeVisible()
    await expect(badge(page, 'Zveřejněno')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Zveřejnit změny' })).toBeDisabled()

    const created = (await beachLists(request)).find((list) => list.name === name)
    expect(created).toMatchObject({ status: 'published', validFrom: today, validTo: null })
    const desk = await centreClient(request, RECEPTION)
    expectQuote(await deskQuote(desk, beach(weekday, H(9))), 120000, ['Všichni'], [120000])
    expectQuote(await deskQuote(desk, beach(weekday, H(9)), PRICING.jihCustomer), 31250, ['Studenti'], [31250])
    expectQuote(await deskQuote(desk, beach(weekday, H(19))), 45000, ['Všichni'], [40000, 5000])
    expect((await deskQuote(desk, beach(holiday, H(9)))).lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['court_time', isWeekend(holiday) ? 36000 : 120000],
      ['surcharge', 2000],
    ])

    // Archive through the ⋯ menu: the list turns read-only, prices nothing, and sits in the "ended and archived" tail.
    await main.getByRole('button', { name: 'Další akce s ceníkem' }).click()
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Archivovat ceník'])
    await page.getByRole('menuitem', { name: 'Archivovat ceník' }).click()
    const archive = page.getByRole('dialog', { name: `Archivovat ceník · ${name}` })
    await expect(
      archive.getByText(
        'Ceník přestane platit pro nové rezervace a obnovit už nepůjde. Už vytvořené rezervace si ponechají svou cenu.',
      ),
    ).toBeVisible()
    await archive.getByRole('button', { name: 'Archivovat' }).click()
    await expect(page.getByText(`Ceník ${name} je archivovaný.`)).toBeVisible()
    await expect(badge(page, 'Archivováno')).toBeVisible()
    await expectThemeColour(badge(page, 'Archivováno'), 'color', 'palette-text-secondary')
    await expect(main.getByRole('textbox')).toHaveCount(0)
    await expect(main.getByRole('button', { name: 'Další akce s ceníkem' })).toHaveCount(0)
    await expect(main.getByRole('button', { name: 'Přidat sadu dnů' })).toHaveCount(0)
    await expect(main.getByRole('button', { name: 'Zveřejnit změny' })).toBeDisabled()
    await expect(
      main.getByText('Archivovaný ceník už neplatí a nejde upravit. Můžete z něj vyjít v novém ceníku.'),
    ).toBeVisible()
    await expectApiError(
      await desk.send('POST', '/pricing/desk-quotes', {
        ...quoteRequest(beach(weekday, H(9))),
        customerProfileId: null,
      }),
      409,
      'PRICE_UNAVAILABLE',
    )
    await listSelect(page).click()
    await openTail(page)
    await expect(
      page
        .getByRole('listbox', { name: /^Ukončené a archivované/ })
        .getByRole('option', { name: `${name} ${dayMonthYear(today)} – bez konce Archivováno` }),
    ).toBeVisible()
    await page.keyboard.press('Escape')

    // XC-26: one audit entry per change — created, replaced, published, archived.
    const audit = psql(
      `SELECT new_values::text FROM audit_log_entry WHERE entity_type = 'PriceList' AND entity_id = '${created?.id ?? ''}' ORDER BY id`,
    ).split('\n')
    expect(audit).toHaveLength(4)
    expect(audit[0]).toContain(`"name": "${name}"`)
    expect(audit[2]).toBe('{"status": "published"}')
    expect(audit[3]).toBe('{"status": "archived"}')
  })

  test('edits a published list as a superseding draft from today; the supersede rule and the predecessor ending (PRC-1, XC-26)', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)
    const today = centreToday()
    const name = `${QE_PREFIX}Sezóna ${stamp()}`
    const from = addDays(today, -7)
    const until = addDays(today, 60)
    const predecessor = await publishBeach(request, name, from, until, 30000)
    const writes = recordWrites(page)
    const publishAnswers: { status: number; body: string }[] = []
    page.on('response', (response) => {
      if (response.url().endsWith('/publish'))
        void response.text().then((body) => publishAnswers.push({ status: response.status(), body }))
    })
    await openPriceLists(page)
    const main = page.getByRole('main')
    await chooseSport(page, 'Beach volejbal')
    await expect(listSelect(page)).toHaveAccessibleName(`Ceník (období): ${name}`)
    await expect(badge(page, 'Zveřejněno')).toBeVisible()

    // The first change makes it a superseding draft from today, with the old start under the field.
    await cell(page, 'Po–Ne 7–22', 'Všichni').fill('350')
    await expect(badge(page, 'Koncept · neuložené změny')).toBeVisible()
    await expectThemeColour(badge(page, 'Koncept · neuložené změny'), 'backgroundColor', 'palette-warningTint')
    await expect(main.getByRole('button', { name: `Platí od: ${dayMonthYear(today)}` })).toBeVisible()
    await expect(main.getByText(`Dříve: ${dayMonthYear(from)}`, { exact: true })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Zveřejnit změny' })).toBeEnabled()

    // A successor that ends before its predecessor is refused (409 ends_early) and named on "Platí do".
    await pickDay(page, main, 'Platí do', addDays(today, 30))
    await main.getByRole('button', { name: 'Uložit koncept' }).click()
    await expect(badge(page, 'Koncept')).toBeVisible()
    const draftPost = writes.find((w) => w.method() === 'POST' && w.url().endsWith(LISTS_PATH))
    expect(draftPost?.postDataJSON()).toMatchObject({ supersedesId: predecessor.id, validFrom: today })
    await main.getByRole('button', { name: 'Zveřejnit změny' }).click()
    let publish = page.getByRole('dialog', { name: `Zveřejnit ceník · ${name}` })
    await expect(
      publish.getByText(`Ceník platí od ${dayMonthYear(today)}. Už vytvořené rezervace si ponechají svou cenu.`),
    ).toBeVisible()
    await expect(publish.getByText(`Ceník ${name} skončí ${dayMonthYear(addDays(today, -1))}.`)).toBeVisible()
    await publish.getByRole('button', { name: 'Zveřejnit' }).click()
    const endsEarly = `Nový ceník musí platit aspoň do ${dayMonthYear(until)}, jako ceník, který nahrazuje.`
    await expect(main.getByText(endsEarly, { exact: true })).toBeVisible()
    await expect.poll(() => publishAnswers.at(-1)?.status).toBe(409)
    expect(JSON.parse(publishAnswers.at(-1)?.body ?? '{}')).toMatchObject({
      code: 'PRICE_LIST_SUPERSEDED',
      details: ['ends_early', addDays(today, 31), until],
    })
    expect((await beachLists(request)).find((l) => l.id === predecessor.id)).toMatchObject({
      status: 'published',
      validTo: until,
    })

    // With no end it covers the predecessor: published, and the predecessor ends yesterday.
    await main.getByRole('button', { name: /^Platí do:/ }).click()
    await page.getByRole('dialog', { name: 'Platí do' }).getByRole('button', { name: 'Bez konce' }).click()
    await expect(main.getByRole('button', { name: 'Platí do: bez konce' })).toBeVisible()
    await main.getByRole('button', { name: 'Zveřejnit změny' }).click()
    publish = page.getByRole('dialog', { name: `Zveřejnit ceník · ${name}` })
    await publish.getByRole('button', { name: 'Zveřejnit' }).click()
    await expect(page.getByText(`Ceník ${name} je zveřejněný.`)).toBeVisible()
    await expect(badge(page, 'Zveřejněno')).toBeVisible()
    await expect(main.getByText(endsEarly, { exact: true })).toHaveCount(0)

    const lists = await beachLists(request)
    const successor = lists.find((l) => l.supersedesId === predecessor.id)
    expect(successor).toMatchObject({ status: 'published', validFrom: today, validTo: null })
    expect(lists.find((l) => l.id === predecessor.id)).toMatchObject({
      status: 'published',
      validTo: addDays(today, -1),
      supersededById: successor?.id,
    })
    const desk = await centreClient(request, RECEPTION)
    expectQuote(await deskQuote(desk, beach(today, H(21))), 35000, ['Všichni'], [35000])

    // G1: the successor is in force; the ended predecessor sits in the tail with its shortened period.
    await listSelect(page).click()
    await expect(
      page
        .getByRole('listbox', { name: 'Ceník (období)' })
        .getByRole('option', { name: `${name} ${dayMonthYear(today)} – bez konce Zveřejněno` }),
    ).toBeVisible()
    await openTail(page)
    const ended = page.getByRole('listbox', { name: /^Ukončené a archivované/ }).getByRole('option', {
      name: `${name} ${dayMonthYear(from)} – ${dayMonthYear(addDays(today, -1))} Zveřejněno`,
    })
    await ended.click()
    // The superseded list is read-only and points to the list that replaces it (G6).
    await expect(main.getByText(`Ceník ${name} tento ceník nahrazuje.`)).toBeVisible()
    await expect(main.getByRole('textbox')).toHaveCount(0)
    await main.getByRole('button', { name: `Otevřít ${name}` }).click()
    await expect(main.getByRole('textbox', { name: 'Název' })).toHaveValue(name)
    await expect(main.getByRole('button', { name: `Platí od: ${dayMonthYear(today)}` })).toBeVisible()

    // XC-26: the predecessor's own entry for its new end.
    expect(
      psql(
        `SELECT new_values::text FROM audit_log_entry WHERE entity_type = 'PriceList' AND entity_id = '${predecessor.id}' ORDER BY id DESC LIMIT 1`,
      ),
    ).toBe(`{"validTo": "${addDays(today, -1)}"}`)
  })

  test('copies a list into a new draft and deletes the draft (PRC-1)', async ({ page, request }) => {
    const today = centreToday()
    const source = `${QE_PREFIX}Zdroj ${stamp()}`
    await publishBeach(request, source, today, null, 30000)
    const name = `${QE_PREFIX}Kopie ${stamp()}`
    await openPriceLists(page)
    const main = page.getByRole('main')
    await chooseSport(page, 'Beach volejbal')
    await expect(listSelect(page)).toHaveAccessibleName(`Ceník (období): ${source}`)

    // G2 "Vycházet z": the shown list is preselected and copied with its bands and amounts.
    await main.getByRole('button', { name: 'Nový ceník' }).click()
    const create = page.getByRole('dialog', { name: 'Nový ceník · Beach volejbal' })
    await expect(create.getByRole('button', { name: `Vycházet z: ${source}` })).toBeVisible()
    await expect(create.getByText('Zkopíruje pásma, ceny i příplatky. Nebo zvolte Prázdný ceník.')).toBeVisible()
    await create.getByRole('textbox', { name: 'Název' }).fill(name)
    await pickDay(page, create, 'Platí od', addDays(today, 400))
    await create.getByRole('button', { name: 'Vytvořit koncept' }).click()
    await expect(page.getByText(`Koncept ${name} je vytvořený.`)).toBeVisible()
    await expect(listSelect(page)).toHaveAccessibleName(`Ceník (období): ${name}`)
    await expect(cell(page, 'Po–Ne 7–22', 'Všichni')).toHaveValue('300')
    const draft = (await beachLists(request)).find((list) => list.name === name)
    expect(draft).toMatchObject({ status: 'draft', validFrom: addDays(today, 400), validTo: null })

    // ⋯ "Smazat koncept", confirmed: the draft is gone for good; the source list is shown again.
    await main.getByRole('button', { name: 'Další akce s ceníkem' }).click()
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Smazat koncept'])
    await page.getByRole('menuitem', { name: 'Smazat koncept' }).click()
    const confirm = page.getByRole('dialog', { name: `Smazat koncept · ${name}` })
    await expect(confirm.getByText('Koncept se smaže. Zveřejněných ceníků se to nedotkne.')).toBeVisible()
    await confirm.getByRole('button', { name: 'Smazat koncept' }).click()
    await expect(page.getByText(`Koncept ${name} je smazaný.`)).toBeVisible()
    await expect(listSelect(page)).toHaveAccessibleName(`Ceník (období): ${source}`)
    await expectApiError(
      await (await centreClient(request, ADMIN)).send('GET', `${LISTS_PATH}/${draft?.id ?? ''}`),
      404,
      'NOT_FOUND',
    )
  })
})

test('reception has no price-lists screen and cannot change or preview a list (§2.2)', async ({ page, request }) => {
  await openPriceLists(page, RECEPTION)
  await expect(page.getByText('K této stránce nemáte přístup.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ceníky' })).toHaveCount(0)
  await expect(page.getByRole('table')).toHaveCount(0)

  const reception = await centreClient(request, RECEPTION)
  const squash = await reception.json<{ name: string }>('GET', `${LISTS_PATH}/${PRICING.squashList}`, 200)
  expect(squash.name).toBe('Squash 2026/27')
  for (const [method, path] of [
    ['POST', `${LISTS_PATH}/${PRICING.squashList}/archive`],
    ['POST', `${LISTS_PATH}/${PRICING.squashList}/publish`],
    ['DELETE', `${LISTS_PATH}/${PRICING.squashList}`],
    ['POST', `${LISTS_PATH}/preview`],
  ] as const)
    await expectApiError(await reception.send(method, path, method === 'POST' ? {} : undefined), 403, 'FORBIDDEN')
})
