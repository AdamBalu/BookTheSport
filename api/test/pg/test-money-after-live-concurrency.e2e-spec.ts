import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { AppConfigService } from '../../src/config/app-config.service'
import {
  COMGATE_NOTIFY_PATH,
  ORDER_PAY_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { neverWentLive } from '../utils/gateway.utils'

const JIH = CENTRE_IDS.jih
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
const POLL_MS = 25
const WAITED_MS = 10_000

/**
 * The account's lock on the real PostgreSQL (plan's running notes): PGlite's one connection cannot hold a switch open
 * while a payment lands. Under it, a payment lands before the switch or is refused after it, never on a stale read.
 */
describe('Test money and the switch to live on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0

  const switchMode = (testMode: boolean) =>
    request(app.getHttpServer()).patch(`${GATEWAY_URL}/mode`).set(getAuthHeader('test-centre-admin')).send({ testMode })
  /** A held order with its test payment started, and paid at the gateway. */
  const paidAtGateway = async () => {
    slot += 1
    const server = app.getHttpServer()
    const held = await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1)],
        startsAt: jihAt(addDays(todayIn(PRAGUE), 3 + slot), '13:00').toISOString(),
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
    return { orderId, paymentId, note: comgateFake.notificationOf(paid) }
  }
  const stateOf = (paymentId: string, orderId: string) =>
    inCentre(db, JIH, async (tx) => ({
      payment: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
      booking: (await tx.booking.findFirstOrThrow({ where: { orderId } })).status,
      documents: await tx.billingDocument.count({ where: { paymentId } }),
      transactions: await tx.ledgerTransaction.count({ where: { kind: 'payment', payment: { id: paymentId } } }),
    }))
  const ledgerSum = async () =>
    Number(
      (
        await inCentre(db, JIH, (tx) =>
          tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } }),
        )
      )._sum.amountMinor ?? 0,
    )
  /** Until a session is waiting for a lock on the account: proof the landing is behind the switch, not a timing guess. */
  const untilLandingWaits = async () => {
    const deadline = Date.now() + WAITED_MS
    while (Date.now() < deadline) {
      const waiting = await db.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%payment_gateway_account%'`
      if (Number(waiting[0]?.n ?? 0) > 0) return
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
    throw new Error('Nothing waited for the account: the landing took no lock on it.')
  }
  /** Holds the switch open, uncommitted, while a payment lands; `commit` says how it ends. */
  const duringSwitch = async <T>(work: () => Promise<T>, commit: boolean): Promise<T> => {
    const ROLLED_BACK = new Error('rolled back on purpose')
    const running: Promise<T>[] = []
    const switching = db
      .$transaction(
        async (tx) => {
          await tx.$executeRaw`UPDATE payment_gateway_account SET test_mode = false, went_live_at = now() WHERE centre_id = ${JIH}::uuid AND archived_at IS NULL`
          running.push(work())
          await untilLandingWaits()
          if (!commit) throw ROLLED_BACK
        },
        { timeout: WAITED_MS * 2 },
      )
      .catch((err: unknown) => {
        if (err !== ROLLED_BACK) throw err
      })
    await switching
    const [work0] = running
    if (work0 === undefined) throw new Error('The work never started.')
    return work0
  }
  const landsDuringSwitch = (paymentId: string, commit: boolean) =>
    duringSwitch(() => app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile'), commit)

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
      .put(GATEWAY_URL)
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
  })

  beforeEach(() => {
    comgateFake.reset()
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
  })

  afterAll(async () => {
    jest.restoreAllMocks()
    await app.close()
  })

  it('a switch in progress, then committed: the landing waits for it and is refused', async () => {
    const { orderId, paymentId } = await paidAtGateway()
    expect(await landsDuringSwitch(paymentId, true)).toBe('processed')
    expect(await stateOf(paymentId, orderId)).toEqual({
      payment: 'failed',
      booking: 'expired',
      documents: 0,
      transactions: 0,
    })
    expect(await ledgerSum()).toBe(0)
  })

  it('a switch in progress, then rolled back: the landing waits for it and confirms', async () => {
    const { orderId, paymentId } = await paidAtGateway()
    expect(await landsDuringSwitch(paymentId, false)).toBe('processed')
    expect(await stateOf(paymentId, orderId)).toEqual({
      payment: 'paid',
      booking: 'confirmed_paid',
      documents: 1,
      transactions: 1,
    })
    expect(await ledgerSum()).toBe(0)
  })

  it('a refund of test money during a switch waits for it, and cannot become credit', async () => {
    const { paymentId, note } = await paidAtGateway()
    await request(app.getHttpServer())
      .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
      .send(note)
      .expect(200)
    const { amountMinor, customerProfileId } = await inCentre(db, JIH, (tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    )
    const before = await inCentre(db, JIH, (tx) => creditBalance(tx, customerProfileId))

    const refund = await duringSwitch(
      () =>
        request(app.getHttpServer())
          .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
          .set(getAuthHeader('test-reception-refund'))
          .send({ clientRequestId: randomUUID(), amountMinor, target: 'credit', reason: 'closure' })
          .then((res) => res),
      true,
    )

    expect(refund.status).toBe(201)
    expect(refund.body).toEqual([expect.objectContaining({ target: 'original_method', tender: 'gateway' })])
    expect(await inCentre(db, JIH, (tx) => creditBalance(tx, customerProfileId))).toBe(before)
    expect(await ledgerSum()).toBe(0)
  })

  it('the real switch and a push racing: one of the two whole outcomes, and no half of either', async () => {
    const outcomes = new Set<string>()
    for (let round = 0; round < 6; round += 1) {
      const { orderId, paymentId, note } = await paidAtGateway()
      const [patched, pushed] = await Promise.all([
        switchMode(false),
        request(app.getHttpServer())
          .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
          .send(note),
      ])
      expect([patched.status, pushed.status]).toEqual([200, 200])
      const state = await stateOf(paymentId, orderId)
      expect([
        { payment: 'paid', booking: 'confirmed_paid', documents: 1, transactions: 1 },
        { payment: 'failed', booking: 'expired', documents: 0, transactions: 0 },
      ]).toContainEqual(state)
      outcomes.add(state.payment)
      expect(await ledgerSum()).toBe(0)
      await neverWentLive(db, JIH)
    }
    expect(outcomes.size).toBeGreaterThan(0)
  })
})
