import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const PROFILES = 10
const SLOT_TAKEN = { statusCode: 409, code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }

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

  const hold = (i: number, resource: number, time: string, minutes = 60) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer', { subject: subjects[i] }))
      .send({ activityId: ACT.squash, resourceId: court(resource), startsAt: jihAt(day, time).toISOString(), minutes })

  const outcome = (responses: request.Response[]) => ({
    created: responses.filter((res) => res.status === 201).length,
    taken: responses.filter((res) => res.status === 409 && res.body.code === SLOT_TAKEN.code).length,
    other: responses.filter((res) => res.status !== 201 && res.body.code !== SLOT_TAKEN.code).map((res) => res.body),
  })

  it('ten parallel holds of one slot by ten customers: exactly one 201, nine 409 SLOT_TAKEN', async () => {
    const responses = await Promise.all(Array.from({ length: PROFILES }, (_, i) => hold(i, 1, '19:00')))
    expect(outcome(responses)).toEqual({ created: 1, taken: 9, other: [] })
    for (const res of responses.filter((r) => r.status === 409)) expect(res.body).toEqual(SLOT_TAKEN)
    const active = await inCentre(db, JIH, (tx) =>
      tx.booking.count({ where: { centreId: JIH, resourceId: court(1), status: 'held' } }),
    )
    expect(active).toBe(1)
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
})
