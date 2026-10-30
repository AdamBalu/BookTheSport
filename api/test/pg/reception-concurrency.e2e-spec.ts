import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, RECEPTION_PATH } from '../../src/booking/config'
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

/**
 * XC-7 at the desk on the real PostgreSQL (reception-calendar design §6): a desk create racing online holds of the same
 * slot on concurrent connections ends with exactly one booking; every loser is 409 SLOT_TAKEN (the 23P01 mapped by the
 * model written), and a losing desk create leaves no walk-in profile behind. PGlite (one connection) cannot race.
 */
describe('Reception concurrency on real PostgreSQL (XC-7)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  const subjects: string[] = []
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
      })
      subjects.push(subject)
    }
  })

  afterAll(async () => {
    await app.close()
  })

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
})
