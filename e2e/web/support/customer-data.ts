import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { type APIRequestContext, type Download, expect, type Page, test } from '@playwright/test'

import { type CentreClient, clientWithToken } from './catalogue.ts'
import { qePhone } from './customers.ts'
import { psqlOwner } from './db.ts'
import { keycloakAdmin } from './notifications.ts'
import { centreUrl, signInThroughKeycloak } from './stack.ts'

// Customer data (docs/superpowers/specs/2026-10-31-customer-data-gdpr-design.md) on the real stack. Erasing is final and
// the job takes whoever is old enough, so everything here runs on a throwaway database only, migrated and seeded for
// the run (support/check-in.ts lists the steps), with E2E_PG_DATABASE naming it and api/.env pointing at it.
//
// Every Keycloak user this spec deletes is one it made (prefix qe-gdpr-). A seeded person with a login may be erased
// only while a profile at another centre keeps that login: the seed brings the profile back, but never a Keycloak user.

const DATABASE = process.env.E2E_PG_DATABASE
const API_DIR = fileURLToPath(new URL('../../../api', import.meta.url))
const KEYCLOAK = process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8180'
const REALM_URL = `${KEYCLOAK}/realms/bookthesport`
const ADMIN_URL = `${KEYCLOAK}/admin/realms/bookthesport`
const USER_PREFIX = 'qe-gdpr-'
const REGULAR_TIMEOUT_MS = 180_000

const assertOnThrowaway = () => {
  const urls =
    readFileSync(process.env.E2E_API_ENV_FILE ?? `${API_DIR}/.env`, 'utf8').match(
      /^(MIGRATION_|PLATFORM_)?DATABASE_URL=.*$/gm,
    ) ?? []
  const elsewhere = urls.filter((url) => !url.trim().endsWith(`/${String(DATABASE)}`))
  if (urls.length === 0 || elsewhere.length > 0) throw new Error(`api/.env must point at ${String(DATABASE)} only.`)
}

export const needsThrowawayDatabase = () => {
  test.skip(
    !DATABASE || DATABASE === 'bookthesport',
    'Erasures are final: set E2E_PG_DATABASE to a throwaway database.',
  )
  assertOnThrowaway()
  test.setTimeout(REGULAR_TIMEOUT_MS)
}

export const ERIKA = {
  jih: 'c2000000-0000-4000-8000-000000000110',
  sever: 'c2000000-0000-4000-8000-000000000111',
  duplicate: 'c2000000-0000-4000-8000-000000000901',
  user: 'test-customer-erase',
  email: 'test-customer-erase@example.com',
  firstName: 'Erika',
  lastName: 'Mazalová',
  note: 'Volat před zrušením',
  deletedNote: 'Hraje jen po práci',
}

export const JIH_ID = 'a1b2c3d4-0000-4000-8000-000000000001'

export const DESK = {
  karel: 'c2000000-0000-4000-8000-000000000902',
  marie: 'c2000000-0000-4000-8000-000000000903',
  pavel: 'c2000000-0000-4000-8000-000000000904',
  anonymised: 'c2000000-0000-4000-8000-000000000905',
  // A desk profile with an unpaid fee and no login: 900 Kč on the seeded list.
  alena: 'c2000000-0000-4000-8000-000000000702',
}

// A person with a login made for one test: unique markers, verified, onboarded at the given centres.
export type Login = {
  email: string
  password: string
  keycloakId: string
  accountId: string
  subject: string
  firstName: string
  lastName: string
  phones: Record<string, string>
  profiles: Record<string, string>
  numbers: Record<string, string>
  clients: Record<string, CentreClient>
  token: string
}

const letters = () =>
  `${Date.now().toString(26)}${Math.floor(Math.random() * 1e6).toString(26)}`.replace(/\d/g, (digit) =>
    'qrstuvwxyz'.charAt(Number(digit)),
  )

// A real password-grant token, with no auth_time: enough for everything but the deletes (§4.1).
export const passwordGrant = async (request: APIRequestContext, username: string, password: string) => {
  const grant = await request.post(`${REALM_URL}/protocol/openid-connect/token`, {
    form: { grant_type: 'password', client_id: 'bookthesport-web', scope: 'openid', username, password },
  })
  expect(grant.ok(), await grant.text()).toBe(true)
  return ((await grant.json()) as { access_token: string }).access_token
}

export const newLogin = async (request: APIRequestContext, slugs: readonly string[] = ['jih']): Promise<Login> => {
  const mark = letters()
  const email = `${USER_PREFIX}${mark}@example.com`
  const password = `Qe-${mark}-1`
  const firstName = 'Zdenka'
  const lastName = `Markerova${mark}`
  const created = await request.post(`${ADMIN_URL}/users`, {
    headers: await keycloakAdmin(request),
    data: {
      username: email,
      email,
      firstName,
      lastName,
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const keycloakId = (created.headers().location ?? '').split('/').pop() ?? ''
  expect(keycloakId).not.toBe('')
  const token = await passwordGrant(request, email, password)

  const login: Login = {
    email,
    password,
    keycloakId,
    accountId: '',
    subject: keycloakId,
    firstName,
    lastName,
    phones: {},
    profiles: {},
    numbers: {},
    clients: {},
    token,
  }
  for (const slug of slugs) {
    const phone = qePhone()
    const client = clientWithToken(request, token, slug)
    const me = await client.json<{ id: string; customerNumber: string }>('POST', '/me/profile', 201, {
      firstName,
      lastName,
      phone,
      language: slug === 'sever' ? 'en' : 'cs',
      acceptTerms: true,
      marketingConsent: true,
    })
    login.phones[slug] = phone
    login.profiles[slug] = me.id
    login.numbers[slug] = me.customerNumber
    login.clients[slug] = client
    // Pay later is the only way to confirm online until payments exist; the desk's trusted flag, as a spec's shortcut.
    psqlOwner(`UPDATE customer_profile SET trusted_pay_later = true WHERE id = '${me.id}'`)
    // The clocks of two sign-ups may fall within one millisecond in other specs; the phones must differ here.
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  login.accountId = psqlOwner(`SELECT id FROM identity_user_account WHERE email = '${email}'`)
  return login
}

// The same e-mail registered anew after the login went: a new subject, and a client at jih with its token.
export const registerAgain = async (request: APIRequestContext, email: string, password: string) => {
  const created = await request.post(`${ADMIN_URL}/users`, {
    headers: await keycloakAdmin(request),
    data: {
      username: email,
      email,
      firstName: 'Nova',
      lastName: 'Osoba',
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  return clientWithToken(request, await passwordGrant(request, email, password), 'jih')
}

export const clientOf = (login: Login, slug: string): CentreClient => {
  const client = login.clients[slug]
  if (!client) throw new Error(`No profile at ${slug}.`)
  return client
}

export const keycloakUserExists = async (request: APIRequestContext, keycloakId: string) => {
  const found = await request.get(`${ADMIN_URL}/users/${keycloakId}`, { headers: await keycloakAdmin(request) })
  return found.status() === 200
}

// Removes the Keycloak accounts of this and of an interrupted run: only this spec's prefix, never a test-* user.
export const sweepLogins = async (request: APIRequestContext) => {
  const headers = await keycloakAdmin(request)
  const list = await request.get(`${ADMIN_URL}/users`, { headers, params: { search: USER_PREFIX, max: '500' } })
  for (const { id, username } of (await list.json()) as { id: string; username: string }[]) {
    if (username.startsWith(USER_PREFIX)) await request.delete(`${ADMIN_URL}/users/${id}`, { headers })
  }
}

// Real browser sign-in on /profile (the token has auth_time, so it may delete for the next 15 minutes).
export const signInLogin = async (page: Page, slug: string, login: { email: string; password: string }) => {
  await page.goto(centreUrl(slug, '/profile'))
  await signInThroughKeycloak(page, login.email, { password: login.password })
  await page.waitForURL(centreUrl(slug, '/profile'))
}

export const myDataRow = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

export const deleteDialog = (page: Page) => page.getByRole('dialog')

// Opens the delete dialog and waits for the preview's text.
export const openDelete = async (page: Page, scope: 'centre' | 'everywhere') => {
  await myDataRow(page, scope === 'centre' ? 'Smazat účet v tomto centru' : 'Smazat všude').click()
  const dialog = deleteDialog(page)
  await expect(dialog.getByText(/Nelze to vrátit/)).toBeVisible()
  return dialog
}

export const readDownload = async (download: Download) => {
  const path = await download.path()
  return readFileSync(path)
}

// ---- The privacy scan ----

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`

export type Hit = { table: string; centre: string; marker: string; hits: number }

// Every base table of the public schema, as the owner (no RLS), whole rows as JSON: a marker anywhere is a hit, reported
// per table, per the row's own centre ('-' for a table with none) and per marker. The caller decides what may remain.
export const scanFor = (markers: readonly string[]): Hit[] => {
  const needles = markers.filter((marker) => marker.length > 0).map((marker) => marker.toLowerCase())
  if (needles.length === 0) throw new Error('Nothing to scan for.')
  const array = `ARRAY[${needles.map(literal).join(',')}]`.replace(/'/g, "''")
  const out = psqlOwner(`
SELECT format('SELECT %L || ''|'' || coalesce(to_jsonb(t)->>''centre_id'', ''-'') || ''|'' || m || ''|'' || count(*)
  FROM %I t, unnest(${array}) m WHERE lower(to_jsonb(t)::text) LIKE ''%%'' || m || ''%%'' GROUP BY to_jsonb(t)->>''centre_id'', m'
    , c.table_name, c.table_name)
FROM information_schema.tables c
WHERE c.table_schema = 'public' AND c.table_type = 'BASE TABLE' AND c.table_name <> '_prisma_migrations'
ORDER BY c.table_name
\\gexec
`)
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes('|'))
    .map((line) => {
      const [table = '', centre = '', marker = '', hits = '0'] = line.split('|')
      return { table, centre, marker, hits: Number(hits) }
    })
}

// The money and history a person leaves behind, without the columns an erasure clears: an md5 per table over the rows
// of these bookings. Equal before and after = no figure, status or version moved.
export const figuresOf = (profileIds: readonly string[]) => {
  const ids = profileIds.map(literal).join(',')
  return psqlOwner(`
SELECT 'booking', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT id, status, version, starts_at, ends_at, resource_id, booker_profile_id, order_id, pay_later, origin FROM booking WHERE booker_profile_id IN (${ids})) x;
SELECT 'order', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT o.id, o.currency, o.status, o.customer_profile_id FROM sales_order o WHERE o.id IN (SELECT order_id FROM booking WHERE booker_profile_id IN (${ids}))) x;
SELECT 'lines', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT l.id, l.amount_minor, l.unit_price_minor, l.quantity, l.kind, l.label, l.revision FROM sales_order_line l WHERE l.order_id IN (SELECT order_id FROM booking WHERE booker_profile_id IN (${ids}))) x;
SELECT 'parts', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT d.id, d.purpose, d.amount_minor, d.due_at FROM sales_order_due_part d WHERE d.order_id IN (SELECT order_id FROM booking WHERE booker_profile_id IN (${ids}))) x;
SELECT 'attendance', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT a.id, a.booking_id, a.checked_in_at FROM checkin_attendance a WHERE a.booking_id IN (SELECT id FROM booking WHERE booker_profile_id IN (${ids}))) x;
SELECT 'benefit', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM (
  SELECT b.id, b.booking_id, b.provider_id, b.cards_declared, b.cards_used, b.covered_minor, b.confirmed_at FROM benefit_card_use b WHERE b.booking_id IN (SELECT id FROM booking WHERE booker_profile_id IN (${ids}))) x;
`)
}
