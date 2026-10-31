import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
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

/**
 * §13.14 on the real PostgreSQL: a push and a return-page refresh both pass the status call; one wins the guarded update,
 * the rest answer `duplicate`. PGlite (one connection) cannot race this.
 */
describe('Online payment concurrency on real PostgreSQL', () => {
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

  it('five parallel syncs of a paid payment: one transaction, one receipt, one confirmed booking', async () => {
    comgateFake.reset()
    const server = app.getHttpServer()
    const date = addDays(todayIn(PRAGUE), 3)
    const held = await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1)],
        startsAt: jihAt(date, '12:00').toISOString(),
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
    comgateFake.pay(providerTransactionId ?? '')

    const confirmer = app.get(PaymentConfirmer)
    const outcomes = await Promise.all([0, 1, 2, 3, 4].map(() => confirmer.sync(JIH, paymentId, 'return')))
    expect(outcomes.filter((outcome) => outcome === 'processed')).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome === 'duplicate')).toHaveLength(4)

    await inCentre(db, JIH, async (tx) => {
      expect(await tx.ledgerTransaction.count({ where: { kind: 'payment', payment: { id: paymentId } } })).toBe(1)
      expect(await tx.billingDocument.count({ where: { paymentId } })).toBe(1)
      const [booking] = await tx.booking.findMany({ where: { orderId } })
      expect(booking?.status).toBe('confirmed_paid')
      expect(
        await tx.ledgerTransaction.count({
          where: { kind: 'order_charge', entries: { some: { bookingId: booking?.id } } },
        }),
      ).toBe(1)
      const sum = await tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } })
      expect(Number(sum._sum.amountMinor)).toBe(0)
    })
  })
})
