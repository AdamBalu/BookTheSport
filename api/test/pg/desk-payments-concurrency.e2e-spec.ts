import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { readPgSmokeRun } from '../pg-db'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)
const PARALLEL = 6

/**
 * Payments design §6, ERD Choice 89, on real PostgreSQL: system accounts are never versioned, so parallel desk payments
 * at one centre never conflict, and the number series hands out distinct numbers. PGlite (one connection) cannot race.
 */
describe('Desk payments concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let fixtures: OrderFixtures
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    fixtures = await orderFixtures()
    ;({ app, db } = fixtures)
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const bookingOf = async (index: number) => {
    const { orderId, bookingId } = await fixtures.confirmedBooking(10, index, (id) => [lineOf(id, 'court_time', 20000)])
    const part = await inCentre(db, JIH, (tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
    return { bookingId, duePartId: part.id }
  }
  const pay = (body: object) =>
    request(app.getHttpServer()).post(PAYMENTS).set(getAuthHeader('test-reception')).send(body)

  it('parallel payments of different orders all pass, with distinct numbers and a zero sum at commit', async () => {
    const bookings = await Promise.all(Array.from({ length: PARALLEL }, (_, index) => bookingOf(index)))
    const answers = await Promise.all(
      bookings.map((booking) =>
        pay({
          clientRequestId: randomUUID(),
          items: [{ ...booking, amountMinor: 20000 }],
          tenders: [{ tender: 'cash', amountMinor: 20000 }],
        }),
      ),
    )
    expect(answers.map((answer) => answer.status)).toEqual(Array.from({ length: PARALLEL }, () => 201))
    const numbers = answers.map((answer) => answer.body.payments[0].receipt.number as string)
    expect(new Set(numbers).size).toBe(PARALLEL)
    const { _sum } = await db.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
    expect(_sum.amountMinor ?? 0n).toBe(0n)
  })

  it('a double tap in parallel records one payment and answers both alike', async () => {
    const booking = await bookingOf(20)
    const body = {
      clientRequestId: randomUUID(),
      items: [{ ...booking, amountMinor: 20000 }],
      tenders: [{ tender: 'card_terminal', amountMinor: 20000 }],
    }
    const [first, second] = await Promise.all([pay(body), pay(body)])
    expect([first.status, second.status]).toEqual([201, 201])
    expect(first.body).toEqual(second.body)
    const rows = await inCentre(db, JIH, (tx) =>
      tx.payment.count({ where: { centreId: JIH, clientRequestId: body.clientRequestId } }),
    )
    expect(rows).toBe(1)
  })
})
