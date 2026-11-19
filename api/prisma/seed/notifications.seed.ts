import {
  BookingOrigin,
  BookingStatus,
  NotificationKind,
  NotificationOutcome,
  OutboxStatus,
} from '../../generated/prisma'
import { addDays, instantAt, LocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { outboxRow } from '../../src/notifications/outbox'
import { BookingRows, BookingSeed } from '../../src/platform/trials/sample/sample-bookings'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { bookingRows, courtLookup, loadActors, priceLines, staleHoldOrderId, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { NOTIFICATION_IDS, PEOPLE_IDS } from './people.ids'

const I = NOTIFICATION_IDS
const ACT = CATALOGUE_IDS.activities
const P = PEOPLE_IDS
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Minutes of the local day. */
const H = (hour: number): number => hour * 60

/** Booked long before the reminder's moment, at any lead up to 48 h from today: design §9's "3 days ago". */
const STORY_BOOKED_DAYS_AGO = 3
/** The price of Padel's seeded list, for a seed run without it (the e2e specs). Nothing else books Padel tomorrow at 18:00. */
const PADEL_HOURLY_MINOR = 30_000
/** The largest lead a centre can set (0–168): beyond it no sweep reads a booking yet. */
const MAX_LEAD_MS = 168 * HOUR_MS
/** A row this young belongs to somebody's running check, not to an earlier run. */
const IN_FLIGHT_MS = 5 * MINUTE_MS

const JIH_OWNED: readonly string[] = [I.eva, I.john, I.walkIn]
const SEVER_OWNED: readonly string[] = [I.sever]
/** A seeded booking's order: the booking id with its own prefix (`5e2d…`). */
const orderIdOf = (bookingId: string): string => `5e2d${bookingId.slice(4)}`
/** The two whose reminders are §9's story; every other booking's is marked as told (`markOtherReminders`). */
const REMINDER_STORIES: readonly string[] = [orderIdOf(I.eva), orderIdOf(I.john)]

/** The state §9 resets a story's row to, so the evidence can repeat. */
const queuedAgain = (now: Date) => ({
  status: OutboxStatus.pending,
  attempts: 0,
  sendAfter: now,
  createdAt: now,
  claimedAt: null,
  sentAt: null,
  outcome: null,
})

/**
 * A worker's first run must not mail what earlier runs and other people's checks left behind: those rows describe
 * bookings this seed has just rewritten or never knew. They end as `too_late`, the outcome they would get in 48 h.
 */
async function closeEarlierRows(client: ExtendedPrismaClient, now: Date): Promise<void> {
  const centres = await client.centre.findMany({ select: { id: true } })
  for (const { id: centreId } of centres) {
    await inCentre(client, centreId, (tx) =>
      tx.notificationOutbox.updateMany({
        where: {
          centreId,
          status: { in: [OutboxStatus.pending, OutboxStatus.sending] },
          createdAt: { lt: new Date(now.getTime() - IN_FLIGHT_MS) },
        },
        data: { status: OutboxStatus.skipped, outcome: NotificationOutcome.too_late, claimedAt: null },
      }),
    )
  }
}

/**
 * The sweep treats a seeded booking as booked long ago, so its first run would remind every one of them. Each gets the
 * row the sweep would write, already `skipped`, and only §9's two stories stay due. Rewritten every run, as instants move.
 */
export async function markOtherReminders(client: ExtendedPrismaClient, now: Date): Promise<void> {
  const centres = await client.centre.findMany({ select: { id: true } })
  for (const { id: centreId } of centres) {
    await inCentre(client, centreId, async (tx) => {
      const skipped = { status: OutboxStatus.skipped, outcome: NotificationOutcome.too_late }
      await tx.notificationOutbox.deleteMany({
        where: { centreId, kind: NotificationKind.booking_reminder, ...skipped },
      })
      const bookings = await tx.booking.findMany({
        where: {
          centreId,
          status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] },
          origin: { not: BookingOrigin.imported_history },
          startsAt: { gt: now, lte: new Date(now.getTime() + MAX_LEAD_MS) },
          orderId: { notIn: [...REMINDER_STORIES] },
          deletedAt: null,
        },
        select: { orderId: true, startsAt: true, bookerProfileId: true, bookerProfile: { select: { language: true } } },
      })
      await tx.notificationOutbox.createMany({
        data: bookings.map((booking) => ({
          ...outboxRow({
            centreId,
            recipientProfileId: booking.bookerProfileId,
            language: booking.bookerProfile.language,
            kind: NotificationKind.booking_reminder,
            dedupeIds: [booking.orderId, String(Math.floor(booking.startsAt.getTime() / 1000))],
            payload: { orderId: booking.orderId, startsAt: booking.startsAt.toISOString() },
            sendAfter: now,
          }),
          ...skipped,
        })),
        skipDuplicates: true,
      })
    })
  }
}

/** One `booking_confirmed` row per story's order, pending whatever an earlier run left it as. */
async function queueConfirmations(
  tx: Tx,
  centreId: string,
  bookings: readonly BookingRows['booking'][],
  now: Date,
): Promise<void> {
  const profiles = await tx.customerProfile.findMany({
    where: { id: { in: bookings.map((b) => b.bookerProfileId) } },
    select: { id: true, language: true },
  })
  const languageOf = new Map(profiles.map((p) => [p.id, p.language]))
  const rows = bookings.map((booking) => {
    const language = languageOf.get(booking.bookerProfileId)
    if (!language) throw new Error(`Seeded profile ${booking.bookerProfileId} is missing.`)
    const orderId = orderIdOf(booking.id)
    return outboxRow({
      centreId,
      recipientProfileId: booking.bookerProfileId,
      language,
      kind: NotificationKind.booking_confirmed,
      dedupeIds: [orderId],
      payload: { orderId },
      sendAfter: now,
    })
  })
  await tx.notificationOutbox.createMany({ data: rows, skipDuplicates: true })
  await tx.notificationOutbox.updateMany({
    where: { centreId, dedupeKey: { in: rows.map((row) => row.dedupeKey) } },
    data: queuedAgain(now),
  })
}

/** Moves a story's booking back in time, with its order and its events: the "just booked" reminder rule reads it. */
function bookedEarlier(rows: BookingRows, now: Date): BookingRows {
  const createdAt = new Date(now.getTime() - STORY_BOOKED_DAYS_AGO * DAY_MS)
  return {
    ...rows,
    booking: { ...rows.booking, createdAt },
    order: { ...rows.order, createdAt },
    events: rows.events.map((event) => ({ ...event, createdAt })),
  }
}

async function rowsOf(
  tx: Tx,
  lookups: { centreId: string; timezone: string; currency: Parameters<typeof bookingRows>[1]['currency']; now: Date },
  seeds: readonly BookingSeed[],
  actors: Awaited<ReturnType<typeof loadActors>>,
): Promise<BookingRows[]> {
  const rows: BookingRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, lookups.timezone)
    const priced = await priceLines(tx, lookups, seed, startsAt)
    rows.push(bookedEarlier(bookingRows(lookups.centreId, lookups, actors, seed, priced, orderIdOf), lookups.now))
  }
  return rows
}

async function seedJih(tx: Tx, now: Date): Promise<void> {
  const centreId = CENTRE_IDS.jih
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  // §9: an e-mail when the seeded profile has none. A desk profile keeps whatever a QE run corrected it to.
  for (const [id, emailNormalized] of [
    [P.evaSvobodova, 'eva.svobodova@example.com'],
    [P.martinKratky, 'martin.kratky@example.com'],
  ] as const) {
    await tx.customerProfile.updateMany({ where: { id, emailNormalized: null }, data: { emailNormalized } })
  }
  await tx.customerProfile.updateMany({
    where: { id: { in: [P.evaSvobodova, P.johnSmith] } },
    data: { reminderEmails: true },
  })
  const court = await courtLookup(tx)
  const padel = (n: number) => ({
    activityId: ACT.padel,
    resourceId: court(ACT.padel, `Kurt ${String(n)}`),
    unlistedHourlyMinor: PADEL_HOURLY_MINOR,
  })
  const tomorrow: LocalDate = addDays(todayIn(timezone, now), 1)
  const onDesk = { date: tomorrow, story: 'unpaid', desk: true } as const
  const seeds: BookingSeed[] = [
    { id: I.eva, ...padel(1), ...onDesk, from: H(18), to: H(19), profileId: P.evaSvobodova },
    { id: I.john, ...padel(2), ...onDesk, from: H(18), to: H(19), profileId: P.johnSmith },
    { id: I.walkIn, ...padel(1), ...onDesk, from: H(19), to: H(20), profileId: P.walkIn },
  ]
  const actors = await loadActors(tx, seeds)
  const all = await rowsOf(tx, { centreId, timezone, currency, now }, seeds, actors)
  await writeBookings(tx, centreId, all, JIH_OWNED, orderIdOf, now)
  await queueConfirmations(
    tx,
    centreId,
    all.map((rows) => rows.booking),
    now,
  )
  await tx.notificationOutbox.deleteMany({
    where: {
      centreId,
      OR: [
        ...REMINDER_STORIES.map((orderId) => ({ dedupeKey: { startsWith: `booking_reminder:${orderId}:` } })),
        // A real row from `booking-holds-expire` (§9): the sweep writes it again for the hold the booking seed reset.
        { dedupeKey: `booking_expired:${staleHoldOrderId}` },
      ],
    },
  })
  await tx.notificationOutbox.updateMany({
    where: { centreId, dedupeKey: { startsWith: `resource_closure:${CATALOGUE_IDS.closures.squashKurt4Floor}:` } },
    data: queuedAgain(now),
  })
}

async function seedSever(tx: Tx, now: Date): Promise<void> {
  const centreId = CENTRE_IDS.sever
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const court = await courtLookup(tx)
  const seed: BookingSeed = {
    id: I.sever,
    activityId: ACT.severTennis,
    resourceId: court(ACT.severTennis, 'Court 1'),
    profileId: P.severCustomer,
    date: addDays(todayIn(timezone, now), 1),
    from: H(18),
    to: H(19),
    story: 'paid',
    desk: true,
  }
  const actors = await loadActors(tx, [seed], 'test-sever-reception')
  const policy = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId, archivedAt: null },
    select: { id: true },
  })
  const all = (await rowsOf(tx, { centreId, timezone, currency, now }, [seed], actors)).map((rows) => ({
    ...rows,
    booking: { ...rows.booking, cancellationPolicyId: policy.id },
  }))
  await writeBookings(tx, centreId, all, SEVER_OWNED, orderIdOf, now)
  await queueConfirmations(
    tx,
    centreId,
    all.map((rows) => rows.booking),
    now,
  )
}

/**
 * The e-mail scenarios (notifications design §9), last in the seed, by fixed id (`NOTIFICATION_IDS`). Every run resets
 * its own rows to pending, deletes the stories' reminders and closes what earlier runs left, so a worker's first run
 * after it sends §9's table and nothing else. Only Mailpit ever sees it: the addresses are `example.com` and `SMTP_HOST`
 * is local. Cancelled and moved e-mails come from real flows, not from here.
 */
export async function seedNotifications(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await closeEarlierRows(client, now)
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJih(tx, now), 60_000)
  await inCentre(client, CENTRE_IDS.sever, (tx) => seedSever(tx, now), 60_000)
  await markOtherReminders(client, now)
}
