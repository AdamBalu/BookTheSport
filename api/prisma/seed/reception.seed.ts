import { BookingOrigin, BookingStatus } from '../../generated/prisma'
import {
  addDays,
  instantAt,
  LocalDate,
  localPartsOf,
  todayIn,
  weekdayOf,
} from '../../src/catalogue/availability/local-time'
import { BookingRows, BookingSeed, openRange, Story } from '../../src/platform/trials/sample/sample-bookings'
import { desk, DeskProfile, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import {
  bookingRows,
  cancelOverlapping,
  courtLookup,
  loadActors,
  priceLines,
  Span,
  writeBookings,
} from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { PEOPLE_IDS, RECEPTION_IDS } from './people.ids'

const R = RECEPTION_IDS
const ACT = CATALOGUE_IDS.activities
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
/** Minutes of the local day. */
const H = (hour: number, minute = 0): number => hour * 60 + minute

/** `bec00000-0000-4000-8000-0000000<kind><nnnn>`: the day (kind 5 afternoon, 6 morning) and week (7) bookings. */
const id = (kind: number, n: number): string =>
  `bec00000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`
/** A seeded booking's order: the booking id with its own prefix (`5ec0…`), one order per booking. */
const orderIdOf = (bookingId: string): string => `5ec0${bookingId.slice(4)}`

/** The desk profiles of the busy day, the Tenis week and the move (no account, no shared phone). */
const DESK_PROFILES: readonly DeskProfile[] = [
  desk(R.karelSvoboda, 'Karel Svoboda', '+420604500101'),
  desk(R.ondrejMaly, 'Ondřej Malý', '+420604500102'),
  desk(R.lucieHorakova, 'Lucie Horáková', '+420604500103'),
  desk(R.filipKral, 'Filip Král', '+420604500104'),
  desk(R.terezaBenesova, 'Tereza Benešová', '+420604500105'),
  desk(R.davidProchazka, 'David Procházka', '+420604500106'),
  desk(R.veronikaKucerova, 'Veronika Kučerová', '+420604500107'),
  desk(R.jakubVesely, 'Jakub Veselý', '+420604500108'),
]
/** The fillers take turns by position; Ondřej Malý is the no-show (his fee is owed, no test customer is blocked). */
const FILLERS: readonly string[] = [
  R.lucieHorakova,
  R.filipKral,
  R.terezaBenesova,
  R.davidProchazka,
  R.veronikaKucerova,
  R.jakubVesely,
]
const filler = (n: number): string => FILLERS[n % FILLERS.length] ?? R.lucieHorakova

/** One seeded block on "Kurt n": local minutes and whether it is paid. */
type Block = [court: number, from: number, to: number, paid: boolean]
/** One morning block on "Kurt n": local minutes and whether it ends as a no-show (else checked in). */
type MorningBlock = [court: number, from: number, to: number, noShow: boolean]

/**
 * Today 15:00–22:00 on Squash Kurt 1–6, fully booked (CAL-1): these 34 blocks plus the customers seed's Eva Svobodová
 * (Kurt 2 18:00–19:00) and Jiří Novák (Kurt 1 19:00–20:00), both unpaid, are 36 bookings, 32 paid and 4 unpaid.
 */
const AFTERNOON: readonly Block[] = [
  [1, H(15), H(16, 30), true],
  [1, H(16, 30), H(17, 30), true],
  [1, H(17, 30), H(19), true],
  [1, H(20), H(21), true],
  [1, H(21), H(22), true],
  [2, H(15), H(16), true],
  [2, H(16), H(17, 30), true],
  [2, H(17, 30), H(18), true],
  [2, H(19), H(20, 30), true],
  [2, H(20, 30), H(22), true],
  [3, H(15), H(16), true],
  [3, H(16), H(17, 30), true],
  [3, H(17, 30), H(18, 30), true],
  [3, H(18, 30), H(19, 30), true],
  [3, H(19, 30), H(21), true],
  [3, H(21), H(22), true],
  [4, H(15), H(16, 30), true],
  [4, H(16, 30), H(17), true],
  [4, H(17), H(18), true],
  [4, H(18), H(19, 30), true],
  [4, H(19, 30), H(20, 30), true],
  [4, H(20, 30), H(22), false],
  [5, H(15), H(16), true],
  [5, H(16), H(17), true],
  [5, H(17), H(18, 30), true],
  [5, H(18, 30), H(19, 30), true],
  [5, H(19, 30), H(20, 30), true],
  [5, H(20, 30), H(22), true],
  [6, H(15), H(16, 30), true],
  [6, H(16, 30), H(17, 30), false],
  [6, H(17, 30), H(19), true],
  [6, H(19), H(20), true],
  [6, H(20), H(21), true],
  [6, H(21), H(22), true],
]
/** Today's morning on Squash (CAL-7): six paid bookings checked in and one pay-later no-show, once they have ended. */
const MORNING: readonly MorningBlock[] = [
  [1, H(8), H(9), false],
  [2, H(8, 30), H(9, 30), false],
  [3, H(9), H(10), true],
  [4, H(9, 30), H(10, 30), false],
  [5, H(10), H(11), false],
  [6, H(10, 30), H(11, 30), false],
  [1, H(11), H(12), false],
]
/** Tenis Kurt 1 in the week of today (CAL-5): 12 one-hour bookings, as days from Monday and the local start. */
const WEEK: readonly [day: number, from: number][] = [
  [0, H(17)],
  [0, H(18)],
  [1, H(17)],
  [1, H(19)],
  [2, H(16)],
  [2, H(18)],
  [3, H(17)],
  [3, H(19)],
  [4, H(16)],
  [4, H(18)],
  [5, H(10)],
  [6, H(10)],
]
/** Tenis Kurt 1 (outdoor clay) where `seedCoveredSportsPricing` did not run: 400 Kč an hour, as its winter list's rate. */
export const TENIS_UNLISTED_HOURLY_MINOR = 40_000
/** The live hold is one hour; with no free Squash slot left today it is tomorrow 8:00 on Kurt 6. */
const HOLD_MINUTES = 60
const SLOT_MINUTES = 30
const HOLD_FALLBACK = { court: 6, from: H(8) }

/** The morning bookings, which the check-in seed gives attendance once they are stored `checked_in`. */
export const MORNING_BOOKING_IDS: readonly string[] = MORNING.map((_, n) => id(6, n))

const ownedIds = (): string[] => [
  R.karelMonday,
  R.liveHold,
  ...AFTERNOON.map((_, n) => id(5, n)),
  ...MORNING_BOOKING_IDS,
  ...WEEK.map((_, n) => id(7, n)),
]

interface Context {
  centreId: string
  today: LocalDate
  now: Date
  timezone: string
  squash: (court: number) => string
}

const ended = (ctx: Context, date: LocalDate, to: number): boolean => instantAt(date, to, ctx.timezone) <= ctx.now

/** Blocks inside the day's jih hours (a public holiday's shorter hours drop the rest; a closed day drops all). */
async function withinHours<T extends { from: number; to: number }>(
  tx: Tx,
  ctx: Context,
  date: LocalDate,
  rows: T[],
): Promise<T[]> {
  const open = await openRange(tx, date, ctx.centreId)
  return open ? rows.filter((r) => r.from >= open.from && r.to <= open.to) : []
}

async function daySeeds(tx: Tx, ctx: Context): Promise<BookingSeed[]> {
  const squash = { activityId: ACT.squash, date: ctx.today, desk: true }
  const afternoon = AFTERNOON.map(([court, from, to, paid], n): BookingSeed => ({
    ...squash,
    id: id(5, n),
    resourceId: ctx.squash(court),
    profileId: filler(n),
    from,
    to,
    story: paid ? 'paid' : 'unpaid',
  }))
  const morning = MORNING.map(([court, from, to, noShow], n): BookingSeed => {
    const done = ended(ctx, ctx.today, to)
    const story: Story = noShow ? (done ? 'no_show_unpaid' : 'unpaid') : done ? 'checked_in' : 'paid'
    return {
      ...squash,
      id: id(6, n),
      resourceId: ctx.squash(court),
      profileId: noShow ? R.ondrejMaly : filler(n + 3),
      from,
      to,
      story,
    }
  })
  return withinHours(tx, ctx, ctx.today, [...afternoon, ...morning])
}

async function weekSeeds(
  tx: Tx,
  ctx: Context,
  court: (activityId: string, name: string) => string,
): Promise<BookingSeed[]> {
  const monday = addDays(ctx.today, 1 - weekdayOf(ctx.today))
  const seeds: BookingSeed[] = []
  for (const [n, [day, from]] of WEEK.entries()) {
    const date = addDays(monday, day)
    const to = from + 60
    const paid = n % 3 !== 2
    const done = ended(ctx, date, to)
    const story: Story = done ? (paid ? 'played_paid' : 'played_unpaid') : paid ? 'paid' : 'unpaid'
    const seed: BookingSeed = {
      id: id(7, n),
      activityId: ACT.tenis,
      resourceId: court(ACT.tenis, 'Kurt 1'),
      profileId: filler(n + 1),
      date,
      from,
      to,
      story,
      desk: true,
      unlistedHourlyMinor: TENIS_UNLISTED_HOURLY_MINOR,
    }
    seeds.push(...(await withinHours(tx, ctx, date, [seed])))
  }
  return seeds
}

/** The first Monday on or after D+5 that is open and not a public holiday's other hours (Po–Pá 7–15 at 300 Kč). */
async function moveMonday(tx: Tx, ctx: Context): Promise<LocalDate> {
  const first = addDays(ctx.today, 5 + ((8 - weekdayOf(addDays(ctx.today, 5))) % 7))
  for (let week = 0; week < 4; week++) {
    const date = addDays(first, week * 7)
    const open = await openRange(tx, date, ctx.centreId)
    if (open && open.from <= H(7) && open.to >= H(22)) return date
  }
  throw new Error(`No regular Monday after ${ctx.today}.`)
}

/**
 * BKG-8: Karel Svoboda's paid desk booking on Squash Kurt 5 9:00–10:00 at the default group's 300 Kč, revision 0; the
 * same court's 18:00–19:00 (the 400 Kč band) and tomorrow's Kurt 2 9:00–10:00 (the walk-in) are kept free.
 */
async function moveSeeds(tx: Tx, ctx: Context): Promise<{ seed: BookingSeed; free: Span[] }> {
  const date = await moveMonday(tx, ctx)
  const tomorrow = addDays(ctx.today, 1)
  const span = (court: number, on: LocalDate, from: number, to: number): Span => ({
    resourceId: ctx.squash(court),
    startsAt: instantAt(on, from, ctx.timezone),
    endsAt: instantAt(on, to, ctx.timezone),
  })
  return {
    seed: {
      id: R.karelMonday,
      activityId: ACT.squash,
      resourceId: ctx.squash(5),
      profileId: R.karelSvoboda,
      date,
      from: H(9),
      to: H(10),
      story: 'paid',
      desk: true,
    },
    free: [span(5, date, H(18), H(19)), span(2, tomorrow, H(9), H(10))],
  }
}

/**
 * G-R3: Jana Dvořáková's (test-customer-trusted) live online hold of one hour on the first free Squash slot later
 * today, else tomorrow 8:00 on Kurt 6. Free means outside the seeded day and every other active booking.
 */
async function holdSeed(tx: Tx, ctx: Context, day: readonly BookingSeed[]): Promise<BookingSeed> {
  const base = {
    id: R.liveHold,
    activityId: ACT.squash,
    profileId: PEOPLE_IDS.jihTrusted,
    story: 'live_hold' as const,
    desk: false,
  }
  const open = await openRange(tx, ctx.today, ctx.centreId)
  const courts = [1, 2, 3, 4, 5, 6].map((n) => ctx.squash(n))
  const others = await tx.booking.findMany({
    where: {
      id: { notIn: ownedIds() },
      resourceId: { in: courts },
      status: { notIn: [BookingStatus.cancelled, BookingStatus.expired] },
      origin: { not: BookingOrigin.imported_history },
      deletedAt: null,
      startsAt: { lt: instantAt(addDays(ctx.today, 1), 0, ctx.timezone) },
      endsAt: { gt: instantAt(ctx.today, 0, ctx.timezone) },
      OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: ctx.now } }],
    },
    select: { resourceId: true, startsAt: true, endsAt: true },
  })
  const nowMinute = localPartsOf(ctx.now, ctx.timezone).minute
  const first = Math.ceil((nowMinute + 1) / SLOT_MINUTES) * SLOT_MINUTES
  for (let from = first; open && from + HOLD_MINUTES <= open.to; from += SLOT_MINUTES) {
    if (from < open.from) continue
    const startsAt = instantAt(ctx.today, from, ctx.timezone)
    const endsAt = instantAt(ctx.today, from + HOLD_MINUTES, ctx.timezone)
    const resourceId = courts.find(
      (court) =>
        !day.some((b) => b.resourceId === court && b.from < from + HOLD_MINUTES && from < b.to) &&
        !others.some((b) => b.resourceId === court && b.startsAt < endsAt && startsAt < b.endsAt),
    )
    if (resourceId) return { ...base, resourceId, date: ctx.today, from, to: from + HOLD_MINUTES }
  }
  return {
    ...base,
    resourceId: ctx.squash(HOLD_FALLBACK.court),
    date: addDays(ctx.today, 1),
    from: HOLD_FALLBACK.from,
    to: HOLD_FALLBACK.from + HOLD_MINUTES,
  }
}

/** Restores what a QE merge, block, lift or trust change touched on a seed's desk profiles. */
export async function resetDeskProfiles(tx: Tx, profileIds: readonly string[]): Promise<void> {
  await tx.customerProfile.updateMany({
    where: { id: { in: [...profileIds] } },
    data: {
      mergedIntoId: null,
      mergedAt: null,
      blockedAt: null,
      blockReason: null,
      blockedByStaffId: null,
      trustedPayLater: false,
      bookingLimitLiftedAt: null,
    },
  })
}

/** CAL-2: Eva Svobodová's second note by test-reception, newer than the customers seed's "Preferuje kurt 6". */
async function seedCashNote(tx: Tx, centreId: string, authorStaffId: string, now: Date): Promise<void> {
  const values = {
    customerProfileId: PEOPLE_IDS.evaSvobodova,
    authorStaffId,
    text: 'Platí vždy hotově',
    deletedAt: null,
  }
  await tx.customerNote.upsert({
    where: { id: R.evaCashNote },
    create: { id: R.evaCashNote, centreId, ...values, createdAt: new Date(now.getTime() - 2 * DAY_MS) },
    update: values,
  })
}

/**
 * Idempotent busy reception day (reception-calendar design §10), after the customers seed: fixed ids (`RECEPTION_IDS`,
 * `bec00000-…`), instants from the run's centre-local today `D` and now. Today's Squash afternoon is full (36 with the
 * customers seed's two), the morning has six checked-in bookings and one no-show once they have ended, Tenis Kurt 1 has
 * 12 bookings this week, Karel Svoboda's Monday booking waits for a move and Jana's hold is live for 14 minutes. Every run
 * writes the seeded state again (statuses, times, revision 0 lines, due parts, events), so a move, a cancellation or a
 * no-show is undone; an active booking it did not write that overlaps a seeded one or a kept-free span is cancelled.
 */
export async function seedReception(client: ExtendedPrismaClient): Promise<void> {
  const centreId = CENTRE_IDS.jih
  const centre = await client.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const now = new Date()
  const lookups = { now, timezone: centre.timezone, currency: centre.currency }
  await inCentre(
    client,
    centreId,
    async (tx) => {
      for (const profile of DESK_PROFILES) await seedDeskProfile(tx, centreId, profile)
      await resetDeskProfiles(
        tx,
        DESK_PROFILES.map((p) => p.id),
      )
      const court = await courtLookup(tx)
      const ctx: Context = {
        centreId,
        today: todayIn(centre.timezone, now),
        now,
        timezone: centre.timezone,
        squash: (n) => court(ACT.squash, `Kurt ${String(n)}`),
      }
      const day = await daySeeds(tx, ctx)
      const move = await moveSeeds(tx, ctx)
      const seeds = [...day, ...(await weekSeeds(tx, ctx, court)), move.seed, await holdSeed(tx, ctx, day)]
      const actors = await loadActors(tx, seeds)
      const all: BookingRows[] = []
      for (const seed of seeds) {
        const startsAt = instantAt(seed.date, seed.from, centre.timezone)
        all.push(bookingRows(centreId, lookups, actors, seed, await priceLines(tx, lookups, seed, startsAt), orderIdOf))
      }
      const owned = ownedIds()
      const freed = await cancelOverlapping(tx, centreId, move.free, owned, now)
      if (freed > 0) process.stderr.write(`Seed: cancelled ${String(freed)} bookings in slots the seed keeps free.\n`)
      await writeBookings(tx, centreId, all, owned, orderIdOf, now)
      await seedCashNote(tx, centreId, actors.reception.staffId, now)
    },
    60_000,
  )
}
