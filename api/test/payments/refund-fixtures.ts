import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { PaymentProvider, PaymentStatus, Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { creditBalance } from '../../src/sales/ledger/balances'
import { adjustmentEntries, paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { freeSlot } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'

export const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)

export interface RefundFixture {
  orderId: string
  bookingId: string
  duePartId: string
}

export type RefundFixtures = Awaited<ReturnType<typeof refundFixtures>>

/** The real app with a complete company and the three series, and what the refund suites do with it. */
export async function refundFixtures() {
  const fixtures: OrderFixtures = await orderFixtures()
  const { app, db } = fixtures
  await seedDefaultNumberSeries(db)
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const company = {
    legalName: 'Sportcentrum s.r.o.',
    ico: '87654321',
    addressLines: ['Hlavní 1'],
    country: 'CZ' as const,
    vatPayer: true,
  }
  for (const centreId of [JIH, SEVER])
    await inCentre(db, centreId, (tx) =>
      tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...company }, update: company }),
    )
  let hour = 0

  /** A confirmed booking with its charge posted, of `profileId`, in a free hour of the far-future fixture month. */
  const booking = async (totalMinor = 37000, profileId: string = PEOPLE_IDS.jihCustomer): Promise<RefundFixture> => {
    hour += 1
    const { orderId, bookingId } = await fixtures.confirmedBooking(1 + Math.floor(hour / 12), hour % 12, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    return onJih(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileId } })
      await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profileId } })
      const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } })
      return { orderId, bookingId, duePartId: part.id }
    })
  }

  /** A second booking on the same order, its charge on the same part, in the next free hour of the first's court. */
  const sibling = async (first: RefundFixture, totalMinor: number): Promise<RefundFixture> => {
    hour += 1
    return onJih(async (tx) => {
      const row = await tx.booking.findUniqueOrThrow({ where: { id: first.bookingId } })
      const asked = new Date(row.startsAt.getTime() + 3_600_000 * (1 + hour))
      const { startsAt, endsAt } = await freeSlot(tx, {
        centreId: JIH,
        resourceIds: [row.resourceId],
        startsAt: asked,
        endsAt: new Date(asked.getTime() + 3_600_000),
        status: 'confirmed_unpaid',
      })
      const { id: bookingId } = await tx.booking.create({
        data: {
          centreId: JIH,
          resourceId: row.resourceId,
          activityId: row.activityId,
          orderId: first.orderId,
          bookerProfileId: row.bookerProfileId,
          cancellationPolicyId: row.cancellationPolicyId,
          status: 'confirmed_unpaid',
          source: 'desk',
          startsAt,
          endsAt,
          payLater: true,
          qrToken: randomUUID(),
        },
        select: { id: true },
      })
      await tx.orderLine.create({
        data: { centreId: JIH, orderId: first.orderId, ...lineOf(bookingId, 'court_time', totalMinor) },
      })
      await postLedger(tx, {
        kind: 'order_charge',
        actor: { kind: 'system', staffId: null },
        occurredAt: new Date(),
        entries: adjustmentEntries(first.orderId, { orderDuePartId: first.duePartId, bookingId }, totalMinor),
      })
      return { orderId: first.orderId, bookingId, duePartId: first.duePartId }
    })
  }

  /** Records desk money through the route, the way reception takes it. */
  const pay = async (
    fixture: RefundFixture,
    tender: 'cash' | 'card_terminal' | 'credit',
    amountMinor: number,
    tenderedMinor?: number,
  ): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post(PAYMENTS)
      .set(getAuthHeader('test-reception'))
      .send({
        clientRequestId: randomUUID(),
        items: [{ duePartId: fixture.duePartId, bookingId: fixture.bookingId, amountMinor }],
        tenders: [{ tender, amountMinor, ...(tenderedMinor === undefined ? {} : { tenderedMinor }) }],
      })
      .expect(201)
    return (res.body as { payments: { id: string }[] }).payments[0]?.id ?? ''
  }

  /** Online money, planted as T5a will write it: the gateway's payment, its part and the posting. */
  const payByGateway = (fixture: RefundFixture, amountMinor: number, testMode = true): Promise<string> =>
    onJih(async (tx) => {
      const account =
        (await tx.paymentGatewayAccount.findFirst({ where: { centreId: JIH, archivedAt: null } })) ??
        (await tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: PaymentProvider.comgate,
            merchantId: 'fake-merchant-1',
            secretCiphertext: Buffer.from('x'),
            keyRef: 'test',
            testMode,
          },
        }))
      const { customerProfileId } = await tx.order.findUniqueOrThrow({ where: { id: fixture.orderId } })
      const paidAt = new Date()
      const parts = [
        {
          orderId: fixture.orderId,
          orderDuePartId: fixture.duePartId,
          bookingId: fixture.bookingId,
          amountMinor,
        },
      ]
      const posted = await postLedger(tx, {
        kind: 'payment',
        actor: { kind: 'system', staffId: null },
        occurredAt: paidAt,
        entries: paymentEntries({ tender: Tender.gateway, amountMinor, roundingMinor: 0 }, parts),
      })
      const { id } = await tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId,
          tender: Tender.gateway,
          status: PaymentStatus.paid,
          amountMinor,
          currency: 'CZK',
          provider: PaymentProvider.comgate,
          gatewayAccountId: account.id,
          testMode,
          paidAt,
          ledgerTransactionId: posted?.transactionId ?? '',
        },
        select: { id: true },
      })
      await tx.paymentPart.createMany({ data: parts.map((part) => ({ centreId: JIH, paymentId: id, ...part })) })
      await tx.booking.update({
        where: { id: fixture.bookingId },
        data: { status: 'confirmed_paid', version: { increment: 1 } },
      })
      return id
    })

  const version = (bookingId: string) =>
    onJih(async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).version)

  /** `POST /reception/bookings/:id/<action>` with what the panel holds now. */
  const act = async (
    fixture: RefundFixture,
    action: 'cancel' | 'no-show',
    body: Record<string, unknown>,
    identity: TestUsername = 'test-reception-refund',
  ) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/reception/bookings/${fixture.bookingId}/${action}`))
      .set(getAuthHeader(identity))
      .send({ expectedFeeMinor: 0, expectedVersion: await version(fixture.bookingId), ...body })

  const panel = async (bookingId: string, identity: TestUsername = 'test-reception-refund') =>
    (
      await request(app.getHttpServer())
        .get(centreUrl('jih', `/reception/bookings/${bookingId}`))
        .set(getAuthHeader(identity))
        .expect(200)
    ).body as {
      status: string
      payment: { state: string; settledMinor: number; outstandingMinor: number }
      actions: {
        noShow: Record<string, unknown>
        cancel: Record<string, unknown>
      }
    }

  /** Σ of one account kind, debit positive. */
  const accountSum = (kind: 'cash' | 'card_terminal' | 'cash_rounding' | 'gateway_clearing' | 'revenue') =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const orderBalance = (orderId: string) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const creditOf = (profileId: string) => onJih((tx) => creditBalance(tx as never, profileId))
  const refundsOf = (where: { bookingId?: string; paymentId?: string }) =>
    onJih((tx) => tx.refund.findMany({ where: { centreId: JIH, ...where }, orderBy: { id: 'asc' } }))
  const statusOf = (bookingId: string) =>
    onJih(async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).status)

  return {
    ...fixtures,
    onJih,
    booking,
    sibling,
    pay,
    payByGateway,
    act,
    panel,
    accountSum,
    orderBalance,
    ledgerSum,
    creditOf,
    refundsOf,
    statusOf,
  }
}
