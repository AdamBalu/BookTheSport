import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { BookingStatus, CentreStatus, Currency, Language, StaffRole } from '../../../generated/prisma'
import { defaultBookingRows } from '../../../src/booking/rules/default-booking-rules'
import { addDays, instantAt, todayIn } from '../../../src/catalogue/availability/local-time'
import { TrialSampleWriter } from '../../../src/platform/trials/sample/trial-sample-writer'
import { defaultGroupRow } from '../../../src/pricing/customer-groups/default-group'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { defaultNumberSeriesRows, localYearOf } from '../../../src/sales/billing/default-number-series'
import { createTestApp } from '../../create-app'
import { ownerDb } from '../../test-db'
import { asApp, inCentre } from '../../utils/centre.utils'

const TIMEZONE = 'Europe/Prague'
/** Wednesday 18 November 2026, 10:30 at the centre: some of today's play is over, some runs, the rest is ahead. */
const NOW = new Date('2026-11-18T09:30:00.000Z')
const TODAY = todayIn(TIMEZONE, NOW)
/** Desk customers of the sample, beside the owner's own profile. */
const DESK_CUSTOMERS = 12
const MODULES_ON = {
  moduleReservations: true,
  modulePasses: true,
  moduleVouchers: true,
  moduleCredit: true,
  moduleOnlinePayments: true,
  moduleStudentStatus: true,
  moduleBenefitCards: true,
  moduleCheckIn: true,
}
const FUTURE: readonly BookingStatus[] = [BookingStatus.confirmed_paid, BookingStatus.confirmed_unpaid]

interface Trial {
  centreId: string
  ownerAccountId: string
}

/** A centre as `PlatformCentresService.create` writes one (the `CentreFactory` invariants), and its owner as admin. */
async function newTrialCentre(db: ExtendedPrismaClient, slug: string): Promise<Trial> {
  const centre = await db.centre.create({
    data: { slug, name: `Zkušební ${slug}`, currency: Currency.CZK, defaultLanguage: Language.cs, timezone: TIMEZONE },
    select: { id: true },
  })
  const account = await db.userAccount.create({
    data: { keycloakSubject: randomUUID(), email: `${slug}@trial.bookthesport.test` },
    select: { id: true },
  })
  await inCentre(db, centre.id, async (tx) => {
    await tx.customerGroup.create({ data: defaultGroupRow(centre.id, Language.cs) })
    const booking = defaultBookingRows(centre.id)
    await tx.centreSettings.create({ data: booking.settings })
    await tx.cancellationPolicy.create({ data: booking.policy })
    await tx.benefitProvider.create({ data: booking.benefitProvider })
    await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(centre.id, localYearOf(NOW, TIMEZONE)) })
    await tx.staffMember.create({
      data: {
        centreId: centre.id,
        userAccountId: account.id,
        role: StaffRole.centre_admin,
        canRefund: true,
        canExport: true,
        activatedAt: NOW,
      },
    })
  })
  return { centreId: centre.id, ownerAccountId: account.id }
}

/** A centre-local day, as the half-open instant range of its bookings' starts. */
const day = (offset: number) => {
  const date = addDays(TODAY, offset)
  return { gte: instantAt(date, 0, TIMEZONE), lt: instantAt(addDays(date, 1), 0, TIMEZONE) }
}

describe('TrialSampleWriter (self-service trial design §1.2)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let first: Trial
  let second: Trial

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    first = await newTrialCentre(db, 'trial-aaaaaa')
    second = await newTrialCentre(db, 'trial-bbbbbb')
    const writer = app.get(TrialSampleWriter)
    // Two visitors at once: each trial is its own transaction on its own centre.
    await Promise.all([
      writer.write(first.centreId, first.ownerAccountId, NOW),
      writer.write(second.centreId, second.ownerAccountId, NOW),
    ])
  })

  afterAll(async () => {
    await app.close()
  })

  /** Reads as the runtime role with the trial's centre set: what the api sees for that trial. */
  const asTrial = <T>(trial: Trial, fn: Parameters<typeof asApp<T>>[2]) => asApp(db, trial.centreId, fn)

  it('keeps every module of the centre on', async () => {
    const centre = await db.centre.findUniqueOrThrow({
      where: { id: first.centreId },
      select: { status: true, ...Object.fromEntries(Object.keys(MODULES_ON).map((key) => [key, true])) },
    })
    expect(centre).toEqual({ status: CentreStatus.active, ...MODULES_ON })
  })

  it("writes the owner's own customer profile, linked to their account, beside at least twelve desk customers", async () => {
    const profiles = await asTrial(first, (tx) =>
      tx.customerProfile.findMany({
        select: {
          userAccountId: true,
          emailNormalized: true,
          people: { where: { relation: 'self' }, select: { firstName: true, lastName: true } },
        },
      }),
    )
    const own = profiles.filter((profile) => profile.userAccountId === first.ownerAccountId)
    expect(own).toEqual([
      {
        userAccountId: first.ownerAccountId,
        emailNormalized: 'trial-aaaaaa@trial.bookthesport.test',
        people: [{ firstName: 'Správce', lastName: 'centra' }],
      },
    ])
    expect(profiles.filter((profile) => profile.userAccountId === null).length).toBeGreaterThanOrEqual(DESK_CUSTOMERS)
  })

  it('books yesterday as played and paid, today around now, and tomorrow ahead', async () => {
    const statusesOn = (offset: number) =>
      asTrial(first, (tx) =>
        tx.booking.findMany({
          where: { startsAt: day(offset) },
          select: { status: true, startsAt: true, endsAt: true },
        }),
      )
    const yesterday = await statusesOn(-1)
    const today = await statusesOn(0)
    const tomorrow = await statusesOn(1)
    expect(yesterday.length).toBeGreaterThan(0)
    expect(today.length).toBeGreaterThan(0)
    expect(tomorrow.length).toBeGreaterThan(0)
    expect(new Set(yesterday.map((b) => b.status))).toEqual(new Set([BookingStatus.completed]))
    for (const booking of today) {
      if (booking.endsAt <= NOW) expect(booking.status).toBe(BookingStatus.completed)
      else if (booking.startsAt <= NOW) expect(booking.status).toBe(BookingStatus.checked_in)
      else expect(FUTURE).toContain(booking.status)
    }
    expect(today.some((b) => b.status === BookingStatus.checked_in)).toBe(true)
    expect(tomorrow.every((b) => FUTURE.includes(b.status))).toBe(true)
  })

  it('spans three days back to four ahead and books the owner tomorrow evening, paid ahead', async () => {
    const range = await asTrial(first, (tx) =>
      tx.booking.aggregate({ _min: { startsAt: true }, _max: { startsAt: true }, _count: true }),
    )
    expect(range._min.startsAt?.getTime()).toBeGreaterThanOrEqual(day(-3).gte.getTime())
    expect(range._min.startsAt?.getTime()).toBeLessThan(day(-3).lt.getTime())
    expect(range._max.startsAt?.getTime()).toBeGreaterThanOrEqual(day(4).gte.getTime())
    expect(range._max.startsAt?.getTime()).toBeLessThan(day(4).lt.getTime())
    const own = await asTrial(first, (tx) =>
      tx.booking.findMany({
        where: { bookerProfile: { userAccountId: first.ownerAccountId } },
        select: { status: true, startsAt: true, source: true },
      }),
    )
    expect(own).toEqual([
      {
        status: BookingStatus.confirmed_paid,
        startsAt: instantAt(addDays(TODAY, 1), 18 * 60, TIMEZONE),
        source: 'online',
      },
    ])
  })

  it('sells passes, a membership and credit at the desk, with their receipts', async () => {
    const [passes, members, credit, receipts, gateway] = await asTrial(first, (tx) =>
      Promise.all([
        tx.pass.count(),
        tx.customerGroupMembership.count(),
        tx.ledgerTransaction.count({ where: { kind: 'credit_top_up' } }),
        tx.billingDocument.count({ where: { kind: 'receipt' } }),
        tx.paymentGatewayAccount.findMany({ select: { testMode: true, archivedAt: true } }),
      ]),
    )
    expect(passes).toBe(2)
    // The membership's own grant and the student's verified status.
    expect(members).toBe(2)
    expect(credit).toBe(2)
    expect(receipts).toBe(5)
    expect(gateway).toEqual([{ testMode: true, archivedAt: null }])
  })

  it('gives two trials disjoint ids, and each trial sees only its own rows under row level security', async () => {
    const idsOf = (trial: Trial) =>
      asTrial(trial, async (tx) => ({
        bookings: await tx.booking.findMany({ select: { id: true, centreId: true } }),
        profiles: await tx.customerProfile.findMany({ select: { id: true, centreId: true } }),
        resources: await tx.resource.findMany({ select: { id: true, centreId: true } }),
        products: await tx.product.findMany({ select: { id: true, centreId: true } }),
      }))
    const a = await idsOf(first)
    const b = await idsOf(second)
    for (const [mine, theirs, centreId] of [
      [a, b, first.centreId],
      [b, a, second.centreId],
    ] as const) {
      for (const key of ['bookings', 'profiles', 'resources', 'products'] as const) {
        expect(mine[key].length).toBeGreaterThan(0)
        expect(mine[key].every((row) => row.centreId === centreId)).toBe(true)
        const theirIds = new Set(theirs[key].map((row) => row.id))
        expect(mine[key].filter((row) => theirIds.has(row.id))).toEqual([])
      }
    }
    // The same plan on the same clock: both trials book alike, on rows of their own.
    expect(a.bookings.length).toBe(b.bookings.length)
  })
})
