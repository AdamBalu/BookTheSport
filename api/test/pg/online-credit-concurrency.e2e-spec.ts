import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const PROFILE = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
// Not Kurt 4: the seeded closure stands on it every next Wednesday, which D+3 is on a Sunday.
const OPEN_COURTS = [1, 2, 3, 5, 6]

interface Held {
  orderId: string
  price: { fingerprint: string; totalMinor: number }
}

/** Credit design §7 and Review Focus 8, 9 on the real PostgreSQL: PGlite has one connection and swallows a failed COMMIT. */
describe('Online credit concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let hour = 7

  const server = () => app.getHttpServer()
  const balance = () => inCentre(db, JIH, (tx) => creditBalance(tx, PROFILE))
  const setCredit = (amountMinor: number) =>
    inCentre(db, JIH, async (tx) =>
      plantCredit(tx, PROFILE, amountMinor - (await creditBalance(tx, PROFILE)), new Date()),
    )
  const hold = async (): Promise<Held> => {
    hour += 1
    const res = await request(server())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(OPEN_COURTS[hour % OPEN_COURTS.length] ?? 1)],
        startsAt: jihAt(
          // Not before 8, when the weekend opens: the days the suite lands on move with the calendar.
          addDays(todayIn(PRAGUE), 3 + Math.floor(hour / 12)),
          `${String(8 + (hour % 12)).padStart(2, '0')}:00`,
        ).toISOString(),
        minutes: 60,
      })
      .expect(201)
    return res.body as Held
  }
  const orderUrl = (orderId: string, action: string) =>
    centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${action}`)
  const choices = (held: Held, expectedMinor: number) => ({
    addOns: [],
    expectedFingerprint: held.price.fingerprint,
    acceptTermsVersion: null,
    credit: { expectedMinor },
  })
  const confirm = (held: Held, expectedMinor: number, remainder = 'pay_later') =>
    request(server())
      .post(orderUrl(held.orderId, CONFIRM_PATH))
      .set(getAuthHeader('test-customer'))
      .send({ ...choices(held, expectedMinor), remainder })
  const pay = (held: Held, expectedMinor: number) =>
    request(server())
      .post(orderUrl(held.orderId, ORDER_PAY_PATH))
      .set(getAuthHeader('test-customer'))
      .send({ ...choices(held, expectedMinor), channel: 'all' })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, async (tx) => {
      await tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } })
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
    })
    await request(server())
      .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    comgateFake.reset()
  })

  // Nothing a case leaves holds a court or counts against the court limit of the next.
  afterEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.booking.updateMany({
        where: { status: 'held' },
        data: { status: 'expired', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
    })
  })

  it('two parallel checkouts on one balance: one 201, one 409 CREDIT_CHANGED, never a 500', async () => {
    for (let round = 0; round < 4; round += 1) {
      await inCentre(db, JIH, (tx) =>
        tx.booking.updateMany({ where: { status: 'held' }, data: { status: 'expired', holdExpiresAt: null } }),
      )
      await setCredit(5_000)
      const [first, second] = await Promise.all([hold(), hold()])
      const answers = await Promise.all([confirm(first, 5_000), confirm(second, 5_000)])
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
      expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({
        code: 'CREDIT_CHANGED',
        details: ['0'],
      })
      expect(await balance()).toBe(0)
    }
  })

  it('two parallel `/pay` on one balance: one reservation, the other refused, never a 500', async () => {
    await setCredit(5_000)
    const [first, second] = await Promise.all([hold(), hold()])
    const answers = await Promise.all([pay(first, 5_000), pay(second, 5_000)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    const reservations = await inCentre(db, JIH, (tx) =>
      tx.payment.findMany({
        where: { heldOrderId: { in: [first.orderId, second.orderId] } },
        select: { creditReservedMinor: true },
      }),
    )
    expect(reservations).toEqual([{ creditReservedMinor: 5_000 }])
  })

  it('two parallel later payments of one profile: one live payment, the other PAYMENT_IN_PROGRESS, never a 500', async () => {
    await setCredit(0)
    for (let round = 0; round < 4; round += 1) {
      await inCentre(db, JIH, (tx) =>
        tx.booking.updateMany({ where: { status: 'held' }, data: { status: 'expired', holdExpiresAt: null } }),
      )
      const payLater = async () => {
        const held = await hold()
        await request(server())
          .post(orderUrl(held.orderId, CONFIRM_PATH))
          .set(getAuthHeader('test-customer'))
          .send({
            addOns: [],
            expectedFingerprint: held.price.fingerprint,
            acceptTermsVersion: null,
            remainder: 'pay_later',
          })
          .expect(200)
        return held
      }
      const first = await payLater()
      const second = await payLater()
      const later = (held: Held) =>
        request(server())
          .post(centreUrl('jih', `/me/orders/${held.orderId}/payments`))
          .set(getAuthHeader('test-customer'))
          .send({ channel: 'all' })
      const answers = await Promise.all([later(first), later(second)])
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
      expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({ code: 'PAYMENT_IN_PROGRESS' })
      await inCentre(db, JIH, async (tx) => {
        const live = await tx.payment.findMany({
          where: { customerProfileId: PROFILE, status: { in: ['created', 'pending'] } },
          select: { id: true },
        })
        expect(live).toHaveLength(1)
        await tx.payment.updateMany({
          where: { customerProfileId: PROFILE, status: { in: ['created', 'pending'] } },
          data: { status: 'cancelled' },
        })
      })
    }
  })

  it('a checkout and `/pay` in parallel, with the deposit on: exactly one takes what is above it', async () => {
    const DEPOSIT = 100_000
    await inCentre(db, JIH, async (tx) => {
      const { id: policyId } = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
      for (const startHour of [8, 9]) {
        const { id: orderId } = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PROFILE, currency: 'CZK' },
        })
        const start = new Date(Date.UTC(2020, 0, 1, startHour))
        const { id: bookingId } = await tx.booking.create({
          data: {
            centreId: JIH,
            resourceId: court(6),
            activityId: CATALOGUE_IDS.activities.squash,
            orderId,
            bookerProfileId: PROFILE,
            cancellationPolicyId: policyId,
            status: 'cancelled',
            source: 'online',
            startsAt: start,
            endsAt: new Date(start.getTime() + 3_600_000),
            qrToken: `limit-strike-${String(startHour)}`,
          },
        })
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId,
            kind: 'status_changed',
            actorKind: 'customer',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            limitStrike: true,
            createdAt: new Date(),
          },
        })
      }
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: DEPOSIT },
      })
    })
    try {
      await setCredit(DEPOSIT + 5_000)
      const [first, second] = await Promise.all([hold(), hold()])
      const answers = await Promise.all([confirm(first, 5_000), pay(second, 5_000)])
      expect(answers.filter((answer) => answer.status === 409)).toHaveLength(1)
      expect(answers.filter((answer) => answer.status === 200 || answer.status === 201)).toHaveLength(1)
      expect(await balance()).toBeGreaterThanOrEqual(DEPOSIT)
    } finally {
      await inCentre(db, JIH, async (tx) => {
        await tx.centreSettings.update({
          where: { centreId: JIH },
          data: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 },
        })
        await tx.bookingEvent.updateMany({ where: { limitStrike: true }, data: { limitStrike: false } })
        await tx.payment.updateMany({
          where: { status: { in: ['created', 'pending'] } },
          data: { status: 'cancelled' },
        })
      })
    }
  })

  it('a race of `refresh` and a push posts one credit `Payment`, one receipt each', async () => {
    await setCredit(5_000)
    const held = await hold()
    const start = await pay(held, 5_000).expect(201)
    const { paymentId } = start.body as { paymentId: string }
    const payment = await inCentre(db, JIH, (tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    comgateFake.pay(payment.providerTransactionId ?? '')
    const confirmer = app.get(PaymentConfirmer)
    const outcomes = await Promise.all(
      (['notification', 'return', 'reconcile', 'notification', 'return'] as const).map((source) =>
        confirmer.sync(JIH, paymentId, source),
      ),
    )
    expect(outcomes.filter((outcome) => outcome === 'processed')).toHaveLength(1)
    const credit = await inCentre(db, JIH, (tx) =>
      tx.payment.findMany({
        where: { tender: 'credit', parts: { some: { orderId: held.orderId } } },
        include: { documents: true },
      }),
    )
    expect(credit).toHaveLength(1)
    expect(credit[0]?.documents).toHaveLength(1)
    expect(await balance()).toBe(0)
    const sum = await inCentre(db, JIH, (tx) => tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } }))
    expect(Number(sum._sum.amountMinor ?? 0)).toBe(0)
  })
})
