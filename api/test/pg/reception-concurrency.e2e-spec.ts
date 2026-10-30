import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import {
  BOOKINGS_PATH,
  CANCEL_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  MY_BOOKINGS_PATH,
  RECEPTION_PATH,
} from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const RACERS = 5
const SLOT_TAKEN = { statusCode: 409, code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }
const RECEPTION_BOOKINGS = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`

/**
 * XC-7 at the desk on the real PostgreSQL (reception-calendar design §6): a desk create racing online holds of the same
 * slot on concurrent connections ends with exactly one booking; every loser is 409 SLOT_TAKEN (the 23P01 mapped by the
 * model written), and a losing desk create leaves no walk-in profile behind. Moves race the same way (design §6): two
 * moves into one slot, and a move against the customer's own cancellation. PGlite (one connection) cannot race.
 */
describe('Reception concurrency on real PostgreSQL (XC-7)', () => {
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
    // Five signed-up customers who may pay later (trusted), each with a self person (the hold needs both).
    for (let i = 0; i < RACERS; i++) {
      const subject = randomUUID()
      const account = await db.userAccount.create({
        data: {
          keycloakSubject: subject,
          email: `desk-racer-${String(i)}@example.com`,
          firstName: 'Racer',
          lastName: String(i),
        },
      })
      await inCentre(db, JIH, async (tx) => {
        const profile = await tx.customerProfile.create({
          data: { centreId: JIH, userAccountId: account.id, language: 'cs', trustedPayLater: true },
        })
        await tx.person.create({
          data: { centreId: JIH, customerProfileId: profile.id, firstName: 'Racer', lastName: String(i) },
        })
        profileIds.push(profile.id)
      })
      subjects.push(subject)
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const racer = (i: number): { profileId: string; subject: string } => {
    const [profileId, subject] = [profileIds[i], subjects[i]]
    if (profileId === undefined || subject === undefined) throw new Error(`Racer ${String(i)} was not seeded.`)
    return { profileId, subject }
  }
  const reception = (method: 'get' | 'post', path: string) =>
    request(app.getHttpServer())[method](centreUrl('jih', path)).set(getAuthHeader('test-reception'))

  /** A desk booking of an hour for `profileId` at `time` on `resourceId`, priced through the desk quote. */
  const deskBooking = async (profileId: string, resourceId: string, time: string): Promise<string> => {
    const slot = {
      activityId: ACT.squash,
      resourceId,
      startsAt: jihAt(day, time).toISOString(),
      minutes: 60,
      addOns: [],
    }
    const quote = await reception('post', `/${PRICING_PATH}/${DESK_QUOTES_PATH}`)
      .send({ ...slot, customerProfileId: profileId })
      .expect(200)
    const created = await reception('post', RECEPTION_BOOKINGS)
      .send({
        ...slot,
        customerProfileId: profileId,
        payment: 'at_desk',
        expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
      })
      .expect(201)
    return (created.body as { id: string }).id
  }

  /** The move of `bookingId` to `target` as its preview showed it, not yet sent. */
  const preparedMove = async (bookingId: string, target: { resourceId: string; startsAt: string }) => {
    const preview = await reception('post', `${RECEPTION_BOOKINGS}/${bookingId}/${MOVE_PREVIEW_PATH}`)
      .send(target)
      .expect(200)
    const body = {
      ...target,
      expectedFingerprint: (preview.body as { fingerprint: string }).fingerprint,
      expectedVersion: 0,
    }
    return () => reception('post', `${RECEPTION_BOOKINGS}/${bookingId}/${MOVE_PATH}`).send(body)
  }

  it('a desk create for a walk-in and five online holds of one slot in parallel: exactly one booking', async () => {
    const slot = {
      activityId: ACT.squash,
      resourceId: court(2),
      startsAt: jihAt(day, '19:00').toISOString(),
      minutes: 60,
      addOns: [],
    }
    const quote = await request(app.getHttpServer())
      .post(centreUrl('jih', `/${PRICING_PATH}/${DESK_QUOTES_PATH}`))
      .set(getAuthHeader('test-reception'))
      .send({ ...slot, customerProfileId: null })
      .expect(200)
    const profilesBefore = await inCentre(db, JIH, (tx) => tx.customerProfile.count())

    const desk = request(app.getHttpServer())
      .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-reception'))
      .send({
        ...slot,
        walkIn: { firstName: 'Závodník', lastName: 'Recepce', phone: '+420 608 220 001' },
        payment: 'at_desk',
        expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
      })
    const holds = subjects.map((subject) =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer', { subject }))
        .send({ activityId: ACT.squash, resourceIds: [court(2)], startsAt: slot.startsAt, minutes: 60 }),
    )
    const [deskRes, ...holdRes] = await Promise.all([desk, ...holds])
    const responses = [deskRes, ...holdRes]

    expect({
      created: responses.filter((res) => res.status === 201).length,
      other: responses.filter((res) => res.status !== 201).map((res) => res.body as unknown),
    }).toEqual({
      created: 1,
      other: Array.from({ length: RACERS }, () => ({ ...SLOT_TAKEN, details: [court(2)] })),
    })
    const active = await inCentre(db, JIH, (tx) =>
      tx.booking.count({
        where: { resourceId: court(2), startsAt: jihAt(day, '19:00'), status: { notIn: ['cancelled', 'expired'] } },
      }),
    )
    expect(active).toBe(1)
    // The walk-in profile exists only when the desk create won (one transaction with its booking).
    const profilesAfter = await inCentre(db, JIH, (tx) => tx.customerProfile.count())
    expect(profilesAfter - profilesBefore).toBe(deskRes.status === 201 ? 1 : 0)
  })

  it('a desk create of three courts and an online hold of one of them in parallel: exactly one winner', async () => {
    const startsAt = jihAt(day, '15:00').toISOString()
    const slot = {
      activityId: ACT.squash,
      startsAt,
      minutes: 60,
      courts: [court(1), court(2), court(3)].map((resourceId) => ({ resourceId, addOns: [] })),
    }
    const quote = await reception('post', `/${PRICING_PATH}/${DESK_QUOTES_PATH}`)
      .send({ ...slot, customerProfileId: null })
      .expect(200)
    const profilesBefore = await inCentre(db, JIH, (tx) => tx.customerProfile.count())

    const [desk, hold] = await Promise.all([
      reception('post', RECEPTION_BOOKINGS).send({
        ...slot,
        walkIn: { firstName: 'Závodník', lastName: 'Tříkurtový', phone: '+420 608 220 003' },
        payment: 'at_desk',
        expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
      }),
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer', { subject: racer(3).subject }))
        .send({ activityId: ACT.squash, resourceIds: [court(2)], startsAt, minutes: 60 }),
    ])

    const statuses = [desk.status, hold.status]
    expect(statuses.filter((status) => status === 201).length).toBe(1)
    const loser = desk.status === 201 ? hold : desk
    expect({ status: loser.status, body: loser.body as unknown }).toEqual({
      status: 409,
      body: { ...SLOT_TAKEN, details: [court(2)] },
    })
    const active = await inCentre(db, JIH, (tx) =>
      tx.booking.findMany({
        where: {
          resourceId: { in: [court(1), court(2), court(3)] },
          startsAt: new Date(startsAt),
          status: { notIn: ['cancelled', 'expired'] },
        },
        select: { resourceId: true },
      }),
    )
    // All three courts or only the held one: a losing desk create leaves no court and no walk-in behind.
    expect(active.map((row) => row.resourceId).sort()).toEqual(
      desk.status === 201 ? [court(1), court(2), court(3)] : [court(2)],
    )
    const profilesAfter = await inCentre(db, JIH, (tx) => tx.customerProfile.count())
    expect(profilesAfter - profilesBefore).toBe(desk.status === 201 ? 1 : 0)
  })

  it('two moves of different bookings into one slot in parallel: one 200, one 409 SLOT_TAKEN', async () => {
    const target = { resourceId: court(5), startsAt: jihAt(day, '20:00').toISOString() }
    const moves = [
      await preparedMove(await deskBooking(racer(0).profileId, court(3), '9:00'), target),
      await preparedMove(await deskBooking(racer(1).profileId, court(4), '9:00'), target),
    ]
    const responses = await Promise.all(moves.map((move) => move()))

    expect({
      moved: responses.filter((res) => res.status === 200).length,
      other: responses.filter((res) => res.status !== 200).map((res) => res.body as unknown),
    }).toEqual({ moved: 1, other: [{ ...SLOT_TAKEN, details: [court(5)] }] })
    const there = await inCentre(db, JIH, (tx) =>
      tx.booking.count({
        where: { resourceId: court(5), startsAt: new Date(target.startsAt), status: 'confirmed_unpaid' },
      }),
    )
    expect(there).toBe(1)
  })

  it("a move racing the customer's cancellation of the same booking: never 404 or 500, and what won is stored", async () => {
    const bookingId = await deskBooking(racer(2).profileId, court(6), '10:00')
    const move = await preparedMove(bookingId, { resourceId: court(6), startsAt: jihAt(day, '11:00').toISOString() })
    const customer = getAuthHeader('test-customer', { subject: racer(2).subject })
    const mine = await request(app.getHttpServer())
      .get(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${bookingId}`))
      .set(customer)
      .expect(200)
    const cancel = () =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${bookingId}/${CANCEL_PATH}`))
        .set(customer)
        .send({ expectedFeeMinor: (mine.body as { cancellation: { feeMinor: number } }).cancellation.feeMinor })
    const [moved, cancelled] = await Promise.all([move(), cancel()])

    // The order lock serialises them: a cancellation first makes the move lose with BOOKING_CHANGED; a move first
    // makes the customer's version-guarded update lose with its own code (or leaves a booking they may still cancel).
    expect([moved.status, cancelled.status].every((status) => status === 200 || status === 409)).toBe(true)
    expect(moved.status === 200 || cancelled.status === 200).toBe(true)
    if (moved.status === 409) expect((moved.body as { code: string }).code).toBe('BOOKING_CHANGED')
    if (cancelled.status === 409)
      expect(['CANCELLATION_NOT_ALLOWED', 'FEE_CHANGED']).toContain((cancelled.body as { code: string }).code)
    const row = await inCentre(db, JIH, (tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: { status: true, startsAt: true, events: { where: { kind: 'moved' }, select: { id: true } } },
      }),
    )
    expect({ status: row.status, moved: row.events.length }).toEqual({
      status: cancelled.status === 200 ? 'cancelled' : 'confirmed_unpaid',
      moved: moved.status === 200 ? 1 : 0,
    })
  })
})
