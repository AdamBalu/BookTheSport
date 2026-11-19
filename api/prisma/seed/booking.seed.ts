import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingStatus,
  FeeKind,
  NotificationKind,
  OrderStatus,
  RefundTarget,
  TimeUnit,
  WatchPart,
} from '../../generated/prisma'
import { defaultBookingRows } from '../../src/booking/rules/default-booking-rules'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  localPartsOf,
  todayIn,
  weekdayOf,
} from '../../src/catalogue/availability/local-time'
import { outboxRow } from '../../src/notifications/outbox'
import {
  Actors,
  BookingLookups,
  BookingRows,
  BookingSeed,
  FINAL_STATUS,
  insertBookings,
  isHoliday,
  openRange,
  profileActors,
  sampleBookingRows,
  samplePriceLines,
  StoryRules,
} from '../../src/platform/trials/sample/sample-bookings'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { OrderLineDraft } from '../../src/sales/orders/order-lines'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { staffMemberHere, TestUsername } from './identities.seed'
import { clearSeededLedger, writeDownCancelledLeftover } from './ledger.seed'
import { PEOPLE_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/** `b00c0000-0000-4000-8000-0000000<kind><nnnn>`: fixed ids, so the seed is idempotent and tests can address the rows. */
const id = (kind: number, n: number): string =>
  `b00c0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`
/** A seeded booking's order: the booking id with its own prefix (`5a1e…`), one order per booking. */
const orderIdOf = (bookingId: string): string => `5a1e${bookingId.slice(4)}`

/** Fixed ids of the named seeded bookings (design §10); the filler bookings are `id(2, …)`, see `fillerId`. */
const BOOKING_IDS = {
  trustedStaleHold: id(1, 1),
  trustedSoldOutEvening: id(1, 2),
  customerBadmintonUpcoming: id(1, 3),
  customerSquashPaid: id(1, 4),
  customerTenisUpcoming: id(1, 5),
  customerPlayedPaid: id(1, 6),
  customerPlayedPaidEarlier: id(1, 7),
  customerCancelledFree: id(1, 8),
  customerNoShowPaid: id(1, 9),
  customerTimedOut: id(1, 10),
  limitedLateCancel20: id(1, 11),
  limitedLateCancel40: id(1, 12),
  debtNoShow: id(1, 13),
  closureTrusted: id(1, 14),
  closureMartin: id(1, 15),
  dstSaturday: id(1, 16),
  dstSunday: id(1, 17),
} as const
/** The order of the stale hold: the notifications seed clears its `booking_expired` row, so the sweep writes it again. */
export const staleHoldOrderId = orderIdOf(BOOKING_IDS.trustedStaleHold)
const WATCH_IDS = { customer: id(3, 1), watch: id(3, 2) } as const
/** jih's seeded cancellation policy: the current version after every run. */
const JIH_POLICY_ID = id(4, 1)

/** Filler days (D+1, D+2), courts 1–6 and up to `MAX_CHUNKS` ≤ 2-hour bookings per court and day. */
const FILLER_DAYS = [1, 2] as const
const MAX_CHUNKS = 10
const fillerId = (day: number, court: number, chunk: number): string => id(2, day * 1000 + court * 100 + chunk)
const ALL_SEEDED_IDS: readonly string[] = [
  ...Object.values(BOOKING_IDS),
  ...FILLER_DAYS.flatMap((day) =>
    [1, 2, 3, 4, 5, 6].flatMap((court) =>
      Array.from({ length: MAX_CHUNKS }, (_, chunk) => fillerId(day, court, chunk)),
    ),
  ),
]

const ACT = CATALOGUE_IDS.activities
const G = PRICING_IDS.groups
const P = PEOPLE_IDS
/** Minutes of the local day. */
const H = (hour: number, minute = 0): number => hour * 60 + minute
/** A desk filler is at most two hours, like an activity's longest online length. */
const FILLER_CHUNK_MINUTES = 120
/** Badminton has no seeded price list (pricing design §8); the design gives its seeded bookings 320 Kč an hour. */
const UNLISTED_HOURLY_MINOR = 32_000

/** jih's booking rules (design §10): hold 15 min, 2 late cancellations in 90 days unless 1 000 Kč deposit. */
const JIH_SETTINGS = {
  holdMinutes: 15,
  lateCancelLimitCount: 2,
  lateCancelPeriodDays: 90,
  lateCancelDepositMinor: 100_000,
  // §18.2: 2 courts at once by default; Členové 4, Studenti 3 (COURT_LIMIT_GROUPS).
  maxCourtsAtOnce: 2,
}
/** jih's tiers: < 24 h 25 %, < 12 h 50 %, < 6 h 75 % (basis points); no-show 100 %. */
const JIH_TIERS = [
  { hours: 24, bp: 2500 },
  { hours: 12, bp: 5000 },
  { hours: 6, bp: 7500 },
] as const
const NO_SHOW_BP = 10_000
const PAY_LATER_ACTIVITIES: readonly string[] = [ACT.tenis, ACT.beach]
const NOT_JIH: readonly string[] = [ACT.severTennis, ACT.vychodBowling, ACT.vychodMinigolf]
const PAY_LATER_GROUPS: readonly string[] = [G.clenove, G.vsLiga]
/** §18.2: the groups whose members may hold more courts at once than the centre default; every other group has none. */
const COURT_LIMIT_GROUPS: Readonly<Record<string, number>> = { [G.clenove]: 4, [G.studenti]: 3 }
/** The jih profiles whose booking flags this seed owns. */
const BOOKING_PROFILES: readonly string[] = [
  P.jihCustomer,
  P.jihTrusted,
  P.jihLimited,
  P.jihDebt,
  P.jihWatch,
  P.martinKratky,
]
const INACTIVE: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

/** jih's rules as its stories read them: the seeded policy, the 15-minute hold and its tiers. */
const JIH_STORY_RULES: StoryRules = { policyId: JIH_POLICY_ID, holdMinutes: JIH_SETTINGS.holdMinutes, tiers: JIH_TIERS }

interface Lookups extends BookingLookups {
  courts: (activityId: string, name: string) => string
}

/** A dev-seed booking's rows under jih's rules. */
export const bookingRows = (
  centreId: string,
  lookups: BookingLookups,
  actors: Actors,
  seed: BookingSeed,
  priced: OrderLineDraft[],
  orderIdOfBooking: (bookingId: string) => string = orderIdOf,
): BookingRows => sampleBookingRows(centreId, lookups, actors, seed, priced, JIH_STORY_RULES, orderIdOfBooking)

/** A dev-seed booking's price lines; Badminton, which no seeded list prices, at `UNLISTED_HOURLY_MINOR`. */
export const priceLines = (
  tx: Tx,
  lookups: BookingLookups,
  seed: BookingSeed,
  startsAt: Date,
): Promise<OrderLineDraft[]> =>
  samplePriceLines(
    tx,
    lookups,
    seed.unlistedHourlyMinor === undefined && seed.activityId === ACT.badminton
      ? { ...seed, unlistedHourlyMinor: UNLISTED_HOURLY_MINOR }
      : seed,
    startsAt,
  )

/** A local date + minute range on one court: the unit fillers are cut from. */
interface Window {
  resourceId: string
  date: LocalDate
  from: number
  to: number
}

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }): boolean =>
  a.from < b.to && b.from < a.to

/** `range` minus `holes`, as sorted ranges. */
function subtract(range: { from: number; to: number }, holes: readonly { from: number; to: number }[]) {
  let parts = [range]
  for (const hole of holes) {
    parts = parts.flatMap((part) =>
      overlaps(part, hole)
        ? [
            { from: part.from, to: Math.min(part.to, hole.from) },
            { from: Math.max(part.from, hole.to), to: part.to },
          ].filter((p) => p.to > p.from)
        : [part],
    )
  }
  return parts.sort((a, b) => a.from - b.from)
}

/** The latest of `dates` that is a weekday and not a public holiday (the debt booking's 7–15 weekday price). */
async function latestWeekday(tx: Tx, centreId: string, dates: readonly LocalDate[]): Promise<LocalDate> {
  for (const date of dates) {
    if (weekdayOf(date) <= 5 && !(await isHoliday(tx, date, centreId))) return date
  }
  throw new Error(`None of ${dates.join(', ')} is a weekday without a public holiday.`)
}

/** The named bookings of design §10, relative to the centre-local today `D`. */
async function namedBookings(
  tx: Tx,
  centreId: string,
  today: LocalDate,
  court: Lookups['courts'],
  closure: Window,
): Promise<BookingSeed[]> {
  const D = (n: number): LocalDate => addDays(today, n)
  const squash = (name: string) => ({ activityId: ACT.squash, resourceId: court(ACT.squash, name) })
  const badminton = (name: string) => ({ activityId: ACT.badminton, resourceId: court(ACT.badminton, name) })
  const tenis = (name: string) => ({ activityId: ACT.tenis, resourceId: court(ACT.tenis, name) })
  const online = { desk: false }
  // Far enough back that a run on New Year's Day still finds one past Christmas (26, 25, 24 December are no weekdays).
  const debtDate = await latestWeekday(tx, centreId, [D(-6), D(-7), D(-8), D(-9), D(-10), D(-11), D(-12)])
  const B = BOOKING_IDS
  return [
    // BKG-4: held 16 minutes ago, the hold ran out a minute ago → the slot shows free; the sweep expires it.
    {
      id: B.trustedStaleHold,
      ...squash('Kurt 6'),
      profileId: P.jihTrusted,
      date: D(1),
      from: H(18, 30),
      to: H(19),
      story: 'stale_hold',
      ...online,
    },
    // D+2 sold out: Jana's evening inside the fillers (the T5 cancellation that e-mails both watchers).
    {
      id: B.trustedSoldOutEvening,
      ...squash('Kurt 2'),
      profileId: P.jihTrusted,
      date: D(2),
      from: H(19),
      to: H(20),
      story: 'unpaid',
      ...online,
    },
    // test-customer: 3 upcoming, 5 past (BKG-10, BKG-11), and no debt however late the run. Only the Tennis, six days out,
    // is left to pay (payments design §9): a charge counts as debt once its booking has ended, so a nearer one would block.
    {
      id: B.customerBadmintonUpcoming,
      ...badminton('Kurt 1'),
      profileId: P.jihCustomer,
      date: D(3),
      from: H(10),
      to: H(11),
      story: 'paid',
      ...online,
    },
    {
      id: B.customerSquashPaid,
      ...squash('Kurt 3'),
      profileId: P.jihCustomer,
      date: D(4),
      from: H(17),
      to: H(18),
      story: 'paid',
      regularPrice: true,
      ...online,
    },
    {
      id: B.customerTenisUpcoming,
      ...tenis('Kurt 3'),
      profileId: P.jihCustomer,
      date: D(6),
      from: H(16),
      to: H(17),
      story: 'unpaid',
      ...online,
    },
    {
      id: B.customerPlayedPaid,
      ...squash('Kurt 1'),
      profileId: P.jihCustomer,
      date: D(-2),
      from: H(18),
      to: H(19),
      story: 'played_paid',
      ...online,
    },
    {
      id: B.customerPlayedPaidEarlier,
      ...squash('Kurt 2'),
      profileId: P.jihCustomer,
      date: D(-3),
      from: H(18),
      to: H(19),
      story: 'played_paid',
      ...online,
    },
    {
      id: B.customerCancelledFree,
      ...squash('Kurt 1'),
      profileId: P.jihCustomer,
      date: D(-5),
      from: H(17),
      to: H(18),
      story: 'cancelled_free',
      ...online,
    },
    {
      id: B.customerNoShowPaid,
      ...squash('Kurt 3'),
      profileId: P.jihCustomer,
      date: D(-8),
      from: H(18),
      to: H(19),
      story: 'no_show_paid',
      ...online,
    },
    {
      id: B.customerTimedOut,
      ...badminton('Kurt 2'),
      profileId: P.jihCustomer,
      date: D(-1),
      from: H(10),
      to: H(11),
      story: 'timed_out',
      ...online,
    },
    // BKG-7: two late cancellations in 90 days → blocked (rule 2 / 90, credit 0 < deposit).
    {
      id: B.limitedLateCancel20,
      ...squash('Kurt 1'),
      profileId: P.jihLimited,
      date: D(-20),
      from: H(18),
      to: H(19),
      story: 'cancelled_late_paid',
      ...online,
    },
    {
      id: B.limitedLateCancel40,
      ...squash('Kurt 2'),
      profileId: P.jihLimited,
      date: D(-40),
      from: H(18),
      to: H(19),
      story: 'cancelled_late_paid',
      ...online,
    },
    // BKG-13: a pay-later desk booking, no-show, the 150 Kč fee due at its end → blocked by debt.
    {
      id: B.debtNoShow,
      ...squash('Kurt 5'),
      profileId: P.jihDebt,
      date: debtDate,
      from: H(10),
      to: H(10, 30),
      story: 'no_show_unpaid',
      desk: true,
    },
    // RES-7: two bookings under the seeded Squash Kurt 4 closure; none cancelled.
    {
      id: B.closureTrusted,
      activityId: ACT.squash,
      resourceId: closure.resourceId,
      profileId: P.jihTrusted,
      date: closure.date,
      from: H(15),
      to: H(16),
      story: 'unpaid',
      ...online,
    },
    {
      id: B.closureMartin,
      activityId: ACT.squash,
      resourceId: closure.resourceId,
      profileId: P.martinKratky,
      date: closure.date,
      from: H(16, 30),
      to: H(17, 30),
      story: 'unpaid',
      desk: true,
    },
    // DST (platform-foundation): 10:00 local on both sides of the spring change (09:00Z and 08:00Z).
    {
      id: B.dstSaturday,
      ...tenis('Kurt 3'),
      profileId: P.jihTrusted,
      date: '2027-03-27',
      from: H(10),
      to: H(11),
      story: 'unpaid',
      ...online,
    },
    {
      id: B.dstSunday,
      ...tenis('Kurt 3'),
      profileId: P.jihTrusted,
      date: '2027-03-28',
      from: H(10),
      to: H(11),
      story: 'unpaid',
      ...online,
    },
  ]
}

/**
 * Martin Krátký's desk bookings: D+1 Squash Kurt 1–5 from 15:00 to closing and Kurt 6 15:00–18:30 and 19:00–closing
 * (BKG-14/15/17); D+2 every Squash court all day (sold out). Each window is cut to the day's hours, less the named
 * bookings and the Kurt 4 closure (its count stays 2), in ≤ 2-hour bookings.
 */
async function fillerBookings(
  tx: Tx,
  centreId: string,
  today: LocalDate,
  court: Lookups['courts'],
  named: readonly BookingSeed[],
  closure: Window,
): Promise<BookingSeed[]> {
  const fillers: BookingSeed[] = []
  for (const day of FILLER_DAYS) {
    const date = addDays(today, day)
    const open = await openRange(tx, date, centreId)
    if (!open) continue
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const resourceId = court(ACT.squash, `Kurt ${String(n)}`)
      const windows =
        day === 2
          ? [open]
          : n < 6
            ? [{ from: H(15), to: open.to }]
            : [
                { from: H(15), to: H(18, 30) },
                { from: H(19), to: open.to },
              ]
      const holes = [
        ...named.filter((b) => b.resourceId === resourceId && b.date === date),
        ...(closure.resourceId === resourceId && closure.date === date ? [closure] : []),
      ]
      const ranges = windows
        .map((w) => ({ from: Math.max(w.from, open.from), to: Math.min(w.to, open.to) }))
        .filter((w) => w.to > w.from)
        .flatMap((w) => subtract(w, holes))
      const chunks = ranges.flatMap(({ from, to }) =>
        Array.from({ length: Math.ceil((to - from) / FILLER_CHUNK_MINUTES) }, (_, i) => ({
          from: from + i * FILLER_CHUNK_MINUTES,
          to: Math.min(to, from + (i + 1) * FILLER_CHUNK_MINUTES),
        })),
      )
      if (chunks.length > MAX_CHUNKS) throw new Error(`Too many filler bookings on ${date} Kurt ${String(n)}.`)
      for (const [chunk, { from, to }] of chunks.entries()) {
        fillers.push({
          id: fillerId(day, n, chunk),
          activityId: ACT.squash,
          resourceId,
          profileId: P.martinKratky,
          date,
          from,
          to,
          story: 'unpaid',
          desk: true,
        })
      }
    }
  }
  return fillers
}

/**
 * Every seeded centre has its booking settings, a current cancellation policy and the disabled MultiSport provider
 * (`defaultBookingRows`) when missing.
 */
export async function seedDefaultBookingRules(client: ExtendedPrismaClient): Promise<void> {
  for (const centreId of Object.values(CENTRE_IDS)) {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      const rows = defaultBookingRows(centreId)
      if ((await tx.centreSettings.count({ where: { centreId } })) === 0)
        await tx.centreSettings.create({ data: rows.settings })
      if ((await tx.cancellationPolicy.count({ where: { centreId, archivedAt: null } })) === 0)
        await tx.cancellationPolicy.create({ data: rows.policy })
      if ((await tx.benefitProvider.count({ where: { centreId } })) === 0)
        await tx.benefitProvider.create({ data: rows.benefitProvider })
    })
  }
}

/**
 * jih's rules (design §10): the settings, the seeded policy as the current version (any other current version is
 * archived, the seeded one un-archived and its tiers replaced), pay later for Tenis, Beach volejbal, Členové and VŠ liga,
 * the court limits (centre 2, Členové 4, Studenti 3), Jana trusted. Only the booking columns of other seeds' rows are written.
 */
async function seedJihRules(tx: Tx, centreId: string, now: Date): Promise<void> {
  await tx.centreSettings.update({ where: { centreId }, data: JIH_SETTINGS })
  const others = await tx.cancellationPolicy.findMany({
    where: { centreId, archivedAt: null, id: { not: JIH_POLICY_ID } },
    select: { id: true },
  })
  await tx.cancellationPolicy.updateMany({ where: { id: { in: others.map((p) => p.id) } }, data: { archivedAt: now } })
  await tx.cancellationPolicy.upsert({
    where: { id: JIH_POLICY_ID },
    create: { id: JIH_POLICY_ID, centreId, supersedesId: others[0]?.id ?? null, refundTarget: RefundTarget.credit },
    update: { refundTarget: RefundTarget.credit, archivedAt: null, deletedAt: null },
  })
  await tx.cancellationTier.deleteMany({ where: { centreId, policyId: JIH_POLICY_ID } })
  await tx.cancellationTier.createMany({
    data: [
      ...JIH_TIERS.map((tier) => ({
        centreId,
        policyId: JIH_POLICY_ID,
        beforeStart: tier.hours,
        beforeStartUnit: TimeUnit.hours,
        feeKind: FeeKind.percent,
        feeValue: tier.bp,
      })),
      { centreId, policyId: JIH_POLICY_ID, feeKind: FeeKind.percent, feeValue: NO_SHOW_BP, noShow: true },
    ],
  })
  for (const activityId of Object.values(ACT).filter((a) => !NOT_JIH.includes(a))) {
    await tx.activity.update({
      where: { id: activityId },
      data: { payLaterAllowed: PAY_LATER_ACTIVITIES.includes(activityId) },
    })
  }
  for (const groupId of Object.values(G)) {
    await tx.customerGroup.update({
      where: { id: groupId },
      data: {
        payLaterAllowed: PAY_LATER_GROUPS.includes(groupId),
        maxCourtsAtOnce: COURT_LIMIT_GROUPS[groupId] ?? null,
      },
    })
  }
  for (const profileId of BOOKING_PROFILES) {
    await tx.customerProfile.update({
      where: { id: profileId },
      data: { trustedPayLater: profileId === P.jihTrusted, bookingLimitLiftedAt: null },
    })
  }
}

/** Time on one court that a seed books or keeps free. */
export interface Span {
  resourceId: string
  startsAt: Date
  endsAt: Date
}

/**
 * Active bookings the seed did not write (`owned`; a QE leftover) that overlap `spans` are cancelled with a `seed`
 * reason, so a rerun never fails on `booking_no_overlap` and a span kept free stays free (dev only). Returns how many.
 */
export async function cancelOverlapping(
  tx: Tx,
  centreId: string,
  active: readonly Span[],
  owned: readonly string[],
  now: Date,
): Promise<number> {
  if (active.length === 0) return 0
  const time = (d: Date) => d.getTime()
  const minStart = new Date(Math.min(...active.map((b) => time(b.startsAt))))
  const maxEnd = new Date(Math.max(...active.map((b) => time(b.endsAt))))
  const candidates = await tx.booking.findMany({
    where: {
      id: { notIn: [...owned] },
      resourceId: { in: [...new Set(active.map((b) => b.resourceId))] },
      status: { notIn: [...INACTIVE] },
      origin: { not: BookingOrigin.imported_history },
      deletedAt: null,
      startsAt: { lt: maxEnd },
      endsAt: { gt: minStart },
    },
    select: { id: true, resourceId: true, startsAt: true, endsAt: true, status: true, orderId: true },
  })
  const clashing = candidates.filter((c) =>
    active.some(
      (b) =>
        b.resourceId === c.resourceId && time(b.startsAt) < c.endsAt.getTime() && c.startsAt.getTime() < time(b.endsAt),
    ),
  )
  for (const booking of clashing) {
    await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.cancelled } })
    await writeDownCancelledLeftover(tx, booking.id, now)
    await tx.bookingEvent.create({
      data: {
        centreId,
        bookingId: booking.id,
        kind: BookingEventKind.status_changed,
        fromStatus: booking.status,
        toStatus: BookingStatus.cancelled,
        actorKind: ActorKind.system,
        details: { reason: 'seed' },
        createdAt: now,
      },
    })
    await tx.order.updateMany({
      where: { id: booking.orderId, status: OrderStatus.open },
      data: { status: OrderStatus.cancelled },
    })
  }
  return clashing.length
}

/** Court lookup by activity and name ("Kurt 1"), for seeds that address courts by their seeded names. */
export async function courtLookup(tx: Tx): Promise<Lookups['courts']> {
  const resources = await tx.resource.findMany({
    where: { activities: { some: {} } },
    select: { id: true, name: true, activities: { select: { activityId: true } } },
  })
  return (activityId, name) => {
    const found = resources.find((r) => r.name === name && r.activities.some((a) => a.activityId === activityId))
    if (!found) throw new Error(`No ${name} for activity ${activityId}; run the catalogue seed first.`)
    return found.id
  }
}

/** The centre's reception (test-reception at jih) and the seeds' profiles with their accounts and self persons. */
export async function loadActors(
  tx: Tx,
  seeds: readonly BookingSeed[],
  receptionist: TestUsername = 'test-reception',
): Promise<Actors> {
  const reception = await staffMemberHere(tx, receptionist)
  return {
    reception: { staffId: reception.id, accountId: reception.userAccountId },
    profiles: await profileActors(tx, seeds),
  }
}

/**
 * Writes a seed's bookings by fixed id (`owned`; `orderIdOf` names each booking's order): every owned booking first
 * leaves the overlap constraint, so rows that moved with the clock never collide; an active booking the seed did not
 * write that overlaps one is cancelled (`cancelOverlapping`); the owned attendance, card uses, events, participants, lines and due parts are
 * replaced, so a move, a check-in, a cancellation or a no-show is undone (revision 0 only); owned bookings this run does not write
 * (another weekday, other hours) are removed with their orders.
 */
export async function writeBookings(
  tx: Tx,
  centreId: string,
  all: readonly BookingRows[],
  owned: readonly string[],
  orderIdOf: (bookingId: string) => string,
  now: Date,
): Promise<void> {
  await tx.booking.updateMany({ where: { id: { in: [...owned] } }, data: { status: BookingStatus.cancelled } })
  await clearSeededLedger(tx, owned.map(orderIdOf), owned)
  const active = all.map((rows) => rows.booking).filter((b) => !INACTIVE.includes(b.status))
  const cancelled = await cancelOverlapping(tx, centreId, active, owned, now)
  if (cancelled > 0)
    process.stderr.write(`Seed: cancelled ${String(cancelled)} bookings overlapping seeded ones.
`)

  const ownedOrderIds = owned.map(orderIdOf)
  // Live and undone alike: a soft-deleted row still holds its booking, and a live one would refuse the next check-in.
  await tx.attendance.deleteMany({ where: { bookingId: { in: [...owned] } } })
  // A card added at the desk, or a seed's earlier use: a booking is written back without one, its seed adds its own.
  await tx.benefitCardUse.deleteMany({ where: { bookingId: { in: [...owned] } } })
  await tx.bookingEvent.deleteMany({ where: { bookingId: { in: [...owned] } } })
  await tx.bookingParticipant.deleteMany({ where: { bookingId: { in: [...owned] } } })
  await tx.orderLine.deleteMany({
    where: { OR: [{ bookingId: { in: [...owned] } }, { orderId: { in: ownedOrderIds } }] },
  })
  await tx.orderDuePart.deleteMany({ where: { orderId: { in: ownedOrderIds } } })
  const keep = new Set(all.map((rows) => rows.booking.id))
  const unused = owned.filter((bookingId) => !keep.has(bookingId))
  await tx.booking.deleteMany({ where: { id: { in: unused } } })
  await tx.order.deleteMany({ where: { id: { in: unused.map(orderIdOf) } } })

  await insertBookings(tx, centreId, all)
}

async function seedJihBookings(
  tx: Tx,
  centreId: string,
  lookups: Pick<Lookups, 'timezone' | 'currency' | 'now'>,
): Promise<void> {
  const { now, timezone } = lookups
  const today = todayIn(timezone, now)

  const court = await courtLookup(tx)
  const closureRow = await tx.resourceClosure.findUniqueOrThrow({
    where: { id: CATALOGUE_IDS.closures.squashKurt4Floor },
    select: { resourceId: true, startsAt: true, endsAt: true },
  })
  const closureStart = localPartsOf(closureRow.startsAt, timezone)
  const closure: Window = {
    resourceId: closureRow.resourceId,
    date: closureStart.date,
    from: closureStart.minute,
    to: localPartsOf(closureRow.endsAt, timezone).minute,
  }

  const named = await namedBookings(tx, centreId, today, court, closure)
  const activeNamed = named.filter((b) => !INACTIVE.includes(FINAL_STATUS[b.story]))
  const seeds = [...named, ...(await fillerBookings(tx, centreId, today, court, activeNamed, closure))]

  const actors = await loadActors(tx, seeds)
  const all: BookingRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, timezone)
    all.push(bookingRows(centreId, lookups, actors, seed, await priceLines(tx, lookups, seed, startsAt)))
  }

  await writeBookings(tx, centreId, all, ALL_SEEDED_IDS, orderIdOf, now)

  await seedWatches(tx, centreId, addDays(today, 2), now)
  await seedClosureOutbox(tx, centreId, all, now)
}

/** BKG-16: test-customer and test-customer-watch watch the sold-out D+2 Squash evening; other live watches yield. */
async function seedWatches(tx: Tx, centreId: string, date: LocalDate, now: Date): Promise<void> {
  const day = fromLocalDate(date)
  for (const [watchId, customerProfileId] of [
    [WATCH_IDS.customer, P.jihCustomer],
    [WATCH_IDS.watch, P.jihWatch],
  ] as const) {
    await tx.bookingWatch.updateMany({
      where: { centreId, customerProfileId, activityId: ACT.squash, date: day, deletedAt: null, id: { not: watchId } },
      data: { deletedAt: now },
    })
    const values = { customerProfileId, activityId: ACT.squash, date: day, part: WatchPart.evening, notifiedAt: null }
    await tx.bookingWatch.upsert({
      where: { id: watchId },
      create: { id: watchId, centreId, ...values },
      update: { ...values, deletedAt: null },
    })
  }
}

/** RES-7: one `resource_closure` row per booking under the Kurt 4 closure, as `closureSaved` writes it. */
async function seedClosureOutbox(tx: Tx, centreId: string, all: readonly BookingRows[], now: Date): Promise<void> {
  const closureId = CATALOGUE_IDS.closures.squashKurt4Floor
  const affected = all
    .map((rows) => rows.booking)
    .filter((b) => b.id === BOOKING_IDS.closureTrusted || b.id === BOOKING_IDS.closureMartin)
  const recipients = await tx.customerProfile.findMany({
    where: { id: { in: affected.map((b) => b.bookerProfileId) } },
    select: { id: true, language: true },
  })
  await tx.notificationOutbox.createMany({
    data: affected.map((b) => {
      const bookingId = b.id
      const recipient = recipients.find((r) => r.id === b.bookerProfileId)
      if (!recipient) throw new Error(`Seeded profile ${b.bookerProfileId} is missing.`)
      return outboxRow({
        centreId,
        recipientProfileId: recipient.id,
        language: recipient.language,
        kind: NotificationKind.resource_closure,
        dedupeIds: [closureId, bookingId],
        payload: { closureId, bookingId },
        sendAfter: now,
      })
    }),
    skipDuplicates: true,
  })
}

/**
 * Idempotent demo bookings (customer-booking design §10), after pricing: every seeded centre's default booking rules
 * when missing; jih's rules, orders, bookings, watches and closure outbox rows. Instants are recomputed from the run's
 * centre-local today (`D`), like the Kurt 4 closure; ids are fixed. One transaction for jih, as the schema owner with
 * `app.centre_id` set (FORCE row level security, ADR-0010). Order lines carry the seeded lists' amounts for the day
 * each booking falls on (the real engine); `pricingTrace` is null (the snapshot contract applies to engine-priced rows).
 */
export async function seedBookings(client: ExtendedPrismaClient): Promise<void> {
  await seedDefaultBookingRules(client)
  const centreId = CENTRE_IDS.jih
  const centre = await client.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const now = new Date()
  await client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      await seedJihRules(tx, centreId, now)
      await seedJihBookings(tx, centreId, { now, timezone: centre.timezone, currency: centre.currency })
    },
    // ~100 bookings priced one by one: well above the interactive default of 5 s on a slow machine.
    { timeout: 60_000 },
  )
}
