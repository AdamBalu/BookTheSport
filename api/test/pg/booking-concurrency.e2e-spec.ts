import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import { BOOKINGS_PATH, CONFIRM_PATH, DEFERRED_RELEASE_PATH, HOLD_PATH, ORDERS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { exclusionViolation } from '../../src/common/exceptions/exclusion-violation'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const PROFILES = 10
const DAY = 86_400_000

const SLOT_TAKEN = { statusCode: 409, code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }
/** The test centre's court limit: the column default (design §18.2). */
const COURT_LIMIT = 4
const orderPath = (orderId: string, action: string) => `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${action}`

/**
 * XC-7 on the real PostgreSQL (design §6): the exclusion constraint `booking_no_overlap` is the guarantee, the service's
 * pre-check only a courtesy. Parallel holds by different customers on concurrent connections end with exactly one
 * winner; the losers' 23P01 is mapped to 409 SLOT_TAKEN by the model written. PGlite (one connection) cannot race.
 */
describe('Booking concurrency on real PostgreSQL (XC-7)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  const subjects: string[] = []
  const profileIds: string[] = []
  /** Two days ahead at jih: inside every horizon, after now. */
  const day = addDays(todayIn(PRAGUE), 2)

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    // Ten signed-up customers who may pay later (trusted), each with a self person.
    for (let i = 0; i < PROFILES; i++) {
      const subject = randomUUID()
      const account = await db.userAccount.create({
        data: {
          keycloakSubject: subject,
          email: `racer-${String(i)}@example.com`,
          firstName: 'Racer',
          lastName: String(i),
        },
      })
      const profile = await inCentre(db, JIH, async (tx) => {
        const created = await tx.customerProfile.create({
          data: { centreId: JIH, userAccountId: account.id, language: 'cs', trustedPayLater: true },
        })
        await tx.person.create({
          data: { centreId: JIH, customerProfileId: created.id, firstName: 'Racer', lastName: String(i) },
        })
        return created
      })
      subjects.push(subject)
      profileIds.push(profile.id)
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const holdOn = (i: number, resources: number[], time: string, minutes = 60) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer', { subject: subjects[i] }))
      .send({
        activityId: ACT.squash,
        resourceIds: resources.map(court),
        startsAt: jihAt(day, time).toISOString(),
        minutes,
      })
  const hold = (i: number, resource: number, time: string, minutes = 60) => holdOn(i, [resource], time, minutes)
  /** The one booking of a one-court hold answer. */
  const bookingOf = (res: request.Response): string =>
    (res.body as { bookings: { id: string }[] }).bookings[0]?.id ?? ''

  const confirm = (i: number, orderId: string, fingerprint: string) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', orderPath(orderId, CONFIRM_PATH)))
      .set(getAuthHeader('test-customer', { subject: subjects[i] }))
      // The racers never signed the centre's terms (version 1): they accept them here.
      .send({ remainder: 'pay_later', addOns: [], expectedFingerprint: fingerprint, acceptTermsVersion: 1 })

  /** The booking's status and how many events took it out of `held` (exactly one, whoever won). */
  const stateOf = async (id: string) => {
    const row = await inCentre(db, JIH, (tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: { status: true, events: { where: { fromStatus: 'held' }, select: { id: true } } },
      }),
    )
    return { status: row.status, endings: row.events.length }
  }

  const outcome = (responses: request.Response[]) => ({
    created: responses.filter((res) => res.status === 201).length,
    taken: responses.filter((res) => res.status === 409 && res.body.code === SLOT_TAKEN.code).length,
    other: responses.filter((res) => res.status !== 201 && res.body.code !== SLOT_TAKEN.code).map((res) => res.body),
  })

  it('ten parallel holds of one slot by ten customers: exactly one 201, nine 409 SLOT_TAKEN', async () => {
    const responses = await Promise.all(Array.from({ length: PROFILES }, (_, i) => hold(i, 1, '19:00')))
    expect(outcome(responses)).toEqual({ created: 1, taken: 9, other: [] })
    for (const res of responses.filter((r) => r.status === 409))
      expect(res.body).toEqual({ ...SLOT_TAKEN, details: [court(1)] })
    const active = await inCentre(db, JIH, (tx) =>
      tx.booking.count({ where: { centreId: JIH, resourceId: court(1), status: 'held' } }),
    )
    expect(active).toBe(1)
  })

  it('{Kurt 4, Kurt 5} against {Kurt 5, Kurt 6} in parallel: exactly one order wins, the loser writes nothing', async () => {
    for (const time of ['20:00', '21:00']) {
      const ordersOf = (i: number) =>
        inCentre(db, JIH, (tx) => tx.order.count({ where: { customerProfileId: profileIds[i] ?? '' } }))
      const before = [await ordersOf(6), await ordersOf(7)]
      const responses = await Promise.all([holdOn(6, [4, 5], time), holdOn(7, [5, 6], time)])
      expect(outcome(responses)).toEqual({ created: 1, taken: 1, other: [] })
      const loser = responses.findIndex((res) => res.status === 409)
      expect(responses[loser]?.body).toEqual({ ...SLOT_TAKEN, details: [court(5)] })
      const rows = await inCentre(db, JIH, (tx) =>
        tx.booking.findMany({
          where: { centreId: JIH, startsAt: jihAt(day, time), resourceId: { in: [4, 5, 6].map(court) } },
          select: { resourceId: true, bookerProfileId: true, orderId: true },
          orderBy: { resourceId: 'asc' },
        }),
      )
      const winner = profileIds[loser === 0 ? 7 : 6] ?? ''
      expect(rows.map((row) => row.bookerProfileId)).toEqual([winner, winner])
      expect(new Set(rows.map((row) => row.orderId)).size).toBe(1)
      // The loser's transaction rolled back: no new order for it.
      expect(await ordersOf(loser === 0 ? 6 : 7)).toBe(before[loser])
    }
  })

  it('one customer sends two 3-court holds at once against a limit of 4: exactly one is held', async () => {
    const responses = await Promise.all([holdOn(8, [1, 2, 3], '20:00'), holdOn(8, [1, 2, 3], '21:00')])
    expect(responses.map((res) => res.status).sort()).toEqual([201, 409])
    expect(responses.find((res) => res.status === 409)?.body).toMatchObject({
      code: 'HOLD_LIMIT_REACHED',
      details: [String(COURT_LIMIT)],
    })
    const held = await inCentre(db, JIH, (tx) =>
      tx.booking.count({
        where: {
          centreId: JIH,
          bookerProfileId: profileIds[8] ?? '',
          status: 'held',
          startsAt: { in: [jihAt(day, '20:00'), jihAt(day, '21:00')] },
        },
      }),
    )
    expect(held).toBe(3)
  })

  it('a release racing the sweep on a stale 2-court order: both courts expire and the order is cancelled', async () => {
    const sweep = () =>
      app
        .get(TenantDb)
        .run(JIH, (tx) =>
          app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: PRAGUE }, new Date(Date.now() + DAY), 1),
        )
    for (const time of ['13:00', '13:30', '14:30']) {
      const res = await holdOn(9, [1, 2], time).expect(201)
      const orderId = res.body.orderId as string
      await inCentre(db, JIH, (tx) =>
        tx.booking.updateMany({ where: { orderId }, data: { holdExpiresAt: new Date(Date.now() - 1000) } }),
      )
      const [released] = await Promise.all([
        request(app.getHttpServer())
          .delete(centreUrl('jih', orderPath(orderId, HOLD_PATH)))
          .set(getAuthHeader('test-customer', { subject: subjects[9] })),
        sweep(),
      ])
      expect(released.status).toBe(204)
      const order = await inCentre(db, JIH, (tx) =>
        tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { status: true, bookings: { select: { status: true } } },
        }),
      )
      expect(order).toEqual({ status: 'cancelled', bookings: [{ status: 'expired' }, { status: 'expired' }] })
    }
  })

  it('a page coming back against a competing hold at the end of the delay: one of them has the time, never both', async () => {
    const times = ['15:00', '15:30', '16:00', '16:30', '17:00', '17:30']
    const outcomes: string[] = []
    for (const [i, time] of times.entries()) {
      const res = await holdOn(9, [1, 2], time).expect(201)
      const orderId = res.body.orderId as string
      const auth = getAuthHeader('test-customer', { subject: subjects[9] })
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${orderPath(orderId, HOLD_PATH)}/${DEFERRED_RELEASE_PATH}`))
        .set(auth)
        .expect(204)
      // The delay ends just as the rival asks; the page comes back a little before or after that, each round differently.
      const edge = Date.now() + 100
      await inCentre(db, JIH, (tx) =>
        tx.booking.updateMany({ where: { orderId }, data: { holdExpiresAt: new Date(edge) } }),
      )
      const at = (instant: number) => new Promise((resolve) => setTimeout(resolve, instant - Date.now()))
      const [back, rival] = await Promise.all([
        at(edge - 40 + i * 12).then(() =>
          request(app.getHttpServer())
            .get(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}`))
            .set(auth),
        ),
        at(edge + 1).then(() => holdOn(2, [2], time)),
      ])
      const rows = await inCentre(db, JIH, (tx) =>
        tx.booking.findMany({
          where: { resourceId: court(2), startsAt: jihAt(day, time), status: 'held' },
          select: { orderId: true, holdExpiresAt: true },
        }),
      )
      expect(rows).toHaveLength(1)
      if (back.status === 200) {
        expect(rival.status).toBe(409)
        expect(rows[0]?.orderId).toBe(orderId)
        expect(rows[0]?.holdExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 60_000)
        outcomes.push('returned')
      } else {
        expect(back.status).toBe(409)
        expect(rival.status).toBe(201)
        expect(rows[0]?.orderId).toBe(rival.body.orderId)
        outcomes.push('taken')
      }
      for (const [who, id] of [
        [9, orderId],
        [2, rival.body.orderId as string | undefined],
      ] as const)
        if (id)
          await request(app.getHttpServer())
            .delete(centreUrl('jih', orderPath(id, HOLD_PATH)))
            .set(getAuthHeader('test-customer', { subject: subjects[who] }))
    }
    expect(outcomes).toHaveLength(times.length)
    process.stdout.write(`race outcomes: ${outcomes.join(' ')}\n`)
  })

  it('{K5@18} against {K5@18, K6@19} in parallel: exactly one wins, the loser writes nothing (each court its own time)', async () => {
    const at = (resource: number, time: string) => ({
      resourceId: court(resource),
      startsAt: jihAt(day, time).toISOString(),
      minutes: 60,
    })
    const itemsHold = (i: number, items: object[]) =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer', { subject: subjects[i] }))
        .send({ activityId: ACT.squash, items })
    const ordersOf = (i: number) =>
      inCentre(db, JIH, (tx) => tx.order.count({ where: { customerProfileId: profileIds[i] ?? '' } }))
    const before = [await ordersOf(0), await ordersOf(1)]
    const responses = await Promise.all([
      itemsHold(0, [at(5, '18:00')]),
      itemsHold(1, [at(5, '18:00'), at(6, '19:00')]),
    ])
    expect(outcome(responses)).toEqual({ created: 1, taken: 1, other: [] })
    const loser = responses.findIndex((res) => res.status === 409)
    expect(responses[loser]?.body).toEqual({ ...SLOT_TAKEN, details: [court(5)] })
    expect(await ordersOf(loser)).toBe(before[loser])
    const k2 = await inCentre(db, JIH, (tx) =>
      tx.booking.count({ where: { resourceId: court(6), startsAt: jihAt(day, '19:00'), status: 'held' } }),
    )
    expect(k2).toBe(loser === 1 ? 0 : 1)
  })

  it('two overlapping (not equal) windows in parallel: one 201', async () => {
    const responses = await Promise.all([hold(0, 2, '18:00', 90), hold(1, 2, '19:00', 60)])
    expect(outcome(responses)).toEqual({ created: 1, taken: 1, other: [] })
  })

  it('a stale hold under a new hold: 201, and the stale one is expired in the same transaction', async () => {
    const stale = await inCentre(db, JIH, (tx) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId: profileIds[9] ?? '',
        activityId: ACT.squash,
        resourceId: court(3),
        startsAt: jihAt(day, '19:00'),
        endsAt: jihAt(day, '20:00'),
        status: 'held',
        holdExpiresAt: new Date(Date.now() - 60_000),
      }),
    )
    await hold(2, 3, '19:00').expect(201)
    const row = await inCentre(db, JIH, (tx) =>
      tx.booking.findUniqueOrThrow({ where: { id: stale.bookingId }, select: { status: true } }),
    )
    expect(row).toEqual({ status: 'expired' })
  })

  it('the constraint itself refuses the second of two overlapping inserts in flight: exactly one 23P01', async () => {
    const window = (profileId: string) => ({
      centreId: JIH,
      profileId,
      activityId: ACT.squash,
      resourceId: court(4),
      startsAt: jihAt(day, '19:00'),
      endsAt: jihAt(day, '20:00'),
      status: 'confirmed_unpaid' as const,
    })
    // Two gates stepping the transactions.
    let markInserted!: () => void
    let allowCommit!: () => void
    const inserted = new Promise<void>((done) => (markInserted = done))
    const commit = new Promise<void>((done) => (allowCommit = done))
    // A inserts and waits uncommitted; B's overlapping insert blocks on A's row until A commits, then fails.
    let taken!: { startsAt: Date; endsAt: Date }
    const first = inCentre(db, JIH, async (tx) => {
      const created = await ownerBooking(tx, window(profileIds[0] ?? ''))
      taken = await tx.booking.findUniqueOrThrow({
        where: { id: created.bookingId },
        select: { startsAt: true, endsAt: true },
      })
      markInserted()
      await commit
      return created
    })
    await inserted
    // The overlap is the point: B asks for A's time and must not move off it.
    const second = inCentre(db, JIH, (tx) =>
      ownerBooking(tx, { ...window(profileIds[1] ?? ''), ...taken, exactSlot: true }),
    ).then(
      () => null,
      (err: unknown) => exclusionViolation(err),
    )
    allowCommit()
    await first
    expect(await second).toBe('booking_no_overlap')
  })

  it(`ten parallel holds by one customer on ten windows: exactly ${String(COURT_LIMIT)} held, the rest 409 HOLD_LIMIT_REACHED`, async () => {
    // Holds of one profile run one at a time (its row lock), so the cap is counted race-free.
    const windows = [1, 2, 3, 4, 5].flatMap((resource): [number, string][] => [
      [resource, '10:00'],
      [resource, '12:00'],
    ])
    const responses = await Promise.all(windows.map(([resource, time]) => hold(3, resource, time)))
    expect(responses.filter((res) => res.status === 201)).toHaveLength(COURT_LIMIT)
    const refused = responses.filter((res) => res.status !== 201).map((res) => ({ status: res.status, body: res.body }))
    expect(refused).toEqual(
      Array.from({ length: windows.length - COURT_LIMIT }, () => ({
        status: 409,
        body: {
          statusCode: 409,
          code: 'HOLD_LIMIT_REACHED',
          message: 'You can hold at most 4 courts at once; book or release the others first.',
          details: [String(COURT_LIMIT)],
        },
      })),
    )
    const rows = await inCentre(db, JIH, (tx) =>
      tx.booking.findMany({
        where: { centreId: JIH, bookerProfileId: profileIds[3] ?? '' },
        select: { status: true, events: { select: { kind: true } } },
      }),
    )
    expect(rows.map((row) => row.status)).toEqual(Array.from({ length: COURT_LIMIT }, () => 'held'))
    expect(rows.flatMap((row) => row.events).filter((event) => event.kind === 'hold_released')).toEqual([])
  })

  it('a confirmation racing the sweep: one of them wins, never both, and the loser says why', async () => {
    const sweep = () =>
      app
        .get(TenantDb)
        .run(JIH, (tx) =>
          app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: PRAGUE }, new Date(Date.now() + DAY), 200),
        )
    for (const time of ['14:00', '15:00', '16:00']) {
      const held = await hold(4, 6, time).expect(201)
      const [confirmed] = await Promise.all([
        confirm(4, held.body.orderId as string, held.body.price.fingerprint as string),
        sweep(),
      ])
      const row = await stateOf(bookingOf(held))
      if (confirmed.status === 200) expect(row.status).toBe('confirmed_unpaid')
      else {
        expect({ status: confirmed.status, code: confirmed.body.code }).toEqual({ status: 409, code: 'HOLD_EXPIRED' })
        expect(row.status).toBe('expired')
      }
      expect(row.endings).toBe(1)
    }
  })

  it('a confirmation racing a release: one of them wins, never both', async () => {
    for (const time of ['08:00', '09:00', '11:00']) {
      const held = await hold(5, 6, time).expect(201)
      const orderId = held.body.orderId as string
      const [confirmed, released] = await Promise.all([
        confirm(5, orderId, held.body.price.fingerprint as string),
        request(app.getHttpServer())
          .delete(centreUrl('jih', orderPath(orderId, HOLD_PATH)))
          .set(getAuthHeader('test-customer', { subject: subjects[5] })),
      ])
      const row = await stateOf(bookingOf(held))
      if (confirmed.status === 200) {
        expect({ released: released.status, code: released.body.code, row: row.status }).toEqual({
          released: 409,
          code: 'BOOKING_NOT_HELD',
          row: 'confirmed_unpaid',
        })
      } else {
        expect({
          confirmed: confirmed.status,
          code: confirmed.body.code,
          released: released.status,
          row: row.status,
        }).toEqual({ confirmed: 409, code: 'BOOKING_NOT_HELD', released: 204, row: 'expired' })
      }
      expect(row.endings).toBe(1)
    }
  })
})
