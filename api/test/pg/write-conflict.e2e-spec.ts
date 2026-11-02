import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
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
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const SLOT_TAKEN = { statusCode: 409, code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }
const WRITE_CONFLICT = { statusCode: 409, code: 'CONFLICT', message: 'Another change got there first; try again.' }
const ROLLBACK = 'rollback'
const RECEPTION_BOOKINGS = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`

type Tx = Parameters<Parameters<typeof inCentre>[2]>[0]

/**
 * A planted deadlock on real PostgreSQL: a request's transaction waits on a planted one, which then waits on the request.
 * Whoever started waiting first is the victim (its `deadlock_timeout` fires first and finds the cycle), so the request
 * always is. Ordinary writes report it as Prisma `P2034`, a raw lock as `P2010`; neither may ever be a 500. A write to
 * `booking` means a lost race for the time: 23P01's own answer. PGlite (one connection) cannot deadlock.
 */
describe('Write conflicts on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let profileId: string
  const subject = randomUUID()
  const day = addDays(todayIn(PRAGUE), 2)

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedDefaultNumberSeries(db)
    const account = await db.userAccount.create({
      data: { keycloakSubject: subject, email: 'conflict@example.com', firstName: 'Racer', lastName: 'One' },
    })
    profileId = await inCentre(db, JIH, async (tx) => {
      const company = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({
        where: { centreId: JIH },
        create: { centreId: JIH, ...company },
        update: company,
      })
      const profile = await tx.customerProfile.create({
        data: { centreId: JIH, userAccountId: account.id, language: 'cs', trustedPayLater: true },
      })
      await tx.person.create({
        data: { centreId: JIH, customerProfileId: profile.id, firstName: 'Racer', lastName: 'One' },
      })
      return profile.id
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const customer = () => getAuthHeader('test-customer', { subject })
  const reception = (path: string) =>
    request(app.getHttpServer()).post(centreUrl('jih', path)).set(getAuthHeader('test-reception'))

  const deskSlot = (resourceId: string, time: string) => ({
    activityId: ACT.squash,
    courts: [{ resourceId, addOns: [] }],
    startsAt: jihAt(day, time).toISOString(),
    minutes: 60,
  })
  const deskBody = async (slot: ReturnType<typeof deskSlot>) => {
    const quote = await reception(`/${PRICING_PATH}/${DESK_QUOTES_PATH}`)
      .send({ ...slot, customerProfileId: profileId })
      .expect(200)
    return {
      ...slot,
      customerProfileId: profileId,
      payment: 'at_desk',
      expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
    }
  }
  const deskBooking = async (resourceId: string, time: string): Promise<{ id: string; orderId: string }> => {
    const body = await deskBody(deskSlot(resourceId, time))
    const created = await reception(RECEPTION_BOOKINGS).send(body).expect(201)
    const { id } = created.body as { id: string }
    const { orderId } = await inCentre(db, JIH, (tx) =>
      tx.booking.findUniqueOrThrow({ where: { id }, select: { orderId: true } }),
    )
    return { id, orderId }
  }

  const untilWaiting = async (): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      if ((row?.n ?? 0) >= 1) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('The request never waited for a lock.')
  }

  /**
   * `first` takes what the request will wait for; once it waits, `then` asks for what the request holds. The planted
   * transaction rolls back, and the request's answer is returned.
   */
  const planted = async (
    first: (tx: Tx) => Promise<unknown>,
    send: () => PromiseLike<request.Response>,
    then: (tx: Tx) => Promise<unknown>,
  ): Promise<request.Response> => {
    let answer: Promise<request.Response> | undefined
    await inCentre(db, JIH, async (tx) => {
      await first(tx)
      answer = Promise.resolve(send())
      await untilWaiting()
      await then(tx)
      throw new Error(ROLLBACK)
    }).catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== ROLLBACK) throw err
    })
    if (!answer) throw new Error('The request was never sent.')
    return answer
  }

  /** A court's two neighbouring planted bookings, with the request's window overlapping both: it waits on the first. */
  const plantedAround = (resourceId: string, send: () => PromiseLike<request.Response>) => {
    let owner = ''
    const plant = (tx: Tx, from: string, to: string) =>
      ownerBooking(tx, {
        centreId: JIH,
        profileId: owner,
        activityId: ACT.squash,
        resourceId,
        startsAt: jihAt(day, from),
        endsAt: jihAt(day, to),
        status: 'confirmed_unpaid',
      })
    return planted(
      async (tx) => {
        const { id } = await tx.customerProfile.create({
          data: { centreId: JIH, language: 'cs' },
          select: { id: true },
        })
        owner = id
        await plant(tx, '17:00', '18:00')
      },
      send,
      (tx) => plant(tx, '18:00', '19:00'),
    )
  }
  const answerOf = (res: request.Response) => ({ status: res.status, body: res.body as unknown })

  it('POST /bookings deadlocked on the exclusion constraint: 409 SLOT_TAKEN naming the court, never a 500', async () => {
    const res = await plantedAround(court(1), () =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(customer())
        .send({
          activityId: ACT.squash,
          resourceIds: [court(1)],
          startsAt: jihAt(day, '17:30').toISOString(),
          minutes: 60,
        }),
    )
    expect(answerOf(res)).toEqual({ status: 409, body: { ...SLOT_TAKEN, details: [court(1)] } })
  })

  it('POST /reception/bookings deadlocked on the exclusion constraint: 409 SLOT_TAKEN, never a 500', async () => {
    const body = await deskBody(deskSlot(court(2), '17:30'))
    const res = await plantedAround(court(2), () => reception(RECEPTION_BOOKINGS).send(body))
    expect(answerOf(res)).toEqual({ status: 409, body: { ...SLOT_TAKEN, details: [court(2)] } })
  })

  it('the reception move deadlocked on the exclusion constraint: 409 SLOT_TAKEN, never a 500', async () => {
    const { id } = await deskBooking(court(3), '9:00')
    // Not Kurt 4: the seed closes it next Wednesday, which is this day when the suite runs on a Monday.
    const target = { resourceId: court(6), startsAt: jihAt(day, '17:30').toISOString() }
    const preview = await reception(`${RECEPTION_BOOKINGS}/${id}/${MOVE_PREVIEW_PATH}`).send(target).expect(200)
    const body = {
      ...target,
      expectedFingerprint: (preview.body as { fingerprint: string }).fingerprint,
      expectedVersion: 0,
    }
    const res = await plantedAround(court(6), () => reception(`${RECEPTION_BOOKINGS}/${id}/${MOVE_PATH}`).send(body))
    expect(answerOf(res)).toEqual({ status: 409, body: { ...SLOT_TAKEN, details: [court(6)] } })
  })

  it('any other write deadlocked (P2034, a customer cancelling): 409 CONFLICT, never a 500', async () => {
    const { id, orderId } = await deskBooking(court(5), '9:00')
    const shown = await request(app.getHttpServer())
      .get(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${id}`))
      .set(customer())
      .expect(200)
    const body = { expectedFeeMinor: (shown.body as { cancellation: { feeMinor: number } }).cancellation.feeMinor }
    const res = await planted(
      (tx) => tx.$queryRaw`SELECT id FROM booking WHERE id = ${id}::uuid FOR UPDATE`,
      () =>
        request(app.getHttpServer())
          .post(centreUrl('jih', `/${MY_BOOKINGS_PATH}/${id}/${CANCEL_PATH}`))
          .set(customer())
          .send(body),
      (tx) => tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`,
    )
    expect(answerOf(res)).toEqual({ status: 409, body: WRITE_CONFLICT })
  })

  it('a raw lock deadlocked (P2010, a desk payment of two orders): 409 CONFLICT, never a 500', async () => {
    const [low, high] = [await deskBooking(court(6), '9:00'), await deskBooking(court(6), '10:00')].sort((a, b) =>
      a.orderId < b.orderId ? -1 : 1,
    )
    if (!low || !high) throw new Error('Two orders.')
    const parts = await inCentre(db, JIH, (tx) =>
      tx.orderDuePart.findMany({
        where: { orderId: { in: [low.orderId, high.orderId] } },
        select: { id: true, orderId: true, amountMinor: true },
      }),
    )
    const body = {
      clientRequestId: randomUUID(),
      items: parts.map((part) => ({
        duePartId: part.id,
        bookingId: part.orderId === low.orderId ? low.id : high.id,
        amountMinor: part.amountMinor,
      })),
      tenders: [{ tender: 'card_terminal', amountMinor: parts.reduce((sum, part) => sum + part.amountMinor, 0) }],
    }
    const res = await planted(
      (tx) => tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${high.orderId}::uuid FOR UPDATE`,
      () => reception(`/${RECEPTION_PAYMENTS_PATH}`).send(body),
      (tx) => tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${low.orderId}::uuid FOR UPDATE`,
    )
    expect(answerOf(res)).toEqual({ status: 409, body: WRITE_CONFLICT })
  })
})
