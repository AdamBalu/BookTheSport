import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { COMGATE_NOTIFY_PATH, ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`

/** The same push, in parallel, on the real PostgreSQL (§11.1): every one answers OK, the money lands once. */
describe('Notification concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      return tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
    })
    await request(app.getHttpServer())
      .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  afterAll(async () => {
    await app.close()
  })

  it('five parallel pushes: five OK, one transaction, one receipt, one mail, one event with the winning outcome', async () => {
    comgateFake.reset()
    const server = app.getHttpServer()
    const held = await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1)],
        startsAt: jihAt(addDays(todayIn(PRAGUE), 3), '13:00').toISOString(),
        minutes: 60,
      })
      .expect(201)
    const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string } }
    const start = await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ channel: 'all', addOns: [], expectedFingerprint: price.fingerprint, acceptTermsVersion: null })
      .expect(201)
    const { paymentId } = start.body as { paymentId: string }
    const { providerTransactionId } = await inCentre(db, JIH, (tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    )
    const paid = comgateFake.pay(providerTransactionId ?? '')
    if (!paid) throw new Error('The fake knows no such payment.')
    const note = comgateFake.notificationOf(paid)

    const answers = await Promise.all(
      [0, 1, 2, 3, 4].map(() =>
        request(server)
          .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
          .send(note),
      ),
    )
    expect(answers.map(({ status, text }) => ({ status, text }))).toEqual(
      answers.map(() => ({ status: 200, text: 'OK' })),
    )

    await inCentre(db, JIH, async (tx) => {
      expect(await tx.ledgerTransaction.count({ where: { kind: 'payment', payment: { id: paymentId } } })).toBe(1)
      expect(await tx.billingDocument.count({ where: { paymentId } })).toBe(1)
      expect(
        await tx.notificationOutbox.count({ where: { kind: 'booking_confirmed', payload: { equals: { orderId } } } }),
      ).toBe(1)
      expect((await tx.booking.findFirstOrThrow({ where: { orderId } })).status).toBe('confirmed_paid')
      expect(await tx.paymentGatewayEvent.findMany({ select: { paymentId: true, outcome: true } })).toEqual([
        { paymentId, outcome: 'processed' },
      ])
      const sum = await tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } })
      expect(Number(sum._sum.amountMinor)).toBe(0)
    })
  })
})
