import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  type APIRequestContext,
  type Browser,
  chromium,
  expect,
  type Page,
  type Request,
  test as base,
} from '@playwright/test'

import { devTotpSecret, totp } from '../../support/totp.ts'
import { type CentreClient, centreClient, centreToday } from './catalogue.ts'
import { psql } from './db.ts'
import { keycloakTurn } from './keycloak-turn.ts'
import { qrClip } from './qrVideo.ts'
import { dayOf } from './reception.ts'
import { centreUrl, KEYCLOAK_AUTH_URL, signInStaff } from './stack.ts'

// Check-in (docs/superpowers/specs/2026-10-30-check-in-design.md) on the real stack. These flows write check-ins, sweeps
// and rule changes on the seed's own bookings, so they run only against a throwaway database, never the shared dev one:
//
//   a new database owned by bookthesport; api/.env points DATABASE_URL, MIGRATION_DATABASE_URL and PLATFORM_DATABASE_URL
//   at it; prisma migrate deploy; npm run seed; npx nest build; node dist/main.js on a free port; vite with API_PROXY_TARGET at that port.
//   E2E_PG_DATABASE=<it> E2E_BROWSER_CHANNEL=chrome npm run test:web -- check-in self-check-in
//
// Nothing here leans on the hour of the run: a test first moves the bookings it needs next to the api's own clock
// (`arrange`), and the suite passes on the real clock before opening too. To seed inside opening hours all the same,
// seed and serve through scripts/shifted-clock.ts with SHIFT_MS and pass the same offset as E2E_CLOCK_SHIFT_MS (backwards
// only, so real Keycloak tokens never look expired). E2E_API_LOG names the api's log for the logging check.

const DATABASE = process.env.E2E_PG_DATABASE
export const THROWAWAY = DATABASE !== undefined && DATABASE !== 'bookthesport'
export const THROWAWAY_ONLY = 'Check-in flows write: set E2E_PG_DATABASE to a throwaway database (support/check-in.ts).'

const SHIFT_MS = Number(process.env.E2E_CLOCK_SHIFT_MS ?? 0)
const API_DIR = fileURLToPath(new URL('../../../api', import.meta.url))
const PRELOAD = fileURLToPath(new URL('../../scripts/shifted-clock.ts', import.meta.url)).replace(/\\/g, '/')
const SEED_TIMEOUT_MS = 150_000
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const QUICK_LOGIN_WAIT_MS = 1100
const OTP_STEP_MS = 30_000

const booking = (n: number) => `bec10000-0000-4000-8000-${String(n).padStart(12, '0')}`
const profile = (n: number) => `c2000000-0000-4000-8000-000000000${String(n)}`

export const K = {
  k1: booking(1),
  k2: booking(2),
  k3: booking(3),
  k4Kurt3: booking(4),
  k4Kurt4: booking(5),
  k5: booking(6),
  k6: booking(7),
  s1: booking(101),
  s2: booking(102),
  s3: booking(103),
} as const

export const PROFILE = {
  jana: profile(101),
  vojtech: profile(501),
  filip: profile(502),
  lenka: profile(503),
} as const

const SEEDED_STATUS: Readonly<Record<string, string>> = {
  [K.k3]: 'confirmed_unpaid',
  [K.k6]: 'confirmed_unpaid',
  [K.s3]: 'confirmed_unpaid',
}

const CLOCK_SCRIPT = `{
  const Real = Date;
  class Shifted extends Real {
    constructor(...args) {
      if (args.length === 0) super(Real.now() + ${String(SHIFT_MS)});
      else super(...args);
    }
    static now() {
      return Real.now() + ${String(SHIFT_MS)};
    }
  }
  window.Date = Shifted;
}`

// The browser's clock moves with the api's, so "today" in the page and in the answers agree.
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(CLOCK_SCRIPT)
    await use(context)
  },
})

// The seed and the cron job read api/.env (a stack's own: E2E_API_ENV_FILE): they run only when that names the same
// throwaway database as the specs.
const API_ENV_FILE = process.env.E2E_API_ENV_FILE ?? `${API_DIR}/.env`
const assertApiOnThrowaway = () => {
  const urls = readFileSync(API_ENV_FILE, 'utf8').match(/^(MIGRATION_)?DATABASE_URL=.*$/gm) ?? []
  if (!THROWAWAY || urls.length === 0 || urls.some((url) => !url.trim().endsWith(`/${String(DATABASE)}`))) {
    throw new Error(`api/.env must point at ${String(DATABASE)}, never the shared dev database.`)
  }
}

const clockEnv = () => ({ ...process.env, SHIFT_MS: String(SHIFT_MS), NODE_OPTIONS: `--require "${PRELOAD}"` })

// The seed again, on the same clock as the api: every K booking, the rules, K2's membership and the seeded debts return.
export const reseedCheckIn = () => {
  test.setTimeout(240_000)
  assertApiOnThrowaway()
  execFileSync('npm', ['run', 'seed'], {
    cwd: API_DIR,
    shell: true,
    stdio: 'pipe',
    timeout: SEED_TIMEOUT_MS,
    env: clockEnv(),
  })
}

// The real booking-complete cron job on the same clock (design §5.4), from the api's build.
export const runSweep = () => {
  assertApiOnThrowaway()
  execFileSync('node', [`--env-file=${API_ENV_FILE}`, 'dist/cron/booking-complete.js'], {
    cwd: API_DIR,
    stdio: 'pipe',
    timeout: SEED_TIMEOUT_MS,
    env: clockEnv(),
  })
}

export const serverNow = async (client: CentreClient, activityId?: string) =>
  new Date((await dayOf(client, centreToday(), activityId)).serverNow)

const inList = (ids: readonly string[]) => ids.map((id) => `'${id}'`).join(', ')

// K2's Studenti membership as the seed wrote it: ended 30 days ago, inside the 365 days the reason looks back; any later
// row a re-verification added is revoked.
const resetExpiredStudent = (now: Date) => {
  const first = `(SELECT id FROM pricing_group_membership WHERE customer_profile_id = '${PROFILE.vojtech}' ORDER BY id LIMIT 1)`
  const day = (days: number) => new Date(now.getTime() + days * DAY_MS).toISOString().slice(0, 10)
  psql(`
UPDATE pricing_group_membership SET revoked_at = '${now.toISOString()}' WHERE customer_profile_id = '${PROFILE.vojtech}' AND id <> ${first};
UPDATE pricing_group_membership SET source = 'desk_verified', valid_from = '${day(-400)}', valid_until = '${day(-30)}',
  revoked_at = NULL WHERE id = ${first};`)
}

// The bookings as the seed wrote them and next to the api's clock: `fromMinutes` after now (negative: already running),
// `minutes` long, with no live attendance. Their rows are the seed's and the database is a throwaway one.
export const arrange = async (
  client: CentreClient,
  ids: readonly string[],
  { fromMinutes = 10, minutes = 60, activityId }: { fromMinutes?: number; minutes?: number; activityId?: string } = {},
) => {
  const now = await serverNow(client, activityId)
  const starts = new Date(now.getTime() + fromMinutes * MINUTE_MS)
  const ends = new Date(starts.getTime() + minutes * MINUTE_MS)
  psql(`UPDATE checkin_attendance SET deleted_at = now() WHERE booking_id IN (${inList(ids)}) AND deleted_at IS NULL`)
  for (const id of ids) {
    // Whatever else stands on the court then, from the seed's evening or an earlier spec on this stack, moves a year on.
    psql(
      `UPDATE booking other SET starts_at = other.starts_at + interval '1 year', ends_at = other.ends_at + interval '1 year'
         FROM booking mine WHERE mine.id = '${id}' AND other.resource_id = mine.resource_id
           AND other.id NOT IN (${inList(ids)}) AND other.status NOT IN ('cancelled', 'expired')
           AND tstzrange(other.starts_at, other.ends_at) && tstzrange('${starts.toISOString()}', '${ends.toISOString()}')`,
    )
    psql(
      `UPDATE booking SET starts_at = '${starts.toISOString()}', ends_at = '${ends.toISOString()}',
         status = '${SEEDED_STATUS[id] ?? 'confirmed_paid'}', updated_at = now() WHERE id = '${id}'`,
    )
  }
  if (ids.includes(K.k2)) resetExpiredStudent(now)
}

// One booking's window alone, its status left as it is: `fromMinutes` after now, an hour long.
export const moveTo = async (client: CentreClient, id: string, fromMinutes: number, activityId?: string) => {
  const starts = new Date((await serverNow(client, activityId)).getTime() + fromMinutes * MINUTE_MS)
  const ends = new Date(starts.getTime() + 60 * MINUTE_MS)
  psql(
    `UPDATE booking SET starts_at = '${starts.toISOString()}', ends_at = '${ends.toISOString()}', updated_at = now()
       WHERE id = '${id}'`,
  )
}

export type ReasonView = { kind: string; amountMinor: number | null; membershipId: string | null }
export type CheckInView = {
  bookingId: string
  version: number
  status: string
  needsCheckIn: boolean
  mode: string
  state: { allowed: boolean; reason: string | null }
  reasons: ReasonView[]
  confirmations: { kind: string }[]
  checkedIn: { at: string; method: string; byName: string | null } | null
  undo: { allowed: boolean; reason: string | null }
  siblings: { bookingId: string; version: number; allowed: boolean }[]
}

export const viewOf = (client: CentreClient, bookingId: string) =>
  client.json<CheckInView>('POST', '/reception/check-ins/lookup', 200, { bookingId })

export const psqlStudentRow = (profileId: string) => {
  const revoked = psql(
    `SELECT revoked_at IS NOT NULL FROM pricing_group_membership WHERE customer_profile_id = '${profileId}'
       ORDER BY id LIMIT 1`,
  )
  return { revoked: revoked === 't' }
}

export const qrOf = (id: string) => psql(`SELECT qr_token FROM booking WHERE id = '${id}'`)
export const statusOf = (id: string) => psql(`SELECT status FROM booking WHERE id = '${id}'`)
export const liveAttendance = (id: string) =>
  psql(`SELECT method FROM checkin_attendance WHERE booking_id = '${id}' AND deleted_at IS NULL ORDER BY checked_in_at`)
    .split('\n')
    .filter(Boolean)
export const allAttendance = (id: string) =>
  Number(psql(`SELECT count(*) FROM checkin_attendance WHERE booking_id = '${id}'`))

export const setRules = (slug: string, mode: 'when_needed' | 'off' | 'everyone', selfCheckIn: boolean) => {
  psql(
    `UPDATE centre_settings SET check_in_mode = '${mode}', self_check_in_enabled = ${String(selfCheckIn)}
       WHERE centre_id = (SELECT id FROM centre WHERE slug = '${slug}')`,
  )
}

export const receptionClient = (request: APIRequestContext, user = 'test-reception', slug = 'jih') =>
  centreClient(request, user, slug)

// ---- The page ----

export const searchBox = (page: Page) => page.getByRole('combobox')
export const odbavit = (page: Page) => page.getByRole('button', { name: 'Odbavit', exact: true })

// The result that is open, by its live region: the name may also stand in the arrivals list.
export const resultFor = (page: Page, name: string) => page.getByRole('status').filter({ hasText: name })

// The real sign-in of a staff member. A spec asked for this user's api token a moment ago, and Keycloak refuses a second
// sign-in within the same second; and a code another run on this shared realm has just used is refused too, so the
// next one is entered once it comes.
export const signInDesk = async (page: Page, user: string) => {
  await page.waitForURL(KEYCLOAK_AUTH_URL)
  await page.waitForTimeout(QUICK_LOGIN_WAIT_MS)
  await signInStaff(page, user)
  const otp = page.locator('#otp')
  await expect(async () => {
    if (!(await otp.isVisible()) || !(await page.getByText('Kód nesouhlasí.').isVisible())) return
    await page.waitForTimeout(OTP_STEP_MS - (Date.now() % OTP_STEP_MS) + QUICK_LOGIN_WAIT_MS)
    await keycloakTurn(user)
    await otp.fill(totp(devTotpSecret(user)))
  }).toPass()
  await page.waitForURL((url) => !KEYCLOAK_AUTH_URL.test(url.href) && !url.pathname.includes('login-actions'))
}

// The real sign-in, landing on the scanner screen.
export const openCheckIn = async (page: Page, user = 'test-reception', slug = 'jih') => {
  await page.goto(centreUrl(slug, '/check-in'))
  await signInDesk(page, user)
  await expect(searchBox(page)).toBeVisible()
}

// What a wedge scanner does: the code's characters closer together than a person can type, into whatever has the focus.
export const wedge = async (page: Page, code: string, { enter = true }: { enter?: boolean } = {}) => {
  await page.keyboard.type(code, { delay: 5 })
  if (enter) await page.keyboard.press('Enter')
}

export const paste = (page: Page, code: string) =>
  page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text', text)
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, code)

// Counts the requests a flow makes, by what they do.
export const watchRequests = (page: Page) => {
  const seen = { lookup: 0, search: 0, checkIn: 0, urls: [] as string[], bodies: [] as string[] }
  page.on('request', (request: Request) => {
    const { pathname } = new URL(request.url())
    if (!pathname.startsWith('/api/')) return
    seen.urls.push(request.url())
    if (request.method() !== 'POST') return
    seen.bodies.push(request.postData() ?? '')
    if (pathname.endsWith('/check-ins/lookup')) seen.lookup += 1
    if (pathname.endsWith('/customers/search')) seen.search += 1
    if (pathname.endsWith('/check-in')) seen.checkIn += 1
  })
  return seen
}

// A browser whose camera shows one QR code, in Chromium's fake device: the real scanner reads real frames.
export const browserWithCode = (qr: string, { inverted = false } = {}): Promise<Browser> => {
  const rules = process.env.E2E_HOST_RESOLVER_RULES
  const channel = process.env.E2E_BROWSER_CHANNEL
  return chromium.launch({
    ...(channel ? { channel } : {}),
    args: [
      ...(rules ? [`--host-resolver-rules=${rules}`] : []),
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${qrClip(qr, inverted)}`,
    ],
  })
}

export const cameraPage = async (browser: Browser, viewport = { width: 1280, height: 800 }) => {
  const context = await browser.newContext({
    viewport,
    locale: 'cs-CZ',
    timezoneId: 'Europe/Prague',
    permissions: ['camera'],
  })
  await context.addInitScript(CLOCK_SCRIPT)
  return context.newPage()
}
