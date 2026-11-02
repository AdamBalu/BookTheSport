import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { AppConfigService } from '../../src/config/app-config.service'
import { COMGATE_NOTIFY_PATH, ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { TestMoneyWalk } from '../../src/payments/gateway-account/test-money-walk.service'
import { CENTRES_PATH, REACTIVATE_PATH, SUSPEND_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS, FakePayment } from '../mocks/fake-comgate/state'
import { tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { neverWentLive } from '../utils/gateway.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, freeTheCourts, JIH, squashAt } from '../utils/my-bookings.utils'

const { sever: SEVER } = CENTRE_IDS
const NOW = '2026-11-10T09:00:00.000Z'
const LATER = '2026-11-10T10:00:00.000Z'
const D = '2026-11-12'
const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
const [FIRST, SECOND] = FAKE_COMGATE_ACCOUNTS
const COMPLETED = { status: 'completed', failureCode: null }

/**
 * ADR-0126 over a restore: going live is one-way, so a console restore of a snapshot older than the switch keeps the
 * centre live on the merchant it stands on now, and takes the snapshot's test money back again. `revert` still refuses
 * (test/import/revert.e2e-spec.ts, GATEWAY_WENT_LIVE).
 */
describe('A restore behind the switch to live', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const post = (path: string, identity: TestUsername) =>
    request(server()).post(centreUrl('jih', path)).set(getAuthHeader(identity))
  const asAdmin = () => getAuthHeader('test-centre-admin')

  const connect = (account: { merchant: string; secret: string }) =>
    request(server()).put(GATEWAY_URL).set(asAdmin()).send({ merchantId: account.merchant, secret: account.secret })
  const switchMode = (testMode: boolean) =>
    request(server()).patch(`${GATEWAY_URL}/mode`).set(asAdmin()).send({ testMode })
  const goLive = async () => {
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
    await switchMode(false).expect(200)
  }

  const exportCentre = async (centreId: string = JIH): Promise<string> => {
    const res = await request(server()).post(`${CENTRES}/${centreId}/snapshots`).set(asPlatform)
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    return res.body.id as string
  }
  const suspend = async (centreId: string = JIH) => {
    await request(server()).post(`${CENTRES}/${centreId}/${SUSPEND_PATH}`).set(asPlatform).expect(200)
  }
  const reactivate = (centreId: string = JIH) =>
    request(server()).post(`${CENTRES}/${centreId}/${REACTIVATE_PATH}`).set(asPlatform)
  const restore = async (snapshotId: string) => {
    const res = await request(server()).post(RESTORES_URL).set(asPlatform).send({ snapshotId })
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    const { status, failureCode } = (
      await request(server())
        .get(`${RESTORES_URL}/${String(res.body.id)}`)
        .set(asPlatform)
    ).body
    return { id: res.body.id as string, result: { status, failureCode } as unknown }
  }
  /** Suspend, restore, resume: what the console does. */
  const restoreAndResume = async (snapshotId: string, centreId: string = JIH) => {
    await suspend(centreId)
    const { id, result } = await restore(snapshotId)
    expect(result).toEqual(COMPLETED)
    await reactivate(centreId).expect(200)
    return id
  }

  const accounts = () =>
    onJih((tx) =>
      tx.paymentGatewayAccount.findMany({
        where: { centreId: JIH },
        select: { merchantId: true, testMode: true, wentLiveAt: true, archivedAt: true },
        orderBy: { id: 'asc' },
      }),
    )
  const active = async () => (await accounts()).filter(({ archivedAt }) => archivedAt === null)
  const entriesOf = (restoreId: string) =>
    onJih((tx) =>
      tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'CentreRestore', entityId: restoreId },
        orderBy: { id: 'asc' },
      }),
    )

  const noteOf = (payment: FakePayment | null) => {
    if (!payment) throw new Error('The fake knows no such payment.')
    return comgateFake.notificationOf(payment)
  }
  const transactionOf = async (paymentId: string) =>
    (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))).providerTransactionId ?? ''
  const push = (note: object) =>
    request(server())
      .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
      .send(note)
  /** Pays on the fake and the notification lands; answers the note, for a repeat. */
  const landed = async (paymentId: string) => {
    const note = noteOf(comgateFake.pay(await transactionOf(paymentId)))
    await push(note).expect(200)
    return note
  }
  const nextTime = () => {
    slot += 1
    return `${String(7 + (slot % 14)).padStart(2, '0')}:00`
  }
  /** A future court paid whole on the gateway. */
  const paidCourt = async () => {
    const held = await post(`/${BOOKINGS_PATH}`, 'test-customer')
      .send(squashAt(1 + (slot % 5), D, nextTime()))
      .expect(201)
    const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string; totalMinor: number } }
    const paid = await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`, 'test-customer')
      .send({ channel: 'all', addOns: [], expectedFingerprint: price.fingerprint, acceptTermsVersion: null })
      .expect(201)
    const paymentId = (paid.body as { paymentId: string }).paymentId
    const note = await landed(paymentId)
    const { id: bookingId } = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))
    return { bookingId, paymentId, priceMinor: price.totalMinor, note }
  }
  const bookingOf = (id: string) => onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id } }))
  const paymentOf = (id: string) => onJih((tx) => tx.payment.findUnique({ where: { id } }))
  const outstandingOf = (bookingId: string) =>
    onJih(async (tx) => (await app.get<Settlement>(SETTLEMENT).outstandingByBooking(tx, [bookingId])).get(bookingId))
  const ledgerSum = async () =>
    Number(
      (await onJih((tx) => tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })))._sum
        .amountMinor ?? 0,
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    await connect(FIRST).expect(200)
    await onJih(freeTheCourts)
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.payment.updateMany({
        where: { testMode: true, testCreditVoidedAt: null },
        data: { testCreditVoidedAt: new Date(NOW) },
      })
      await tx.refund.updateMany({ where: { testCreditVoidedAt: null }, data: { testCreditVoidedAt: new Date(NOW) } })
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      await clearCentreLedger(tx, JIH)
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it('stays live on the same row, the way back still refused, and the next connection is live too', async () => {
    const snapshotId = await exportCentre()
    await goLive()
    const wentLiveAt = new Date(NOW)

    const restoreId = await restoreAndResume(snapshotId)

    expect(await active()).toEqual([expect.objectContaining({ testMode: false, wentLiveAt })])
    const back = await switchMode(true)
    expect({ status: back.status, code: back.body.code }).toEqual({ status: 409, code: 'GATEWAY_WENT_LIVE' })
    await connect(SECOND).expect(200)
    expect(await active()).toEqual([expect.objectContaining({ merchantId: SECOND.merchant, testMode: false })])
    expect(await entriesOf(restoreId)).toEqual([
      expect.objectContaining({
        actorKind: 'system',
        newValues: { carried: { gatewayWentLiveAt: NOW } },
      }),
    ])
  })

  it('keeps a merchant connected after the snapshot, and the older one stays archived for its payments', async () => {
    const snapshotId = await exportCentre()
    await connect(SECOND).expect(200)
    await goLive()
    const before = await accounts()

    await restoreAndResume(snapshotId)

    expect(await accounts()).toEqual(before)
    expect(await active()).toEqual([expect.objectContaining({ merchantId: SECOND.merchant, testMode: false })])
  })

  it('keeps a live account the snapshot does not hold at all', async () => {
    const snapshotId = await exportCentre(SEVER)
    const wentLiveAt = new Date(NOW)
    await inCentre(db, SEVER, (tx) =>
      tx.paymentGatewayAccount.create({
        data: {
          centreId: SEVER,
          provider: 'comgate',
          merchantId: 'sever-merchant',
          secretCiphertext: Buffer.from('sealed'),
          keyRef: 'k',
          testMode: false,
          wentLiveAt,
        },
      }),
    )

    await restoreAndResume(snapshotId, SEVER)

    const after = await inCentre(db, SEVER, (tx) =>
      tx.paymentGatewayAccount.findMany({
        where: { centreId: SEVER },
        select: { merchantId: true, testMode: true, wentLiveAt: true },
      }),
    )
    expect(after).toEqual([{ merchantId: 'sever-merchant', testMode: false, wentLiveAt }])
  })

  it('takes the test money of the snapshot back again: a switch would never run a second time', async () => {
    const { bookingId, paymentId, priceMinor } = await paidCourt()
    const snapshotId = await exportCentre()
    await goLive()
    const afterSwitch = await bookingOf(bookingId)
    expect(await outstandingOf(bookingId)).toBe(priceMinor)

    const restoreId = await restoreAndResume(snapshotId)

    expect((await paymentOf(paymentId))?.testCreditVoidedAt).not.toBeNull()
    expect(await outstandingOf(bookingId)).toBe(priceMinor)
    expect((await bookingOf(bookingId)).status).toBe(afterSwitch.status)
    expect(await ledgerSum()).toBe(0)
    expect(await entriesOf(restoreId)).toEqual([
      expect.objectContaining({ newValues: expect.objectContaining({ carried: expect.anything() }) }),
      expect.objectContaining({
        actorKind: 'system',
        newValues: expect.objectContaining({
          action: 'test_money_voided_again',
          testPaymentsVoidedCount: 1,
          testPaymentsVoidedMinor: priceMinor,
          testFutureBookingCount: 1,
        }),
      }),
    ])
  })

  it('a snapshot taken after the switch needs no second walk: its money is as the switch left it', async () => {
    const { bookingId, paymentId, priceMinor } = await paidCourt()
    await goLive()
    const voidedAt = (await paymentOf(paymentId))?.testCreditVoidedAt
    const snapshotId = await exportCentre()

    const restoreId = await restoreAndResume(snapshotId)

    expect((await paymentOf(paymentId))?.testCreditVoidedAt).toEqual(voidedAt)
    expect(await outstandingOf(bookingId)).toBe(priceMinor)
    expect(await entriesOf(restoreId)).toEqual([])
  })

  it('real card money since the snapshot: gone from the system as the dialog warns, counted, and its late note ignored', async () => {
    const snapshotId = await exportCentre()
    // PGlite reads the frozen clock too, and the payment must be younger than the snapshot.
    freezeDate(LATER)
    await goLive()
    const { paymentId, priceMinor, note } = await paidCourt()
    expect((await paymentOf(paymentId))?.testMode).toBe(false)

    const restoreId = await restoreAndResume(snapshotId)

    expect(await paymentOf(paymentId)).toBeNull()
    expect(await entriesOf(restoreId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          newValues: expect.objectContaining({
            leftBehind: { livePayments: 1, livePaymentsMinor: priceMinor, liveRefunds: 0 },
          }),
        }),
      ]),
    )
    // The merchant is still known, so the gateway's repeat is answered and recorded rather than refused.
    await push(note).expect(200)
    const events = await onJih((tx) => tx.paymentGatewayEvent.findMany({ where: { outcome: 'ignored_unknown' } }))
    expect(events).toHaveLength(1)
  })

  it('a walk that fails: the job says so and the centre stays closed, until a restore finishes it', async () => {
    const { bookingId, paymentId, priceMinor } = await paidCourt()
    const snapshotId = await exportCentre()
    await goLive()
    await suspend()
    jest.spyOn(app.get(TestMoneyWalk, { strict: false }), 'run').mockRejectedValueOnce(new Error('A deadlock.'))

    expect((await restore(snapshotId)).result).toEqual({ status: 'failed', failureCode: 'TEST_MONEY_VOID_FAILED' })
    const refused = await reactivate()
    expect({ status: refused.status, code: refused.body.code }).toEqual({
      status: 409,
      code: 'ERASURE_REAPPLY_FAILED',
    })
    expect((await paymentOf(paymentId))?.testCreditVoidedAt).toBeNull()

    expect((await restore(snapshotId)).result).toEqual(COMPLETED)
    await reactivate().expect(200)
    expect((await paymentOf(paymentId))?.testCreditVoidedAt).not.toBeNull()
    expect(await outstandingOf(bookingId)).toBe(priceMinor)
    expect(await active()).toEqual([expect.objectContaining({ testMode: false })])
  })

  it('a live merchant disconnected since stays disconnected, and the centre stays live', async () => {
    const snapshotId = await exportCentre()
    await goLive()
    await request(server()).delete(GATEWAY_URL).set(asAdmin()).expect(204)

    await restoreAndResume(snapshotId)

    expect(await active()).toEqual([])
    expect(await accounts()).toEqual(
      expect.arrayContaining([expect.objectContaining({ testMode: false, wentLiveAt: new Date(NOW) })]),
    )
    await connect(FIRST).expect(200)
  })

  it('a centre that never went live: the archive stands, whatever merchant came after', async () => {
    const before = await active()
    const snapshotId = await exportCentre()
    await connect(SECOND).expect(200)

    const restoreId = await restoreAndResume(snapshotId)

    expect(await active()).toEqual(before)
    expect(await entriesOf(restoreId)).toEqual([])
  })
})
