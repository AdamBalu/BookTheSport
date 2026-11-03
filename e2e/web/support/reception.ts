import { expect, type Locator, type Page } from '@playwright/test'

import { addDays, type CentreClient, centreToday, QE_PREFIX, SEED } from './catalogue.ts'
import { qeLastName, qePhone } from './customers.ts'
import { psql } from './db.ts'
import { centreUrl, signInStaff } from './stack.ts'

// The reception calendar (docs/superpowers/specs/2026-10-30-reception-calendar-design.md) on the real stack. Today's
// seed depends on the hour (the morning check-ins exist only after noon), so these helpers never lean on the time of
// day: a spec writes QE bookings on a quiet weekday well ahead, and shifts a booking into the past with `shiftBooking`
// when a flow needs a started one, restoring it afterwards.

export const REFUND_RECEPTION = 'test-reception-refund'
export const SEVER_RECEPTION = 'test-sever-reception'

export const squash = (n: number) => `ca7a0000-0000-4000-8000-00000002${String(n).padStart(4, '0')}`

export const H = (hour: number) => hour * 60

type Minutes = { startMinute: number; endMinute: number }
type CalendarBooking = Minutes & {
  id: string
  version: number
  resourceId: string
  status: string
  customerName: string
  attention: string | null
  checkedIn: boolean
  payment: { state: string; outstandingMinor: number }
}
export type Day = {
  date: string
  state: 'open' | 'closed'
  slotMinutes: number
  span: Minutes | null
  nowMinute: number | null
  serverNow: string
  stamp: string
  grid: { minute: number; startsAt: string }[]
  resources: { id: string; name: string; closures: unknown[]; open: Minutes[]; bookable: Minutes[] }[]
  bookings: CalendarBooking[]
}
type Preview = {
  allowed: boolean
  reason: string | null
  feeMinor: number
  refundMinor: number
  refundAllowed: boolean
}
export type Panel = Minutes & {
  id: string
  version: number
  status: string
  attention: string | null
  date: string
  minutes: number
  startsAt: string
  endsAt: string
  source: string
  payLater: boolean
  totalMinor: number
  customer: { id: string; name: string }
  resource: { id: string; name: string }
  flags: { closure: { reason: string } | null; outsideHours: boolean }
  payment: { state: string; settledMinor: number; outstandingMinor: number }
  customerDebtMinor: number
  siblings: { id: string; resourceName: string }[]
  actions: {
    move: { allowed: boolean; reason: string | null }
    noShow: Preview & { strike: { ruleOn: boolean; adds: boolean; strikesAfter: number; limitCount: number } }
    cancel: Preview & { free: string | null; waivable: boolean; tierBeforeStartMinutes: number | null }
  }
  history: { kind: string }[]
}
export type MovePreview = {
  allowed: boolean
  fromTotalMinor: number
  toTotalMinor: number
  differenceMinor: number
  settledMinor: number
  outstandingAfterMinor: number
  refundMinor: number
  refundAllowed: boolean
  fingerprint: string
  slotFree: boolean
}

export const dayOf = (client: CentreClient, date: string, activityId: string = SEED.squash) =>
  client.json<Day>('GET', `/reception/calendar/day?activityId=${activityId}&date=${date}`, 200)

export const panelOf = (client: CentreClient, id: string) => client.json<Panel>('GET', `/reception/bookings/${id}`, 200)

// The instant of a slot, from the view's own grid (ADR-0037: only the api builds instants).
export const slotAt = (day: Day, minute: number) => {
  const slot = day.grid.find((entry) => entry.minute === minute)
  if (!slot) throw new Error(`No slot at minute ${String(minute)} on ${day.date}`)
  return slot.startsAt
}

const WEEKEND = new Set([0, 6])
const isWeekend = (date: string) => WEEKEND.has(new Date(`${date}T00:00:00Z`).getUTCDay())

const quoted = async (client: CentreClient, day: Day, minute: number) =>
  (
    await client.json<{ totalMinor: number }>('POST', '/pricing/desk-quotes', 200, {
      customerProfileId: null,
      activityId: SEED.squash,
      resourceId: squash(1),
      startsAt: slotAt(day, minute),
      minutes: 60,
      addOns: [],
    })
  ).totalMinor

// A centre-local weekday `from` days or more ahead on which Squash is open with nothing on it: a spec has it to itself,
// and its price bands (weekday 7–15 at 300 Kč, after 15 at 400 Kč) are the known ones.
export const quietWeekday = async (client: CentreClient, from: number): Promise<Day> => {
  const span = 90
  for (let offset = from; offset < from + span; offset += 1) {
    const date = addDays(centreToday(), offset)
    if (isWeekend(date)) continue
    const day = await dayOf(client, date)
    const courts = day.resources.every((resource) => resource.closures.length === 0)
    if (day.state !== 'open' || day.bookings.length > 0 || !courts) continue
    if ((await quoted(client, day, H(9))) === 30_000 && (await quoted(client, day, H(18))) === 40_000) return day
  }
  throw new Error(`No quiet weekday within ${String(span)} days from D+${String(from)}`)
}

type DeskTarget = {
  activityId?: string
  day: Day
  minute: number
  minutes?: number
  courts: readonly string[]
  customerProfileId?: string
  lastName?: string
  phone?: string
  payment?: 'at_desk' | 'pay_later'
}

// The dialog's two calls: the desk quote, then the create with its fingerprint. A walk-in unless a profile is given.
export const deskBook = async (client: CentreClient, target: DeskTarget): Promise<Panel> => {
  const { activityId = SEED.squash, day, minute, minutes = 60, courts, customerProfileId, payment = 'at_desk' } = target
  const startsAt = slotAt(day, minute)
  const body = {
    activityId,
    courts: courts.map((resourceId) => ({ resourceId, addOns: [] })),
    startsAt,
    minutes,
  }
  const quote = await client.json<{ fingerprint: string }>('POST', '/pricing/desk-quotes', 200, {
    ...body,
    customerProfileId: customerProfileId ?? null,
  })
  return client.json<Panel>('POST', '/reception/bookings', 201, {
    ...body,
    payment,
    expectedFingerprint: quote.fingerprint,
    ...(customerProfileId
      ? { customerProfileId }
      : {
          walkIn: {
            firstName: QE_PREFIX.trim(),
            lastName: target.lastName ?? qeLastName('Rezervace'),
            phone: target.phone ?? qePhone(),
          },
        }),
  })
}

export const previewMove = (client: CentreClient, id: string, resourceId: string, startsAt: string) =>
  client.json<MovePreview>('POST', `/reception/bookings/${id}/move-preview`, 200, { resourceId, startsAt })

// Cancels what a spec left active, at its previewed fee (well ahead, so normally free; the row stays as history).
export const cancelDesk = async (client: CentreClient, ids: readonly string[]) => {
  for (const id of ids) {
    const shown = await panelOf(client, id)
    if (!shown.actions.cancel.allowed) continue
    await client.json('POST', `/reception/bookings/${id}/cancel`, 200, {
      expectedFeeMinor: shown.actions.cancel.feeMinor,
      expectedVersion: shown.version,
    })
  }
}

// Puts a booking at a past or current time without the api, which would rightly refuse it (the flows of a started
// booking must not depend on the hour of the run). The returned function restores its time and status, so a no-show
// marked meanwhile can be cancelled through the api afterwards and does not stay on that quiet day.
export const shiftBooking = (id: string, startsAt: Date, endsAt: Date) => {
  const [fromStart, fromEnd, fromStatus] = psql(
    `SELECT starts_at, ends_at, status FROM booking WHERE id = '${id}'`,
  ).split('|')
  const write = (start: string, end: string) => {
    psql(`UPDATE booking SET starts_at = '${start}', ends_at = '${end}', updated_at = now() WHERE id = '${id}'`)
  }
  write(startsAt.toISOString(), endsAt.toISOString())
  return () => {
    write(fromStart ?? '', fromEnd ?? '')
    setStatus(id, fromStatus ?? '')
  }
}

// One hour, on the nearest past day with nothing on Squash (a court is then certainly free there). Open past days
// exist at any hour of the run, which makes it the time-independent way to a started booking. Three days back at least:
// the completion sweep closes a paid booking that ended in the last 48 h, and the dev loop runs it on the shared database.
export const pastHour = async (client: CentreClient, hour: number) => {
  for (let back = 3; back < 40; back += 1) {
    const day = await dayOf(client, addDays(centreToday(), -back))
    if (day.state === 'open' && day.bookings.length === 0) {
      const startsAt = new Date(slotAt(day, H(hour)))
      return { day, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000) }
    }
  }
  throw new Error('No empty past day within 40 days')
}

const SOON_MS = 3_600_000

// The first free court at the first half hour at least an hour from now (today or tomorrow): inside every tier below
// 24 h at any hour of the run, and free however full the evening is.
export const soonSlot = async (client: CentreClient) => {
  for (const date of [centreToday(), addDays(centreToday(), 1)]) {
    const day = await dayOf(client, date)
    for (const row of day.grid) {
      if (new Date(row.startsAt).getTime() < Date.now() + SOON_MS) continue
      const end = row.minute + 60
      const court = day.resources.find(
        (resource) =>
          resource.bookable.some((range) => range.startMinute <= row.minute && end <= range.endMinute) &&
          !day.bookings.some((b) => b.resourceId === resource.id && b.startMinute < end && row.minute < b.endMinute),
      )
      if (court) return { day, minute: row.minute, courts: [court.id] }
    }
  }
  throw new Error('No free court today or tomorrow')
}

export const setStatus = (id: string, status: string) => {
  psql(`UPDATE booking SET status = '${status}', updated_at = now() WHERE id = '${id}'`)
}

export const calendarUrl = (params: Record<string, string> = {}, slug = 'jih') =>
  centreUrl(slug, `/calendar?${new URLSearchParams(params).toString()}`)

export const dayGrid = (page: Page, activity = 'Squash') =>
  page.getByRole('group', { name: `Rozpis dne: ${activity}`, exact: true })

// The real sign-in, landing on the calendar with these parameters.
export const openCalendar = async (page: Page, user: string, params: Record<string, string> = {}) => {
  await page.goto(calendarUrl(params))
  await signInStaff(page, user)
  await expect(page.getByRole('heading', { level: 1, name: 'Kalendář' })).toBeAttached()
}

// A booking block ("Eva Svobodová, 18:00–19:00, Kurt 2, nezaplaceno"): the label's start, so the state may change.
export const block = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name: new RegExp(`^${name}, `) })

// A free slot's "+".
export const freeSlot = (scope: Page | Locator, time: string, court: string) =>
  scope.getByRole('button', { name: `Volno ${time}, ${court}`, exact: true })

export const bookingPanel = (page: Page) => page.getByLabel('Rezervace', { exact: true })

export const newBookingDialog = (page: Page) => page.getByRole('dialog', { name: /^Nová rezervace/ })

// Paid in the only way v1 knows (design §7.1, the interim settlement): the booking reached confirmed_paid. The event
// is append-only, so such a QE booking stays settled and is closed with `setStatus`, not the api.
export const markPaid = (id: string) => {
  setStatus(id, 'confirmed_paid')
  psql(
    `INSERT INTO booking_event (centre_id, booking_id, kind, from_status, to_status, actor_kind, updated_at)
     SELECT centre_id, id, 'status_changed', 'confirmed_unpaid', 'confirmed_paid', 'system', now() FROM booking WHERE id = '${id}'`,
  )
}

// Personal-data views of one profile: the rows a hover card or a panel wrote (XC-16).
export const dataAccessRows = (profileId: string, kind: 'hover_view' | 'booking_view') =>
  Number(
    psql(
      `SELECT count(*) FROM audit_personal_data_access WHERE customer_profile_id = '${profileId}' AND kind = '${kind}'`,
    ),
  )
