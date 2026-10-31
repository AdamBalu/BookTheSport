import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import {
  COMGATE_NOTIFY_PATH,
  MY_PAYMENTS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const JANA = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const TOP_UPS = centreUrl('jih', `/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`)

/**
 * A top-up on the real PostgreSQL (credit design §7, plan C6): the races PGlite's one connection cannot run. A push and a
 * return-page refresh both pass the status call and one wins. Two starts wait on the profile, and neither deadlocks on the
 * share lock the new order's foreign key takes.
 */
describe('Online top-up concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  const start = () =>
    request(app.getHttpServer())
      .post(TOP_UPS)
      .set(getAuthHeader('test-customer'))
      .send({ amountMinor: 75000, channel: 'all' })
  const creditOf = () => inCentre(db, JIH, (tx) => creditBalance(tx, JANA))
  const cancelLive = () =>
    inCentre(db, JIH, (tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
      await tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [75000] } })
    })
    await request(app.getHttpServer())
      .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  beforeEach(() => {
    comgateFake.reset()
  })

  afterEach(async () => {
    await cancelLive()
  })

  afterAll(async () => {
    await app.close()
  })

  it('a push, a refresh and a sync in parallel: one charge, one payment, one receipt, no refund', async () => {
    const before = await creditOf()
    const { paymentId } = (await start().expect(201)).body as { paymentId: string }
    const { providerTransactionId, parts } = await inCentre(db, JIH, (tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }),
    )
    const fake = comgateFake.pay(providerTransactionId ?? '')
    if (!fake) throw new Error('The fake knows no such payment.')
    // Past the 5 s between two asks of the return page.
    await inCentre(
      db,
      JIH,
      (tx) => tx.$executeRaw`UPDATE payment SET updated_at = now() - interval '1 minute' WHERE id = ${paymentId}::uuid`,
    )

    const answers = await Promise.all([
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
        .send(comgateFake.notificationOf(fake)),
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(getAuthHeader('test-customer')),
      app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile'),
      app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile'),
    ])

    expect([answers[0].status, answers[1].status]).toEqual([200, 200])
    const orderId = parts[0]?.orderId ?? ''
    const money = await inCentre(db, JIH, async (tx) => ({
      charges: await tx.ledgerTransaction.count({
        where: { kind: 'credit_top_up', entries: { some: { account: { kind: 'order', orderId } } } },
      }),
      payments: await tx.ledgerTransaction.count({
        where: { kind: 'payment', entries: { some: { account: { kind: 'order', orderId } } } },
      }),
      documents: await tx.billingDocument.count({ where: { paymentId } }),
      refunds: await tx.refund.count({ where: { paymentId } }),
      status: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
    }))
    expect(money).toEqual({ charges: 1, payments: 1, documents: 1, refunds: 0, status: 'paid' })
    expect(await creditOf()).toBe(before + 75000)
  })

  it('four parallel starts: one 201, the rest a clean 409 PAYMENT_IN_PROGRESS, no deadlock and one order', async () => {
    const orders = () => inCentre(db, JIH, (tx) => tx.order.count({ where: { customerProfileId: JANA } }))
    const before = await orders()

    const answers = await Promise.all([start(), start(), start(), start()])

    const summary = answers.map((res) => `${String(res.status)} ${(res.body as { code?: string }).code ?? ''}`.trim())
    expect(summary.sort()).toEqual([
      '201',
      '409 PAYMENT_IN_PROGRESS',
      '409 PAYMENT_IN_PROGRESS',
      '409 PAYMENT_IN_PROGRESS',
    ])
    expect(await orders()).toBe(before + 1)
  })
})
