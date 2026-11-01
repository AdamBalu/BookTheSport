import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { AppConfigService } from '../../src/config/app-config.service'
import {
  COMGATE_NOTIFY_PATH,
  GATEWAY_MODE_PREVIEW_PATH,
  ME_PATH,
  MY_PRODUCT_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { NOW } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { neverWentLive } from '../utils/gateway.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'

const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
const ROUNDS = 5

/**
 * The holding's lock at the switch to live, on the real PostgreSQL: PGlite's one connection cannot race. A draw on a pass
 * bought with test money lands before the void, so its use comes back and the court owes, or reads the void and is refused.
 * Never a court left paid by a voided pass. A preview running beside a landing leaves the landing whole.
 */
describe('Holdings bought with test money and the switch on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>

  const server = () => app.getHttpServer()
  const switchMode = (testMode: boolean) =>
    request(server()).patch(`${GATEWAY_URL}/mode`).set(getAuthHeader('test-centre-admin')).send({ testMode })
  const ledgerSum = async () =>
    Number(
      (
        await inCentre(db, JIH, (tx) =>
          tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } }),
        )
      )._sum.amountMinor ?? 0,
    )
  /** Started on the test gateway and paid there, with the notification still to land. */
  const paidAtGateway = async (round: number) => {
    const product = await f.mix8({ name: `Závod ${String(round)} ${randomUUID()}` })
    const started = await request(server())
      .post(centreUrl('jih', `/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })
      .expect(201)
    const { paymentId } = started.body as { paymentId: string }
    const { providerTransactionId } = await inCentre(db, JIH, (tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    )
    const paid = comgateFake.pay(providerTransactionId ?? '')
    if (!paid) throw new Error('The fake knows no such payment.')
    return { product, paymentId, note: comgateFake.notificationOf(paid) }
  }
  const land = (note: object) =>
    request(server())
      .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
      .send(note)

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(GATEWAY_URL)
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
  })

  beforeEach(async () => {
    comgateFake.reset()
    freezeDate(NOW)
    await inCentre(db, JIH, freeTheCourts)
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
    jest.useRealTimers()
  })

  afterAll(async () => {
    jest.restoreAllMocks()
    await app.close()
  })

  it('a draw racing the switch: its use comes back or it is refused, and no court stays paid by a voided pass', async () => {
    const as = f.as('test-customer')
    for (let round = 0; round < ROUNDS; round += 1) {
      await inCentre(db, JIH, freeTheCourts)
      const { product, note } = await paidAtGateway(round)
      await land(note).expect(200)
      const { id: passId } = await inCentre(db, JIH, (tx) =>
        tx.pass.findFirstOrThrow({ where: { productId: product.id } }),
      )
      const priced = (await as.price([{ n: 1 }], { passId }).expect(200)).body as PriceBody
      const held = await as.hold([{ n: 1 }])

      const [patched] = await Promise.all([
        switchMode(false),
        as.confirm(held.orderId, {
          remainder: 'none',
          expectedFingerprint: priced.fingerprint,
          expectedRemainderMinor: 0,
          pass: { passId, expectedUses: 1 },
        }),
      ])

      expect(patched.status).toBe(200)
      const [bookingId] = held.bookingIds
      const state = await inCentre(db, JIH, async (tx) => ({
        voidedAt: (await tx.pass.findUniqueOrThrow({ where: { id: passId } })).voidedAt,
        booking: (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).status,
        uses: (await tx.passUse.aggregate({ where: { bookingId }, _sum: { delta: true } }))._sum.delta ?? 0,
      }))
      expect(state.voidedAt).not.toBeNull()
      expect(state.uses).toBe(0)
      expect(state.booking).not.toBe('confirmed_paid')
      expect(await ledgerSum()).toBe(0)
      await neverWentLive(db, JIH)
    }
  })

  it('a preview beside a landing: the preview changes nothing, and the money lands whole', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { product, paymentId, note } = await paidAtGateway(round + ROUNDS)
      const [said, landed] = await Promise.all([
        request(server())
          .get(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}/${GATEWAY_MODE_PREVIEW_PATH}`))
          .set(getAuthHeader('test-centre-admin')),
        land(note),
      ])
      expect([said.status, landed.status]).toEqual([200, 200])
      const state = await inCentre(db, JIH, async (tx) => ({
        status: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
        voided: await tx.pass.count({ where: { productId: product.id, voidedAt: { not: null } } }),
        passes: await tx.pass.count({ where: { productId: product.id } }),
      }))
      expect(state).toEqual({ status: 'paid', voided: 0, passes: 1 })
      expect(await ledgerSum()).toBe(0)
    }
  })
})
