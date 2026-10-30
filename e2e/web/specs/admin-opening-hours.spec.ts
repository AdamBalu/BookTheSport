import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'

import {
  addDays,
  centreClient,
  centreInstant,
  centreToday,
  dayCell,
  dayMonth,
  dayMonthYear,
  expectApiError,
  expectThemeColour,
  nextWeekday,
  pickDate,
  pickRange,
  QE_PREFIX,
  SEED,
  switchTrack,
} from '../support/catalogue.ts'
import { psql } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// screen-admin-opening-hours "Otevírací doba" (docs/superpowers/plans/2026-10-30-resources-opening-hours.md, QE;
// design §10 QE, §10.1) on the real stack as test-centre-admin: the weekly hours and an upcoming version (RES-2,
// ADR-0036 draft), exceptions for the centre and one court, a court that follows the centre (G7), closures over
// midnight with the overlap error (RES-2, RES-7) and the audit rows of a mutation (XC-26). Every exception and closure
// the spec creates carries the QE prefix and is deleted again; upcoming centre versions are removed.
//
// RES-7 on this card: the closure is stored and nothing is cancelled; the affected-bookings count is 0 because no
// booking table exists yet. Flagging bookings and e-mailing customers are pending customer-booking (design §1.1) and
// are not asserted here.

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'

type Schedule = { id: string; validFrom: string; days: { weekday: number; ranges: { closesMinute: number }[] }[] }
type Schedules = { current: Schedule | null; upcoming: Schedule[] }
type Exception = { id: string; reason: string; resourceId: string | null; dateFrom: string }
type Closure = {
  id: string
  resourceId: string
  reason: string
  startsAt: string
  endsAt: string
  startsOn: string
  startsAtMinute: number
  endsOn: string
  endsAtMinute: number
  affectedBookingCount: number
}
type Page200<T> = { data: T[] }

const stamp = () => Date.now().toString(36)

// Deletes the QE exceptions and closures an interrupted run left, and every upcoming centre version (the seed has none).
const sweep = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  const exceptions = await api.json<Page200<Exception>>('GET', '/opening-hours/exceptions?pageSize=200', 200)
  for (const exception of exceptions.data.filter((e) => e.reason.startsWith(QE_PREFIX)))
    expect((await api.send('DELETE', `/opening-hours/exceptions/${exception.id}`)).status()).toBe(204)
  const closures = await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)
  for (const closure of closures.data.filter((c) => c.reason.startsWith(QE_PREFIX)))
    expect((await api.send('DELETE', `/resource-closures/${closure.id}`)).status()).toBe(204)
  const schedules = await api.json<Schedules>('GET', '/opening-hours/schedules', 200)
  for (const version of schedules.upcoming)
    expect((await api.send('DELETE', `/opening-hours/schedules/${version.id}`)).status()).toBe(204)
}

const openHours = async (page: Page) => {
  await page.goto(centreUrl('jih', '/admin/opening-hours'))
  await signInStaff(page, ADMIN)
  await page.waitForURL(centreUrl('jih', '/admin/opening-hours'))
  await expect(page.getByRole('heading', { level: 1, name: 'Otevírací doba' })).toBeVisible()
}

// A list date as the screen writes it: "17. 11." in the centre's current year, else with the year.
const listDate = (iso: string) => (iso.slice(0, 4) === centreToday().slice(0, 4) ? dayMonth(iso) : dayMonthYear(iso))

// The range picker as it opens on a new closure: the centre's today marked (aria-current), the days before it disabled
// and no earlier month to page to.
const expectPastDisabled = async (popup: Locator) => {
  const today = centreToday()
  await expect(dayCell(popup, today).cell).toHaveAttribute('aria-current', 'date')
  await expect(dayCell(popup, today).cell).toBeEnabled()
  const yesterday = addDays(today, -1)
  if (yesterday.slice(0, 7) === today.slice(0, 7)) await expect(dayCell(popup, yesterday).cell).toBeDisabled()
  await expect(popup.getByRole('button', { name: 'Předchozí měsíc' })).toBeDisabled()
}

const WEEK = [
  ['Pondělí', '7:00', '22:00'],
  ['Úterý', '7:00', '22:00'],
  ['Středa', '7:00', '22:00'],
  ['Čtvrtek', '7:00', '22:00'],
  ['Pátek', '7:00', '22:00'],
  ['Sobota', '8:00', '22:00'],
  ['Neděle', '8:00', '22:00'],
] as const

const expectWeek = async (week: Locator, { disabled }: { disabled: boolean }) => {
  for (const [day, from, to] of WEEK) {
    await expect(week.getByRole('switch', { name: day, exact: true })).toBeChecked()
    const opens = week.getByRole('textbox', { name: `${day} od` })
    await expect(opens).toHaveValue(from)
    await expect(week.getByRole('textbox', { name: `${day} do` })).toHaveValue(to)
    if (disabled) await expect(opens).toBeDisabled()
    else await expect(opens).toBeEnabled()
  }
}

test.describe('Otevírací doba as the centre admin', () => {
  test.beforeAll(async ({ request }) => {
    await sweep(request)
  })
  test.afterEach(async ({ request }) => {
    await sweep(request)
  })

  test('shows the week 7–22 / 8–22, the seeded exceptions and the seeded closure (RES-2)', async ({
    page,
    request,
  }) => {
    await openHours(page)
    const main = page.getByRole('main')
    await expect(main.getByText('Platí pro rezervace online i na recepci')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Otevírací doba pro: Celé centrum' })).toBeVisible()
    const week = main.getByRole('form', { name: 'Týdenní rozvrh' })
    await expect(week.getByRole('button', { name: `Platí od: ${dayMonthYear(centreToday())}` })).toBeVisible()
    await expectWeek(week, { disabled: false })
    await expect(
      week.getByText('Změna platí od zvoleného dne. Dřívější dny ani existující rezervace se nemění.'),
    ).toBeVisible()
    await expect(main.getByRole('button', { name: 'Uložit změny' })).toBeDisabled()

    const exceptions = main.getByRole('region', { name: 'Výjimky' })
    const today = centreToday()
    // The seed's dated rows (design §9); each is listed until its day has passed.
    if (today <= '2026-11-17') {
      const holiday = exceptions.getByRole('button', {
        name: `${listDate('2026-11-17')} · Státní svátek Změněná doba 8:00–20:00 8–20`,
      })
      await expect(holiday).toBeVisible()
      await expectThemeColour(holiday.getByText('8–20', { exact: true }), 'color', 'palette-warning-main')
      await expectThemeColour(holiday.getByText('8–20', { exact: true }), 'backgroundColor', 'palette-warningTint')
    }
    if (today <= '2027-01-01') {
      const newYear = exceptions.getByRole('button', { name: '1. 1. 2027 · Nový rok Celé centrum Zavřeno' })
      await expect(newYear).toBeVisible()
      await expectThemeColour(newYear.getByText('Zavřeno', { exact: true }), 'color', 'palette-error-main')
    }

    // The seeded closure: Squash Kurt 4, next Wednesday (from the seed run) 15:00–18:00, "Oprava podlahy".
    const api = await centreClient(request, ADMIN)
    const seeded = (await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)).data.find(
      (c) => c.id === SEED.squashKurt4Closure,
    )
    expect(seeded, 're-seed so the seeded closure lies in the future').toBeDefined()
    const closures = main.getByRole('region', { name: 'Uzavření kurtů' })
    const seededRow = closures.getByRole('button', {
      name: `Squash · Kurt 4 ${listDate(seeded?.startsOn ?? '')} 15:00–18:00 · Oprava podlahy Oprava`,
    })
    await expect(seededRow).toBeVisible()
    await expectThemeColour(seededRow.getByText('Oprava', { exact: true }), 'color', 'palette-text-secondary')

    // Fidelity: the on switches in the accent, 44 px targets, nothing scrolls sideways.
    await expectThemeColour(
      switchTrack(week.getByRole('switch', { name: 'Pondělí', exact: true })),
      'backgroundColor',
      'palette-primary-main',
    )
    for (const control of [
      main.getByRole('button', { name: /^Otevírací doba pro/ }),
      week.getByRole('button', { name: /^Platí od/ }),
      // A time cell: the input inside its 44 px field (a tap anywhere on the field focuses it).
      week.getByRole('textbox', { name: 'Pondělí od' }).locator('..'),
      exceptions.getByRole('button', { name: 'Přidat výjimku' }),
      closures.getByRole('button', { name: 'Uzavřít kurt' }),
      seededRow,
    ])
      await expectMinTarget(control)
    await expectNoHorizontalScroll(page)
  })

  test('saves an upcoming version from next Monday and deletes it; today stays (RES-2, ADR-0036)', async ({
    page,
    request,
  }) => {
    const monday = nextWeekday(centreToday(), 1)
    await openHours(page)
    const main = page.getByRole('main')
    const week = main.getByRole('form', { name: 'Týdenní rozvrh' })
    await pickDate(page, week, 'Platí od', monday)
    await expect(week.getByRole('button', { name: `Platí od: ${dayMonthYear(monday)}` })).toBeVisible()
    await week.getByRole('textbox', { name: 'Neděle do' }).fill('21:00')
    await main.getByRole('button', { name: 'Uložit změny' }).click()
    await expect(page.getByText('Rozvrh je uložený.')).toBeVisible()

    // Back on today's version, with the note of the upcoming one (G6).
    await expect(week.getByRole('textbox', { name: 'Neděle do' })).toHaveValue('22:00')
    await expect(week.getByText(`Od ${dayMonth(monday)} platí nový rozvrh`)).toBeVisible()
    const api = await centreClient(request, ADMIN)
    const saved = await api.json<Schedules>('GET', '/opening-hours/schedules', 200)
    expect(saved.upcoming.map((v) => v.validFrom)).toEqual([monday])
    expect(saved.current?.days.find((d) => d.weekday === 7)?.ranges[0]?.closesMinute).toBe(1320)
    expect(saved.upcoming[0]?.days.find((d) => d.weekday === 7)?.ranges[0]?.closesMinute).toBe(1260)

    // G6-upcoming: opened with its badge and the delete action.
    await week.getByRole('button', { name: 'Zobrazit', exact: true }).click()
    await expect(week.getByText('Nadcházející', { exact: true })).toBeVisible()
    await expect(week.getByRole('textbox', { name: 'Neděle do' })).toHaveValue('21:00')
    await week.getByRole('button', { name: 'Smazat nadcházející rozvrh' }).click()
    await expect(page.getByText('Nadcházející rozvrh je smazaný.')).toBeVisible()
    await expect(week.getByText(`Od ${dayMonth(monday)} platí nový rozvrh`)).toBeHidden()
    expect((await api.json<Schedules>('GET', '/opening-hours/schedules', 200)).upcoming).toEqual([])
  })

  test('adds and deletes a court exception, each audited once (RES-2, XC-26)', async ({ page, request }) => {
    const day = addDays(centreToday(), 9)
    const reason = `${QE_PREFIX}kurt zavřen ${stamp()}`
    await openHours(page)
    const exceptions = page.getByRole('region', { name: 'Výjimky' })
    await exceptions.getByRole('button', { name: 'Přidat výjimku' }).click()
    const dialog = page.getByRole('dialog', { name: 'Přidat výjimku' })
    await pickDate(page, dialog, 'Datum od', day)
    await pickDate(page, dialog, 'Datum do', day)
    await dialog.getByRole('button', { name: /^Platí pro:/ }).click()
    await page.getByRole('listbox', { name: 'Platí pro' }).getByRole('option', { name: 'Squash · Kurt 5' }).click()
    await expect(dialog.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'Zavřeno' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await dialog.getByRole('textbox', { name: 'Název' }).fill(reason)
    await dialog.getByRole('button', { name: 'Uložit' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Výjimka je uložená.')).toBeVisible()

    const row = exceptions.getByRole('button', { name: `${listDate(day)} · ${reason} Squash · Kurt 5 Zavřeno` })
    await expect(row).toBeVisible()
    const api = await centreClient(request, ADMIN)
    const created = (
      await api.json<Page200<Exception>>('GET', '/opening-hours/exceptions?pageSize=200', 200)
    ).data.find((e) => e.reason === reason)
    expect(created).toMatchObject({ dateFrom: day })

    // XC-26: one audit entry per mutation, by the staff member, no personal data.
    const audit = () =>
      psql(
        `SELECT actor_kind, actor_account_id IS NOT NULL, old_values IS NULL, new_values IS NULL FROM audit_log_entry ` +
          `WHERE entity_type = 'OpeningException' AND entity_id = '${created?.id ?? ''}' ORDER BY id`,
      )
        .split('\n')
        .filter(Boolean)
    expect(audit()).toEqual(['staff|t|t|f'])
    const keys = psql(
      `SELECT string_agg(k, ',' ORDER BY k) FROM audit_log_entry, jsonb_object_keys(new_values) k ` +
        `WHERE entity_type = 'OpeningException' AND entity_id = '${created?.id ?? ''}'`,
    )
    expect(keys.split(',')).toEqual(
      ['dateFrom', 'dateTo', 'kind', 'opensMinute', 'reason', 'resourceId', 'closesMinute'].sort(),
    )

    await row.click()
    const edit = page.getByRole('dialog', { name: 'Upravit výjimku' })
    await expect(edit.getByRole('button', { name: 'Platí pro: Squash · Kurt 5' })).toBeVisible()
    await edit.getByRole('button', { name: 'Smazat' }).click()
    await expect(page.getByText('Výjimka je smazaná.')).toBeVisible()
    await expect(row).toBeHidden()
    expect(audit()).toEqual(['staff|t|t|f', 'staff|t|f|t'])
  })

  test('closes a court over midnight, refuses an overlapping closure, then removes it (RES-2, RES-7)', async ({
    page,
    request,
  }) => {
    const from = addDays(centreToday(), 15)
    const to = addDays(from, 1)
    const reason = `${QE_PREFIX}přes půlnoc ${stamp()}`
    await openHours(page)
    const closures = page.getByRole('region', { name: 'Uzavření kurtů' })

    const fillClosure = async (inspect?: (popup: Locator) => Promise<void>) => {
      await closures.getByRole('button', { name: 'Uzavřít kurt' }).click()
      const dialog = page.getByRole('dialog', { name: 'Uzavřít kurt' })
      await dialog.getByRole('button', { name: /^Kurt:/ }).click()
      await page.getByRole('listbox', { name: 'Kurt' }).getByRole('option', { name: 'Squash · Kurt 3' }).click()
      await pickRange(page, dialog, 'Od – datum', [from, to], inspect)
      await dialog.getByRole('textbox', { name: 'Od – čas' }).fill('22:00')
      await dialog.getByRole('textbox', { name: 'Do – čas' }).fill('2:00')
      await dialog.getByRole('group', { name: 'Důvod' }).getByRole('button', { name: 'Jiné' }).click()
      await dialog.getByRole('textbox', { name: 'Popis důvodu' }).fill(reason)
      return dialog
    }

    // A new closure starts on the centre's today; the picker opens on it (aria-current), earlier days are disabled.
    const dialog = await fillClosure(expectPastDisabled)
    await expect(dialog.getByRole('button', { name: `Od – datum: ${dayMonthYear(from)}` })).toBeVisible()
    await expect(dialog.getByRole('button', { name: `Do – datum: ${dayMonthYear(to)}` })).toBeVisible()
    await expect(dialog.getByText('Do konce dne zadejte 24:00.')).toBeVisible()
    // RES-7: no booking lies under it (0 affected), so the impact banner stays hidden.
    await page.waitForTimeout(600)
    await expect(dialog.getByText(/V tomto čase/)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Uzavřít kurt' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Kurt je uzavřený.')).toBeVisible()
    const row = closures.getByRole('button', {
      name: `Squash · Kurt 3 ${listDate(from)} 22:00 – ${listDate(to)} 2:00 · ${reason} Jiné`,
    })
    await expect(row).toBeVisible()

    // Stored as exact instants (centre-local 22:00 → 2:00 next day), nothing affected.
    const api = await centreClient(request, ADMIN)
    const stored = (await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)).data.find(
      (c) => c.reason === reason,
    )
    expect(stored).toMatchObject({
      startsAt: centreInstant(from, 22 * 60),
      endsAt: centreInstant(to, 2 * 60),
      startsOn: from,
      startsAtMinute: 1320,
      endsOn: to,
      endsAtMinute: 120,
      affectedBookingCount: 0,
    })
    const impact = await api.json<{ affectedBookingCount: number }>(
      'GET',
      `/resource-closures/impact?resourceId=${stored?.resourceId ?? ''}&startsOn=${from}&startsAtMinute=1320&endsOn=${to}&endsAtMinute=120`,
      200,
    )
    expect(impact.affectedBookingCount).toBe(0)
    // Nothing to cancel: there is no booking table until customer-booking (RES-7 flag and e-mail pending there).
    expect(psql(`SELECT coalesce(to_regclass('public.booking')::text, 'none')`)).toBe('none')
    expect(
      psql(
        `SELECT count(*) FROM audit_log_entry WHERE entity_type = 'ResourceClosure' AND entity_id = '${stored?.id ?? ''}'`,
      ),
    ).toBe('1')

    // The same window again: the inline overlap error at Od (its day and time marked), the dialog stays open.
    const duplicate = await fillClosure()
    await duplicate.getByRole('button', { name: 'Uzavřít kurt' }).click()
    const overlap = duplicate
      .getByRole('group', { name: 'Od', exact: true })
      .getByText('Kurt je v tomto čase už uzavřený.')
    await expect(overlap).toBeVisible()
    await expectThemeColour(overlap, 'color', 'palette-error-main')
    await expect(duplicate.getByRole('textbox', { name: 'Od – čas' })).toHaveAttribute('aria-invalid', 'true')
    await expect(duplicate.getByRole('button', { name: /^Od – datum:/ })).toHaveAttribute('aria-invalid', 'true')
    await duplicate.getByRole('button', { name: 'Zrušit' }).click()
    await expect(duplicate).toBeHidden()
    expect(
      (await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)).data.filter(
        (c) => c.reason === reason,
      ),
    ).toHaveLength(1)

    // G9: the edit state shows its days and times, and removes it.
    await row.click()
    const edit = page.getByRole('dialog', { name: 'Uzavření kurtu' })
    await expect(edit.getByRole('button', { name: `Od – datum: ${dayMonthYear(from)}` })).toBeVisible()
    await expect(edit.getByRole('textbox', { name: 'Od – čas' })).toHaveValue('22:00')
    await expect(edit.getByRole('button', { name: `Do – datum: ${dayMonthYear(to)}` })).toBeVisible()
    await expect(edit.getByRole('textbox', { name: 'Do – čas' })).toHaveValue('2:00')
    await edit.getByRole('button', { name: 'Odstranit uzavření' }).click()
    await expect(page.getByText('Uzavření je odstraněné.')).toBeVisible()
    await expect(row).toBeHidden()
    expect(
      (await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)).data.find(
        (c) => c.reason === reason,
      ),
    ).toBeUndefined()
  })

  test('closes a court until 24:00 and shows it as the day’s end again (RES-2)', async ({ page, request }) => {
    const day = addDays(centreToday(), 16)
    const reason = `${QE_PREFIX}do půlnoci ${stamp()}`
    await openHours(page)
    const closures = page.getByRole('region', { name: 'Uzavření kurtů' })
    await closures.getByRole('button', { name: 'Uzavřít kurt' }).click()
    const dialog = page.getByRole('dialog', { name: 'Uzavřít kurt' })
    await dialog.getByRole('button', { name: /^Kurt:/ }).click()
    await page.getByRole('listbox', { name: 'Kurt' }).getByRole('option', { name: 'Squash · Kurt 5' }).click()
    // One day: the start clicked twice.
    await pickRange(page, dialog, 'Od – datum', [day, day])
    await dialog.getByRole('textbox', { name: 'Od – čas' }).fill('18:00')
    await dialog.getByRole('textbox', { name: 'Do – čas' }).fill('24:00')
    await dialog.getByRole('textbox', { name: 'Popis důvodu' }).fill(reason)
    await dialog.getByRole('button', { name: 'Uzavřít kurt' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Kurt je uzavřený.')).toBeVisible()
    const row = closures.getByRole('button', {
      name: `Squash · Kurt 5 ${listDate(day)} 18:00–24:00 · ${reason} Oprava`,
    })
    await expect(row).toBeVisible()

    // The api keeps the end as the next day's 0:00.
    const api = await centreClient(request, ADMIN)
    const stored = (await api.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)).data.find(
      (c) => c.reason === reason,
    )
    expect(stored).toMatchObject({
      startsAt: centreInstant(day, 18 * 60),
      endsAt: centreInstant(addDays(day, 1), 0),
      startsOn: day,
      startsAtMinute: 1080,
    })

    await row.click()
    const edit = page.getByRole('dialog', { name: 'Uzavření kurtu' })
    await expect(edit.getByRole('button', { name: `Do – datum: ${dayMonthYear(day)}` })).toBeVisible()
    await expect(edit.getByRole('textbox', { name: 'Do – čas' })).toHaveValue('24:00')
    await edit.getByRole('button', { name: 'Odstranit uzavření' }).click()
    await expect(page.getByText('Uzavření je odstraněné.')).toBeVisible()
    await expect(row).toBeHidden()
  })

  test('a court without its own hours follows the centre (G7)', async ({ page, request }) => {
    await openHours(page)
    await page.getByRole('button', { name: /^Otevírací doba pro/ }).click()
    await page.getByRole('option', { name: 'Squash · Kurt 2' }).click()
    const week = page.getByRole('form', { name: 'Týdenní rozvrh' })
    const own = week.getByRole('switch', { name: /^Vlastní otevírací doba/ })
    await expect(own).not.toBeChecked()
    await expect(week.getByText('Řídí se otevírací dobou centra')).toBeVisible()
    await expectWeek(week, { disabled: true })

    const api = await centreClient(request, ADMIN)
    const court = await api.json<Schedules>('GET', `/opening-hours/schedules?resourceId=${SEED.squashKurt2}`, 200)
    expect(court.current === null || (court.current as unknown as { usesCentreHours: boolean }).usesCentreHours).toBe(
      true,
    )
  })
})

test.describe('opening hours api on the real stack (design §10.1)', () => {
  test('reception reads hours and closures but cannot change them', async ({ request }) => {
    const reception = await centreClient(request, RECEPTION)
    const schedules = await reception.json<Schedules>('GET', '/opening-hours/schedules', 200)
    expect(schedules.current?.days.map((d) => d.ranges)).toEqual([
      ...Array.from({ length: 5 }, () => [{ opensMinute: 420, closesMinute: 1320 }]),
      [{ opensMinute: 480, closesMinute: 1320 }],
      [{ opensMinute: 480, closesMinute: 1320 }],
    ])
    const closures = await reception.json<Page200<Closure>>('GET', '/resource-closures?pageSize=200', 200)
    expect(closures.data.find((c) => c.id === SEED.squashKurt4Closure)).toMatchObject({ reason: 'Oprava podlahy' })

    for (const [method, path] of [
      ['PUT', '/opening-hours/schedules'],
      ['POST', '/opening-hours/exceptions'],
      ['POST', '/resource-closures'],
      ['DELETE', `/resource-closures/${SEED.squashKurt4Closure}`],
    ] as const)
      await expectApiError(await reception.send(method, path, method === 'DELETE' ? undefined : {}), 403, 'FORBIDDEN')
  })

  test("sever's court on the jih host answers 404; past and inverted windows are refused (XC-3)", async ({
    request,
  }) => {
    const api = await centreClient(request, ADMIN)
    const tomorrow = addDays(centreToday(), 1)
    const closure = (overrides: Record<string, unknown>) => ({
      resourceId: SEED.squashKurt1,
      startsOn: tomorrow,
      startsAtMinute: 600,
      endsOn: tomorrow,
      endsAtMinute: 660,
      reasonKind: 'repair',
      reason: `${QE_PREFIX}odmítnuté`,
      ...overrides,
    })
    await expectApiError(
      await api.send('GET', `/opening-hours/schedules?resourceId=${SEED.severCourt1}`),
      404,
      'NOT_FOUND',
    )
    await expectApiError(
      await api.send('POST', '/resource-closures', closure({ resourceId: SEED.severCourt1 })),
      404,
      'NOT_FOUND',
    )
    await expectApiError(
      await api.send('POST', '/resource-closures', closure({ startsOn: '2026-01-05', endsOn: '2026-01-05' })),
      400,
      'INVALID_TIME_WINDOW',
    )
    await expectApiError(
      await api.send('POST', '/resource-closures', closure({ endsAtMinute: 540 })),
      400,
      'INVALID_TIME_WINDOW',
    )
    await expectApiError(
      await api.send('POST', '/resource-closures', closure({ centreId: SEED.squash })),
      400,
      'VALIDATION_FAILED',
    )
  })
})
