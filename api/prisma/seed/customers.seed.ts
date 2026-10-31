import { randomBytes } from 'node:crypto'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingSource,
  BookingStatus,
  DuePartPurpose,
  GroupMembershipSource,
  Language,
  OrderLineKind,
  OrderStatus,
  Prisma,
} from '../../generated/prisma'
import { addDays, fromLocalDate, instantAt, LocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { restoreErasedProfile, TEST_IDENTITIES, TestUsername } from './identities.seed'
import { clearSeededLedger, postSeededLedger, writeDownCancelledLeftover } from './ledger.seed'
import { CUSTOMER_IDS, PEOPLE_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'

export type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

const C = CUSTOMER_IDS
const P = PEOPLE_IDS
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export interface DeskProfile {
  id: string
  firstName: string
  lastName: string
  phoneE164: string | null
  email: string | null
  language: Language
}

export const desk = (
  id: string,
  name: string,
  phoneE164: string | null,
  email: string | null = null,
  language: Language = Language.cs,
): DeskProfile => {
  const [firstName = '', lastName = ''] = name.split(' ')
  return { id, firstName, lastName, phoneE164, email, language }
}

/**
 * The desk profiles of design §10.1 (no account): 12 of the Novák family, beside test-customer "Jana Nováková" and the
 * walk-in "Petr Novák" (14 in all, 7 Novák / 7 Nováková), and Tomáš Černý. Only Petr, Jiří and Marta have "777 123" in
 * their phone; no phone is shared except Tomáš Černý's with test-customer-dup (the one duplicate pair). John Smith is
 * the e-mail scenarios' English customer (notifications design §9).
 */
const DESK_PROFILES: readonly DeskProfile[] = [
  desk(C.jiriNovak, 'Jiří Novák', '+420777123789'),
  desk(C.martaNovakova, 'Marta Nováková', '+420608777123'),
  desk(C.janNovak, 'Jan Novák', '+420602311401'),
  desk(C.pavelNovak, 'Pavel Novák', '+420602311402', 'pavel.novak@example.com'),
  desk(C.martinNovak, 'Martin Novák', '+420602311403'),
  desk(C.tomasNovak, 'Tomáš Novák', '+420602311404'),
  desk(C.lukasNovak, 'Lukáš Novák', null, 'lukas.novak@example.com'),
  desk(C.hanaNovakova, 'Hana Nováková', '+420602311408', 'hana.novakova@example.com'),
  desk(C.lenkaNovakova, 'Lenka Nováková', '+420602311409'),
  desk(C.katerinaNovakova, 'Kateřina Nováková', '+420602311410'),
  desk(C.petraNovakova, 'Petra Nováková', '+420602311411'),
  desk(C.lucieNovakova, 'Lucie Nováková', '+420602311412'),
  desk(C.tomasCernyDesk, 'Tomáš Černý', '+420731222333'),
  desk(P.johnSmith, 'John Smith', '+420604500701', 'john.smith@example.com', Language.en),
]

/** Every seeded jih profile: un-merged and un-blocked on each run (the block of Petr Dvořák is then written again). */
const JIH_SEEDED_PROFILES: readonly string[] = [
  P.jihCustomer,
  P.walkIn,
  P.claimFixture,
  P.evaSvobodova,
  P.jihTrusted,
  P.jihLimited,
  P.jihDebt,
  P.jihWatch,
  P.martinKratky,
  P.jihBlocked,
  P.jihDup,
  ...DESK_PROFILES.map((p) => p.id),
]
const SEVER_SEEDED_PROFILES: readonly string[] = [P.severCustomer, P.severBlocked]
/** The profiles whose pay-later trust and limit lift this seed owns (the booking seed owns its six). */
const STANDING_PROFILES: readonly string[] = [P.evaSvobodova, P.jihBlocked, P.jihDup, ...DESK_PROFILES.map((p) => p.id)]

/** CUS-7: Petr Dvořák's block at jih, at a fixed instant so its one audit entry is found again on every run. */
const BLOCK = { at: new Date('2026-10-20T08:15:00.000Z'), reason: 'Opakované neplacení' }
const MEMBER_SINCE: LocalDate = '2026-03-01'

/**
 * `cb000000-0000-4000-8000-0000000001nn` bookings with their orders `cb100000-…`: fixed ids, so a rerun rewrites them and
 * re-points a merged one back to its seeded profile.
 */
const bookingId = (n: number): string => `cb000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
const orderOf = (id: string): string => `cb1${id.slice(3)}`

/**
 * What happened to a seeded booking: confirmed (pay later or paid), played (pay later), or cancelled late, where the
 * fee follows jih's tiers: 7 h before → < 12 h, 50 %, taken from the payment; 5 h before → < 6 h, 75 %, owed.
 */
type Story = 'unpaid' | 'paid' | 'played' | 'late_paid' | 'late_unpaid'

const LATE_CANCEL: Partial<Record<Story, { beforeMs: number; feeBp: number }>> = {
  late_paid: { beforeMs: 7 * HOUR_MS, feeBp: 5000 },
  late_unpaid: { beforeMs: 5 * HOUR_MS, feeBp: 7500 },
}
const STATUS: Readonly<Record<Story, BookingStatus>> = {
  unpaid: BookingStatus.confirmed_unpaid,
  paid: BookingStatus.confirmed_paid,
  played: BookingStatus.completed,
  late_paid: BookingStatus.cancelled,
  late_unpaid: BookingStatus.cancelled,
}
const PAID: readonly Story[] = ['paid', 'late_paid']

/**
 * Squash evenings at the Squash list's weekday rate (400 Kč an hour, 21 % VAT). The rows are not engine-priced
 * (`priceListId` null, like the booking seed's Badminton), so the fees stay exactly 100 and 150 Kč on any weekday.
 */
const HOURLY_MINOR = 40_000
const VAT_RATE_BP = 2100
/** jih's hold, for the online booking's charge part (due when the hold ends, as the booking seed writes it). */
const HOLD_MS = 15 * MINUTE_MS

interface BookingSeed {
  id: string
  profileId: string
  /** Squash "Kurt n"; never Kurt 4 (the seeded closure) and never a booking-seed court and time. */
  court: number
  /** Days from the centre-local today. */
  day: number
  /** Local start, minutes of the day. */
  from: number
  minutes: number
  story: Story
  /** Created at the desk by test-reception; else online by the account holder. */
  desk: boolean
}

const at = (hour: number, minute = 0): number => hour * 60 + minute

/** Design §10.1. The Squash fillers of the booking seed are on D+1 and D+2, so no booking here is. */
const BOOKINGS: readonly BookingSeed[] = [
  {
    id: bookingId(1),
    profileId: C.jiriNovak,
    court: 1,
    day: 0,
    from: at(19),
    minutes: 60,
    story: 'unpaid',
    desk: true,
  },
  // Eva: today, two upcoming, a late cancel with its fee owed (debt) and one with its fee covered (two strikes).
  {
    id: bookingId(2),
    profileId: P.evaSvobodova,
    court: 2,
    day: 0,
    from: at(18),
    minutes: 60,
    story: 'unpaid',
    desk: true,
  },
  {
    id: bookingId(3),
    profileId: P.evaSvobodova,
    court: 2,
    day: 3,
    from: at(18),
    minutes: 60,
    story: 'paid',
    desk: true,
  },
  {
    id: bookingId(4),
    profileId: P.evaSvobodova,
    court: 6,
    day: 5,
    from: at(17),
    minutes: 60,
    story: 'unpaid',
    desk: true,
  },
  {
    id: bookingId(5),
    profileId: P.evaSvobodova,
    court: 6,
    day: -30,
    from: at(18),
    minutes: 30,
    story: 'late_unpaid',
    desk: true,
  },
  {
    id: bookingId(6),
    profileId: P.evaSvobodova,
    court: 6,
    day: -12,
    from: at(18),
    minutes: 30,
    story: 'late_paid',
    desk: true,
  },
  // The duplicate pair: the desk Tomáš Černý (one past, one upcoming) and test-customer-dup (one upcoming).
  {
    id: bookingId(7),
    profileId: C.tomasCernyDesk,
    court: 5,
    day: -10,
    from: at(18),
    minutes: 60,
    story: 'played',
    desk: true,
  },
  {
    id: bookingId(8),
    profileId: C.tomasCernyDesk,
    court: 5,
    day: 4,
    from: at(18),
    minutes: 60,
    story: 'unpaid',
    desk: true,
  },
  { id: bookingId(9), profileId: P.jihDup, court: 5, day: 5, from: at(19), minutes: 60, story: 'paid', desk: false },
]
const BOOKING_IDS: readonly string[] = BOOKINGS.map((b) => b.id)
const ORDER_IDS: readonly string[] = BOOKING_IDS.map(orderOf)
const INACTIVE: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

interface Context {
  centreId: string
  now: Date
  today: LocalDate
  timezone: string
  currency: Prisma.OrderUncheckedCreateInput['currency']
  /** Squash court number → resource id. */
  courts: Map<number, string>
  policyId: string
  staff: Record<'reception' | 'admin', { staffId: string; accountId: string }>
  /** Profile id → the account (null for a desk profile) and the self person. */
  profiles: Map<string, { accountId: string | null; personId: string }>
}

const formatPhone = (e164: string): string =>
  [e164.slice(0, 4), e164.slice(4, 7), e164.slice(7, 10), e164.slice(10)].join(' ')

/** Contact and self person; merge and block state are reset afterwards for every seeded profile at once. */
export async function seedDeskProfile(tx: Tx, centreId: string, profile: DeskProfile): Promise<void> {
  const contact = {
    emailNormalized: profile.email,
    phoneE164: profile.phoneE164,
    phoneRaw: profile.phoneE164 === null ? null : formatPhone(profile.phoneE164),
    language: profile.language,
  }
  await restoreErasedProfile(tx, profile.id)
  await tx.customerProfile.upsert({
    where: { id: profile.id },
    create: { id: profile.id, centreId, ...contact },
    update: { ...contact, userAccountId: null, deletedAt: null },
  })
  const name = { firstName: profile.firstName, lastName: profile.lastName }
  const self = await tx.person.updateMany({ where: { customerProfileId: profile.id, relation: 'self' }, data: name })
  if (self.count === 0) await tx.person.create({ data: { centreId, customerProfileId: profile.id, ...name } })
}

/**
 * Restores what a QE merge, block, lift or trust change touched on seeded profiles: un-merged (contacts were reset
 * first, so a filled e-mail never collides), un-blocked, the standing flags this seed owns cleared.
 */
async function resetStanding(tx: Tx, profileIds: readonly string[]): Promise<void> {
  await tx.customerProfile.updateMany({
    where: { id: { in: [...profileIds] } },
    data: { mergedIntoId: null, mergedAt: null, blockedAt: null, blockReason: null, blockedByStaffId: null },
  })
  await tx.customerProfile.updateMany({
    where: { id: { in: STANDING_PROFILES.filter((id) => profileIds.includes(id)) } },
    data: { trustedPayLater: false, bookingLimitLiftedAt: null },
  })
}

async function staffOf(tx: Tx, username: TestUsername): Promise<{ staffId: string; accountId: string }> {
  const member = await tx.staffMember.findFirstOrThrow({
    where: { userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
    select: { id: true, userAccountId: true },
  })
  return { staffId: member.id, accountId: member.userAccountId }
}

async function loadContext(tx: Tx, centreId: string, now: Date): Promise<Context> {
  const centre = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const squashCourts = await tx.resource.findMany({
    where: { activities: { some: { activityId: CATALOGUE_IDS.activities.squash } } },
    select: { id: true, name: true },
  })
  const policy = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId, archivedAt: null },
    select: { id: true },
  })
  const profiles = await tx.customerProfile.findMany({
    where: { id: { in: [...new Set(BOOKINGS.map((b) => b.profileId))] } },
    select: { id: true, userAccountId: true, people: { where: { relation: 'self' }, select: { id: true } } },
  })
  return {
    centreId,
    now,
    today: todayIn(centre.timezone, now),
    timezone: centre.timezone,
    currency: centre.currency,
    courts: new Map(squashCourts.map((r) => [Number(r.name.replace('Kurt ', '')), r.id])),
    policyId: policy.id,
    staff: { reception: await staffOf(tx, 'test-reception'), admin: await staffOf(tx, 'test-centre-admin') },
    profiles: new Map(
      profiles.map((p) => {
        const personId = p.people[0]?.id
        if (!personId) throw new Error(`Seeded profile ${p.id} has no self person.`)
        return [p.id, { accountId: p.userAccountId, personId }]
      }),
    ),
  }
}

interface Written {
  booking: Omit<Prisma.BookingUncheckedCreateInput, 'qrToken'> & {
    id: string
    resourceId: string
    status: BookingStatus
    startsAt: Date
    endsAt: Date
  }
  order: Prisma.OrderUncheckedCreateInput & { id: string }
  lines: Prisma.OrderLineCreateManyInput[]
  parts: Prisma.OrderDuePartCreateManyInput[]
  events: Prisma.BookingEventCreateManyInput[]
  personId: string
}

/** One booking with its order, lines, due parts and events, as the booking flows and the late cancellation write them. */
function written(ctx: Context, seed: BookingSeed): Written {
  const { centreId, now } = ctx
  const resourceId = ctx.courts.get(seed.court)
  const profile = ctx.profiles.get(seed.profileId)
  if (!resourceId || !profile) throw new Error(`Booking ${seed.id}: run the catalogue and identities seeds first.`)
  const date = addDays(ctx.today, seed.day)
  const startsAt = instantAt(date, seed.from, ctx.timezone)
  const endsAt = instantAt(date, seed.from + seed.minutes, ctx.timezone)
  const createdAt = new Date(startsAt > now ? now.getTime() - DAY_MS : startsAt.getTime() - 3 * DAY_MS)
  const paid = PAID.includes(seed.story)
  const confirmed = paid ? BookingStatus.confirmed_paid : BookingStatus.confirmed_unpaid
  const orderId = orderOf(seed.id)
  const actor = seed.desk
    ? { actorKind: ActorKind.staff, actorAccountId: ctx.staff.reception.accountId }
    : { actorKind: ActorKind.customer, actorAccountId: profile.accountId }

  const events: Prisma.BookingEventCreateManyInput[] = []
  const push = (
    createdAtOf: Date,
    fromStatus: BookingStatus | null,
    toStatus: BookingStatus,
    extra: Partial<Prisma.BookingEventCreateManyInput> = {},
  ) =>
    events.push({
      centreId,
      bookingId: seed.id,
      kind: fromStatus === null ? BookingEventKind.created : BookingEventKind.status_changed,
      fromStatus,
      toStatus,
      ...actor,
      details: Prisma.DbNull,
      createdAt: createdAtOf,
      ...extra,
    })
  if (seed.desk) push(createdAt, null, confirmed)
  else {
    push(createdAt, null, BookingStatus.held)
    push(new Date(createdAt.getTime() + 2 * MINUTE_MS), BookingStatus.held, confirmed)
  }
  if (seed.story === 'played')
    push(endsAt, confirmed, BookingStatus.completed, {
      actorKind: ActorKind.staff,
      actorAccountId: ctx.staff.reception.accountId,
    })

  const baseMinor = Math.round((HOURLY_MINOR * seed.minutes) / 60)
  const lines: Prisma.OrderLineCreateManyInput[] = [
    {
      centreId,
      orderId,
      bookingId: seed.id,
      kind: OrderLineKind.court_time,
      quantity: seed.minutes,
      unitPriceMinor: HOURLY_MINOR,
      amountMinor: baseMinor,
      vatRateBp: VAT_RATE_BP,
    },
  ]
  const payLater = !paid
  const parts: Prisma.OrderDuePartCreateManyInput[] = [
    {
      centreId,
      orderId,
      seq: 1,
      purpose: DuePartPurpose.charge,
      amountMinor: baseMinor,
      dueAt: payLater || seed.desk ? endsAt : new Date(createdAt.getTime() + HOLD_MS),
    },
  ]
  const late = LATE_CANCEL[seed.story]
  if (late) {
    const cancelledAt = new Date(startsAt.getTime() - late.beforeMs)
    const feeMinor = Math.round((baseMinor * late.feeBp) / 10_000)
    push(cancelledAt, confirmed, BookingStatus.cancelled, { limitStrike: true, details: { feeMinor } })
    lines.push({
      centreId,
      orderId,
      bookingId: seed.id,
      kind: OrderLineKind.cancellation_fee,
      quantity: 1,
      unitPriceMinor: feeMinor,
      amountMinor: feeMinor,
      vatRateBp: VAT_RATE_BP,
    })
    // A paid booking's fee is taken from its payment; an unpaid one's is owed at once (customer-booking §7.1).
    if (!paid)
      parts.push({ centreId, orderId, seq: 2, purpose: DuePartPurpose.fee, amountMinor: feeMinor, dueAt: cancelledAt })
  }

  const createdByStaffId = seed.desk ? ctx.staff.reception.staffId : null
  return {
    booking: {
      id: seed.id,
      centreId,
      resourceId,
      activityId: CATALOGUE_IDS.activities.squash,
      orderId,
      bookerProfileId: seed.profileId,
      cancellationPolicyId: ctx.policyId,
      createdByStaffId,
      status: STATUS[seed.story],
      source: seed.desk ? BookingSource.desk : BookingSource.online,
      origin: BookingOrigin.native,
      startsAt,
      endsAt,
      holdExpiresAt: null,
      payLater,
      pricingTrace: Prisma.DbNull,
      version: 0,
      createdAt,
      deletedAt: null,
    },
    order: {
      id: orderId,
      centreId,
      customerProfileId: seed.profileId,
      createdByStaffId,
      status: OrderStatus.open,
      currency: ctx.currency,
      createdAt,
      deletedAt: null,
    },
    lines,
    parts,
    events,
    personId: profile.personId,
  }
}

/**
 * The bookings of design §10.1 by fixed id. They first leave the overlap constraint; an active booking the seed did not
 * write (a QE leftover) that overlaps one of them is cancelled with the `seed` reason; then every row is rewritten, so a
 * merge's re-pointed booker, payer and participant are back on the seeded profile.
 */
async function seedCustomerBookings(tx: Tx, ctx: Context): Promise<void> {
  const rows = BOOKINGS.map((seed) => written(ctx, seed))
  await tx.booking.updateMany({ where: { id: { in: [...BOOKING_IDS] } }, data: { status: BookingStatus.cancelled } })
  for (const { booking } of rows.filter((r) => !INACTIVE.includes(r.booking.status))) {
    const clashes = await tx.booking.findMany({
      where: {
        id: { notIn: [...BOOKING_IDS] },
        resourceId: booking.resourceId,
        status: { notIn: [...INACTIVE] },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
        startsAt: { lt: booking.endsAt },
        endsAt: { gt: booking.startsAt },
      },
      select: { id: true, status: true, orderId: true },
    })
    for (const clash of clashes) {
      await tx.booking.update({ where: { id: clash.id }, data: { status: BookingStatus.cancelled } })
      await writeDownCancelledLeftover(tx, clash.id, ctx.now)
      await tx.order.updateMany({ where: { id: clash.orderId }, data: { status: OrderStatus.cancelled } })
      await tx.bookingEvent.create({
        data: {
          centreId: ctx.centreId,
          bookingId: clash.id,
          kind: BookingEventKind.status_changed,
          fromStatus: clash.status,
          toStatus: BookingStatus.cancelled,
          actorKind: ActorKind.system,
          details: { reason: 'seed' },
          createdAt: ctx.now,
        },
      })
      process.stderr.write(`Seed: cancelled booking ${clash.id}, which overlapped a seeded customer booking.\n`)
    }
  }
  await clearSeededLedger(tx, ORDER_IDS, BOOKING_IDS)
  await tx.attendance.deleteMany({ where: { bookingId: { in: [...BOOKING_IDS] } } })
  await tx.bookingEvent.deleteMany({ where: { bookingId: { in: [...BOOKING_IDS] } } })
  await tx.bookingParticipant.deleteMany({ where: { bookingId: { in: [...BOOKING_IDS] } } })
  await tx.orderLine.deleteMany({ where: { orderId: { in: [...ORDER_IDS] } } })
  await tx.orderDuePart.deleteMany({ where: { orderId: { in: [...ORDER_IDS] } } })
  for (const { order, booking } of rows) {
    const { id: orderId, ...orderValues } = order
    await tx.order.upsert({ where: { id: orderId }, create: order, update: orderValues })
    const { id, ...values } = booking
    await tx.booking.upsert({
      where: { id },
      // 32 random bytes, base64url (customer-booking §2.1); kept on later runs.
      create: { ...booking, qrToken: randomBytes(32).toString('base64url') },
      update: values,
    })
  }
  await tx.orderLine.createMany({ data: rows.flatMap((r) => r.lines) })
  await tx.orderDuePart.createMany({ data: rows.flatMap((r) => r.parts) })
  await tx.bookingParticipant.createMany({
    data: rows.map((r) => ({ centreId: ctx.centreId, bookingId: r.booking.id, personId: r.personId })),
  })
  await tx.bookingEvent.createMany({ data: rows.flatMap((r) => r.events) })
  await postSeededLedger(tx, ctx.centreId, rows)
}

/**
 * Eva's groups: Studenti (the pricing seed's row, until 2026-12-31) verified by test-reception, and Členové permanent
 * granted by test-centre-admin. A later live Členové row (a QE grant after a revoke) is revoked so the seeded one fits
 * the overlap exclusion again.
 */
async function seedEvaMemberships(tx: Tx, ctx: Context): Promise<void> {
  const G = PRICING_IDS.groups
  const eva = P.evaSvobodova
  await tx.customerGroupMembership.updateMany({
    where: { customerProfileId: eva, groupId: G.studenti, source: GroupMembershipSource.desk_verified },
    data: { grantedByStaffId: ctx.staff.reception.staffId },
  })
  const clenove = await tx.customerGroupMembership.findMany({
    where: { customerProfileId: eva, groupId: G.clenove },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  const [seeded, ...later] = clenove
  await tx.customerGroupMembership.updateMany({
    where: { id: { in: later.map((m) => m.id) }, revokedAt: null },
    data: { revokedAt: ctx.now },
  })
  const values = {
    source: GroupMembershipSource.manual,
    validFrom: fromLocalDate(MEMBER_SINCE),
    validUntil: null,
    revokedAt: null,
    grantedByStaffId: ctx.staff.admin.staffId,
    deletedAt: null,
  }
  if (seeded) await tx.customerGroupMembership.update({ where: { id: seeded.id }, data: values })
  else
    await tx.customerGroupMembership.create({
      data: { centreId: ctx.centreId, groupId: G.clenove, customerProfileId: eva, ...values },
    })
}

/** Petr Dvořák blocked at jih by test-centre-admin, with the one audit entry of that block (no reason text, §6.3). */
async function seedBlock(tx: Tx, ctx: Context): Promise<void> {
  const { staffId, accountId } = ctx.staff.admin
  await tx.customerProfile.update({
    where: { id: P.jihBlocked },
    data: { blockedAt: BLOCK.at, blockReason: BLOCK.reason, blockedByStaffId: staffId },
  })
  const entry = { entityType: 'CustomerProfile', entityId: P.jihBlocked, createdAt: BLOCK.at }
  if ((await tx.auditLogEntry.count({ where: entry })) > 0) return
  await tx.auditLogEntry.create({
    data: {
      ...entry,
      centreId: ctx.centreId,
      actorAccountId: accountId,
      actorKind: ActorKind.staff,
      oldValues: { blocked: false },
      newValues: { blocked: true },
    },
  })
}

/** Eva's staff note by test-reception, restored when deleted or moved by a merge. */
async function seedNote(tx: Tx, ctx: Context): Promise<void> {
  const values = {
    customerProfileId: P.evaSvobodova,
    authorStaffId: ctx.staff.reception.staffId,
    text: 'Preferuje kurt 6',
    deletedAt: null,
  }
  await tx.customerNote.upsert({
    where: { id: C.evaNote },
    create: { id: C.evaNote, centreId: ctx.centreId, ...values, createdAt: new Date(ctx.now.getTime() - 14 * DAY_MS) },
    update: values,
  })
}

/** XC-20: test-platform-admin's grant at jih, approved 3 days ago for 24 h by test-centre-admin: expired, history only. */
async function seedExpiredSupportGrant(tx: Tx, ctx: Context): Promise<void> {
  const grantee = await tx.userAccount.findUniqueOrThrow({
    where: { keycloakSubject: TEST_IDENTITIES['test-platform-admin'].subject },
    select: { id: true },
  })
  const approvedAt = new Date(ctx.now.getTime() - 3 * DAY_MS)
  const values = {
    granteeAccountId: grantee.id,
    reason: 'Zákaznice hlásí chybu v přehledu rezervací.',
    approvedAt,
    validUntil: new Date(approvedAt.getTime() + DAY_MS),
    grantedByStaffId: ctx.staff.admin.staffId,
    declinedAt: null,
    revokedAt: null,
    deletedAt: null,
    createdAt: new Date(approvedAt.getTime() - 20 * MINUTE_MS),
  }
  await tx.supportGrant.upsert({
    where: { id: C.expiredSupportGrant },
    create: { id: C.expiredSupportGrant, centreId: ctx.centreId, ...values },
    update: values,
  })
}

/** One transaction with `app.centre_id` set: FORCE row level security applies to the schema owner too (ADR-0010). */
export const inCentre = <T>(
  client: ExtendedPrismaClient,
  centreId: string,
  fn: (tx: Tx) => Promise<T>,
  timeoutMs = 30_000,
): Promise<T> =>
  client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return fn(tx)
    },
    { timeout: timeoutMs },
  )

/**
 * Idempotent customers demo data (customers design §10.1), after the booking seed: fixed ids (`CUSTOMER_IDS`), instants
 * from the run's centre-local today. Every run first restores what QE's merges, blocks, dismissals, lifts and grants
 * changed on seeded profiles (un-merged, un-blocked, seeded bookings, orders, participants, notes and memberships back
 * on their seeded profile by fixed id), then writes the Novák family, the Černý pair, Eva's card, Petr Dvořák's block
 * and the expired support grant. Rows QE created stay, except an active booking overlapping a seeded one (cancelled).
 */
export async function seedCustomers(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, async (tx) => {
    const centreId = CENTRE_IDS.jih
    for (const profile of DESK_PROFILES) await seedDeskProfile(tx, centreId, profile)
    await resetStanding(tx, JIH_SEEDED_PROFILES)
    await tx.customerDuplicateDismissal.deleteMany({
      where: { profileAId: { in: [C.tomasCernyDesk, P.jihDup] }, profileBId: { in: [C.tomasCernyDesk, P.jihDup] } },
    })
    const ctx = await loadContext(tx, centreId, now)
    await seedCustomerBookings(tx, ctx)
    await seedEvaMemberships(tx, ctx)
    await seedNote(tx, ctx)
    await seedBlock(tx, ctx)
    await seedExpiredSupportGrant(tx, ctx)
  })
  await inCentre(client, CENTRE_IDS.sever, (tx) => resetStanding(tx, SEVER_SEEDED_PROFILES))
}
