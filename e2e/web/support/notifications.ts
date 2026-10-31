import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { fileURLToPath } from 'node:url'

import { type APIRequestContext, expect, type Page, test } from '@playwright/test'

import {
  addDays,
  type CentreClient,
  centreClient,
  centreInstant,
  centreToday,
  clientWithToken,
  SEED,
} from './catalogue.ts'
import { qePhone } from './customers.ts'
import { psql, psqlOwner } from './db.ts'
import { mailPart } from './mailpit.ts'
import { type Day, dayOf, deskBook, H } from './reception.ts'
import { centreUrl } from './stack.ts'

// Notifications (docs/superpowers/specs/2026-10-31-notifications-design.md) on the real stack: real causes write real
// rows, the real worker sends them through real SMTP to Mailpit, and a spec reads what arrived.
//
// E2E_PG_DATABASE names a throwaway copy of the seeded stack, which the api behind the web server also runs on. Every
// spec here needs it: a worker run settles every centre's rows, and on the shared dev database the live copy's
// `notifications:loop` settles them every 30 s, so nothing could be asserted about a row's state there.
// E2E_API_DIR: the api checkout the worker runs from (default ../api); its .env gives everything but the database.

const THROWAWAY = process.env.E2E_PG_DATABASE
const API_DIR = process.env.E2E_API_DIR ?? fileURLToPath(new URL('../../../api', import.meta.url))
const KEYCLOAK = process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8180'
const REALM_URL = `${KEYCLOAK}/realms/bookthesport`
const ADMIN_URL = `${KEYCLOAK}/admin/realms/bookthesport`

const USER_PREFIX = 'qe-nt-'
const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'

export const needsThrowawayDatabase = () => {
  test.skip(!THROWAWAY, 'Needs E2E_PG_DATABASE: a database of its own, away from the live copy loop.')
  test.setTimeout(180_000)
}

type TaskResult = { code: number | null; output: string }

// One run of a cron task from the api checkout, as `notifications:loop` runs it, on the throwaway database, with `env`
// on top. The output comes back for the log assertions (NFR-11).
export const runTask = (task: string, env: Record<string, string> = {}): Promise<TaskResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', '-r', 'dotenv/config', `src/cron/${task}.ts`],
      {
        cwd: API_DIR,
        env: {
          ...process.env,
          DATABASE_URL: `postgresql://bts_app:bts_app@localhost:5432/${THROWAWAY ?? 'unset'}`,
          ...env,
        },
      },
    )
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.on('error', reject)
    child.on('exit', (code) => {
      resolve({ code, output })
    })
  })

export const sendMail = async (env: Record<string, string> = {}): Promise<TaskResult> => {
  const result = await runTask('notifications-send', env)
  expect(result.code, result.output).toBe(0)
  return result
}

type OutboxRow = {
  id: string
  kind: string
  status: string
  outcome: string | null
  attempts: number
  language: string
  dedupeKey: string
  recipient: string
  payload: Record<string, unknown>
  sendAfter: string
  sentAt: string | null
}

// The rows to `profileId`, oldest first, optionally of one kind.
export const rowsOf = (profileId: string, kind?: string): OutboxRow[] =>
  JSON.parse(
    psql(`SELECT coalesce(json_agg(r ORDER BY r."createdAt", r.id), '[]') FROM (
      SELECT id, kind, status, outcome, attempts, language, dedupe_key AS "dedupeKey",
        recipient_profile_id AS recipient, payload, send_after AS "sendAfter", sent_at AS "sentAt",
        created_at AS "createdAt"
      FROM notification_outbox WHERE recipient_profile_id = '${profileId}'
      ${kind ? `AND kind = '${kind}'` : ''}) r`),
  ) as OutboxRow[]

export const onlyRow = (profileId: string, kind: string): OutboxRow => {
  const rows = rowsOf(profileId, kind)
  expect(
    rows.map((row) => row.dedupeKey),
    `one ${kind} row`,
  ).toHaveLength(1)
  const [row] = rows
  if (!row) throw new Error(`No ${kind} row`)
  return row
}

export const expectRow = (row: OutboxRow, status: string, outcome: string | null = null) => {
  expect({ status: row.status, outcome: row.outcome }, row.dedupeKey).toEqual({ status, outcome })
}

// The clock a spec cannot wait for: a row that reads as `hours` old.
export const ageRow = (rowId: string, hours: number) => {
  psqlOwner(
    `UPDATE notification_outbox SET created_at = now() - interval '${String(hours)} hours' WHERE id = '${rowId}'`,
  )
}

// A booking made `days` ago: what the reminder sweep's "just booked" rule reads.
export const ageBooking = (bookingId: string, days: number) => {
  psqlOwner(`UPDATE booking SET created_at = now() - interval '${String(days)} days' WHERE id = '${bookingId}';
    UPDATE booking_event SET created_at = now() - interval '${String(days)} days' WHERE booking_id = '${bookingId}';`)
}

// A lead for one sweep, put back whatever happens: the lead is only a value to the sweep; notifications-settings.spec.ts covers its route.
export const setReminderLead = (slug: string, hours: number) => {
  psqlOwner(`UPDATE centre_settings SET reminder_lead_hours = ${String(hours)}
    WHERE centre_id = (SELECT id FROM centre WHERE slug = '${slug}')`)
}

export const withReminderLead = async <T>(slug: string, hours: number, sweep: () => Promise<T>): Promise<T> => {
  const centre = `(SELECT id FROM centre WHERE slug = '${slug}')`
  const before = psql(`SELECT reminder_lead_hours FROM centre_settings WHERE centre_id = ${centre}`)
  psqlOwner(`UPDATE centre_settings SET reminder_lead_hours = ${String(hours)} WHERE centre_id = ${centre}`)
  try {
    return await sweep()
  } finally {
    psqlOwner(`UPDATE centre_settings SET reminder_lead_hours = ${before} WHERE centre_id = ${centre}`)
  }
}

// A customer of this run: a Keycloak account with a unique address (the Mailpit filter), and a profile at `slug`.
export type Customer = {
  email: string
  password: string
  profileId: string
  client: CentreClient
}

export const keycloakAdmin = async (request: APIRequestContext) => {
  const response = await request.post(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    form: { grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'admin' },
  })
  expect(response.ok(), 'Keycloak admin token').toBe(true)
  const { access_token: token } = (await response.json()) as { access_token: string }
  return { authorization: `Bearer ${token}` }
}

export const uniqueAddress = (label: string, prefix = USER_PREFIX) =>
  `${prefix}${label}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}@example.com`

// `prefix`: another spec's own account, out of reach of `deleteCustomers` in a shard running the notifications specs.
type NewCustomer = { slug?: string; language?: 'cs' | 'en'; label?: string; prefix?: string }

export const newCustomer = async (
  request: APIRequestContext,
  { slug = 'jih', language = 'cs', label = 'c', prefix }: NewCustomer = {},
): Promise<Customer> => {
  const email = uniqueAddress(label, prefix)
  const password = `Qe-${email}-1`
  const created = await request.post(`${ADMIN_URL}/users`, {
    headers: await keycloakAdmin(request),
    data: {
      username: email,
      email,
      firstName: 'QE',
      lastName: 'Notifikace',
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const grant = await request.post(`${REALM_URL}/protocol/openid-connect/token`, {
    form: { grant_type: 'password', client_id: 'bookthesport-web', scope: 'openid', username: email, password },
  })
  expect(grant.ok(), await grant.text()).toBe(true)
  const { access_token: token } = (await grant.json()) as { access_token: string }
  const client = clientWithToken(request, token, slug)
  const me = await client.json<{ id: string }>('POST', '/me/profile', 201, {
    firstName: 'QE',
    lastName: 'Notifikace',
    phone: qePhone(),
    language,
    acceptTerms: true,
    marketingConsent: false,
  })
  // Pay later is the only way to confirm online until payments exist; the desk's trusted flag, as a spec's shortcut.
  psqlOwner(`UPDATE customer_profile SET trusted_pay_later = true WHERE id = '${me.id}'`)
  return { email, password, profileId: me.id, client }
}

// Removes one account a spec made with `newCustomer`.
export const deleteAccount = async (request: APIRequestContext, email: string) => {
  const headers = await keycloakAdmin(request)
  const list = await request.get(`${ADMIN_URL}/users`, { headers, params: { email, exact: 'true' } })
  for (const { id } of (await list.json()) as { id: string }[]) {
    await request.delete(`${ADMIN_URL}/users/${id}`, { headers })
  }
}

// Removes the Keycloak accounts of this and of an interrupted run (the realm is shared), and frees the courts the specs
// book on (the horizon is 14 days, so reruns on one database would run out). Only rows the specs made: uuidv7 ids,
// where the seed's are fixed.
export const deleteCustomers = async (request: APIRequestContext) => {
  psqlOwner(`UPDATE booking SET deleted_at = now() WHERE deleted_at IS NULL AND id::text LIKE '01%'
    AND resource_id IN ('${kurt(5)}', '${kurt(6)}', '${SEED.severCourt1}', '${HRISTE}')`)
  const headers = await keycloakAdmin(request)
  const list = await request.get(`${ADMIN_URL}/users`, { headers, params: { search: USER_PREFIX, max: '500' } })
  for (const { id } of (await list.json()) as { id: string }[]) {
    await request.delete(`${ADMIN_URL}/users/${id}`, { headers })
  }
}

// Online: Squash Kurt 5 and 6 at jih, a week ahead and more, where the seed puts nothing (it has a published price list).
export const SQUASH = SEED.squash
export const kurt = (n: 5 | 6) => `ca7a0000-0000-4000-8000-00000002${String(n).padStart(4, '0')}`

// The watched activity: Nohejbal has one court (Kurt 5), so one desk customer can sell out an evening.
export const NOHEJBAL = SEED.nohejbal
const HRISTE = SEED.hriste

export type Slot = { resourceId: string; date: string; minute: number; minutes: number }
type Held = {
  orderId: string
  price: { fingerprint: string; totalMinor: number }
  termsConsent: { version: number } | null
  bookings: { id: string }[]
}

const randomInt = (from: number, to: number) => from + Math.floor(Math.random() * (to - from + 1))

type Where = {
  activityId?: string
  courts?: readonly string[]
  days?: [number, number]
  hours?: [number, number]
  weekdaysOnly?: boolean
}

// A random hour within jih's online horizon (14 days), so reruns on one database and the other specs do not meet.
export const holdSomewhere = async (
  customer: Customer,
  { activityId = SQUASH, courts = [kurt(5)], days = [7, 14], hours = [9, 19], weekdaysOnly = false }: Where = {},
): Promise<{ held: Held; slot: Slot }> => {
  let last = ''
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const date = addDays(centreToday(), randomInt(days[0], days[1]))
    if (weekdaysOnly && [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) continue
    const minute = randomInt(hours[0], hours[1]) * 60
    const response = await customer.client.send('POST', '/bookings', {
      activityId,
      items: courts.map((resourceId) => ({ resourceId, startsAt: centreInstant(date, minute), minutes: 60 })),
    })
    last = await response.text()
    if (response.status() === 201) {
      return { held: JSON.parse(last) as Held, slot: { resourceId: courts[0] ?? '', date, minute, minutes: 60 } }
    }
  }
  throw new Error(`No free hour found: ${last}`)
}

export const confirmHeld = (customer: Customer, held: Held) =>
  customer.client.json('POST', `/bookings/orders/${held.orderId}/confirm`, 200, {
    remainder: 'pay_later',
    addOns: [],
    expectedFingerprint: held.price.fingerprint,
    acceptTermsVersion: held.termsConsent?.version ?? null,
  })

export const bookSomewhere = async (customer: Customer, where: Where = {}) => {
  const { held, slot } = await holdSomewhere(customer, where)
  await confirmHeld(customer, held)
  return {
    bookingId: held.bookings[0]?.id ?? '',
    bookingIds: held.bookings.map(({ id }) => id),
    orderId: held.orderId,
    totalMinor: held.price.totalMinor,
    slot,
  }
}

// A booking inside the fee window: no api puts one at a chosen near time, and the hour of a run decides what is open.
// The new time must be inside the centre's hours: a booking outside them is free to cancel (RES-7). The seed fills
// Kurt 5 and 6 on some evenings, so any Squash court will do.
const SQUASH_COURTS = [1, 2, 3, 5, 6].map((n) => `ca7a0000-0000-4000-8000-00000002${String(n).padStart(4, '0')}`)

export const shiftIntoFeeWindow = (bookingId: string) => {
  for (let hours = 3; hours < 22; hours += 1) {
    const starts = `date_trunc('hour', now()) + interval '${String(hours)} hours'`
    const ends = `date_trunc('hour', now()) + interval '${String(hours + 1)} hours'`
    const local = (at: string) => `(${at}) AT TIME ZONE 'Europe/Prague'`
    const hour = (at: string) => `extract(hour FROM ${local(at)})`
    for (const court of SQUASH_COURTS) {
      try {
        const moved = psqlOwner(`UPDATE booking SET starts_at = ${starts}, ends_at = ${ends}, resource_id = '${court}'
          WHERE id = '${bookingId}' AND EXISTS (
            SELECT 1 FROM catalogue_opening_hours h
            JOIN catalogue_opening_schedule s ON s.id = h.schedule_id
            WHERE s.centre_id = booking.centre_id AND s.resource_id IS NULL AND h.deleted_at IS NULL
              AND h.weekday = extract(isodow FROM ${local(starts)})
              AND h.opens_minute <= ${hour(starts)} * 60 AND h.closes_minute >= ${hour(ends)} * 60
              AND ${hour(ends)} > ${hour(starts)}
          ) RETURNING id`)
        if (moved.includes(bookingId)) return
        break // Closed at this hour on every court.
      } catch {
        // Taken by another booking, as the exclusion constraint says. The next court.
      }
    }
  }
  throw new Error('No free near hour inside opening hours.')
}

type MyBooking = { id: string; qrToken: string | null; cancellation: { allowed: boolean; feeMinor: number } | null }

export const myBooking = (customer: Customer, id: string) =>
  customer.client.json<MyBooking>('GET', `/me/bookings/${id}`, 200)

export const cancelMine = async (customer: Customer, id: string) => {
  const { cancellation } = await myBooking(customer, id)
  return customer.client.json('POST', `/me/bookings/${id}/cancel`, 200, {
    expectedFeeMinor: cancellation?.feeMinor ?? 0,
  })
}

// A free hour of a court in the desk's own view of the day (hours, closures and bookings), other than `not`.
export const freeHourOn = (day: Day, court: string, not: number | null = null): number => {
  const free = day.resources
    .find(({ id }) => id === court)
    ?.bookable.flatMap(({ startMinute, endMinute }) =>
      Array.from({ length: Math.floor((endMinute - startMinute) / 60) }, (_, hour) => startMinute + hour * 60),
    )
    .filter(
      (minute) =>
        minute !== not &&
        !day.bookings.some(
          (booking) => booking.resourceId === court && booking.startMinute < minute + 60 && booking.endMinute > minute,
        ),
    )
  const [first] = free ?? []
  if (first === undefined) throw new Error(`No free hour on ${court}, ${day.date}.`)
  return first
}

const LONGEST_DESK_BOOKING = 120

// BKG-16's precondition, by the real desk route: no start left from 17:00 (or from opening, `wholeDay`) to the closing
// hour of a day nobody else in a run uses (a watch is refused while a start is free). The bookings in time order.
export const soldOutEvening = async (reception: CentreClient, { wholeDay = false } = {}) => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const date = addDays(centreToday(), randomInt(3, 14))
    const day = await dayOf(reception, date, NOHEJBAL)
    const court = day.resources[0]
    const closing = court?.bookable.at(-1)?.endMinute
    const from = wholeDay ? court?.bookable[0]?.startMinute : H(17)
    if (day.state !== 'open' || !court || closing === undefined || from === undefined || closing <= from) continue
    if (day.bookings.some(({ endMinute }) => endMinute > from)) continue
    const bookingIds: string[] = []
    for (let minute = from; minute < closing; minute += LONGEST_DESK_BOOKING) {
      const minutes = Math.min(LONGEST_DESK_BOOKING, closing - minute)
      const panel = await deskBook(reception, { activityId: NOHEJBAL, day, minute, minutes, courts: [court.id] })
      bookingIds.push(panel.id)
    }
    return { date, day, courtId: court.id, bookingIds }
  }
  throw new Error('No free evening on Kurt 5 within the horizon.')
}

// §2.7's dates: "čt 12. 11. 2026, 18:00–19:00" / "Thu 12 Nov 2026, 18:00–19:00".
const CS_DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so']
const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const clock = (minute: number) => `${String(Math.floor(minute / 60))}:${String(minute % 60).padStart(2, '0')}`

export type Language = 'cs' | 'en'

export const mailDay = (date: string, language: Language) => {
  const utc = new Date(`${date}T00:00:00Z`)
  const [d, m, y] = [utc.getUTCDate(), utc.getUTCMonth(), utc.getUTCFullYear()]
  const weekday = utc.getUTCDay()
  return language === 'cs'
    ? `${CS_DAYS[weekday] ?? ''} ${String(d)}. ${String(m + 1)}. ${String(y)}`
    : `${EN_DAYS[weekday] ?? ''} ${String(d)} ${EN_MONTHS[m] ?? ''} ${String(y)}`
}

export const mailStart = ({ date, minute }: Pick<Slot, 'date' | 'minute'>, language: Language) =>
  `${mailDay(date, language)}, ${clock(minute)}`

export const mailSpan = ({ date, minute, minutes }: Omit<Slot, 'resourceId'>, language: Language) =>
  `${mailStart({ date, minute }, language)}–${clock(minute + minutes)}`

// The code in an inline PNG, read by the library the desk's scanner uses (web `qr-scanner`, as Vite serves it).
export const scanInlineQr = async (
  page: Page,
  request: APIRequestContext,
  mailId: string,
  partId: string,
): Promise<string> => {
  const png = await mailPart(request, mailId, partId)
  if (!page.url().startsWith(centreUrl('jih', ''))) await page.goto(centreUrl('jih', '/'))
  return page.evaluate(async (base64) => {
    const specifier = '/@id/qr-scanner'
    const { default: QrScanner } = (await import(/* @vite-ignore */ specifier)) as {
      default: { scanImage: (src: string, options: object) => Promise<{ data: string }> }
    }
    const { data } = await QrScanner.scanImage(`data:image/png;base64,${base64}`, { returnDetailedScanResult: true })
    return data
  }, png.toString('base64'))
}

type IcsEvent = { uid: string; summary: string; location: string; start: Date; end: Date }

const icsDate = (value: string) =>
  new Date(value.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'))

// RFC 5545, as far as a calendar app reads it: lines unfolded, one event per VEVENT, its text unescaped.
export const parseIcs = (text: string): { lines: string[]; events: IcsEvent[] } => {
  const lines = text
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter(Boolean)
  const events: IcsEvent[] = []
  let current: Record<string, string> | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = {}
    else if (line === 'END:VEVENT' && current) {
      events.push({
        uid: current.UID ?? '',
        summary: current.SUMMARY ?? '',
        location: current.LOCATION ?? '',
        start: icsDate(current.DTSTART ?? ''),
        end: icsDate(current.DTEND ?? ''),
      })
      current = null
    } else if (current) {
      const colon = line.indexOf(':')
      current[line.slice(0, colon).split(';')[0] ?? ''] = line
        .slice(colon + 1)
        .replace(/\\([,;\\])/g, '$1')
        .replace(/\\n/gi, '\n')
    }
  }
  return { lines, events }
}

export const adminClient = (request: APIRequestContext) => centreClient(request, ADMIN)
export const receptionClient = (request: APIRequestContext) => centreClient(request, RECEPTION)

// A mail server that answers RCPT TO with `reply`, quoting the address as real servers do (design §6): what the worker
// makes of a real temporary or permanent refusal through real nodemailer. Mailpit cannot refuse.
export const refusingSmtp = async (reply: (address: string) => string): Promise<{ port: number; server: Server }> => {
  const server = createServer((socket) => {
    socket.write('220 qe.refusing ESMTP\r\n')
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        const command = line.toUpperCase()
        if (command.startsWith('EHLO') || command.startsWith('HELO')) socket.write('250 qe.refusing\r\n')
        else if (command.startsWith('MAIL')) socket.write('250 OK\r\n')
        else if (command.startsWith('RCPT')) socket.write(`${reply(line.slice(8).trim())}\r\n`)
        else if (command.startsWith('QUIT')) socket.end('221 bye\r\n')
        else socket.write('250 OK\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('The stub SMTP server has no port.')
  return { port: address.port, server }
}
