import {
  CheckInMethod,
  ConsentKind,
  ConsentSource,
  GroupMembershipSource,
  Language,
  NotificationKind,
  OrderLineKind,
  OutboxStatus,
  WatchPart,
} from '../../generated/prisma'
import { coverageOf } from '../../src/benefit-cards/coverage/card-coverage'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  localPartsOf,
  subtractMonths,
  todayIn,
} from '../../src/catalogue/availability/local-time'
import { ANONYMISED_NAME, anonymisedCustomerNumber } from '../../src/customer-data/config'
import { outboxRow } from '../../src/notifications/outbox'
import { Actors, BookingRows, BookingSeed, openRange } from '../../src/platform/trials/sample/sample-bookings'
import { desk, DeskProfile, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { bookingRows, courtLookup, loadActors, priceLines, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { postSeededBenefitUse } from './ledger.seed'
import { CUSTOMER_DATA_IDS, PEOPLE_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'
import { resetDeskProfiles } from './reception.seed'

const I = CUSTOMER_DATA_IDS
const ACT = CATALOGUE_IDS.activities
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
/** Minutes of the local day. */
const H = (hour: number): number => hour * 60

const ERIKA = PEOPLE_IDS.jihErase
const ERIKA_DUPLICATE = desk(I.erikaDuplicate, 'Erika Mazalová', '+420604500901')
const KAREL = desk(I.karelStary, 'Karel Starý', '+420604500902', 'karel.stary@example.com')
const MARIE = desk(I.marieStala, 'Marie Stálá', '+420604500903', 'marie.stala@example.com')
const PAVEL = desk(I.pavelPrihlaseny, 'Pavel Přihlášený', '+420604500904', 'pavel.prihlaseny@example.com')
const DESK_PROFILES: readonly DeskProfile[] = [ERIKA_DUPLICATE, KAREL, MARIE, PAVEL]

/** Design §9: old enough for the default period of 36 months, or just not. */
const KAREL_LAST_BOOKING_MONTHS = 37
const MARIE_LAST_BOOKING_MONTHS = 35
const PAVEL_LAST_BOOKING_MONTHS = 40
const PAVEL_SIGNED_IN_DAYS = 30
/** A creation counts as activity, so these people were created long before their last booking. */
const OLD_PEOPLE_CREATED_MONTHS = 60

const ANONYMISED_MONTHS = 36
const ANONYMISED_BOOKINGS = 9

/** Before any calendar month the benefit report calls "last month" (at most 62 days back), so its figures stay. */
const ERIKA_CHECKED_IN_DAYS = 70
const ERIKA_PLAYED_DAYS = 77
const ERIKA_NO_SHOW_DAYS = 84
const ERIKA_MERGED_DAYS = 90
/** Past the largest reminder lead (168 h), so no reminder is due after a seed run. */
const UPCOMING_DAYS = 10
const WATCH_DAYS = 20
const REMINDER_LEAD_MS = DAY_MS
/** The Studenti status neither nears its reminder (14 days) nor ends while the seeded data is in use. */
const MEMBERSHIP_DAYS = 200

/** Prices when a run has no list for the sport (the e2e specs). */
const JIH_HOURLY_MINOR = 30_000
const SEVER_HOURLY_MINOR = 2_000
const SQUASH_MINUTES_PER_CARD = 30
const CARDS = 2
const CHECKED_IN_BEFORE_MS = 5 * MINUTE_MS

const anonymisedBookingId = (n: number): string => `bec50000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`
const JIH_OWNED: readonly string[] = [
  I.erikaCheckedIn,
  I.erikaPlayed,
  I.erikaNoShow,
  I.erikaUpcoming,
  I.karelBooking,
  I.marieBooking,
  I.pavelBooking,
  ...Array.from({ length: ANONYMISED_BOOKINGS }, (_, n) => anonymisedBookingId(n)),
]
const SEVER_OWNED: readonly string[] = [I.erikaSever]
/** A seeded booking's order: the booking id with its own prefix (`5ec5…`). */
const orderIdOf = (bookingId: string): string => `5ec5${bookingId.slice(4)}`

interface Context {
  centreId: string
  now: Date
  timezone: string
  currency: Parameters<typeof bookingRows>[1]['currency']
  today: LocalDate
}

async function loadContext(tx: Tx, centreId: string, now: Date): Promise<Context> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  return { centreId, now, timezone, currency, today: todayIn(timezone, now) }
}

/** The first day from `days` ahead open at noon: a holiday moves the booking, never drops it. */
async function openDayAhead(tx: Tx, ctx: Context, days: number): Promise<LocalDate> {
  for (let ahead = days; ahead < days + 7; ahead++) {
    const date = addDays(ctx.today, ahead)
    const open = await openRange(tx, date, ctx.centreId)
    if (open && open.from <= H(12) && open.to >= H(13)) return date
  }
  throw new Error(`Centre ${ctx.centreId} has no open noon after ${ctx.today}.`)
}

async function rowsOf(tx: Tx, ctx: Context, seeds: readonly BookingSeed[], actors: Actors): Promise<BookingRows[]> {
  const rows: BookingRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, ctx.timezone)
    rows.push(bookingRows(ctx.centreId, ctx, actors, seed, await priceLines(tx, ctx, seed, startsAt), orderIdOf))
  }
  return rows
}

/** The consent log is append-only: a new row only when the latest says otherwise, so a rerun adds nothing. */
async function seedMarketing(tx: Tx, ctx: Context, customerProfileId: string, granted: boolean): Promise<void> {
  const latest = await tx.consentRecord.findFirst({
    where: { customerProfileId, kind: ConsentKind.marketing },
    orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
    select: { granted: true },
  })
  if (latest?.granted === granted) return
  await tx.consentRecord.create({
    data: {
      centreId: ctx.centreId,
      customerProfileId,
      kind: ConsentKind.marketing,
      granted,
      source: ConsentSource.account_settings,
      givenAt: ctx.now,
    },
  })
}

/** Erika's walk-in duplicate, merged into her: a person and a consent of its own. */
async function seedErikaDuplicate(tx: Tx, ctx: Context): Promise<void> {
  const mergedAt = new Date(ctx.now.getTime() - ERIKA_MERGED_DAYS * DAY_MS)
  await tx.customerProfile.update({ where: { id: I.erikaDuplicate }, data: { mergedIntoId: ERIKA, mergedAt } })
  const consent = { customerProfileId: I.erikaDuplicate, kind: ConsentKind.privacy }
  if ((await tx.consentRecord.count({ where: consent })) > 0) return
  await tx.consentRecord.create({
    data: { centreId: ctx.centreId, ...consent, granted: true, source: ConsentSource.desk, givenAt: mergedAt },
  })
}

/** What an erasure deletes rather than anonymises: a note and a deleted one, a status, a watch and a deleted one. */
async function seedErikaRecords(tx: Tx, ctx: Context, authorStaffId: string): Promise<void> {
  const { centreId, now, today } = ctx
  const deletedAt = new Date(now.getTime() - DAY_MS)
  for (const { id, text, gone } of [
    { id: I.erikaNote, text: 'Volat před zrušením', gone: null },
    { id: I.erikaDeletedNote, text: 'Hraje jen po práci', gone: deletedAt },
  ]) {
    const values = { customerProfileId: ERIKA, authorStaffId, text, deletedAt: gone }
    await tx.customerNote.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  }
  for (const { id, part, gone } of [
    { id: I.erikaWatch, part: WatchPart.evening, gone: null },
    { id: I.erikaDeletedWatch, part: WatchPart.afternoon, gone: deletedAt },
  ]) {
    const values = {
      customerProfileId: ERIKA,
      activityId: ACT.padel,
      date: fromLocalDate(addDays(today, WATCH_DAYS)),
      part,
      notifiedAt: null,
      deletedAt: gone,
    }
    await tx.bookingWatch.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  }
  const membership = { customerProfileId: ERIKA, groupId: PRICING_IDS.groups.studenti }
  await tx.customerGroupMembership.deleteMany({ where: membership })
  await tx.customerGroupMembership.create({
    data: {
      centreId,
      ...membership,
      source: GroupMembershipSource.desk_verified,
      validFrom: fromLocalDate(addDays(today, -MEMBERSHIP_DAYS)),
      validUntil: fromLocalDate(addDays(today, MEMBERSHIP_DAYS)),
      grantedByStaffId: authorStaffId,
    },
  })
}

/** The attendance and the confirmed card of her checked-in visit, from the one source of the figures (XC-8). */
async function seedErikaVisit(tx: Tx, ctx: Context, rows: BookingRows, actors: Actors): Promise<void> {
  const { centreId, timezone } = ctx
  const { staffId, accountId } = actors.reception
  const { id: bookingId, startsAt, resourceId, endsAt } = rows.booking
  const checkedInAt = new Date(startsAt.getTime() - CHECKED_IN_BEFORE_MS)
  await tx.attendance.create({
    data: {
      centreId,
      personId: rows.participant.personId,
      bookingId,
      staffId,
      day: fromLocalDate(localPartsOf(startsAt, timezone).date),
      method: CheckInMethod.desk_manual,
      checkedInAt,
    },
  })
  const playMinor = rows.lines
    .filter((line) => line.kind === OrderLineKind.court_time)
    .reduce((sum, line) => sum + line.amountMinor, 0)
  const coverage = coverageOf(
    {
      bookingId,
      resourceId,
      minutes: (endsAt.getTime() - startsAt.getTime()) / MINUTE_MS,
      playMinor,
      totalMinor: playMinor,
      settledByOthersMinor: 0,
    },
    CARDS,
    SQUASH_MINUTES_PER_CARD,
  )
  // The centre's first row is the MultiSport every centre starts with.
  const { id: providerId } = await tx.benefitProvider.findFirstOrThrow({
    where: { centreId },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  })
  await tx.benefitCardUse.create({
    data: {
      centreId,
      bookingId,
      providerId,
      cardsDeclared: CARDS,
      minutesPerCard: SQUASH_MINUTES_PER_CARD,
      cardsUsed: coverage.cards,
      coveredMinutes: coverage.coveredMinutes,
      coveredMinor: coverage.coveredMinor,
      confirmedAt: checkedInAt,
      confirmedByStaffId: staffId,
      updatedBy: accountId,
    },
  })
  if (coverage.coveredMinor > 0)
    await postSeededBenefitUse(tx, {
      bookingId,
      providerId,
      coveredMinor: coverage.coveredMinor,
      at: checkedInAt,
      staffId,
    })
}

/**
 * A sent confirmation and a pending reminder. The reminder is the row the sweep would write, due a day before the
 * upcoming booking, so the worker sends nothing after a seed run and the sweep adds nothing later.
 */
async function seedErikaOutbox(tx: Tx, ctx: Context, sent: BookingRows, upcoming: BookingRows): Promise<void> {
  const { centreId, now } = ctx
  const common = { centreId, recipientProfileId: ERIKA, language: Language.cs }
  const sentOrderId = orderIdOf(sent.booking.id)
  const upcomingOrderId = orderIdOf(upcoming.booking.id)
  const { startsAt } = upcoming.booking
  const rows = [
    {
      ...outboxRow({
        ...common,
        kind: NotificationKind.booking_confirmed,
        dedupeIds: [sentOrderId],
        payload: { orderId: sentOrderId },
        sendAfter: sent.booking.startsAt,
      }),
      status: OutboxStatus.sent,
      attempts: 1,
      sentAt: sent.booking.startsAt,
      outcome: null,
      claimedAt: null,
    },
    {
      ...outboxRow({
        ...common,
        kind: NotificationKind.booking_reminder,
        dedupeIds: [upcomingOrderId, String(Math.floor(startsAt.getTime() / 1000))],
        payload: { orderId: upcomingOrderId, startsAt: startsAt.toISOString() },
        sendAfter: new Date(startsAt.getTime() - REMINDER_LEAD_MS),
      }),
      status: OutboxStatus.pending,
      attempts: 0,
      sentAt: null,
      outcome: null,
      claimedAt: null,
      createdAt: now,
    },
  ]
  for (const row of rows) {
    await tx.notificationOutbox.upsert({
      where: { centreId_dedupeKey: { centreId, dedupeKey: row.dedupeKey } },
      create: row,
      update: row,
    })
  }
}

const longAgo = (ctx: Context): Date =>
  instantAt(subtractMonths(ctx.today, OLD_PEOPLE_CREATED_MONTHS), H(10), ctx.timezone)

/** The people the retention job reads: backdated on purpose, the only seeded profiles that are. */
async function backdateOldPeople(tx: Tx, ctx: Context): Promise<void> {
  await tx.customerProfile.updateMany({
    where: { id: { in: [I.karelStary, I.marieStala, I.pavelPrihlaseny] } },
    data: { createdAt: longAgo(ctx), lastActivityAt: null },
  })
  await tx.customerProfile.update({
    where: { id: I.pavelPrihlaseny },
    data: { lastActivityAt: new Date(ctx.now.getTime() - PAVEL_SIGNED_IN_DAYS * DAY_MS) },
  })
}

/** A profile anonymised three years ago, written in its final state: no erasure entry, so the log's figures stay. */
async function seedAnonymisedProfile(tx: Tx, ctx: Context): Promise<void> {
  const id = I.anonymised
  const at = instantAt(subtractMonths(ctx.today, ANONYMISED_MONTHS), H(3), ctx.timezone)
  const values = {
    language: Language.cs,
    customerNumber: anonymisedCustomerNumber(id),
    anonymisedAt: at,
    deletedAt: at,
    reminderEmails: false,
    createdAt: longAgo(ctx),
  }
  await tx.customerProfile.upsert({ where: { id }, create: { id, centreId: ctx.centreId, ...values }, update: values })
  const label = ANONYMISED_NAME.cs
  const self = await tx.person.updateMany({ where: { customerProfileId: id, relation: 'self' }, data: label })
  if (self.count === 0) await tx.person.create({ data: { centreId: ctx.centreId, customerProfileId: id, ...label } })
}

async function jihBookings(tx: Tx, ctx: Context): Promise<BookingSeed[]> {
  const court = await courtLookup(tx)
  const unlistedHourlyMinor = JIH_HOURLY_MINOR
  const padel = (n: number) => ({
    activityId: ACT.padel,
    resourceId: court(ACT.padel, `Kurt ${String(n)}`),
    unlistedHourlyMinor,
  })
  const squash = { activityId: ACT.squash, resourceId: court(ACT.squash, 'Kurt 6'), unlistedHourlyMinor }
  const atTen = { from: H(10), to: H(11) }
  const online = { ...squash, ...atTen, profileId: ERIKA, desk: false }
  const daysAgo = (days: number) => addDays(ctx.today, -days)
  const monthsAgo = (months: number) => subtractMonths(ctx.today, months)
  const oldDesk = { ...padel(1), ...atTen, desk: true, story: 'played_paid' as const }
  return [
    { id: I.erikaCheckedIn, ...online, date: daysAgo(ERIKA_CHECKED_IN_DAYS), story: 'checked_in' },
    { id: I.erikaPlayed, ...online, date: daysAgo(ERIKA_PLAYED_DAYS), story: 'played_paid' },
    { id: I.erikaNoShow, ...online, date: daysAgo(ERIKA_NO_SHOW_DAYS), story: 'no_show_unpaid' },
    {
      ...online,
      ...padel(2),
      id: I.erikaUpcoming,
      date: await openDayAhead(tx, ctx, UPCOMING_DAYS),
      from: H(12),
      to: H(13),
      story: 'unpaid',
    },
    { ...oldDesk, id: I.karelBooking, profileId: I.karelStary, date: monthsAgo(KAREL_LAST_BOOKING_MONTHS) },
    { ...oldDesk, id: I.marieBooking, profileId: I.marieStala, date: monthsAgo(MARIE_LAST_BOOKING_MONTHS) },
    { ...oldDesk, id: I.pavelBooking, profileId: I.pavelPrihlaseny, date: monthsAgo(PAVEL_LAST_BOOKING_MONTHS) },
    ...Array.from({ length: ANONYMISED_BOOKINGS }, (_, n) => ({
      ...oldDesk,
      ...padel(2),
      id: anonymisedBookingId(n),
      profileId: I.anonymised,
      date: monthsAgo(ANONYMISED_MONTHS + 1 + n),
    })),
  ]
}

async function seedJih(tx: Tx, now: Date): Promise<void> {
  const ctx = await loadContext(tx, CENTRE_IDS.jih, now)
  for (const profile of DESK_PROFILES) await seedDeskProfile(tx, ctx.centreId, profile)
  await resetDeskProfiles(tx, [...DESK_PROFILES.map((p) => p.id), ERIKA])
  await seedErikaDuplicate(tx, ctx)
  await backdateOldPeople(tx, ctx)
  await seedAnonymisedProfile(tx, ctx)
  const seeds = await jihBookings(tx, ctx)
  const actors = await loadActors(tx, seeds)
  await seedErikaRecords(tx, ctx, actors.reception.staffId)
  const all = await rowsOf(tx, ctx, seeds, actors)
  const byId = (id: string): BookingRows => {
    const found = all.find((rows) => rows.booking.id === id)
    if (!found) throw new Error(`The customer data seed lost booking ${id}.`)
    return found
  }
  // The customer's own account id on a booking, which an erasure clears.
  byId(I.erikaPlayed).booking.updatedBy = actors.profiles.get(ERIKA)?.accountId ?? null
  await writeBookings(tx, ctx.centreId, all, JIH_OWNED, orderIdOf, now)
  await seedErikaVisit(tx, ctx, byId(I.erikaCheckedIn), actors)
  await seedErikaOutbox(tx, ctx, byId(I.erikaPlayed), byId(I.erikaUpcoming))
  await seedMarketing(tx, ctx, ERIKA, true)
  await seedMarketing(tx, ctx, I.marieStala, false)
}

async function seedSever(tx: Tx, now: Date): Promise<void> {
  const ctx = await loadContext(tx, CENTRE_IDS.sever, now)
  const court = await courtLookup(tx)
  const seed: BookingSeed = {
    id: I.erikaSever,
    activityId: ACT.severTennis,
    resourceId: court(ACT.severTennis, 'Court 1'),
    profileId: PEOPLE_IDS.severErase,
    date: await openDayAhead(tx, ctx, UPCOMING_DAYS),
    from: H(12),
    to: H(13),
    story: 'unpaid',
    desk: false,
    unlistedHourlyMinor: SEVER_HOURLY_MINOR,
  }
  const actors = await loadActors(tx, [seed], 'test-sever-reception')
  const policy = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId: ctx.centreId, archivedAt: null },
    select: { id: true },
  })
  const all = (await rowsOf(tx, ctx, [seed], actors)).map((rows) => ({
    ...rows,
    booking: { ...rows.booking, cancellationPolicyId: policy.id },
  }))
  await writeBookings(tx, ctx.centreId, all, SEVER_OWNED, orderIdOf, now)
}

/**
 * Idempotent GDPR scenarios (customer-data-gdpr design §9), last in the seed, by fixed id (`CUSTOMER_DATA_IDS`), instants
 * from the run's centre-local today and now. Every run writes the seeded state again and `restoreErasedProfile` undoes
 * an erasure, so a seeded person erased in a run comes back with the next one. A login that "Delete everywhere" removed
 * stays removed in Keycloak, which is why that flow's evidence uses a fresh user.
 */
export async function seedCustomerData(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJih(tx, now), 60_000)
  await inCentre(client, CENTRE_IDS.sever, (tx) => seedSever(tx, now), 60_000)
}
