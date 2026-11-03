import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKINGS_PATH, CANCEL_PATH, MY_BOOKINGS_PATH } from '../../src/booking/config'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger, postFixtureLedger } from '../utils/ledger.utils'
import {
  bookingSpecApp,
  bookViaApi,
  court,
  expectNotFound,
  freeTheCourts,
  heldBookingId,
  JIH,
  JIH_TIERS,
  ownerOrder,
  setJihTiers,
  squashAt,
  UNKNOWN_BOOKING,
} from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

/** Tuesday 10 November 2026, 10:00 at jih (CET): every booking is made then. */
const NOW = '2026-11-10T09:00:00.000Z'
/** Thursday: Squash costs 400 an hour from 15:00, Členové 320 (prisma/seed/pricing.seed.ts). */
const D = '2026-11-12'
/** Kurt 1 at 19:00 on D starts at 18:00Z; the fee base is Členové's 320 Kč. */
const STARTS_AT = '2026-11-12T18:00:00.000Z'
const HOUR_MS = 3_600_000
const before = (hours: number, minutes = 0) =>
  new Date(new Date(STARTS_AT).getTime() - hours * HOUR_MS - minutes * 60_000).toISOString()
const cancelOf = (id: string) => `/${MY_BOOKINGS_PATH}/${id}/${CANCEL_PATH}`
const detailOf = (id: string) => `/${MY_BOOKINGS_PATH}/${id}`
/** The preview's tiers of `JIH_TIERS`, largest threshold first, `current` marking the one that applies now. */
const tiers = (current: number | null) =>
  [1440, 720, 360].map((beforeStartMinutes, i) => ({
    beforeStartMinutes,
    feeKind: 'percent',
    feeValue: [2500, 5000, 7500][i],
    current: beforeStartMinutes === current,
  }))
const notAllowed = (reason: string, message: string) => ({
  statusCode: 409,
  code: 'CANCELLATION_NOT_ALLOWED',
  message,
  details: [reason],
})

describe('MyBookingsController — cancellation', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const detail = (identity: TestUsername, id: string) =>
    request(app.getHttpServer())
      .get(url(detailOf(id)))
      .set(getAuthHeader(identity))
  const cancel = (identity: TestUsername, id: string, body: object) =>
    request(app.getHttpServer())
      .post(url(cancelOf(id)))
      .set(getAuthHeader(identity))
      .send(body)
  /** test-customer's confirmed Squash on Kurt 1 at 19:00 on D, booked at NOW. */
  const booked = async (identity: TestUsername = 'test-customer') => {
    freezeDate(NOW)
    return bookViaApi(app, identity, squashAt(1, D, '19:00'))
  }
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          status: true,
          version: true,
          order: {
            select: {
              status: true,
              dueParts: {
                select: { seq: true, purpose: true, amountMinor: true, dueAt: true },
                orderBy: { seq: 'asc' },
              },
            },
          },
          orderLines: {
            select: { kind: true, quantity: true, unitPriceMinor: true, amountMinor: true, vatRateBp: true },
            orderBy: { id: 'asc' },
          },
          events: {
            where: { toStatus: 'cancelled' },
            select: {
              kind: true,
              fromStatus: true,
              actorKind: true,
              actorAccountId: true,
              limitStrike: true,
              details: true,
            },
          },
        },
      }),
    )
  const outbox = (kind: 'booking_cancelled' | 'watch_slot_free') =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { centreId: JIH, kind },
        select: { dedupeKey: true, recipientProfileId: true, payload: true },
        orderBy: { dedupeKey: 'asc' },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await onJih((tx) => setJihTiers(tx, JIH_TIERS))
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      // A late cancellation leaves a fee due part (BKG-13): the next test starts without debt.
      await clearCentreLedger(tx, JIH)
      await tx.orderDuePart.deleteMany({ where: { centreId: JIH, purpose: 'fee' } })
      await tx.notificationOutbox.deleteMany({ where: { centreId: JIH } })
      await tx.bookingWatch.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it('401 without a token and with a garbage token', async () => {
    await expectSignedIn(app, 'post', url(cancelOf(UNKNOWN_BOOKING)))
  })

  it.each([
    ['more than 24 h before: free', before(25), 0, null],
    ['exactly 24 h before: still free (a tier applies below its threshold)', before(24), 0, null],
    ['a minute under 24 h: 25 %', before(23, 59), 8000, 1440],
    ['exactly 12 h before: still 25 %', before(12), 8000, 1440],
    ['10 h before: 50 %', before(10), 16000, 720],
    ['exactly 6 h before: still 50 %', before(6), 16000, 720],
    ['a minute under 6 h: 75 %', before(5, 59), 24000, 360],
  ])('previews the fee %s (BKG-6, frozen clock)', async (_case, at, feeMinor, current) => {
    const id = await booked()
    freezeDate(at)
    const res = await detail('test-customer', id).expect(200)
    expect(res.body.cancellation).toEqual({
      allowed: true,
      reason: null,
      tiers: tiers(current),
      noShow: { feeKind: 'percent', feeValue: 10000 },
      feeMinor,
      refundMinor: 0,
      refundSplit: {
        gatewayMinor: 0,
        cashMinor: 0,
        terminalMinor: 0,
        voucherMinor: 0,
        creditMinor: 0,
        importedMinor: 0,
      },
      passUsesReturned: 0,
      passUsesKept: 0,
      refundTarget: 'credit',
      becomesDebt: feeMinor > 0,
      freeUntil: before(24),
    })
  })

  it('cancels for free outside every tier: order cancelled, no strike, e-mail row (200)', async () => {
    const id = await booked()
    freezeDate(before(30))
    const res = await cancel('test-customer', id, { expectedFeeMinor: 0 }).expect(200)
    expect(res.body).toEqual(
      expect.objectContaining({
        id,
        status: 'cancelled',
        totalMinor: 32000,
        // The write-down leaves nothing to pay on a cancelled booking (payments design §2.2).
        payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 0 },
        fee: null,
        qrToken: null,
        cancellation: null,
      }),
    )
    expect(await stored(id)).toEqual({
      status: 'cancelled',
      version: 2,
      order: {
        status: 'cancelled',
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 32000, dueAt: new Date('2026-11-12T19:00:00.000Z') }],
      },
      orderLines: [{ kind: 'court_time', quantity: 60, unitPriceMinor: 32000, amountMinor: 32000, vatRateBp: 2100 }],
      events: [
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_unpaid',
          actorKind: 'customer',
          actorAccountId: await accountIdOf(db, 'test-customer'),
          limitStrike: false,
          details: { feeMinor: 0, refundMinor: 0, tierBeforeStartMinutes: null },
        },
      ],
    })
    expect(await outbox('booking_cancelled')).toEqual([
      {
        dedupeKey: `booking_cancelled:${id}`,
        recipientProfileId: PEOPLE_IDS.jihCustomer,
        payload: { bookingId: id, feeMinor: 0 },
      },
    ])
  })

  it('records a late fee of an unpaid booking as a fee line and a fee due part, a strike, then blocks (BKG-13)', async () => {
    const id = await booked()
    const at = before(10)
    freezeDate(at)
    const res = await cancel('test-customer', id, { expectedFeeMinor: 16000 }).expect(200)
    expect(res.body.fee).toEqual({ amountMinor: 16000, outstandingMinor: 16000, waivedMinor: 0 })
    expect(res.body.lines).toEqual([
      expect.objectContaining({ kind: 'court_time', amountMinor: 32000 }),
      {
        kind: 'cancellation_fee',
        label: null,
        addOnId: null,
        resourceId: null,
        quantity: 1,
        unitPriceMinor: 16000,
        amountMinor: 16000,
        vatRateBp: 2100,
        startsAt: null,
        endsAt: null,
      },
    ])
    const row = await stored(id)
    expect(row.order).toEqual({
      status: 'open',
      dueParts: [
        { seq: 1, purpose: 'charge', amountMinor: 32000, dueAt: new Date('2026-11-12T19:00:00.000Z') },
        { seq: 2, purpose: 'fee', amountMinor: 16000, dueAt: new Date(at) },
      ],
    })
    expect(row.events).toEqual([
      expect.objectContaining({
        limitStrike: true,
        details: { feeMinor: 16000, refundMinor: 0, tierBeforeStartMinutes: 720 },
      }),
    ])
    const next = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send(squashAt(2, D, '20:00'))
      .expect(409)
    expect(next.body).toEqual({
      statusCode: 409,
      code: 'BOOKING_BLOCKED_DEBT',
      message: expect.any(String),
      details: ['16000'],
    })
  })

  it('answers 409 FEE_CHANGED with the current fee when the shown fee moved, and writes nothing', async () => {
    const id = await booked()
    freezeDate(before(10))
    const res = await cancel('test-customer', id, { expectedFeeMinor: 8000 }).expect(409)
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'FEE_CHANGED',
      message: 'The cancellation fee has changed since it was shown.',
      details: ['16000'],
    })
    expect((await stored(id)).status).toBe('confirmed_unpaid')
  })

  it('caps a fixed fee at the base, and charges nothing without tiers (freeUntil null)', async () => {
    try {
      await onJih((tx) =>
        setJihTiers(tx, [
          { beforeStart: 2, beforeStartUnit: 'days', feeKind: 'fixed', feeValue: 50000, noShow: false },
          { beforeStart: null, beforeStartUnit: null, feeKind: 'fixed', feeValue: 10000, noShow: true },
        ]),
      )
      const fixed = await booked()
      freezeDate(before(10))
      expect((await detail('test-customer', fixed).expect(200)).body.cancellation).toEqual(
        expect.objectContaining({
          tiers: [{ beforeStartMinutes: 2880, feeKind: 'fixed', feeValue: 50000, current: true }],
          noShow: { feeKind: 'fixed', feeValue: 10000 },
          feeMinor: 32000,
          freeUntil: before(48),
        }),
      )
      await onJih(freeTheCourts)
      await onJih((tx) =>
        setJihTiers(
          tx,
          JIH_TIERS.filter((tier) => tier.noShow),
        ),
      )
      const free = await booked()
      freezeDate(before(1))
      expect((await detail('test-customer', free).expect(200)).body.cancellation).toEqual(
        expect.objectContaining({ allowed: true, tiers: [], feeMinor: 0, becomesDebt: false, freeUntil: null }),
      )
    } finally {
      await onJih((tx) => setJihTiers(tx, JIH_TIERS))
    }
  })

  it('takes the fee from the booking’s own policy version, not the current one (XC-26)', async () => {
    const id = await booked()
    const versioned = await onJih(async (tx) => {
      const current = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
      await tx.cancellationPolicy.update({ where: { id: current.id }, data: { archivedAt: new Date() } })
      const next = await tx.cancellationPolicy.create({
        data: {
          centreId: JIH,
          supersedesId: current.id,
          tiers: {
            create: [
              { beforeStart: 7, beforeStartUnit: 'days', feeKind: 'percent', feeValue: 10000 },
              { feeKind: 'percent', feeValue: 10000, noShow: true },
            ],
          },
        },
      })
      return { current: current.id, next: next.id }
    })
    try {
      freezeDate(before(30))
      expect((await detail('test-customer', id).expect(200)).body.cancellation.feeMinor).toBe(0)
    } finally {
      await onJih(async (tx) => {
        await tx.cancellationTier.deleteMany({ where: { policyId: versioned.next } })
        await tx.cancellationPolicy.delete({ where: { id: versioned.next } })
        await tx.cancellationPolicy.update({ where: { id: versioned.current }, data: { archivedAt: null } })
      })
    }
  })

  it('refunds a paid booking to credit, and refuses with the centre holding no company to document it (BKG-6)', async () => {
    freezeDate(before(10))
    // The seeded case (design §10): paid 400 Kč, 10 h before → fee 200 Kč (50 %), refund 200 Kč to credit.
    const { bookingId } = await onJih(async (tx) => {
      const paid = await ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: squashAt(1, D, '19:00').activityId,
        resourceId: court(1),
        startsAt: new Date(STARTS_AT),
        endsAt: jihAt(D, '20:00'),
        status: 'confirmed_paid',
      })
      await tx.orderLine.create({
        data: {
          centreId: JIH,
          orderId: paid.orderId,
          bookingId: paid.bookingId,
          kind: 'court_time',
          quantity: 60,
          unitPriceMinor: 40000,
          amountMinor: 40000,
          vatRateBp: 2100,
        },
      })
      await tx.orderDuePart.create({
        data: {
          centreId: JIH,
          orderId: paid.orderId,
          seq: 1,
          purpose: 'charge',
          amountMinor: 40000,
          dueAt: new Date(),
        },
      })
      await postFixtureLedger(tx, [paid.bookingId])
      return paid
    })
    const res = await detail('test-customer', bookingId).expect(200)
    expect(res.body.payment).toEqual({ state: 'paid', payLater: false, settledMinor: 40000, outstandingMinor: 0 })
    expect(res.body.cancellation).toEqual({
      allowed: false,
      reason: 'refund_unavailable',
      tiers: tiers(720),
      noShow: { feeKind: 'percent', feeValue: 10000 },
      feeMinor: 20000,
      refundMinor: 20000,
      refundSplit: {
        gatewayMinor: 0,
        cashMinor: 0,
        terminalMinor: 20000,
        voucherMinor: 0,
        creditMinor: 0,
        importedMinor: 0,
      },
      passUsesReturned: 0,
      passUsesKept: 0,
      refundTarget: 'credit',
      becomesDebt: false,
      freeUntil: before(24),
    })
    const refused = await cancel('test-customer', bookingId, { expectedFeeMinor: 20000 }).expect(409)
    expect(refused.body).toEqual({
      statusCode: 409,
      code: 'REFUND_UNAVAILABLE',
      message: 'This booking was paid, and refunds are not available online yet; cancel it at the reception.',
    })
    expect((await stored(bookingId)).status).toBe('confirmed_paid')

    // The same booking once the company exists: the fee stays, the rest is credit, the order owes nothing.
    await seedDefaultNumberSeries(db)
    const company = {
      legalName: 'Sportcentrum s.r.o.',
      ico: '87654321',
      addressLines: ['Hlavní 1'],
      country: 'CZ' as const,
    }
    await onJih((tx) => tx.centreCompany.create({ data: { centreId: JIH, ...company } }))
    try {
      const open = await detail('test-customer', bookingId).expect(200)
      expect(open.body.cancellation).toEqual(
        expect.objectContaining({ allowed: true, reason: null, refundMinor: 20000 }),
      )
      const before = await onJih((tx) => creditBalance(tx as never, PEOPLE_IDS.jihCustomer))
      await cancel('test-customer', bookingId, { expectedFeeMinor: 20000 }).expect(200)
      expect((await stored(bookingId)).status).toBe('cancelled')
      expect((await onJih((tx) => creditBalance(tx as never, PEOPLE_IDS.jihCustomer))) - before).toBe(20000)
      const after = await detail('test-customer', bookingId).expect(200)
      expect(after.body.payment).toEqual(expect.objectContaining({ settledMinor: 20000, outstandingMinor: 0 }))
    } finally {
      await onJih((tx) => tx.centreCompany.delete({ where: { centreId: JIH } }))
    }
  })

  it('refuses a hold, a started and a cancelled booking (409 CANCELLATION_NOT_ALLOWED)', async () => {
    freezeDate(NOW)
    const held = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send(squashAt(3, D, '19:00'))
      .expect(201)
    expect((await cancel('test-customer', heldBookingId(held), { expectedFeeMinor: 0 }).expect(409)).body).toEqual(
      notAllowed('not_active', 'Only a confirmed booking can be cancelled online.'),
    )
    const id = await booked()
    freezeDate(STARTS_AT)
    expect((await detail('test-customer', id).expect(200)).body.cancellation).toEqual(
      expect.objectContaining({ allowed: false, reason: 'started', feeMinor: 0, refundMinor: 0 }),
    )
    expect((await cancel('test-customer', id, { expectedFeeMinor: 0 }).expect(409)).body).toEqual(
      notAllowed('started', 'A booking that has started cannot be cancelled.'),
    )
    freezeDate(before(30))
    await cancel('test-customer', id, { expectedFeeMinor: 0 }).expect(200)
    expect((await cancel('test-customer', id, { expectedFeeMinor: 0 }).expect(409)).body).toEqual(
      notAllowed('not_active', 'Only a confirmed booking can be cancelled online.'),
    )
  })

  it("answers 404 for another customer's booking, an unknown id and a foreign centre's host (XC-3)", async () => {
    const id = await booked()
    freezeDate(before(30))
    await expectNotFound(
      [
        () => cancel('test-customer-trusted', id, { expectedFeeMinor: 0 }),
        () => cancel('test-customer', UNKNOWN_BOOKING, { expectedFeeMinor: 0 }),
        () =>
          request(app.getHttpServer())
            .post(centreUrl('sever', cancelOf(id)))
            .set(getAuthHeader('test-customer'))
            .send({ expectedFeeMinor: 0 }),
      ],
      'The booking was not found.',
    )
    expect((await stored(id)).status).toBe('confirmed_unpaid')
  })

  it('rejects undeclared fields, a missing and an out-of-range fee (400)', async () => {
    const id = await booked()
    const fields = ['fee', 'status', 'bookerProfileId', 'amountMinor', 'refundMinor']
    const extra = await cancel('test-customer', id, {
      expectedFeeMinor: 0,
      ...Object.fromEntries(fields.map((field) => [field, 1])),
    }).expect(400)
    expect(extra.body).toEqual(invalid(fields.map((field) => `property ${field} should not exist`)))
    expect((await cancel('test-customer', id, {}).expect(400)).body).toEqual(
      invalid([
        'expectedFeeMinor must not be greater than 100000000',
        'expectedFeeMinor must not be less than 0',
        'expectedFeeMinor must be an integer number',
      ]),
    )
    expect((await cancel('test-customer', id, { expectedFeeMinor: -1 }).expect(400)).body).toEqual(
      invalid(['expectedFeeMinor must not be less than 0']),
    )
  })

  it('cancels one court of a two-court order: the order stays open, the sibling keeps its QR (design §18.5)', async () => {
    freezeDate(NOW)
    const { orderId, bookingIds } = await onJih((tx) =>
      ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [1, 2],
        startsAt: new Date(STARTS_AT),
        endsAt: jihAt(D, '20:00'),
        lineMinor: 32000,
      }),
    )
    const [first, second] = bookingIds as [string, string]
    const before2 = await detail('test-customer', first).expect(200)
    expect({ orderId: before2.body.orderId, siblings: before2.body.siblings }).toEqual({
      orderId,
      siblings: [{ id: second, resourceName: 'Kurt 2' }],
    })
    freezeDate(before(30))
    const res = await cancel('test-customer', first, { expectedFeeMinor: 0 }).expect(200)
    expect(res.body).toEqual(
      expect.objectContaining({ status: 'cancelled', orderId, siblings: [{ id: second, resourceName: 'Kurt 2' }] }),
    )
    const orderStatus = () =>
      onJih((tx) => tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } }))
    expect(await orderStatus()).toEqual({ status: 'open' })
    const sibling = await detail('test-customer', second).expect(200)
    expect(sibling.body).toEqual(
      expect.objectContaining({
        status: 'confirmed_unpaid',
        siblings: [],
        qrToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      }),
    )
    // The last court cancelled without a fee closes the order.
    await cancel('test-customer', second, { expectedFeeMinor: 0 }).expect(200)
    expect(await orderStatus()).toEqual({ status: 'cancelled' })
  })

  it('keeps the order open while a fee part is owed, even once every court is cancelled (BKG-13)', async () => {
    freezeDate(NOW)
    const { orderId, bookingIds } = await onJih((tx) =>
      ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [3, 4],
        startsAt: new Date(STARTS_AT),
        endsAt: jihAt(D, '20:00'),
        lineMinor: 32000,
      }),
    )
    const [first, second] = bookingIds as [string, string]
    freezeDate(before(10))
    await cancel('test-customer', first, { expectedFeeMinor: 16000 }).expect(200)
    await cancel('test-customer', second, { expectedFeeMinor: 16000 }).expect(200)
    const order = await onJih((tx) =>
      tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true, dueParts: { select: { purpose: true, amountMinor: true }, orderBy: { seq: 'asc' } } },
      }),
    )
    expect(order).toEqual({
      status: 'open',
      dueParts: [
        { purpose: 'charge', amountMinor: 64000 },
        { purpose: 'fee', amountMinor: 16000 },
        { purpose: 'fee', amountMinor: 16000 },
      ],
    }) // Each card owes its own fee, never the order's two fee parts (review of 2c02407, HIGH).
    for (const id of bookingIds) {
      const card = await detail('test-customer', id).expect(200)
      expect({ id, fee: card.body.fee }).toEqual({
        id,
        fee: { amountMinor: 16000, outstandingMinor: 16000, waivedMinor: 0 },
      })
    }
    const page = await request(app.getHttpServer())
      .get(url(`/${MY_BOOKINGS_PATH}?scope=past`))
      .set(getAuthHeader('test-customer'))
      .expect(200)
    const items = (page.body.data as { id: string; fee: unknown }[]).filter((item) => bookingIds.includes(item.id))
    expect(items.map((item) => item.fee)).toEqual([
      { amountMinor: 16000, outstandingMinor: 16000, waivedMinor: 0 },
      { amountMinor: 16000, outstandingMinor: 16000, waivedMinor: 0 },
    ])
  })

  it('never lets one paid court of an order cover a sibling’s late fee (debt per booking, §18.5)', async () => {
    freezeDate(NOW)
    const { bookingIds } = await onJih(async (tx) => {
      const order = await ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [5, 6],
        startsAt: new Date(STARTS_AT),
        endsAt: jihAt(D, '20:00'),
        lineMinor: 32000,
      })
      const [paid] = order.bookingIds as [string, string]
      await tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId: paid,
          kind: 'status_changed',
          fromStatus: 'confirmed_unpaid',
          toStatus: 'confirmed_paid',
          actorKind: 'system',
        },
      })
      await tx.booking.update({ where: { id: paid }, data: { status: 'confirmed_paid' } })
      await postFixtureLedger(tx, order.bookingIds)
      return order
    })
    freezeDate(before(10))
    const [, unpaid] = bookingIds as [string, string]
    await cancel('test-customer', unpaid, { expectedFeeMinor: 16000 }).expect(200)
    const blocked = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send(squashAt(1, D, '21:00'))
      .expect(409)
    expect({ code: blocked.body.code, details: blocked.body.details }).toEqual({
      code: 'BOOKING_BLOCKED_DEBT',
      details: ['16000'],
    })
  })

  it('loses a race to a concurrent writer with 409 not_active, never 404, and writes nothing', async () => {
    const id = await booked()
    freezeDate(before(10))
    const settlement = app.get<Settlement>(SETTLEMENT)
    const read = settlement.settledByBooking.bind(settlement)
    // Between the cancellation's read and its version-checked update, another writer changes the booking.
    jest.spyOn(settlement, 'settledByBooking').mockImplementation(async (tx, ids) => {
      await tx.booking.update({ where: { id }, data: { version: { increment: 1 } } })
      return read(tx, ids)
    })
    const refund = jest.spyOn(settlement, 'refund')
    const res = await cancel('test-customer', id, { expectedFeeMinor: 16000 }).expect(409)
    expect(res.body).toEqual(notAllowed('not_active', 'The booking changed in the meantime; it is no longer active.'))
    expect(refund).not.toHaveBeenCalled()
    const row = await stored(id)
    expect({
      status: row.status,
      version: row.version,
      order: row.order,
      lines: row.orderLines,
      events: row.events,
    }).toEqual({
      status: 'confirmed_unpaid',
      version: 1,
      order: {
        status: 'open',
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 32000, dueAt: new Date('2026-11-12T19:00:00.000Z') }],
      },
      lines: [{ kind: 'court_time', quantity: 60, unitPriceMinor: 32000, amountMinor: 32000, vatRateBp: 2100 }],
      events: [],
    })
    expect(await outbox('booking_cancelled')).toEqual([])
  })

  it('tells the watchers of other profiles whose part of the day overlaps the freed time (BKG-16)', async () => {
    const id = await booked()
    const watches = await onJih(async (tx) => {
      const watch = (customerProfileId: string, part: 'evening' | 'afternoon') =>
        tx.bookingWatch.create({
          data: {
            centreId: JIH,
            customerProfileId,
            activityId: squashAt(1, D, '19:00').activityId,
            date: fromLocalDate(D),
            part,
          },
        })
      return {
        other: await watch(PEOPLE_IDS.jihWatch, 'evening'),
        elsewhere: await watch(PEOPLE_IDS.jihTrusted, 'afternoon'),
        own: await watch(PEOPLE_IDS.jihCustomer, 'evening'),
      }
    })
    const at = before(30)
    freezeDate(at)
    await cancel('test-customer', id, { expectedFeeMinor: 0 }).expect(200)
    expect(await outbox('watch_slot_free')).toEqual([
      {
        dedupeKey: `watch_slot_free:${watches.other.id}:${id}:1`,
        recipientProfileId: PEOPLE_IDS.jihWatch,
        payload: {
          watchId: watches.other.id,
          bookingId: id,
          resourceId: expect.any(String) as string,
          startsAt: expect.any(String) as string,
          endsAt: expect.any(String) as string,
        },
      },
    ])
    const notified = await onJih((tx) =>
      tx.bookingWatch.findMany({
        where: { centreId: JIH },
        select: { id: true, notifiedAt: true },
        orderBy: { id: 'asc' },
      }),
    )
    expect(Object.fromEntries(notified.map((w) => [w.id, w.notifiedAt]))).toEqual({
      [watches.other.id]: new Date(at),
      [watches.elsewhere.id]: null,
      [watches.own.id]: null,
    })
  })
})
