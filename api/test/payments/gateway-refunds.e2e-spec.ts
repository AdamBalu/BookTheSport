import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ComgateGateway } from '../../src/apis/comgate/comgate.gateway'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  ORDER_PAY_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  REFUND_RESOLVE_PATH,
  REFUNDS_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { PaymentsWorkTask } from '../../src/payments/cron/payments-work.task'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { RefundSender } from '../../src/payments/refunds/refund-sender'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditTopUpsService } from '../../src/sales/credit/credit-top-ups.service'
import { creditBalance } from '../../src/sales/ledger/balances'
import { paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { RefundsService } from '../../src/sales/refunds/refunds.service'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { court, seedBookingSpec } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { RefundFixtures, refundFixtures } from './refund-fixtures'

const JIH = CENTRE_IDS.jih
const NOW = '2026-11-10T09:00:00.000Z'
/** When `beforeAll` connects the account. */
const CONNECTED_AT = '2026-11-01T09:00:00.000Z'
const MINUTE = 60_000
const [ACCOUNT, OTHER_ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ORIGINAL = { target: 'original_method', reason: 'customer_request' }
const QUEUE = centreUrl('jih', `/${REFUNDS_PATH}`)
const resolveUrl = (refundId: string, slug: 'jih' | 'sever' = 'jih') =>
  centreUrl(slug, `/${REFUNDS_PATH}/${refundId}/${REFUND_RESOLVE_PATH}`)
const NOT_RESOLVABLE = {
  statusCode: 409,
  code: 'REFUND_NOT_RESOLVABLE',
  message: 'This refund can no longer be settled that way.',
}

/** The refund worker and its routes (payments design §2.7, §5.5, plan T6), on the real gateway path against the fake. */
describe('Gateway refunds', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0
  let day = 11

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const at = (ms: number) => new Date(Date.parse(NOW) + ms)
  const sender = () => app.get(RefundSender, { strict: false })
  const runSender = (ms = MINUTE) => sender().run(JIH, at(ms))
  const refundOf = (id: string) => onJih((tx) => tx.refund.findUniqueOrThrow({ where: { id } }))
  const refundRequests = () => comgateFake.requests.filter((r) => r.path === '/v2.0/refund.json')

  const putAccount = (account: { merchant: string; secret: string }) =>
    request(app.getHttpServer())
      .put(url(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: account.merchant, secret: account.secret })
      .expect(200)

  const setAccountMode = (testMode: boolean) =>
    onJih((tx) => tx.paymentGatewayAccount.updateMany({ where: { archivedAt: null }, data: { testMode } }))

  /** A real start through the api and the fake's money: a confirmed booking, paid online. */
  const paid = async (paysFor: 'hold' | 'late' = 'hold') => {
    slot += 1
    if (slot % 12 === 0) day += 1
    const held = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1)],
        startsAt: jihAt(`2026-11-${String(day)}`, `${String(8 + (slot % 12)).padStart(2, '0')}:00`).toISOString(),
        minutes: 60,
      })
    expect({ status: held.status, body: held.status === 201 ? null : (held.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string } }
    const started = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ channel: 'all', addOns: [], expectedFingerprint: price.fingerprint, acceptTermsVersion: null })
      .expect(201)
    const { paymentId } = started.body as { paymentId: string }
    const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    if (paysFor === 'late')
      await onJih((tx) =>
        tx.booking.updateMany({ where: { orderId }, data: { status: 'expired', holdExpiresAt: null } }),
      )
    const transId = payment.providerTransactionId ?? ''
    comgateFake.pay(transId)
    await app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')
    const booking = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))
    return { paymentId, orderId, bookingId: booking.id, amountMinor: payment.amountMinor, transId }
  }

  const askRefund = (paymentId: string, amountMinor: number, identity: TestUsername = 'test-reception-refund') =>
    request(app.getHttpServer())
      .post(url(`/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
      .set(getAuthHeader(identity))
      .send({ clientRequestId: randomUUID(), amountMinor, ...ORIGINAL })

  const refunded = async (paymentId: string, amountMinor: number): Promise<string> => {
    const res = await askRefund(paymentId, amountMinor)
    expect(res.status).toBe(201)
    return (res.body as { id: string }[])[0]?.id ?? ''
  }

  const resolve = (refundId: string, outcome: string, identity: TestUsername = 'test-reception-refund') =>
    request(app.getHttpServer()).post(resolveUrl(refundId)).set(getAuthHeader(identity)).send({ outcome })

  const creditNotesOf = (refundId: string) =>
    onJih((tx) => tx.billingDocument.findMany({ where: { refundId, kind: 'credit_note' } }))
  const orderBalance = (orderId: string) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const clearing = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'gateway_clearing' } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const bookingStatus = (bookingId: string) =>
    onJih(async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).status)

  const expectReversed = async (refundId: string) => {
    const row = await refundOf(refundId)
    expect(row.status).toBe('failed')
    const reversal = await onJih((tx) =>
      tx.ledgerEntry.findMany({
        where: { transactionId: row.reversalTransactionId ?? '' },
        include: { transaction: { select: { kind: true } }, account: { select: { kind: true } } },
      }),
    )
    const original = await onJih((tx) =>
      tx.ledgerEntry.findMany({
        where: { transactionId: row.ledgerTransactionId },
        include: { account: { select: { kind: true } } },
      }),
    )
    const sides = (entries: typeof original, sign: number) =>
      entries
        .map((entry) => [entry.account.kind, sign * Number(entry.amountMinor), entry.orderDuePartId, entry.bookingId])
        .sort()
    expect(sides(reversal, -1)).toEqual(sides(original, 1))
    expect(new Set(reversal.map((entry) => entry.transaction.kind))).toEqual(new Set(['refund']))
    expect(await ledgerSum()).toBe(0)
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [PaymentsCronModule] })
    db = await seedTestCentres(app)
    await seedBookingSpec(db)
    await seedDefaultNumberSeries(db)
    await onJih((tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      return tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
    })
    comgateFake.reset()
    // Before every frozen moment below: a rotation made under `NOW` must be the merchant's newest row (plan P12).
    freezeDate(CONNECTED_AT)
    try {
      await putAccount(ACCOUNT)
    } finally {
      jest.useRealTimers()
    }
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await db.refund.updateMany({
      where: { status: { in: ['pending', 'sending'] } },
      data: { status: 'needs_check' },
    })
    await db.centre.updateMany({ where: { id: JIH }, data: { status: 'active', suspendedAt: null } })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the worker', () => {
    it('sends once: accepted writes its credit note, and a second run sends nothing', async () => {
      const { paymentId, transId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      expect((await refundOf(refundId)).status).toBe('pending')

      expect(await runSender()).toBe(0)

      expect(await refundOf(refundId)).toMatchObject({
        status: 'accepted',
        acceptedAt: at(MINUTE),
        sendAttempts: 1,
        reversalTransactionId: null,
      })
      expect(comgateFake.payments.get(transId)?.refunds).toEqual([
        { amount: amountMinor, refId: refundId, test: true, answeredUnknown: false },
      ])
      expect(await creditNotesOf(refundId)).toEqual([
        expect.objectContaining({ totalMinor: amountMinor, testMode: true, renderedAt: null }),
      ])
      expect(await ledgerSum()).toBe(0)

      expect(await runSender(2 * MINUTE)).toBe(0)
      expect(refundRequests()).toHaveLength(1)
    })

    it('sends what a cancel with `original_method` left, through the worker, and renders its credit note', async () => {
      const { orderId, bookingId, transId, amountMinor } = await paid()
      const { version } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      const res = await request(app.getHttpServer())
        .post(url(`/reception/bookings/${bookingId}/cancel`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ expectedFeeMinor: 0, expectedVersion: version, refund: ORIGINAL })
      expect({ status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
        status: 200,
        body: null,
      })
      const [refund] = await onJih((tx) => tx.refund.findMany({ where: { bookingId } }))

      await app.get(PaymentsWorkTask, { strict: false }).run(at(MINUTE))

      expect(comgateFake.payments.get(transId)?.refunds.map((r) => r.amount)).toEqual([amountMinor])
      expect((await refundOf(refund?.id ?? '')).status).toBe('accepted')
      expect(await creditNotesOf(refund?.id ?? '')).toEqual([
        expect.objectContaining({ renderedAt: expect.any(Date) as Date }),
      ])
      expect(await orderBalance(orderId)).toBe(0)
    })

    it('a refusal (1402) fails it: reversal, overpaid on the cancelled booking, and the same route re-issues', async () => {
      const { paymentId, orderId, bookingId, amountMinor } = await paid()
      const clearingBefore = await clearing()
      const { version } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      await request(app.getHttpServer())
        .post(url(`/reception/bookings/${bookingId}/cancel`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ expectedFeeMinor: 0, expectedVersion: version, refund: ORIGINAL })
        .expect(200)
      const [refund] = await onJih((tx) => tx.refund.findMany({ where: { bookingId } }))
      const refundId = refund?.id ?? ''
      expect(await orderBalance(orderId)).toBe(0)
      comgateFake.answerNextRefund('1402')

      await runSender()

      await expectReversed(refundId)
      expect(await creditNotesOf(refundId)).toEqual([])
      expect(await orderBalance(orderId)).toBe(0 - amountMinor)
      expect(await clearing()).toBe(clearingBefore)
      expect(await bookingStatus(bookingId)).toBe('cancelled')

      const again = await refunded(paymentId, amountMinor)
      await runSender(2 * MINUTE)

      expect((await refundOf(again)).status).toBe('accepted')
      expect(await orderBalance(orderId)).toBe(0)
      expect(await clearing()).toBe(clearingBefore - amountMinor)
      expect(await ledgerSum()).toBe(0)
    })

    it('a failure on an active booking gives the money back to it: paid again', async () => {
      const { paymentId, orderId, bookingId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      expect(await bookingStatus(bookingId)).toBe('confirmed_unpaid')
      expect(await orderBalance(orderId)).toBe(amountMinor)
      comgateFake.answerNextRefund('1402')

      await runSender()

      await expectReversed(refundId)
      expect(await bookingStatus(bookingId)).toBe('confirmed_paid')
      expect(await orderBalance(orderId)).toBe(0)
    })

    it('an unknown answer is `needs_check`, is never sent again, and still counts against the limit', async () => {
      const { paymentId, transId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      comgateFake.answerNextRefund('unknown')

      expect(await runSender()).toBe(0)

      expect((await refundOf(refundId)).status).toBe('needs_check')
      expect(comgateFake.payments.get(transId)?.refunds).toEqual([
        expect.objectContaining({ amount: amountMinor, answeredUnknown: true }),
      ])
      expect(await creditNotesOf(refundId)).toEqual([])

      await runSender(2 * MINUTE)
      await runSender(30 * MINUTE)
      expect(refundRequests()).toHaveLength(1)
      expect((await askRefund(paymentId, 1)).body).toEqual(expect.objectContaining({ code: 'REFUND_TOO_LARGE' }))
    })

    it('a call that rejects is an unknown answer too, since the claim is already committed', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      jest.spyOn(ComgateGateway.prototype, 'refund').mockRejectedValue(new Error('boom'))

      expect(await runSender()).toBe(0)

      expect((await refundOf(refundId)).status).toBe('needs_check')
    })

    it('`not_sent` goes back up to 4 times, a minute apart; the fifth fails it', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      const refund = jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('not_sent')

      for (const attempt of [1, 2, 3, 4]) {
        await runSender(attempt * MINUTE)
        expect(await refundOf(refundId)).toMatchObject({ status: 'pending', sendAttempts: attempt, sendingAt: null })
      }
      await runSender(5 * MINUTE)

      expect(refund).toHaveBeenCalledTimes(5)
      expect((await refundOf(refundId)).sendAttempts).toBe(5)
      await expectReversed(refundId)
      await runSender(6 * MINUTE)
      expect(refund).toHaveBeenCalledTimes(5)
    })

    describe('a gateway that turns us away', () => {
      const DAY = 24 * 60 * MINUTE

      it('a rotated secret: goes back every run with no attempt burnt, at error level, and sends once it is fixed', async () => {
        const logged = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
        const { paymentId, amountMinor } = await paid()
        const refundId = await refunded(paymentId, amountMinor)
        comgateFake.setAccount(ACCOUNT.merchant, 'rotated-at-the-gateway')

        // More runs than `not_sent` may have: a minute apart, an egress change must not fail every refund in five.
        for (const attempt of [1, 2, 3, 4, 5, 6, 7]) {
          await runSender(attempt * MINUTE)
          expect(await refundOf(refundId)).toMatchObject({ status: 'pending', sendAttempts: 0, sendingAt: null })
        }
        expect(logged).toHaveBeenCalledWith(expect.objectContaining({ code: 'REFUND_TURNED_AWAY', refundId }))
        expect(await onJih((tx) => tx.billingDocument.count({ where: { refundId } }))).toBe(0)

        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        await runSender(8 * MINUTE)
        expect(await refundOf(refundId)).toMatchObject({ status: 'accepted', sendAttempts: 1 })
      })

      it('still turned away after 3 days: it fails like any other, so a person sees it', async () => {
        jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
        const { paymentId, amountMinor } = await paid()
        const refundId = await refunded(paymentId, amountMinor)
        const refund = jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('turned_away')

        await runSender(3 * DAY - MINUTE)
        expect((await refundOf(refundId)).status).toBe('pending')
        await runSender(3 * DAY)

        expect(refund).toHaveBeenCalledTimes(2)
        await expectReversed(refundId)
      })
    })

    describe('a slow batch', () => {
      it('each claim reads the clock, so an overlapping run does not take a row claimed just now for a stale one', async () => {
        const first = await paid()
        const second = await paid()
        const ids = [
          await refunded(first.paymentId, first.amountMinor),
          await refunded(second.paymentId, second.amountMinor),
        ]
        const claimedAt: (Date | null)[] = []
        jest
          .spyOn(ComgateGateway.prototype, 'refund')
          .mockImplementationOnce(async (_credentials, { reference }) => {
            claimedAt.push((await refundOf(reference)).sendingAt)
            // The first call takes 11 minutes.
            freezeDate(at(11 * MINUTE).toISOString())
            return 'accepted'
          })
          .mockImplementationOnce(async (_credentials, { reference }) => {
            claimedAt.push((await refundOf(reference)).sendingAt)
            // A run that started now, overlapping this one, sweeps at 12 minutes.
            await sender().run(JIH, at(12 * MINUTE))
            expect((await refundOf(reference)).status).toBe('sending')
            return 'accepted'
          })

        await sender().run(JIH, at(0))

        expect(claimedAt).toEqual([at(0), at(11 * MINUTE)])
        for (const id of ids) expect((await refundOf(id)).status).toBe('accepted')
      })

      it('an accepted answer for a row that has moved on is dropped, at error level', async () => {
        const logged = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
        const { paymentId, amountMinor } = await paid()
        const refundId = await refunded(paymentId, amountMinor)
        jest.spyOn(ComgateGateway.prototype, 'refund').mockImplementationOnce(async () => {
          await onJih((tx) => tx.refund.update({ where: { id: refundId }, data: { status: 'needs_check' } }))
          return 'accepted'
        })

        await runSender()

        expect((await refundOf(refundId)).status).toBe('needs_check')
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'REFUND_ANSWER_DROPPED', refundId, answer: 'accepted' }),
        )
      })
    })

    it('a crash in `sending` becomes `needs_check` only after 10 minutes, and is never sent', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await onJih((tx) => tx.refund.update({ where: { id: refundId }, data: { status: 'sending', sendingAt: at(0) } }))

      await runSender(10 * MINUTE - 1)
      expect((await refundOf(refundId)).status).toBe('sending')

      await runSender(10 * MINUTE)
      expect((await refundOf(refundId)).status).toBe('needs_check')
      expect(refundRequests()).toHaveLength(0)
    })

    it('an answer the database will not take leaves `sending` and fails the run: a person finds out', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      jest.spyOn(RefundsService.prototype, 'acceptRefund').mockRejectedValue(new Error('no database'))

      expect(await runSender()).toBe(1)

      expect((await refundOf(refundId)).status).toBe('sending')
      expect(refundRequests()).toHaveLength(1)
    })

    it('sends late money back by itself', async () => {
      const { paymentId, transId, amountMinor } = await paid('late')
      const [refund] = await onJih((tx) => tx.refund.findMany({ where: { paymentId } }))
      expect(refund).toMatchObject({ status: 'pending', reason: 'payment_too_late', tender: 'gateway' })

      await runSender()

      expect((await refundOf(refund?.id ?? '')).status).toBe('accepted')
      expect(comgateFake.payments.get(transId)?.refunds.map((r) => r.amount)).toEqual([amountMinor])
    })

    it('holds a payment to its limit across two refunds, and a failed one frees its share', async () => {
      const { paymentId, transId, amountMinor } = await paid()
      const first = await refunded(paymentId, amountMinor - 100)
      await runSender()
      const second = await refunded(paymentId, 100)
      comgateFake.answerNextRefund('1402')
      await runSender(2 * MINUTE)
      expect((await refundOf(first)).status).toBe('accepted')
      await expectReversed(second)

      const third = await refunded(paymentId, 100)
      expect((await askRefund(paymentId, 1)).status).toBe(409)
      await runSender(3 * MINUTE)

      expect((await refundOf(third)).status).toBe('accepted')
      expect(comgateFake.payments.get(transId)?.refunds.map((r) => r.amount)).toEqual([amountMinor - 100, 100])
    })

    it('waits on a prelive centre too: only an active one moves money (data migration design §8.5)', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await db.centre.updateMany({ where: { id: JIH }, data: { status: 'prelive' } })
      const worker = app.get(PaymentsWorkTask, { strict: false })

      await worker.run(at(MINUTE))
      expect((await refundOf(refundId)).status).toBe('pending')
      expect(refundRequests()).toHaveLength(0)

      await db.centre.updateMany({ where: { id: JIH }, data: { status: 'active' } })
      await worker.run(at(2 * MINUTE))
      expect((await refundOf(refundId)).status).toBe('accepted')
    })

    it('waits on a suspended centre, and sends once it is back', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await db.centre.updateMany({ where: { id: JIH }, data: { status: 'suspended', suspendedAt: at(0) } })
      const worker = app.get(PaymentsWorkTask, { strict: false })

      await worker.run(at(MINUTE))
      expect((await refundOf(refundId)).status).toBe('pending')
      expect(refundRequests()).toHaveLength(0)

      await db.centre.updateMany({ where: { id: JIH }, data: { status: 'active', suspendedAt: null } })
      await worker.run(at(2 * MINUTE))
      expect((await refundOf(refundId)).status).toBe('accepted')
    })
  })

  describe('the mode and the account (plan P12)', () => {
    afterEach(async () => {
      await setAccountMode(true)
    })

    const authOf = (req: { authorization: string | null }) =>
      Buffer.from((req.authorization ?? '').replace('Basic ', ''), 'base64').toString()

    it('a test payment takes a test refund, even after the account went live', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await setAccountMode(false)

      await runSender()

      expect(refundRequests()[0]?.body).toEqual(expect.objectContaining({ test: true, amount: amountMinor }))
      expect((await refundOf(refundId)).status).toBe('accepted')
    })

    it('a live payment takes a live refund, even after the account went back to test', async () => {
      await setAccountMode(false)
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await setAccountMode(true)

      await runSender()

      expect(refundRequests()[0]?.body).toEqual(expect.objectContaining({ test: false, amount: amountMinor }))
      expect((await refundOf(refundId)).status).toBe('accepted')
    })

    it('a rotated secret on the same merchant: the payment made before it refunds with the live secret', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      const rotated = { merchant: ACCOUNT.merchant, secret: 'rotated-secret-not-real' }
      comgateFake.setAccount(rotated.merchant, rotated.secret)
      await putAccount(rotated)

      await runSender()

      expect(authOf(refundRequests()[0] ?? { authorization: null })).toBe(`${rotated.merchant}:${rotated.secret}`)
      expect((await refundOf(refundId)).status).toBe('accepted')
      comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
      await putAccount(ACCOUNT)
    })

    it('another merchant since: the payment refunds on the merchant it was made with', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await putAccount(OTHER_ACCOUNT)

      await runSender()

      expect(authOf(refundRequests()[0] ?? { authorization: null })).toBe(`${ACCOUNT.merchant}:${ACCOUNT.secret}`)
      expect((await refundOf(refundId)).status).toBe('accepted')
      await putAccount(ACCOUNT)
    })
  })

  describe('a top-up (credit design §2.7, Review Focus 3)', () => {
    /** A paid gateway top-up: the charge, the payment and its part, as the confirmer leaves them. */
    const paidTopUp = (profileId: string, amountMinor: number) =>
      onJih(async (tx) => {
        const topUps = app.get(CreditTopUpsService, { strict: false })
        const actor = { kind: 'system' as const, staffId: null }
        const now = new Date()
        const topUp = await topUps.create(tx, { profileId, amountMinor, createdByStaffId: null, updatedBy: null, now })
        await topUps.charge(tx, { ...topUp, profileId, amountMinor }, actor, now)
        const parts = [{ orderId: topUp.orderId, orderDuePartId: topUp.duePartId, bookingId: null, amountMinor }]
        const posted = await postLedger(tx, {
          kind: 'payment',
          actor,
          occurredAt: now,
          entries: paymentEntries({ tender: Tender.gateway, amountMinor, roundingMinor: 0 }, parts),
        })
        const account = await tx.paymentGatewayAccount.findFirstOrThrow({ where: { archivedAt: null } })
        const { id } = await tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: profileId,
            tender: Tender.gateway,
            status: 'paid',
            amountMinor,
            currency: 'CZK',
            provider: 'comgate',
            gatewayAccountId: account.id,
            providerTransactionId: randomUUID(),
            testMode: true,
            paidAt: now,
            ledgerTransactionId: posted?.transactionId ?? '',
          },
          select: { id: true },
        })
        await tx.paymentPart.createMany({ data: parts.map((part) => ({ centreId: JIH, paymentId: id, ...part })) })
        return { paymentId: id, orderId: topUp.orderId }
      })
    const creditOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))

    it('a failed refund reverses both: the customer has the credit again', async () => {
      const profile = PEOPLE_IDS.jihCustomer
      const before = await creditOf(profile)
      const { paymentId, orderId } = await paidTopUp(profile, 20000)
      expect(await creditOf(profile)).toBe(before + 20000)
      const refundId = await refunded(paymentId, 20000)
      expect(await creditOf(profile)).toBe(before)
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('refused')

      await runSender()

      expect((await refundOf(refundId)).status).toBe('failed')
      expect(await creditOf(profile)).toBe(before + 20000)
      expect(await orderBalance(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('`accepted → failed` takes the same way', async () => {
      const profile = PEOPLE_IDS.jihCustomer
      const before = await creditOf(profile)
      const { paymentId } = await paidTopUp(profile, 15000)
      const refundId = await refunded(paymentId, 15000)
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('accepted')
      await runSender()
      expect(await creditOf(profile)).toBe(before)

      await resolve(refundId, 'failed').expect(200)

      expect(await creditOf(profile)).toBe(before + 15000)
    })

    it('a system refund wrote nothing down, so its failure gives no second credit', async () => {
      const profile = PEOPLE_IDS.jihCustomer
      const { paymentId } = await paidTopUp(profile, 5000)
      const afterTopUp = await creditOf(profile)
      await onJih((tx) =>
        app
          .get(RefundsService, { strict: false })
          .requestSystemForPayment(tx, { paymentId, amountMinor: 5000, reason: 'surplus' }, new Date()),
      )
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('refused')

      await runSender()

      expect(await creditOf(profile)).toBe(afterTopUp)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('POST /refunds/:refundId/resolve', () => {
    const needingCheck = async () => {
      const { paymentId, orderId, bookingId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      comgateFake.answerNextRefund('unknown')
      await runSender()
      return { refundId, paymentId, orderId, bookingId, amountMinor }
    }

    /** The route that created the refund wrote its own entry, with no old values. */
    const resolutionOf = async (refundId: string) =>
      (await onJih((tx) => tx.auditLogEntry.findMany({ where: { entityType: 'Refund', entityId: refundId } }))).find(
        (entry) => entry.oldValues !== null,
      )

    it('is staff-only, needs the Refund permission, and sees nothing of another centre', async () => {
      const { refundId } = await needingCheck()
      await expectStaffProtected(app, 'post', resolveUrl(refundId), { minRole: StaffRoleEnum.RECEPTION })
      const reception = await resolve(refundId, 'accepted', 'test-reception')
      expect({ status: reception.status, body: reception.body as unknown }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
      expect((await refundOf(refundId)).status).toBe('needs_check')
      await expectForeignCentre404(app, 'post', resolveUrl(refundId, 'sever'), { outcome: 'accepted' })
      await resolve('00000000-0000-4000-8000-000000000000', 'accepted').expect(404)
    })

    it('whitelists its body', async () => {
      const { refundId } = await needingCheck()
      const wrong = await resolve(refundId, 'perhaps').expect(400)
      expect(wrong.body).toEqual(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
      await request(app.getHttpServer())
        .post(resolveUrl(refundId))
        .set(getAuthHeader('test-reception-refund'))
        .send({ outcome: 'accepted', forged: true })
        .expect(400)
      expect((await refundOf(refundId)).status).toBe('needs_check')
    })

    it('`accepted` from `needs_check` writes the credit note, posts nothing and is audited', async () => {
      const { refundId, amountMinor, orderId } = await needingCheck()
      const balance = await orderBalance(orderId)

      const res = await resolve(refundId, 'accepted').expect(200)

      expect(res.body).toEqual(expect.objectContaining({ id: refundId, status: 'accepted', amountMinor }))
      expect(await creditNotesOf(refundId)).toHaveLength(1)
      expect((await refundOf(refundId)).acceptedAt).toEqual(new Date(NOW))
      expect(await orderBalance(orderId)).toBe(balance)
      const entry = await resolutionOf(refundId)
      expect(entry).toMatchObject({
        actorKind: 'staff',
        oldValues: { status: 'needs_check' },
        newValues: {
          status: 'accepted',
          amountMinor,
          target: 'original_method',
          tender: 'gateway',
          reason: 'customer_request',
          hasNote: false,
        },
      })
      await resolve(refundId, 'accepted').expect(409)
    })

    it('`failed` from `needs_check` reverses, syncs the booking, writes no note and is audited', async () => {
      const { refundId, bookingId } = await needingCheck()

      await resolve(refundId, 'failed').expect(200)

      await expectReversed(refundId)
      expect(await bookingStatus(bookingId)).toBe('confirmed_paid')
      expect(await creditNotesOf(refundId)).toEqual([])
      const entry = await resolutionOf(refundId)
      expect(entry).toMatchObject({ oldValues: { status: 'needs_check' }, newValues: { status: 'failed' } })
      const row = await refundOf(refundId)
      const reversal = await onJih((tx) =>
        tx.ledgerTransaction.findUniqueOrThrow({ where: { id: row.reversalTransactionId ?? '' } }),
      )
      expect(reversal.actorKind).toBe('staff')
    })

    it('`failed` from `accepted`: a later rejection, the credit note stays and the daily summary drops it', async () => {
      const { paymentId, amountMinor } = await paid()
      const refundId = await refunded(paymentId, amountMinor)
      await runSender()

      const res = await resolve(refundId, 'failed').expect(200)

      expect(res.body).toEqual(expect.objectContaining({ status: 'failed' }))
      await expectReversed(refundId)
      expect(await creditNotesOf(refundId)).toHaveLength(1)
      const daily = await request(app.getHttpServer())
        .get(url('/reception/payments/daily?date=2026-11-10'))
        .set(getAuthHeader('test-reception-refund'))
        .expect(200)
      const { rows } = daily.body as { rows: { data: { paymentId: string; amountMinor: number }[] } }
      expect(rows.data.filter((row) => row.paymentId === paymentId).map((row) => row.amountMinor)).toEqual([
        amountMinor,
      ])
    })

    it('is otherwise 409, and a refusal takes its audit row back', async () => {
      const { paymentId, amountMinor } = await paid()
      const pending = await refunded(paymentId, amountMinor)
      const refused = await resolve(pending, 'failed').expect(409)
      expect(refused.body).toEqual(NOT_RESOLVABLE)
      await resolve(pending, 'accepted').expect(409)
      // Only the one the route wrote when it was created.
      const audit = await onJih((tx) => tx.auditLogEntry.count({ where: { entityType: 'Refund', entityId: pending } }))
      expect(audit).toBe(1)
      comgateFake.answerNextRefund('1402')
      await runSender()
      expect((await refundOf(pending)).status).toBe('failed')
      await resolve(pending, 'failed').expect(409)
      await resolve(pending, 'accepted').expect(409)
      await expectReversed(pending)
    })
  })

  describe('GET /refunds', () => {
    describe('section', () => {
      const idsOf = async (section: string) => {
        const res = await request(app.getHttpServer())
          .get(`${QUEUE}?section=${section}&pageSize=1000`)
          .set(getAuthHeader('test-reception-refund'))
          .expect(200)
        return (res.body as { data: { id: string }[] }).data.map(({ id }) => id)
      }
      const failedRefund = async (paymentId: string, amountMinor: number, ms: number) => {
        const refundId = await refunded(paymentId, amountMinor)
        comgateFake.answerNextRefund('1402')
        await runSender(ms)
        expect((await refundOf(refundId)).status).toBe('failed')
        return refundId
      }

      it('a failed refund leaves "check" for "other" once nothing is left, and comes back if the money does', async () => {
        const { paymentId, amountMinor } = await paid()
        const failedId = await failedRefund(paymentId, amountMinor, MINUTE)
        expect(await idsOf('check')).toContain(failedId)
        expect(await idsOf('other')).not.toContain(failedId)

        const again = await refunded(paymentId, amountMinor)
        expect(await idsOf('check')).not.toContain(failedId)
        expect(await idsOf('other')).toEqual(expect.arrayContaining([failedId, again]))

        await runSender(2 * MINUTE)
        expect((await refundOf(again)).status).toBe('accepted')
        expect(await idsOf('check')).not.toContain(failedId)
        expect(await idsOf('other')).toEqual(expect.arrayContaining([failedId, again]))

        expect((await resolve(again, 'failed')).status).toBe(200)
        expect(await idsOf('check')).toEqual(expect.arrayContaining([failedId, again]))
        expect(await idsOf('other')).not.toContain(failedId)
      })

      it('a failed refund stays in "check" while its payment has money left, and needs_check always does', async () => {
        const { paymentId, amountMinor } = await paid()
        const half = Math.floor(amountMinor / 2)
        const failedId = await failedRefund(paymentId, half, MINUTE)
        const secondHalf = await refunded(paymentId, half)
        await runSender(2 * MINUTE)
        expect((await refundOf(secondHalf)).status).toBe('accepted')
        expect(await idsOf('check')).toContain(failedId)

        const whole = await paid()
        const unknownId = await refunded(whole.paymentId, whole.amountMinor)
        comgateFake.answerNextRefund('unknown')
        await runSender(3 * MINUTE)
        expect((await refundOf(unknownId)).status).toBe('needs_check')
        expect(await idsOf('check')).toContain(unknownId)
        expect(await idsOf('other')).not.toContain(unknownId)
      })
    })

    it('is staff-only and needs the Refund permission', async () => {
      await expectStaffProtected(app, 'get', QUEUE, { minRole: StaffRoleEnum.RECEPTION })
      const reception = await request(app.getHttpServer()).get(QUEUE).set(getAuthHeader('test-reception'))
      expect({ status: reception.status, body: reception.body as unknown }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
    })

    it('pages newest first, with the customer, and filters by one status or several', async () => {
      const first = await paid()
      const firstId = await refunded(first.paymentId, first.amountMinor)
      comgateFake.answerNextRefund('unknown')
      await runSender()
      freezeDate(at(MINUTE).toISOString())
      const second = await paid()
      const secondId = await refunded(second.paymentId, second.amountMinor)
      comgateFake.answerNextRefund('1402')
      await runSender(2 * MINUTE)

      const list = (query: string) =>
        request(app.getHttpServer()).get(`${QUEUE}?${query}`).set(getAuthHeader('test-reception-refund')).expect(200)

      const res = await list('status=needs_check&status=failed&pageSize=1')
      expect(res.body).toEqual({
        data: [
          {
            id: secondId,
            paymentId: second.paymentId,
            amountMinor: second.amountMinor,
            target: 'original_method',
            tender: 'gateway',
            status: 'failed',
            reason: 'customer_request',
            hasNote: false,
            at: at(MINUTE).toISOString(),
            staffName: expect.any(String) as string,
            document: null,
            customer: { id: PEOPLE_IDS.jihCustomer, name: expect.any(String) as string, anonymised: false },
          },
        ],
        pageSize: 1,
        pageNumber: 0,
        pageCount: expect.any(Number) as number,
        total: expect.any(Number) as number,
      })
      const onlyCheck = (await list('status=needs_check&pageSize=1000')).body as {
        data: { id: string; status: string }[]
      }
      expect(onlyCheck.data.map((row) => row.id)).toContain(firstId)
      expect(onlyCheck.data.map((row) => row.id)).not.toContain(secondId)
      expect(new Set(onlyCheck.data.map((row) => row.status))).toEqual(new Set(['needs_check']))
      await request(app.getHttpServer())
        .get(`${QUEUE}?status=nonsense`)
        .set(getAuthHeader('test-reception-refund'))
        .expect(400)
    })
  })
})

describe('Resolving what never went to a gateway', () => {
  let f: RefundFixtures

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterAll(async () => {
    await f.app.close()
  })

  it.each(['cash', 'card_terminal'] as const)(
    '%s moved when it was written: 409, whichever the outcome',
    async (tender) => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, tender, 10000)
      const res = await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader('test-reception-refund'))
        .send({
          clientRequestId: randomUUID(),
          amountMinor: 10000,
          target: 'original_method',
          reason: 'recording_error',
        })
        .expect(201)
      const refundId = (res.body as { id: string; status: string }[])[0]?.id ?? ''
      for (const outcome of ['accepted', 'failed']) {
        const refused = await request(f.app.getHttpServer())
          .post(resolveUrl(refundId))
          .set(getAuthHeader('test-reception-refund'))
          .send({ outcome })
        expect({ status: refused.status, body: refused.body as unknown }).toEqual({ status: 409, body: NOT_RESOLVABLE })
      }
    },
  )
})
