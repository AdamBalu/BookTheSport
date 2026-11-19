import { createHash, randomBytes } from 'node:crypto'

import { BookingStatus, CheckInMethod, CheckInMode, GroupMembershipSource } from '../../generated/prisma'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  localPartsOf,
  todayIn,
} from '../../src/catalogue/availability/local-time'
import { Actors, BookingRows, BookingSeed, openRange } from '../../src/platform/trials/sample/sample-bookings'
import { desk, DeskProfile, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { bookingRows, courtLookup, loadActors, priceLines, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { CHECK_IN_IDS, PEOPLE_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'
import { MORNING_BOOKING_IDS, resetDeskProfiles, TENIS_UNLISTED_HOURLY_MINOR } from './reception.seed'

const I = CHECK_IN_IDS
const ACT = CATALOGUE_IDS.activities
const MINUTE_MS = 60_000
/** Minutes of the local day. */
const H = (hour: number, minute = 0): number => hour * 60 + minute

/** Badminton's slot (catalogue seed), the hour every scenario plays, and how far ahead `N` starts (design §9). */
const BADMINTON_SLOT_MINUTES = 30
const PLAY_MINUTES = 60
const N_AHEAD_MINUTES = 30
/** The next day's start when nothing fits today, and the desk's attendance two minutes into a booking (design §9). */
const NEXT_DAY_START = H(8)
const ATTENDED_AFTER_START_MS = 2 * MINUTE_MS
/** K2's Studenti membership ended 30 days ago, inside the 365 days `document_expired` looks back (design §2.2). */
const K2_MEMBERSHIP_FROM_DAYS = -400
const K2_MEMBERSHIP_UNTIL_DAYS = -30

const JIH_DESK_PROFILES: readonly DeskProfile[] = [
  desk(I.vojtechBenes, 'Vojtěch Beneš', '+420604500201'),
  desk(I.filipNovotny, 'Filip Novotný', '+420604500202'),
  desk(I.lenkaMarkova, 'Lenka Marková', '+420604500203'),
]
const ANNA_HORVATHOVA = desk(I.annaHorvathova, 'Anna Horváthová', '+421904500204')

const JIH_OWNED: readonly string[] = [I.k1, I.k2, I.k3, I.k4Kurt3, I.k4Kurt4, I.k5, I.k6]
const SEVER_OWNED: readonly string[] = [I.s1, I.s2, I.s3]
/** A seeded booking's order: the booking id with its own prefix (`5ec1…`); K4's two courts share Kurt 3's. */
const orderIdOf = (bookingId: string): string => `5ec1${(bookingId === I.k4Kurt4 ? I.k4Kurt3 : bookingId).slice(4)}`

interface Context {
  centreId: string
  now: Date
  timezone: string
  currency: Parameters<typeof bookingRows>[1]['currency']
  today: LocalDate
  nowMinute: number
}

interface Start {
  date: LocalDate
  from: number
}

async function loadContext(tx: Tx, centreId: string, now: Date): Promise<Context> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const today = todayIn(timezone, now)
  return { centreId, now, timezone, currency, today, nowMinute: localPartsOf(now, timezone).minute }
}

/** The first `step`-minute boundary ≥ `earliest`, never before opening, that plays out by closing; else the next open day's 8:00. */
async function firstStart(tx: Tx, ctx: Context, earliest: number, step: number): Promise<Start> {
  const open = await openRange(tx, ctx.today, ctx.centreId)
  if (open) {
    const from = Math.max(open.from, Math.ceil(earliest / step) * step)
    if (from + PLAY_MINUTES <= open.to) return { date: ctx.today, from }
  }
  for (let day = 1; day <= 7; day++) {
    const date = addDays(ctx.today, day)
    const next = await openRange(tx, date, ctx.centreId)
    if (next) return { date, from: Math.max(next.from, NEXT_DAY_START) }
  }
  throw new Error(`Centre ${ctx.centreId} has no open day after ${ctx.today}.`)
}

/** The latest `step`-minute boundary ≤ now, capped at closing, when `minutes` of play fit before it today; else null. */
async function lastEnd(tx: Tx, ctx: Context, step: number, minutes: number): Promise<number | null> {
  const open = await openRange(tx, ctx.today, ctx.centreId)
  if (!open) return null
  const end = Math.min(Math.floor(ctx.nowMinute / step) * step, open.to)
  return end - minutes >= open.from ? end : null
}

/** A desk Studenti membership that ended at D−30, granted by test-reception; later rows (QE's re-verification) are revoked. */
async function seedExpiredStudent(tx: Tx, ctx: Context, grantedByStaffId: string): Promise<void> {
  const where = { customerProfileId: I.vojtechBenes, groupId: PRICING_IDS.groups.studenti }
  const rows = await tx.customerGroupMembership.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } })
  const [seeded, ...later] = rows
  await tx.customerGroupMembership.updateMany({
    where: { id: { in: later.map((m) => m.id) }, revokedAt: null },
    data: { revokedAt: ctx.now },
  })
  const values = {
    source: GroupMembershipSource.desk_verified,
    validFrom: fromLocalDate(addDays(ctx.today, K2_MEMBERSHIP_FROM_DAYS)),
    validUntil: fromLocalDate(addDays(ctx.today, K2_MEMBERSHIP_UNTIL_DAYS)),
    revokedAt: null,
    grantedByStaffId,
    deletedAt: null,
  }
  if (seeded) await tx.customerGroupMembership.update({ where: { id: seeded.id }, data: values })
  else await tx.customerGroupMembership.create({ data: { centreId: ctx.centreId, ...where, ...values } })
}

/** Self check-in's tablet row: its token is random and discarded here, so nobody can use it; QE pairs its own. */
async function seedKiosk(tx: Tx, centreId: string, createdByStaffId: string): Promise<void> {
  const values = { createdByStaffId, lastUsedAt: null, revokedAt: null, deletedAt: null }
  await tx.checkInKiosk.upsert({
    where: { id: I.kiosk },
    create: {
      id: I.kiosk,
      centreId,
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      ...values,
    },
    update: values,
  })
}

/** K1–K6 (design §9, plan P1): `N` on Badminton Kurt 1–3, K4's two Tenis courts at `NT`, and the two ended on Kurt 4. */
async function jihSeeds(tx: Tx, ctx: Context): Promise<BookingSeed[]> {
  const court = await courtLookup(tx)
  const badminton = (n: number) => ({
    activityId: ACT.badminton,
    resourceId: court(ACT.badminton, `Kurt ${String(n)}`),
  })
  const tenis = (n: number) => ({
    activityId: ACT.tenis,
    resourceId: court(ACT.tenis, `Kurt ${String(n)}`),
    unlistedHourlyMinor: TENIS_UNLISTED_HOURLY_MINOR,
  })
  const n = await firstStart(tx, ctx, ctx.nowMinute + N_AHEAD_MINUTES, BADMINTON_SLOT_MINUTES)
  const nt = await firstStart(tx, ctx, ctx.nowMinute + 1, PLAY_MINUTES)
  const atN = { date: n.date, from: n.from, to: n.from + PLAY_MINUTES }
  const atNt = { date: nt.date, from: nt.from, to: nt.from + PLAY_MINUTES }
  const end = await lastEnd(tx, ctx, BADMINTON_SLOT_MINUTES, 2 * PLAY_MINUTES)
  const ended =
    end === null
      ? { date: addDays(ctx.today, -1), k5: H(20), k6: H(19) }
      : { date: ctx.today, k5: end - PLAY_MINUTES, k6: end - 2 * PLAY_MINUTES }
  const onKurt4 = (from: number) => ({ ...badminton(4), date: ended.date, from, to: from + PLAY_MINUTES, desk: true })
  return [
    { id: I.k1, ...badminton(1), ...atN, profileId: PEOPLE_IDS.jihCustomer, story: 'paid', desk: false },
    { id: I.k2, ...badminton(2), ...atN, profileId: I.vojtechBenes, story: 'paid', desk: true },
    { id: I.k3, ...badminton(3), ...atN, profileId: I.filipNovotny, story: 'unpaid', desk: true },
    { id: I.k4Kurt3, ...tenis(3), ...atNt, profileId: I.lenkaMarkova, story: 'paid', desk: true },
    { id: I.k4Kurt4, ...tenis(4), ...atNt, profileId: I.lenkaMarkova, story: 'paid', desk: true },
    { id: I.k5, ...onKurt4(ended.k5), profileId: PEOPLE_IDS.martinKratky, story: 'paid' },
    { id: I.k6, ...onKurt4(ended.k6), profileId: I.filipNovotny, story: 'unpaid' },
  ]
}

/** S1–S3 (design §9): Court 1–2 at sever's `NT`, and S3 in the hour that ended last on Court 1. */
async function severSeeds(tx: Tx, ctx: Context): Promise<BookingSeed[]> {
  const court = await courtLookup(tx)
  const tennis = (n: number) => ({
    activityId: ACT.severTennis,
    resourceId: court(ACT.severTennis, `Court ${String(n)}`),
  })
  const nt = await firstStart(tx, ctx, ctx.nowMinute + 1, PLAY_MINUTES)
  const atNt = { date: nt.date, from: nt.from, to: nt.from + PLAY_MINUTES }
  const end = await lastEnd(tx, ctx, PLAY_MINUTES, PLAY_MINUTES)
  const ended =
    end === null
      ? { date: addDays(ctx.today, -1), from: H(20), to: H(21) }
      : { date: ctx.today, from: end - PLAY_MINUTES, to: end }
  return [
    { id: I.s1, ...tennis(1), ...atNt, profileId: PEOPLE_IDS.severCustomer, story: 'paid', desk: false },
    { id: I.s2, ...tennis(2), ...atNt, profileId: PEOPLE_IDS.severBlocked, story: 'paid', desk: false },
    { id: I.s3, ...tennis(1), ...ended, profileId: I.annaHorvathova, story: 'unpaid', desk: true },
  ]
}

async function rowsOf(tx: Tx, ctx: Context, seeds: readonly BookingSeed[], actors: Actors): Promise<BookingRows[]> {
  const rows: BookingRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, ctx.timezone)
    rows.push(bookingRows(ctx.centreId, ctx, actors, seed, await priceLines(tx, ctx, seed, startsAt), orderIdOf))
  }
  return rows
}

/** An order holds one charge part, as `OrdersService` writes a multi-court order: K4's second court adds to the first's. */
function oneChargePart(rows: BookingRows[]): BookingRows[] {
  const first = rows.find((r) => r.booking.id === I.k4Kurt3)?.parts[0]
  const second = rows.find((r) => r.booking.id === I.k4Kurt4)
  if (!first || !second) throw new Error('The check-in seed lost K4.')
  first.amountMinor += second.parts.reduce((sum, part) => sum + part.amountMinor, 0)
  second.parts = []
  return rows
}

/** Plan P2: every calendar booking this run stored `checked_in` has its attendance, entered by test-reception. */
async function seedMorningAttendance(tx: Tx, ctx: Context, staffId: string): Promise<void> {
  const checkedIn = await tx.booking.findMany({
    where: { id: { in: [...MORNING_BOOKING_IDS] }, status: BookingStatus.checked_in },
    select: { id: true, startsAt: true, participants: { select: { personId: true } } },
  })
  await tx.attendance.createMany({
    data: checkedIn.flatMap((booking) =>
      booking.participants.map(({ personId }) => ({
        centreId: ctx.centreId,
        personId,
        bookingId: booking.id,
        staffId,
        day: fromLocalDate(localPartsOf(booking.startsAt, ctx.timezone).date),
        method: CheckInMethod.desk_manual,
        checkedInAt: new Date(booking.startsAt.getTime() + ATTENDED_AFTER_START_MS),
      })),
    ),
  })
}

async function seedJih(tx: Tx, now: Date): Promise<void> {
  const centreId = CENTRE_IDS.jih
  for (const profile of JIH_DESK_PROFILES) await seedDeskProfile(tx, centreId, profile)
  await resetDeskProfiles(
    tx,
    JIH_DESK_PROFILES.map((p) => p.id),
  )
  const ctx = await loadContext(tx, centreId, now)
  const seeds = await jihSeeds(tx, ctx)
  const actors = await loadActors(tx, seeds)
  const { staffId } = actors.reception
  await tx.centreSettings.update({
    where: { centreId },
    data: { checkInMode: CheckInMode.when_needed, selfCheckInEnabled: true },
  })
  await seedKiosk(tx, centreId, staffId)
  await seedExpiredStudent(tx, ctx, staffId)
  const all = oneChargePart(await rowsOf(tx, ctx, seeds, actors))
  await writeBookings(tx, centreId, all, JIH_OWNED, orderIdOf, now)
  await seedMorningAttendance(tx, ctx, staffId)
}

async function seedSever(tx: Tx, now: Date): Promise<void> {
  const centreId = CENTRE_IDS.sever
  await seedDeskProfile(tx, centreId, ANNA_HORVATHOVA)
  await resetDeskProfiles(tx, [ANNA_HORVATHOVA.id])
  const ctx = await loadContext(tx, centreId, now)
  await tx.centreSettings.update({
    where: { centreId },
    data: { checkInMode: CheckInMode.everyone, selfCheckInEnabled: false },
  })
  const seeds = await severSeeds(tx, ctx)
  const actors = await loadActors(tx, seeds, 'test-sever-reception')
  const policy = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId, archivedAt: null },
    select: { id: true },
  })
  const all = (await rowsOf(tx, ctx, seeds, actors)).map((rows) => ({
    ...rows,
    booking: { ...rows.booking, cancellationPolicyId: policy.id },
  }))
  await writeBookings(tx, centreId, all, SEVER_OWNED, orderIdOf, now)
}

/**
 * Idempotent check-in scenarios (check-in design §9, plan P1 and P2), after the reception seed: the rules (jih
 * `when_needed` with self check-in and a seeded kiosk nobody can use, sever `everyone`), K1–K6 and S1–S3 by fixed id
 * (`CHECK_IN_IDS`), instants from the run's centre-local today and now, and the attendance of the calendar's morning.
 * Every run writes the seeded state again, so a check-in, an undo, a completion or a no-show is undone. Run it between
 * 8:00 and 20:00 for `N` to be today and check-in open.
 */
export async function seedCheckIn(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJih(tx, now), 60_000)
  await inCentre(client, CENTRE_IDS.sever, (tx) => seedSever(tx, now), 60_000)
}
