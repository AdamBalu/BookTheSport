import { ActorKind, BookingEventKind, BookingStatus, DataAccessKind, Prisma, StaffRole } from '../../generated/prisma'
import { addDays, instantAt, todayIn } from '../../src/catalogue/availability/local-time'
import { Actors, BookingRows, BookingSeed } from '../../src/platform/trials/sample/sample-bookings'
import { desk, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { bookingRows, courtLookup, loadActors, priceLines, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { TEST_IDENTITIES, TestUsername } from './identities.seed'
import { AUDIT_LOG_IDS, CUSTOMER_IDS, PEOPLE_IDS, RECEPTION_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'

const CENTRE_ID = CENTRE_IDS.jih
const PADEL = CATALOGUE_IDS.activities.padel
const I = AUDIT_LOG_IDS
const P = PEOPLE_IDS
const R = RECEPTION_IDS
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Padel's price when a run has no list for it (the e2e specs). No other seed books Padel at 16:00 on the days before today. */
const PADEL_HOURLY_MINOR = 30_000
const WAIVED_FEE_MINOR = 15_000
const FROM_MINUTE = 16 * 60
const TO_MINUTE = 17 * 60
const MOVED_FROM_MINUTE = 18 * 60
const MOVED_BEFORE_MS = 12 * HOUR_MS
const CANCELLED_BEFORE_MS = 2 * HOUR_MS
/** Every row of his is older than this. */
const JAKUB_DEACTIVATED_HOURS_AGO = 96
const JAKUB_ACTIVATED_AT = new Date('2026-03-02T08:00:00.000Z')

/** Who acts in the log: an account, and the membership a desk booking names. */
type StaffActor = Actors['reception']

interface Cast {
  admin: StaffActor
  reception: StaffActor
  refund: StaffActor
  jakub: StaffActor
  invitedMemberId: string
  platformAdminId: string
}

interface AuditRow {
  hoursAgo: number
  by: StaffActor
  entityType: string
  entityId: string
  oldValues: Prisma.InputJsonObject | null
  newValues: Prisma.InputJsonObject
}

interface ViewRow {
  hoursAgo: number
  accountId: string
  profileId: string
  kind: DataAccessKind
  supportGrantId: string | null
}

const orderIdOf = (bookingId: string): string => `5e2f${bookingId.slice(4)}`

async function staffOf(tx: Tx, username: TestUsername): Promise<StaffActor> {
  const member = await tx.staffMember.findFirstOrThrow({
    where: { centreId: CENTRE_ID, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
    select: { id: true, userAccountId: true },
  })
  return { staffId: member.id, accountId: member.userAccountId }
}

/** Jakub Bývalý, the mock's deactivated reception: he worked here earlier, and his rows stay in the log under his name. */
async function seedJakub(tx: Tx, now: Date): Promise<StaffActor> {
  const name = { firstName: 'Jakub', lastName: 'Bývalý', email: 'jakub.byvaly@example.com' }
  const account = await tx.userAccount.upsert({
    where: { keycloakSubject: I.jakubSubject },
    create: { keycloakSubject: I.jakubSubject, ...name },
    update: name,
    select: { id: true },
  })
  const deactivatedAt = new Date(now.getTime() - JAKUB_DEACTIVATED_HOURS_AGO * HOUR_MS)
  const membership = {
    role: StaffRole.reception,
    canRefund: false,
    canExport: false,
    invitationSentAt: JAKUB_ACTIVATED_AT,
    activatedAt: JAKUB_ACTIVATED_AT,
    lastSignInAt: deactivatedAt,
    deactivatedAt,
  }
  const member = await tx.staffMember.upsert({
    where: { centreId_userAccountId: { centreId: CENTRE_ID, userAccountId: account.id } },
    create: { centreId: CENTRE_ID, userAccountId: account.id, ...membership },
    update: membership,
    select: { id: true },
  })
  return { staffId: member.id, accountId: account.id }
}

async function loadCast(tx: Tx, now: Date): Promise<Cast> {
  const platform = await tx.userAccount.findUniqueOrThrow({
    where: { keycloakSubject: TEST_IDENTITIES['test-platform-admin'].subject },
    select: { id: true },
  })
  return {
    admin: await staffOf(tx, 'test-centre-admin'),
    reception: await staffOf(tx, 'test-reception'),
    refund: await staffOf(tx, 'test-reception-refund'),
    jakub: await seedJakub(tx, now),
    invitedMemberId: (await staffOf(tx, 'test-invited-reception')).staffId,
    platformAdminId: platform.id,
  }
}

/** Booked the day before, so every row stays inside the seven days. */
function bookedADayBefore(rows: BookingRows): BookingRows {
  const createdAt = new Date(rows.booking.startsAt.getTime() - DAY_MS)
  return {
    ...rows,
    booking: { ...rows.booking, createdAt },
    order: { ...rows.order, createdAt },
    events: rows.events.map((event) => (event.kind === BookingEventKind.created ? { ...event, createdAt } : event)),
  }
}

/**
 * The log's booking rows, on bookings of their own: a no-show with its fee, a cancellation with its waived fee, a move
 * and a booking by Jakub. Other seeds' bookings keep the history they have. `writeBookings` replaces these events.
 */
async function seedLogBookings(tx: Tx, cast: Cast, now: Date): Promise<void> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: CENTRE_ID },
    select: { timezone: true, currency: true },
  })
  const lookups = { timezone, currency, now }
  const court = await courtLookup(tx)
  const padelCourt = (n: number) => court(PADEL, `Kurt ${String(n)}`)
  const today = todayIn(timezone, now)
  const seedOf = (id: string, daysAgo: number, courtNo: number, story: BookingSeed['story']): BookingSeed => ({
    id,
    activityId: PADEL,
    resourceId: padelCourt(courtNo),
    unlistedHourlyMinor: PADEL_HOURLY_MINOR,
    profileId: I.radekSimek,
    date: addDays(today, -daysAgo),
    from: FROM_MINUTE,
    to: TO_MINUTE,
    story,
    desk: true,
  })
  const noShow = seedOf(I.noShow, 2, 1, 'no_show_paid')
  const waived = seedOf(I.waived, 3, 1, 'cancelled_free')
  const moved = seedOf(I.moved, 1, 2, 'played_paid')
  const byJakub = seedOf(I.byJakub, 5, 1, 'played_paid')
  const actors = await loadActors(tx, [noShow])
  const rowsOf = async (seed: BookingSeed, by: StaffActor): Promise<BookingRows> => {
    const startsAt = instantAt(seed.date, seed.from, timezone)
    const priced = await priceLines(tx, lookups, seed, startsAt)
    return bookedADayBefore(bookingRows(CENTRE_ID, lookups, { ...actors, reception: by }, seed, priced, orderIdOf))
  }

  const waivedRows = await rowsOf(waived, cast.reception)
  const byAdmin = {
    actorKind: ActorKind.staff,
    actorAccountId: cast.admin.accountId,
    createdAt: new Date(waivedRows.booking.startsAt.getTime() - CANCELLED_BEFORE_MS),
  }
  waivedRows.events = [
    ...waivedRows.events.map((event) =>
      event.toStatus === BookingStatus.cancelled
        ? { ...event, ...byAdmin, details: { feeMinor: 0, refundMinor: 0, tierBeforeStartMinutes: null } }
        : event,
    ),
    {
      centreId: CENTRE_ID,
      bookingId: I.waived,
      kind: BookingEventKind.fee_waived,
      ...byAdmin,
      details: { waivedFeeMinor: WAIVED_FEE_MINOR },
    },
  ]

  const movedRows = await rowsOf(moved, cast.reception)
  movedRows.events.push({
    centreId: CENTRE_ID,
    bookingId: I.moved,
    kind: BookingEventKind.moved,
    actorKind: ActorKind.staff,
    actorAccountId: cast.reception.accountId,
    details: {
      fromResourceId: padelCourt(1),
      fromStartsAt: instantAt(moved.date, MOVED_FROM_MINUTE, timezone).toISOString(),
      fromEndsAt: instantAt(moved.date, MOVED_FROM_MINUTE + TO_MINUTE - FROM_MINUTE, timezone).toISOString(),
      fromTotalMinor: PADEL_HOURLY_MINOR,
      toTotalMinor: PADEL_HOURLY_MINOR,
    },
    createdAt: new Date(movedRows.booking.startsAt.getTime() - MOVED_BEFORE_MS),
  })

  await writeBookings(
    tx,
    CENTRE_ID,
    [await rowsOf(noShow, cast.reception), waivedRows, movedRows, await rowsOf(byJakub, cast.jakub)],
    [I.noShow, I.waived, I.moved, I.byJakub],
    orderIdOf,
    now,
  )
}

/** A weekday's Squash row with one price, as a price list's audit stores it (`mapPriceListToAudit`). */
const squashGrid = (groupId: string, amountMinor: number) => ({
  rows: [
    {
      weekdays: [1, 2, 3, 4, 5],
      publicHoliday: false,
      startMinute: 7 * 60,
      endMinute: 15 * 60,
      cells: [{ groupId, amountMinor }],
    },
  ],
})

/** The real writers' shapes (T1, ADR-0063): ids, enums and booleans, field names for a customer, no name or e-mail. */
async function auditRows(tx: Tx, cast: Cast): Promise<AuditRow[]> {
  const { id: defaultGroupId } = await tx.customerGroup.findFirstOrThrow({
    where: { centreId: CENTRE_ID, joinRule: 'automatic' },
    select: { id: true },
  })
  const settings = await tx.centreSettings.findUniqueOrThrow({
    where: { centreId: CENTRE_ID },
    select: { id: true, holdMinutes: true },
  })
  const { admin, reception, refund, jakub } = cast
  const contact = (entityId: string, fields: readonly string[]) => ({
    entityType: 'CustomerProfile',
    entityId,
    oldValues: {},
    newValues: { changedFields: [...fields] },
  })
  const staffChange = (entityId: string, oldValues: Prisma.InputJsonObject, newValues: Prisma.InputJsonObject) => ({
    by: admin,
    entityType: 'StaffMember',
    entityId,
    oldValues,
    newValues,
  })
  return [
    {
      hoursAgo: 3,
      by: admin,
      entityType: 'PriceList',
      entityId: PRICING_IDS.priceLists.squash,
      oldValues: squashGrid(defaultGroupId, 30_000),
      newValues: squashGrid(defaultGroupId, 35_000),
    },
    { hoursAgo: 6, by: reception, ...contact(P.evaSvobodova, ['phone']) },
    { hoursAgo: 20, ...staffChange(cast.invitedMemberId, {}, { invitationResent: true }) },
    {
      hoursAgo: 28,
      by: reception,
      entityType: 'CustomerNote',
      entityId: CUSTOMER_IDS.evaNote,
      oldValues: null,
      newValues: { noteId: CUSTOMER_IDS.evaNote, customerProfileId: P.evaSvobodova },
    },
    {
      hoursAgo: 30,
      by: admin,
      entityType: 'CentreSettings',
      entityId: settings.id,
      oldValues: { holdMinutes: settings.holdMinutes + 5 },
      newValues: { holdMinutes: settings.holdMinutes },
    },
    { hoursAgo: 40, by: refund, ...contact(R.karelSvoboda, ['email']) },
    {
      hoursAgo: 54,
      by: admin,
      entityType: 'PriceList',
      entityId: PRICING_IDS.priceLists.nohejbal,
      oldValues: { status: 'draft' },
      newValues: { status: 'published' },
    },
    {
      hoursAgo: 75,
      by: refund,
      entityType: 'CustomerExport',
      entityId: CENTRE_ID,
      oldValues: null,
      newValues: { format: 'csv', groupId: null, rowCount: 36 },
    },
    {
      hoursAgo: JAKUB_DEACTIVATED_HOURS_AGO,
      ...staffChange(jakub.staffId, { deactivated: false }, { deactivated: true }),
    },
    { hoursAgo: 100, ...staffChange(refund.staffId, { canExport: false }, { canExport: true }) },
    { hoursAgo: 120, by: jakub, ...contact(P.walkIn, ['phone', 'email']) },
    { hoursAgo: 124, ...staffChange(refund.staffId, { role: StaffRole.centre_admin }, { role: StaffRole.reception }) },
    { hoursAgo: 148, ...staffChange(refund.staffId, { role: StaffRole.reception }, { role: StaffRole.centre_admin }) },
  ]
}

function viewRows(cast: Cast): ViewRow[] {
  const { admin, reception, refund, jakub } = cast
  const { card_view: card, hover_view: hover, booking_view: booking } = DataAccessKind
  const view = (hoursAgo: number, by: StaffActor, profileId: string, kind: DataAccessKind): ViewRow => ({
    hoursAgo,
    accountId: by.accountId,
    profileId,
    kind,
    supportGrantId: null,
  })
  /** The seeded grant was approved 3 days ago for 24 hours (`customers.seed.ts`): its views fall inside that. */
  const support = (hoursAgo: number, profileId: string): ViewRow => ({
    hoursAgo,
    accountId: cast.platformAdminId,
    profileId,
    kind: DataAccessKind.support_view,
    supportGrantId: CUSTOMER_IDS.expiredSupportGrant,
  })
  return [
    view(2, reception, P.evaSvobodova, card),
    view(4, reception, R.ondrejMaly, hover),
    view(8, refund, R.karelSvoboda, card),
    view(10, reception, R.karelSvoboda, booking),
    view(16, admin, P.evaSvobodova, card),
    view(22, reception, P.evaSvobodova, hover),
    view(26, reception, P.jihCustomer, card),
    view(44, refund, P.walkIn, card),
    view(48, refund, P.evaSvobodova, booking),
    support(50, P.evaSvobodova),
    support(52, R.karelSvoboda),
    support(60, P.evaSvobodova),
    view(68, reception, R.karelSvoboda, card),
    view(72, refund, P.martinKratky, hover),
    view(118, jakub, P.evaSvobodova, card),
    view(122, jakub, P.martinKratky, hover),
    view(140, jakub, R.karelSvoboda, card),
  ]
}

/**
 * Both tables are append-only, so a real row is never touched: the seed's own rows hold negative ids (-1, -2, …), which
 * nothing else writes, and only those are replaced. A negative id also stays below every real one, so a reader's "the
 * newest entry" (`ORDER BY id DESC`) still finds the real row.
 */
async function writeLogRows(tx: Tx, cast: Cast, now: Date): Promise<void> {
  const seededId = (position: number) => BigInt(-(position + 1))
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR_MS)
  const onlySeeded = { centreId: CENTRE_ID, id: { lt: 0n } }
  await tx.auditLogEntry.deleteMany({ where: onlySeeded })
  await tx.personalDataAccess.deleteMany({ where: onlySeeded })
  const audit = await auditRows(tx, cast)
  await tx.auditLogEntry.createMany({
    data: audit.map((row, position) => ({
      id: seededId(position),
      centreId: CENTRE_ID,
      actorKind: ActorKind.staff,
      actorAccountId: row.by.accountId,
      entityType: row.entityType,
      entityId: row.entityId,
      oldValues: row.oldValues ?? Prisma.DbNull,
      newValues: row.newValues,
      createdAt: ago(row.hoursAgo),
    })),
  })
  await tx.personalDataAccess.createMany({
    data: viewRows(cast).map((row, position) => ({
      id: seededId(position),
      centreId: CENTRE_ID,
      actorAccountId: row.accountId,
      customerProfileId: row.profileId,
      supportGrantId: row.supportGrantId,
      kind: row.kind,
      createdAt: ago(row.hoursAgo),
    })),
  })
}

/**
 * The audit log's demo rows (centre-administration design §9), last in the seed: 40 rows at jih over the last 7 days, in
 * the shapes the real writers store, with instants relative to the run. 13 entries and 17 views are replaced by their
 * negative ids (`writeLogRows`), and 10 staff booking events with their bookings' fixed ids (`writeBookings`), so a
 * second run prints the same counts and every real row stays. There is no refund row: v1 has no refund.
 */
export async function seedAuditLog(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(
    client,
    CENTRE_ID,
    async (tx) => {
      await seedDeskProfile(tx, CENTRE_ID, desk(I.radekSimek, 'Radek Šimek', '+420739400701'))
      const cast = await loadCast(tx, now)
      await seedLogBookings(tx, cast, now)
      await writeLogRows(tx, cast, now)
    },
    60_000,
  )
}
