import { type APIRequestContext, type APIResponse, expect, type Locator, type Page } from '@playwright/test'

import { accessToken, hostApi } from './stack.ts'

// Resources and opening hours (docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md) on the real stack.
// Seed: api `npm run seed` (design §9; ids from api/prisma/seed/catalogue.seed.ts CATALOGUE_IDS). Every row a spec
// creates is named with the QE prefix, so a spec can sweep what an interrupted earlier run left behind.

export const QE_PREFIX = 'QE '

const seedId = (kind: number, n: number) =>
  `ca7a0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

export const SEED = {
  squash: seedId(1, 1),
  badminton: seedId(1, 2),
  nohejbal: seedId(1, 6),
  padel: seedId(1, 3),
  tenis: seedId(1, 4),
  beach: seedId(1, 5),
  squashKurt1: seedId(2, 1),
  squashKurt2: seedId(2, 2),
  squashKurt4: seedId(2, 4),
  badmintonKurt1: seedId(2, 7),
  beachKurt1: seedId(2, 17),
  tenisKurt1: seedId(2, 13),
  tenisKurt3: seedId(2, 15),
  hriste: seedId(2, 19),
  squashRacket: seedId(3, 1),
  severTennis: seedId(1, 101),
  severCourt1: seedId(2, 101),
  squashKurt4Closure: seedId(6, 1),
} as const

const TIMEZONE = 'Europe/Prague'

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

// Keycloak refuses a second sign-in of one account within the same second (playwright.config.ts), so a token right
// after a browser sign-in of the same user may fail once; it is asked again after a pause.
const tokenFor = async (request: APIRequestContext, user: string, staff: boolean): Promise<string> => {
  const attempts = 4
  let failure: unknown
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await accessToken(request, user, { staff })
    } catch (error) {
      failure = error
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt))
    }
  }
  throw failure
}

// The api as a staff member of `slug` (direct grant with OTP; `staff: false` for a customer, no OTP), addressed to the
// centre's host like a browser on it; `user: null` sends no Authorization header.
export const centreClient = async (
  request: APIRequestContext,
  user: string | null,
  slug = 'jih',
  { staff = true } = {},
): Promise<CentreClient> => {
  const token = user === null ? null : await tokenFor(request, user, staff)
  return clientWithToken(request, token, slug)
}

// The same with a token the caller already has (an account made by the spec, whose password is not its name).
export const clientWithToken = (request: APIRequestContext, token: string | null, slug: string): CentreClient => {
  const send = (method: Method, path: string, data?: unknown) => {
    const { url, headers } = hostApi(`${slug}.localhost`, path)
    return request.fetch(url, {
      method,
      headers: token === null ? headers : { ...headers, authorization: `Bearer ${token}` },
      data,
    })
  }
  const json = async <T>(method: Method, path: string, status: number, data?: unknown): Promise<T> => {
    const response = await send(method, path, data)
    expect(response.status(), `${method} ${path} → ${await response.text()}`).toBe(status)
    return (await response.json()) as T
  }
  return { send, json }
}

export type CentreClient = {
  send: (method: Method, path: string, data?: unknown) => Promise<APIResponse>
  json: <T>(method: Method, path: string, status: number, data?: unknown) => Promise<T>
}

// The error code of an api answer, with the status checked.
export const expectApiError = async (response: APIResponse, status: number, code: string) => {
  const text = await response.text()
  expect(response.status(), text).toBe(status)
  expect((JSON.parse(text) as { code: string }).code).toBe(code)
}

// ---- Centre-local calendar (the web and the api never trust the browser's zone; neither does the spec) ----

// YYYY-MM-DD of `now` in the centre's zone.
export const centreToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    now,
  )

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`)

export const addDays = (iso: string, days: number) => {
  const date = utc(iso)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// ISO weekday, Monday = 1.
const weekdayOf = (iso: string) => ((utc(iso).getUTCDay() + 6) % 7) + 1

// The first `weekday` strictly after `iso`.
export const nextWeekday = (iso: string, weekday: number) => addDays(iso, ((weekday - weekdayOf(iso) + 6) % 7) + 1)

const parts = (iso: string) => iso.split('-').map(Number) as [number, number, number]

// "2. 11." — the screens' short local date.
export const dayMonth = (iso: string) => {
  const [, month, day] = parts(iso)
  return `${String(day)}. ${String(month)}.`
}

// "2. 11. 2026" — the closure dialog's date text.
export const dayMonthYear = (iso: string) => `${dayMonth(iso)} ${String(parts(iso)[0])}`

// The instant of a centre-local date and minute of the day (the api's single conversion, re-derived here from Intl).
export const centreInstant = (iso: string, minute: number) => {
  const [year, month, day] = parts(iso)
  const guess = Date.UTC(year, month - 1, day, 0, minute)
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, timeZoneName: 'longOffset' })
    .formatToParts(new Date(guess))
    .find((part) => part.type === 'timeZoneName')?.value
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(offset ?? '')
  const minutes = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0
  return new Date(guess - minutes * 60_000).toISOString()
}

// "7:00–22:00" for an instant range, in the centre's zone.
export const localRange = (startsAt: string, endsAt: string) => {
  const time = (iso: string) =>
    new Intl.DateTimeFormat('cs-CZ', { timeZone: TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
  return `${time(startsAt)}–${time(endsAt)}`
}

// A calendar day's cell as the pickers name it ("14. listopadu"), in the month grid of `iso` (no paging).
export const dayCell = (popup: Locator, iso: string) => {
  const [year, month, day] = parts(iso)
  const monthName = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(year, month - 1, 15)),
  )
  const dayName = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long' }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  )
  const grid = popup.getByRole('grid', { name: new RegExp(monthName, 'i') })
  return { grid, cell: grid.getByRole('gridcell', { name: dayName, exact: true }) }
}

// Pages the open calendar in `popup` forward to the month of `iso` and clicks the day.
const clickDay = async (popup: Locator, iso: string) => {
  const { grid, cell } = dayCell(popup, iso)
  for (let step = 0; step < 24 && !(await grid.isVisible()); step += 1) {
    await popup.getByRole('button', { name: 'Další měsíc' }).click()
  }
  await cell.click()
}

// Picks `iso` in a DatePickerField (`label`): opens the month calendar, pages forward to the month and clicks the day.
export const pickDate = async (page: Page, scope: Locator, label: string, iso: string) => {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  const popup = page.getByRole('dialog', { name: label })
  await clickDay(popup, iso)
  await expect(popup).toBeHidden()
}

// Picks a yearly day in a day-and-month field (`label`): opens its calendar, switches to the months from the header,
// picks the month ("duben"), then the day ("1. dubna").
export const pickDayMonth = async (page: Page, scope: Locator, label: string, month: string, day: string) => {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  const popup = page.getByRole('dialog', { name: label })
  await popup.getByRole('button', { name: /, vybrat měsíc$/ }).click()
  await popup.getByRole('radio', { name: month, exact: true }).click()
  await popup.getByRole('gridcell', { name: day, exact: true }).click()
  await expect(popup).toBeHidden()
}

// Picks days in a DateRangePickerField opened from `label` ("Od – datum"): the admin range picker "Vyberte datum"
// (screen-component-date-picker), each of `days` clicked in turn (the first sets the start, the second the end), then
// "Použít". `inspect` sees the picker as it opened, before any click.
export const pickRange = async (
  page: Page,
  scope: Locator,
  label: string,
  days: readonly string[],
  inspect?: (popup: Locator) => Promise<void>,
) => {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click()
  const popup = page.getByRole('dialog', { name: 'Vyberte datum' })
  await expect(popup).toBeVisible()
  await inspect?.(popup)
  for (const iso of days) await clickDay(popup, iso)
  await popup.getByRole('button', { name: 'Použít' }).click()
  await expect(popup).toBeHidden()
}

// ---- Theme (CLAUDE.md "FE visual fidelity" 4: token-styled elements resolve to `--mui-*` custom properties) ----

// `property` of `locator` equals the colour the theme variable `--mui-<variable>` resolves to on the page.
export const expectThemeColour = async (locator: Locator, property: 'color' | 'backgroundColor', variable: string) => {
  const [actual, expected] = await locator.evaluate(
    (element, [prop, name]) => {
      const probe = document.createElement('i')
      probe.style.color = `var(--mui-${name})`
      document.body.append(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      return [getComputedStyle(element)[prop as 'color'], resolved] as const
    },
    [property, variable] as const,
  )
  expect(expected, `--mui-${variable} is defined`).not.toBe('')
  expect(actual, `${property} = --mui-${variable}`).toBe(expected)
}

// The track of a ToggleSwitch, whose colour shows the on state (mockup .toggle).
export const switchTrack = (control: Locator) => control.locator('xpath=../../span[contains(@class,"MuiSwitch-track")]')
