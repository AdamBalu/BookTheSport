import { ActorKind, BookingEventKind, BookingStatus, CheckInMethod, OrderLineKind } from '../../generated/prisma'
import { CourtCoverage, coverageOf } from '../../src/benefit-cards/coverage/card-coverage'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  localPartsOf,
  todayIn,
  weekdayOf,
} from '../../src/catalogue/availability/local-time'
import { Actors, BookingRows, BookingSeed, openRange, Story } from '../../src/platform/trials/sample/sample-bookings'
import { desk, DeskProfile, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { bookingRows, courtLookup, loadActors, priceLines, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { postSeededBenefitUse } from './ledger.seed'
import { BENEFIT_IDS } from './people.ids'
import { resetDeskProfiles } from './reception.seed'

const I = BENEFIT_IDS
const ACT = CATALOGUE_IDS.activities
const MINUTE_MS = 60_000
/** Minutes of the local day. */
const H = (hour: number): number => hour * 60

const PLAY_MINUTES = 60
const PADEL_SLOT_MINUTES = 30
/** Minutes of play one card covers (design §9). */
const SQUASH_MINUTES_PER_CARD = 30
const PADEL_MINUTES_PER_CARD = 15
const BADMINTON_MINUTES_PER_CARD = 30
/** Reception checks a seeded visit in two minutes before its start, as the morning's attendance reads. */
const CHECKED_IN_BEFORE_MS = 2 * MINUTE_MS

/** Design §9: last month's figures, which the report's evidence quotes (T5). */
const SQUASH_VISITS = 37
const PADEL_VISITS = 12
const BADMINTON_VISITS = 5
const NO_SHOWS = 2
/** Other seeds keep their history at 18:00 and to the last days before today; a month's 1st–20th mornings are clear. */
const LAST_MONTH_LAST_DAY = 20
/** Saturday → next Monday would be D+2, the sold-out day (booking seed): C1 and C2 must not cancel its fillers. */
const FIRST_MONDAY_IN_DAYS = 3
const MONDAY = 1

const MULTISPORT = { name: 'MultiSport', mark: 'MS' }
const COMPANY = { name: 'Firemní benefit', mark: 'FB' }

const RADEK_BENES = desk(I.radekBenes, 'Radek Beneš', '+420604500401')
/** Carries every seeded debt (the no-shows, last month's remainders), so none shows on C3's and C4's panel for Radek. */
const ALENA_DUSKOVA = desk(I.alenaDuskova, 'Alena Dušková', '+420604500402')
const PROFILES: readonly DeskProfile[] = [RADEK_BENES, ALENA_DUSKOVA]

const NAMED: readonly string[] = [I.c1, I.c2, I.c3, I.c4Kurt1, I.c4Kurt2, I.c5, I.c6]
const lastMonthId = (n: number): string => `bec30000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`
const LAST_MONTH_IDS: readonly string[] = Array.from(
  { length: SQUASH_VISITS + PADEL_VISITS + BADMINTON_VISITS + NO_SHOWS },
  (_, n) => lastMonthId(n),
)
const OWNED: readonly string[] = [...NAMED, ...LAST_MONTH_IDS]
/** A seeded booking's order: the booking id with its own prefix (`5ec3…`); C4's two courts share Kurt 1's. */
const orderIdOf = (bookingId: string): string => `5ec3${(bookingId === I.c4Kurt2 ? I.c4Kurt1 : bookingId).slice(4)}`

interface Context {
  centreId: string
  now: Date
  timezone: string
  currency: Parameters<typeof bookingRows>[1]['currency']
  today: LocalDate
  nowMinute: number
}

interface Providers {
  multiSport: string
  company: string
}

/** A seeded booking with its cards: `cardsUsed` set means reception confirmed them at check-in. */
interface CardSeed extends BookingSeed {
  providerId: string
  minutesPerCard: number
  cardsDeclared: number
  cardsUsed?: number
}

interface CardRows {
  rows: BookingRows
  seed: CardSeed
  coverage: CourtCoverage | null
}

/** The first boundary ≥ now with an hour of play before it (C3) and after it (C4); else the next open day's second hour. */
async function padelStart(tx: Tx, ctx: Context): Promise<{ date: LocalDate; from: number }> {
  const open = await openRange(tx, ctx.today, ctx.centreId)
  if (open) {
    const from = Math.max(open.from + PLAY_MINUTES, Math.ceil(ctx.nowMinute / PADEL_SLOT_MINUTES) * PADEL_SLOT_MINUTES)
    if (from + PLAY_MINUTES <= open.to) return { date: ctx.today, from }
  }
  for (let day = 1; day <= 7; day++) {
    const date = addDays(ctx.today, day)
    const next = await openRange(tx, date, ctx.centreId)
    if (next) return { date, from: next.from + PLAY_MINUTES }
  }
  throw new Error(`Centre ${ctx.centreId} has no open day after ${ctx.today}.`)
}

/** A weekday with the regular hours: no holiday, so the prices of an ordinary weekday's morning. */
async function isRegularDay(tx: Tx, centreId: string, date: LocalDate): Promise<boolean> {
  const open = await openRange(tx, date, centreId)
  return open !== null && open.from <= H(7) && open.to >= H(22)
}

async function mondayAhead(tx: Tx, ctx: Context): Promise<LocalDate> {
  const first = addDays(ctx.today, FIRST_MONDAY_IN_DAYS)
  const monday = addDays(first, (MONDAY + 7 - weekdayOf(first)) % 7)
  for (let week = 0; week < 4; week++) {
    const date = addDays(monday, week * 7)
    if (await isRegularDay(tx, ctx.centreId, date)) return date
  }
  throw new Error(`No regular Monday after ${ctx.today}.`)
}

/** The nearest open day at least `days` back: a closed one (a holiday) moves the scenario, never drops it. */
async function openDayBack(tx: Tx, ctx: Context, days: number): Promise<LocalDate> {
  for (let back = days; back < days + 7; back++) {
    const date = addDays(ctx.today, -back)
    if (await openRange(tx, date, ctx.centreId)) return date
  }
  throw new Error(`Centre ${ctx.centreId} has no open day before ${ctx.today}.`)
}

/** C1–C6 (design §9): pending cards, except C5's, which ended as a no-show. */
async function scenarios(tx: Tx, ctx: Context, providers: Providers): Promise<CardSeed[]> {
  const court = await courtLookup(tx)
  const online = { profileId: I.radekBenes, desk: false, story: 'unpaid' as Story }
  const cards = (minutesPerCard: number, cardsDeclared: number) => ({
    providerId: providers.multiSport,
    minutesPerCard,
    cardsDeclared,
  })
  const squash = (n: number, cardsDeclared: number) => ({
    activityId: ACT.squash,
    resourceId: court(ACT.squash, `Kurt ${String(n)}`),
    ...cards(SQUASH_MINUTES_PER_CARD, cardsDeclared),
  })
  const padel = (n: number, cardsDeclared: number) => ({
    activityId: ACT.padel,
    resourceId: court(ACT.padel, `Kurt ${String(n)}`),
    ...cards(PADEL_MINUTES_PER_CARD, cardsDeclared),
  })
  const monday = await mondayAhead(tx, ctx)
  const np = await padelStart(tx, ctx)
  const atNp = { date: np.date, from: np.from, to: np.from + PLAY_MINUTES }
  return [
    { id: I.c1, ...online, ...squash(1, 2), date: monday, from: H(10), to: H(11) },
    { id: I.c2, ...online, ...squash(2, 1), date: monday, from: H(11), to: H(12) },
    { id: I.c3, ...online, ...padel(1, 2), date: np.date, from: np.from - PLAY_MINUTES, to: np.from },
    { id: I.c4Kurt1, ...online, ...padel(1, 4), ...atNp },
    { id: I.c4Kurt2, ...online, ...padel(2, 4), ...atNp },
    {
      id: I.c5,
      ...online,
      ...squash(6, 2),
      profileId: I.alenaDuskova,
      story: 'no_show_unpaid',
      date: await openDayBack(tx, ctx, 1),
      from: H(10),
      to: H(11),
    },
    { id: I.c6, ...online, ...squash(6, 2), date: await openDayBack(tx, ctx, 2), from: H(10), to: H(11) },
  ]
}

/** One hour on each court at each hour, one regular day after another, as many as asked for. */
function slots(
  days: readonly LocalDate[],
  courts: readonly string[],
  hours: readonly number[],
  count: number,
): { resourceId: string; date: LocalDate; from: number; to: number }[] {
  const all = courts.flatMap((resourceId) =>
    hours.flatMap((hour) => days.map((date) => ({ resourceId, date, from: H(hour), to: H(hour + 1) }))),
  )
  if (all.length < count) throw new Error(`Last month has room for ${String(all.length)} of ${String(count)} bookings.`)
  return all.slice(0, count)
}

/**
 * Last month (design §9): 37 MultiSport visits on Squash and 12 on Padel, 3 of them with a remainder, 2 MultiSport
 * no-shows and 5 Firemní benefit visits on Badminton. When today is the 1st, C5 is itself one of the two no-shows.
 */
async function lastMonth(tx: Tx, ctx: Context, providers: Providers, c5Date: LocalDate): Promise<CardSeed[]> {
  const court = await courtLookup(tx)
  const firstOfThisMonth = `${ctx.today.slice(0, 7)}-01`
  const month = addDays(firstOfThisMonth, -1).slice(0, 7)
  const days: LocalDate[] = []
  for (let day = 1; day <= LAST_MONTH_LAST_DAY; day++) {
    const date = `${month}-${String(day).padStart(2, '0')}`
    if (await isRegularDay(tx, ctx.centreId, date)) days.push(date)
  }
  const squashCourts = [court(ACT.squash, 'Kurt 5'), court(ACT.squash, 'Kurt 6')]
  const padelCourts = [court(ACT.padel, 'Kurt 1'), court(ACT.padel, 'Kurt 2')]
  const noShows = c5Date.startsWith(month) ? NO_SHOWS - 1 : NO_SHOWS
  const squash = slots(days, squashCourts, [8, 9], SQUASH_VISITS + noShows)
  const padel = slots(days, padelCourts, [9], PADEL_VISITS)
  const badminton = slots(days, [court(ACT.badminton, 'Kurt 3')], [9], BADMINTON_VISITS)
  const multiSport = {
    providerId: providers.multiSport,
    profileId: I.radekBenes,
    desk: false,
    story: 'unpaid' as Story,
  }
  const seeds: Omit<CardSeed, 'id'>[] = [
    ...squash.slice(0, SQUASH_VISITS).map((slot, n) => ({
      ...multiSport,
      ...slot,
      activityId: ACT.squash,
      minutesPerCard: SQUASH_MINUTES_PER_CARD,
      cardsDeclared: 2,
      // Two came with one card of the two they declared: 150 Kč left to pay.
      cardsUsed: n < 2 ? 1 : 2,
      profileId: n < 2 ? I.alenaDuskova : I.radekBenes,
    })),
    ...padel.map((slot, n) => ({
      ...multiSport,
      ...slot,
      activityId: ACT.padel,
      minutesPerCard: PADEL_MINUTES_PER_CARD,
      cardsDeclared: 4,
      // One came with three cards of four: 75 Kč left to pay.
      cardsUsed: n < 1 ? 3 : 4,
      profileId: n < 1 ? I.alenaDuskova : I.radekBenes,
    })),
    ...badminton.map((slot) => ({
      ...multiSport,
      ...slot,
      providerId: providers.company,
      activityId: ACT.badminton,
      minutesPerCard: BADMINTON_MINUTES_PER_CARD,
      cardsDeclared: 2,
      cardsUsed: 2,
    })),
    ...squash.slice(SQUASH_VISITS).map((slot) => ({
      ...multiSport,
      ...slot,
      profileId: I.alenaDuskova,
      story: 'no_show_unpaid' as const,
      activityId: ACT.squash,
      minutesPerCard: SQUASH_MINUTES_PER_CARD,
      cardsDeclared: 2,
    })),
  ]
  return seeds.map((seed, n) => ({ ...seed, id: lastMonthId(n) }))
}

/** Coverage from the one source of its figures (XC-8), on the booking's own lines: all of them are play here. */
function coverageFor(seed: CardSeed, rows: BookingRows, cards: number): CourtCoverage {
  const playMinor = rows.lines
    .filter((line) => line.kind === OrderLineKind.court_time || line.kind === OrderLineKind.surcharge)
    .reduce((sum, line) => sum + line.amountMinor, 0)
  return coverageOf(
    {
      bookingId: seed.id,
      resourceId: seed.resourceId,
      minutes: seed.to - seed.from,
      playMinor,
      totalMinor: playMinor,
      settledByOthersMinor: 0,
    },
    cards,
    seed.minutesPerCard,
  )
}

/** The rows `BookingsService` and `CheckInService` leave: the declaration on the confirmation's event, then the check-in. */
function withCards(seed: CardSeed, rows: BookingRows, actors: Actors): CardRows {
  const declared = rows.events.map((event) =>
    event.toStatus === BookingStatus.confirmed_unpaid
      ? { ...event, details: { benefit: { providerId: seed.providerId, cards: seed.cardsDeclared } } }
      : event,
  )
  if (seed.cardsUsed === undefined) return { seed, coverage: null, rows: { ...rows, events: declared } }
  const coverage = coverageFor(seed, rows, seed.cardsUsed)
  return {
    seed,
    coverage,
    rows: {
      ...rows,
      booking: { ...rows.booking, status: BookingStatus.checked_in },
      events: [
        ...declared,
        {
          centreId: rows.booking.centreId,
          bookingId: seed.id,
          kind: BookingEventKind.status_changed,
          fromStatus: BookingStatus.confirmed_unpaid,
          toStatus: BookingStatus.checked_in,
          actorKind: ActorKind.staff,
          actorAccountId: actors.reception.accountId,
          details: {
            method: CheckInMethod.desk_manual,
            reasons: ['verify_benefit'],
            benefit: {
              providerId: seed.providerId,
              cardsDeclared: seed.cardsDeclared,
              cardsUsed: seed.cardsUsed,
              coveredMinor: coverage.coveredMinor,
            },
          },
          createdAt: checkedInAt(rows),
        },
      ],
    },
  }
}

const checkedInAt = (rows: BookingRows): Date => new Date(rows.booking.startsAt.getTime() - CHECKED_IN_BEFORE_MS)

/** An order holds one charge part, as `OrdersService` writes a multi-court order: C4's second court adds to the first's. */
function oneChargePartForC4(all: CardRows[]): CardRows[] {
  const first = all.find(({ seed }) => seed.id === I.c4Kurt1)?.rows.parts[0]
  const second = all.find(({ seed }) => seed.id === I.c4Kurt2)?.rows
  if (!first || !second) throw new Error('The benefit cards seed lost C4.')
  first.amountMinor += second.parts.reduce((sum, part) => sum + part.amountMinor, 0)
  second.parts = []
  return all
}

/** The uses, and the attendance every seeded `checked_in` has (check-in design §9). */
async function writeCards(tx: Tx, ctx: Context, all: readonly CardRows[], actors: Actors): Promise<void> {
  const { staffId, accountId } = actors.reception
  await tx.benefitCardUse.createMany({
    data: all.map(({ seed, rows, coverage }) => ({
      centreId: ctx.centreId,
      bookingId: seed.id,
      providerId: seed.providerId,
      cardsDeclared: seed.cardsDeclared,
      minutesPerCard: seed.minutesPerCard,
      updatedBy: accountId,
      ...(coverage === null
        ? {}
        : {
            cardsUsed: coverage.cards,
            coveredMinutes: coverage.coveredMinutes,
            coveredMinor: coverage.coveredMinor,
            confirmedAt: checkedInAt(rows),
            confirmedByStaffId: staffId,
          }),
    })),
  })
  for (const { seed, rows, coverage } of all)
    if (coverage !== null && coverage.coveredMinor > 0)
      await postSeededBenefitUse(tx, {
        bookingId: seed.id,
        providerId: seed.providerId,
        coveredMinor: coverage.coveredMinor,
        at: checkedInAt(rows),
        staffId,
      })
  await tx.attendance.createMany({
    data: all.flatMap(({ rows, coverage }) =>
      coverage === null
        ? []
        : [
            {
              centreId: ctx.centreId,
              personId: rows.participant.personId,
              bookingId: rows.booking.id,
              staffId,
              day: fromLocalDate(localPartsOf(rows.booking.startsAt, ctx.timezone).date),
              method: CheckInMethod.desk_manual,
              checkedInAt: checkedInAt(rows),
            },
          ],
    ),
  })
}

/** The scheme's row, found by name so an admin's own is reused (names are unique per centre), else with `fallbackId`. */
async function seedProvider(
  tx: Tx,
  centreId: string,
  scheme: { name: string; mark: string },
  fixedId: string,
): Promise<string> {
  // The fixed id first: a run after the seed renamed the provider updates its row (and its unique id) in place.
  const found =
    (await tx.benefitProvider.findFirst({ where: { centreId, id: fixedId }, select: { id: true } })) ??
    (await tx.benefitProvider.findFirst({
      where: { centreId, name: { equals: scheme.name, mode: 'insensitive' } },
      select: { id: true },
    }))
  const values = { ...scheme, enabled: true }
  if (found) {
    await tx.benefitProvider.update({ where: { id: found.id }, data: values })
    return found.id
  }
  await tx.benefitProvider.create({ data: { id: fixedId, centreId, ...values } })
  return fixedId
}

/** The centre's first row is the MultiSport every centre starts with, whatever an earlier run's admin renamed it to. */
async function defaultProviderId(tx: Tx, centreId: string): Promise<string> {
  const { id } = await tx.benefitProvider.findFirstOrThrow({
    where: { centreId },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  })
  return id
}

/** Exactly these coverage rows: a cleared cell comes back, an added one goes (it is deleted on null, design §5.1). */
async function seedCoverage(
  tx: Tx,
  centreId: string,
  providerId: string,
  minutes: readonly { activityId: string; minutesPerCard: number }[],
): Promise<void> {
  await tx.benefitCoverage.deleteMany({
    where: { centreId, providerId, activityId: { notIn: minutes.map((m) => m.activityId) } },
  })
  for (const { activityId, minutesPerCard } of minutes) {
    await tx.benefitCoverage.upsert({
      where: { centreId_providerId_activityId: { centreId, providerId, activityId } },
      create: { centreId, providerId, activityId, minutesPerCard },
      update: { minutesPerCard },
    })
  }
}

async function seedJihProviders(tx: Tx, centreId: string): Promise<Providers> {
  const multiSport = await defaultProviderId(tx, centreId)
  await tx.benefitProvider.update({ where: { id: multiSport }, data: { ...MULTISPORT, enabled: true } })
  const company = await seedProvider(tx, centreId, COMPANY, I.companyProvider)
  // A provider QE added stays, turned off (providers are never deleted, design §2.1).
  await tx.benefitProvider.updateMany({
    where: { centreId, id: { notIn: [multiSport, company] } },
    data: { enabled: false },
  })
  await seedCoverage(tx, centreId, multiSport, [
    { activityId: ACT.squash, minutesPerCard: SQUASH_MINUTES_PER_CARD },
    { activityId: ACT.padel, minutesPerCard: PADEL_MINUTES_PER_CARD },
  ])
  await seedCoverage(tx, centreId, company, [{ activityId: ACT.badminton, minutesPerCard: BADMINTON_MINUTES_PER_CARD }])
  return { multiSport, company }
}

async function seedJih(tx: Tx, now: Date): Promise<void> {
  const centreId = CENTRE_IDS.jih
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const ctx: Context = {
    centreId,
    now,
    timezone,
    currency,
    today: todayIn(timezone, now),
    nowMinute: localPartsOf(now, timezone).minute,
  }
  for (const profile of PROFILES) await seedDeskProfile(tx, centreId, profile)
  await resetDeskProfiles(
    tx,
    PROFILES.map((p) => p.id),
  )
  const providers = await seedJihProviders(tx, centreId)
  const named = await scenarios(tx, ctx, providers)
  const c5 = named.find((seed) => seed.id === I.c5)
  if (!c5) throw new Error('The benefit cards seed lost C5.')
  const seeds = [...named, ...(await lastMonth(tx, ctx, providers, c5.date))]
  const actors = await loadActors(tx, seeds)
  const all: CardRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, timezone)
    const rows = bookingRows(centreId, ctx, actors, seed, await priceLines(tx, ctx, seed, startsAt), orderIdOf)
    all.push(withCards(seed, rows, actors))
  }
  oneChargePartForC4(all)
  await writeBookings(
    tx,
    centreId,
    all.map(({ rows }) => rows),
    OWNED,
    orderIdOf,
    now,
  )
  await writeCards(tx, ctx, all, actors)
}

/** Sever keeps the default: MultiSport off, nothing covered. */
async function seedSever(tx: Tx): Promise<void> {
  const centreId = CENTRE_IDS.sever
  const multiSport = await defaultProviderId(tx, centreId)
  await tx.benefitProvider.updateMany({ where: { centreId }, data: { enabled: false } })
  await tx.benefitProvider.update({ where: { id: multiSport }, data: MULTISPORT })
  await seedCoverage(tx, centreId, multiSport, [])
}

/**
 * Idempotent benefit-card scenarios (benefit-cards design §9), after the check-in seed and before the notifications
 * seed, whose `markOtherReminders` covers the upcoming ones: the schemes, C1–C6 and last month by fixed id
 * (`BENEFIT_IDS`), instants from the run's centre-local today and now. Every run writes the seeded state again, so a
 * confirmation, an undo or a no-show is undone. Run it between 8:00 and 20:00 for C3 and C4 to be today.
 */
export async function seedBenefitCards(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJih(tx, now), 60_000)
  await inCentre(client, CENTRE_IDS.sever, seedSever)
}
