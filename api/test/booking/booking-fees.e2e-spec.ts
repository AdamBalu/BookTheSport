import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CANCEL_PATH, NO_SHOW_PATH } from '../../src/booking/config'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import {
  cardBooking,
  CardBookingInput,
  createCardTestApp,
  deskProfile,
  JIH,
  plusHours,
} from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import {
  cancelActiveBookings,
  D,
  jihUrl,
  kurt4Closure,
  NOW,
  RECEPTION_BOOKINGS,
  severBookingId,
} from './reception-fixtures'

type Action = typeof NO_SHOW_PATH | typeof CANCEL_PATH

const actionUrl = (id: string, action: Action) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${action}`)
const MINUTE_MS = 60_000
/** 30 minutes into a booking that started at 9:30 local (NOW is 10:00 at jih). */
const STARTED = plusHours(new Date(NOW), -0.5)

const conflict = (code: string, message: string, details: string[]) => ({ statusCode: 409, code, message, details })
const bookingChanged = (version: number) =>
  conflict('BOOKING_CHANGED', 'The booking has changed since it was shown.', [String(version)])
const feeChanged = (feeMinor: number) =>
  conflict('FEE_CHANGED', 'The cancellation fee has changed since it was shown.', [String(feeMinor)])
const forbidden = (message: string) => ({ statusCode: 403, code: 'FORBIDDEN', message })
const REFUND_UNAVAILABLE = {
  statusCode: 409,
  code: 'REFUND_UNAVAILABLE',
  message: 'This booking was paid, and refunds are not available yet.',
}

/** RES-7's reason (payments design §5.6); these suites run with no company, so the refund itself stays refused. */
const CREDIT = { target: 'credit', reason: 'closure' }

describe('ReceptionBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionAccountId: string
  let adminAccountId: string

  const onJih = <T>(fn: Parameters<typeof inCentre<T>>[2]) => inCentre(db, JIH, fn)
  const act = (
    id: string,
    action: Action,
    body: Record<string, unknown>,
    identity: TestUsername = 'test-reception',
  ): request.Test => request(app.getHttpServer()).post(actionUrl(id, action)).set(getAuthHeader(identity)).send(body)
  /** A fresh desk profile per booking, so strikes and debt never carry over between tests. */
  const booking = async (startsAt: Date, extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'QE', lastName: 'Nedostavil', phoneE164: null })
      return { profileId, ...(await cardBooking(tx, { profileId, startsAt, status: 'confirmed_unpaid', ...extra })) }
    })
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          status: true,
          version: true,
          updatedBy: true,
          order: {
            select: {
              status: true,
              dueParts: { select: { purpose: true, amountMinor: true, dueAt: true }, orderBy: { seq: 'asc' } },
            },
          },
          orderLines: { select: { kind: true, amountMinor: true, vatRateBp: true }, orderBy: { id: 'asc' } },
          events: {
            where: { kind: { not: 'created' } },
            select: {
              kind: true,
              fromStatus: true,
              toStatus: true,
              actorKind: true,
              actorAccountId: true,
              limitStrike: true,
              details: true,
            },
            orderBy: [{ kind: 'asc' }],
          },
        },
      }),
    )
  const outbox = (bookingId: string) =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { centreId: JIH, dedupeKey: { contains: bookingId } },
        select: { kind: true, dedupeKey: true, recipientProfileId: true, payload: true },
        orderBy: { dedupeKey: 'asc' },
      }),
    )
  const setNoShowTier = (data: { feeKind: 'percent' | 'fixed'; feeValue: number }) =>
    onJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
      await tx.cancellationTier.updateMany({ where: { policyId: policy.id, noShow: true }, data })
    })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    receptionAccountId = await accountIdOf(db, 'test-reception')
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    jest.useRealTimers()
    await cancelActiveBookings(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${NO_SHOW_PATH} and /${CANCEL_PATH}`, () => {
    it('have the staff security matrix, and no foreign staff, support or foreign booking gets through', async () => {
      const { bookingId } = await booking(jihAt(D, '19:00'))
      const severId = await severBookingId(db)
      for (const action of [NO_SHOW_PATH, CANCEL_PATH] as const) {
        await expectStaffProtected(app, 'post', actionUrl(bookingId, action), { minRole: StaffRoleEnum.RECEPTION })
        const body = { expectedFeeMinor: 0, expectedVersion: 0 }
        const sever = await act(bookingId, action, body, 'test-sever-reception')
        expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        try {
          await createSupportGrant(db, 'active')
          const support = await act(bookingId, action, body, 'test-platform-admin')
          expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        } finally {
          await deleteSupportGrants(db)
        }
        await expectForeignCentre404(app, 'post', actionUrl(severId, action), body)
        await expectForeignCentre404(app, 'post', actionUrl('00000000-0000-4000-8000-000000000000', action), body)
      }
      expect((await stored(bookingId)).status).toBe('confirmed_unpaid')
    })

    it('validate the body and reject every forged field (XC-8: only the fee is compared)', async () => {
      const { bookingId } = await booking(jihAt(D, '19:00'))
      const version = ['expectedVersion must not be less than 0', 'expectedVersion must be an integer number']
      const fee = [
        'expectedFeeMinor must not be greater than 100000000',
        'expectedFeeMinor must not be less than 0',
        'expectedFeeMinor must be an integer number',
      ]
      // class-validator's message order follows its metadata across the inherited DTOs, not the declaration order.
      expect((await act(bookingId, NO_SHOW_PATH, {})).body).toEqual(invalid([...version, ...fee]))
      expect((await act(bookingId, CANCEL_PATH, { waiveFee: 'yes' })).body).toEqual(
        invalid(['waiveFee must be a boolean value', ...fee, ...version]),
      )
      const forged = { feeMinor: 0, refundMinor: 0, strike: false, status: 'cancelled' }
      const body = { expectedFeeMinor: 0, expectedVersion: 0, ...forged }
      const extras = invalid(Object.keys(forged).map((key) => `property ${key} should not exist`))
      expect((await act(bookingId, NO_SHOW_PATH, body)).body).toEqual(extras)
      expect((await act(bookingId, CANCEL_PATH, body)).body).toEqual(extras)
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${NO_SHOW_PATH}`, () => {
    it('refuses a no-show before the start and of a booking that is not confirmed', async () => {
      const ahead = await booking(jihAt(D, '19:00'))
      const early = await act(ahead.bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
      expect({ status: early.status, body: early.body }).toEqual({
        status: 409,
        body: conflict('NO_SHOW_NOT_ALLOWED', 'A no-show can be marked only once the booking has started.', [
          'not_started',
        ]),
      })
      const held = await booking(STARTED, { status: 'held', holdExpiresAt: plusHours(new Date(NOW), 0.25) })
      const res = await act(held.bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
      expect(res.body).toEqual(
        conflict('NO_SHOW_NOT_ALLOWED', 'Only a confirmed booking can be marked as a no-show.', ['not_active']),
      )
      expect((await stored(ahead.bookingId)).status).toBe('confirmed_unpaid')
    })

    it('marks an unpaid started booking at the no-show tier: a fee line, a fee part due now, a strike, debt', async () => {
      const { bookingId, profileId } = await booking(STARTED)
      const res = await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 0 })

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect({
        id: res.body.id,
        version: res.body.version,
        status: res.body.status,
        attention: res.body.attention,
        customerDebtMinor: res.body.customerDebtMinor,
        noShow: res.body.actions.noShow.allowed,
        history: res.body.history[0],
      }).toEqual({
        id: bookingId,
        version: 1,
        status: 'no_show',
        attention: 'no_show',
        customerDebtMinor: 30_000,
        noShow: false,
        history: {
          kind: 'status_changed',
          fromStatus: 'confirmed_unpaid',
          toStatus: 'no_show',
          actorKind: 'staff',
          actorName: 'Test R.',
          at: expect.any(String),
          details: { feeMinor: 30_000, refundMinor: 0 },
        },
      })
      expect(await stored(bookingId)).toEqual({
        status: 'no_show',
        version: 1,
        updatedBy: receptionAccountId,
        order: {
          status: 'open',
          dueParts: [
            { purpose: 'charge', amountMinor: 30_000, dueAt: plusHours(STARTED, 1) },
            { purpose: 'fee', amountMinor: 30_000, dueAt: new Date(NOW) },
          ],
        },
        orderLines: [
          { kind: 'court_time', amountMinor: 30_000, vatRateBp: 2100 },
          { kind: 'no_show_fee', amountMinor: 30_000, vatRateBp: 2100 },
        ],
        events: [
          {
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'no_show',
            actorKind: 'staff',
            actorAccountId: receptionAccountId,
            limitStrike: true,
            details: { feeMinor: 30_000, refundMinor: 0 },
          },
        ],
      })
      // No e-mail and no watch rows for a no-show; the debt shows on the hover card (BKG-13).
      expect(await outbox(bookingId)).toEqual([])
      const hover = await request(app.getHttpServer())
        .get(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/summary`))
        .set(getAuthHeader('test-reception'))
      expect({ customer: hover.body.customer.id, debtMinor: hover.body.debtMinor }).toEqual({
        customer: profileId,
        debtMinor: 30_000,
      })
    })

    it('marks a pending benefit booking a no-show on the full lines: fee, strike, debt, the use unconfirmed (BKG-13)', async () => {
      const { bookingId, profileId } = await booking(STARTED)
      await onJih(async (tx) => {
        const provider = await tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' } })
        await tx.benefitCardUse.create({
          data: { centreId: JIH, bookingId, providerId: provider.id, cardsDeclared: 2, minutesPerCard: 30 },
        })
      })
      await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 0 }).expect(200)

      const after = await stored(bookingId)
      expect(after.status).toBe('no_show')
      expect(after.orderLines.map((line) => [line.kind, line.amountMinor])).toEqual([
        ['court_time', 30_000],
        ['no_show_fee', 30_000],
      ])
      expect(after.events.filter((event) => event.limitStrike)).toHaveLength(1)
      const use = await onJih((tx) => tx.benefitCardUse.findFirstOrThrow({ where: { bookingId } }))
      expect({ cardsUsed: use.cardsUsed, coveredMinor: use.coveredMinor }).toEqual({
        cardsUsed: null,
        coveredMinor: null,
      })
      const { customerDebtMinor, benefit } = (
        await request(app.getHttpServer())
          .get(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
      ).body as { customerDebtMinor: number; benefit: object }
      expect(customerDebtMinor).toBe(30_000)
      expect(benefit).toMatchObject({ providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: null })
      expect(profileId).toEqual(expect.any(String))
    })

    it('marks a no-show a day later, and at a 0 % tier still writes the strike and closes the order', async () => {
      const { bookingId } = await booking(STARTED)
      freezeDate(plusHours(new Date(NOW), 24).toISOString())
      try {
        await setNoShowTier({ feeKind: 'percent', feeValue: 0 })
        const res = await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
        expect({ status: res.status, debt: res.body.customerDebtMinor }).toEqual({ status: 200, debt: 0 })
      } finally {
        await setNoShowTier({ feeKind: 'percent', feeValue: 10_000 })
      }
      const row = await stored(bookingId)
      expect({ status: row.status, order: row.order.status, lines: row.orderLines.length, events: row.events }).toEqual(
        {
          status: 'no_show',
          order: 'cancelled',
          lines: 1,
          events: [expect.objectContaining({ limitStrike: true, details: { feeMinor: 0, refundMinor: 0 } })],
        },
      )
    })

    it('covers the fee of a paid booking from what was settled; a refund needs the permission and is refused in v1', async () => {
      const paid = await booking(STARTED, { paid: true })
      const full = await act(paid.bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 0 })
      expect({ status: full.status, debt: full.body.customerDebtMinor }).toEqual({ status: 200, debt: 0 })
      const row = await stored(paid.bookingId)
      expect({ dueParts: row.order.dueParts.map((p) => p.purpose), lines: row.orderLines.map((l) => l.kind) }).toEqual({
        dueParts: ['charge'],
        lines: ['court_time', 'no_show_fee'],
      })

      // A fixed 100 Kč fee on 300 Kč settled leaves 200 Kč to refund.
      const partly = await booking(plusHours(STARTED, 1.5), { paid: true })
      freezeDate(plusHours(new Date(NOW), 2).toISOString())
      try {
        await setNoShowTier({ feeKind: 'fixed', feeValue: 10_000 })
        const body = { expectedFeeMinor: 10_000, expectedVersion: 0 }
        const reception = await act(partly.bookingId, NO_SHOW_PATH, body)
        expect({ status: reception.status, body: reception.body }).toEqual({
          status: 403,
          body: forbidden('A refund needs the Refund permission.'),
        })
        const unsaid = await act(partly.bookingId, NO_SHOW_PATH, body, 'test-reception-refund')
        expect({ status: unsaid.status, code: unsaid.body.code }).toEqual({
          status: 400,
          code: 'REFUND_REASON_REQUIRED',
        })
        const refund = await act(partly.bookingId, NO_SHOW_PATH, { ...body, refund: CREDIT }, 'test-reception-refund')
        expect({ status: refund.status, body: refund.body }).toEqual({ status: 409, body: REFUND_UNAVAILABLE })
      } finally {
        await setNoShowTier({ feeKind: 'percent', feeValue: 10_000 })
      }
      const untouched = await stored(partly.bookingId)
      expect({ status: untouched.status, version: untouched.version, events: untouched.events.length }).toEqual({
        status: 'confirmed_unpaid',
        version: 0,
        events: 1,
      })
    })

    describe('after the sweep and after a check-in (check-in design §2.5)', () => {
      it('marks a completed booking a no-show a day later, with the fee and the strike', async () => {
        const { bookingId, profileId } = await booking(plusHours(new Date(NOW), -26), { status: 'completed' })
        const res = await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 0 })
        expect(res.status).toBe(200)
        expect({
          status: res.body.status,
          version: res.body.version,
          attention: res.body.attention,
          customerDebtMinor: res.body.customerDebtMinor,
        }).toEqual({ status: 'no_show', version: 1, attention: 'no_show', customerDebtMinor: 30_000 })
        const after = await stored(bookingId)
        expect(after.orderLines.map((line) => line.kind)).toEqual(['court_time', 'no_show_fee'])
        expect(after.events).toEqual([
          {
            kind: 'status_changed',
            fromStatus: 'completed',
            toStatus: 'no_show',
            actorKind: 'staff',
            actorAccountId: receptionAccountId,
            limitStrike: true,
            details: { feeMinor: 30_000, refundMinor: 0 },
          },
        ])
        const strikes = await onJih((tx) =>
          tx.bookingEvent.count({ where: { booking: { bookerProfileId: profileId }, limitStrike: true } }),
        )
        expect(strikes).toBe(1)
      })

      it('previews the no-show of a completed booking on the panel, and refuses one before its start', async () => {
        const { bookingId } = await booking(STARTED, { status: 'completed' })
        const panel = await request(app.getHttpServer())
          .get(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
        expect(panel.body.actions.noShow).toMatchObject({ allowed: true, reason: null, feeMinor: 30_000 })
        const ahead = await booking(jihAt(D, '19:00'), { status: 'completed' })
        const early = await act(ahead.bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
        expect(early.body.details).toEqual(['not_started'])
      })

      it('refuses a checked-in booking until the check-in is undone', async () => {
        const { bookingId } = await booking(STARTED, { status: 'checked_in' })
        const res = await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: conflict('NO_SHOW_NOT_ALLOWED', 'Only a confirmed booking can be marked as a no-show.', ['not_active']),
        })
        expect((await stored(bookingId)).status).toBe('checked_in')
      })
    })

    it('refuses a changed fee and a stale version before any write, and loses a race with 409, never 404', async () => {
      const { bookingId } = await booking(STARTED)
      expect((await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })).body).toEqual(
        feeChanged(30_000),
      )
      await onJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { version: 1 } }))
      expect((await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 0 })).body).toEqual(
        bookingChanged(1),
      )
      // Between the action's read and its version-checked update, another writer changes the booking.
      const settlement = app.get<Settlement>(SETTLEMENT)
      const read = settlement.settledByBooking.bind(settlement)
      jest.spyOn(settlement, 'settledByBooking').mockImplementationOnce(async (tx, ids) => {
        await tx.booking.update({ where: { id: bookingId }, data: { version: { increment: 1 } } })
        return read(tx, ids)
      })
      const race = await act(bookingId, NO_SHOW_PATH, { expectedFeeMinor: 30_000, expectedVersion: 1 })
      expect({ status: race.status, body: race.body }).toEqual({ status: 409, body: bookingChanged(2) })
      expect((await stored(bookingId)).status).toBe('confirmed_unpaid')
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${CANCEL_PATH}`, () => {
    it.each([
      { left: 24 * 60, feeMinor: 0, tier: null },
      { left: 24 * 60 - 1, feeMinor: 7_500, tier: 1440 },
      { left: 12 * 60, feeMinor: 7_500, tier: 1440 },
      { left: 12 * 60 - 1, feeMinor: 15_000, tier: 720 },
      { left: 6 * 60, feeMinor: 15_000, tier: 720 },
      { left: 6 * 60 - 1, feeMinor: 22_500, tier: 360 },
      { left: 1, feeMinor: 22_500, tier: 360 },
    ])(
      'cancels $left minutes ahead at $feeMinor with a strike when a fee is charged',
      async ({ left, feeMinor, tier }) => {
        const startsAt = jihAt(D, '19:00')
        const { bookingId, profileId } = await booking(startsAt)
        freezeDate(new Date(startsAt.getTime() - left * MINUTE_MS).toISOString())
        const res = await act(bookingId, CANCEL_PATH, { expectedFeeMinor: feeMinor, expectedVersion: 0 })

        expect({ status: res.status, bookingStatus: res.body.status, debt: res.body.customerDebtMinor }).toEqual({
          status: 200,
          bookingStatus: 'cancelled',
          debt: feeMinor,
        })
        const row = await stored(bookingId)
        expect({ order: row.order.status, lines: row.orderLines.map((l) => l.kind), events: row.events }).toEqual({
          order: feeMinor > 0 ? 'open' : 'cancelled',
          lines: feeMinor > 0 ? ['court_time', 'cancellation_fee'] : ['court_time'],
          events: [
            {
              kind: 'status_changed',
              fromStatus: 'confirmed_unpaid',
              toStatus: 'cancelled',
              actorKind: 'staff',
              actorAccountId: receptionAccountId,
              limitStrike: feeMinor > 0,
              details: { feeMinor, refundMinor: 0, tierBeforeStartMinutes: tier },
            },
          ],
        })
        expect(await outbox(bookingId)).toEqual([
          {
            kind: 'booking_cancelled',
            dedupeKey: `booking_cancelled:${bookingId}`,
            recipientProfileId: profileId,
            payload: { bookingId, feeMinor },
          },
        ])
      },
    )

    it('refuses a booking that has started and one that is not confirmed', async () => {
      const started = await booking(STARTED)
      expect((await act(started.bookingId, CANCEL_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })).body).toEqual(
        conflict(
          'CANCELLATION_NOT_ALLOWED',
          'A booking that has started cannot be cancelled; mark a no-show instead.',
          ['started'],
        ),
      )
      const held = await booking(jihAt(D, '19:00'), { status: 'held', holdExpiresAt: plusHours(new Date(NOW), 0.25) })
      expect((await act(held.bookingId, CANCEL_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })).body).toEqual(
        conflict('CANCELLATION_NOT_ALLOWED', 'Only a confirmed booking can be cancelled.', ['not_active']),
      )
    })

    it('cancels a booking under a closure after its start, free of fee and strike, and tells the watchers', async () => {
      const { bookingId } = await booking(STARTED)
      const paid = await booking(plusHours(STARTED, 1), { paid: true })
      const closure = await kurt4Closure(db, -2, 3)
      const watch = await onJih((tx) =>
        tx.bookingWatch.create({
          data: {
            centreId: JIH,
            customerProfileId: PEOPLE_IDS.jihCustomer,
            activityId: CATALOGUE_IDS.activities.squash,
            date: fromLocalDate('2026-11-10'),
            part: 'all_day',
          },
        }),
      )
      try {
        const res = await act(bookingId, CANCEL_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
        expect({ status: res.status, bookingStatus: res.body.status }).toEqual({
          status: 200,
          bookingStatus: 'cancelled',
        })
        expect((await stored(bookingId)).events).toEqual([
          expect.objectContaining({
            limitStrike: false,
            details: { feeMinor: 0, refundMinor: 0, tierBeforeStartMinutes: null, reason: 'closure' },
          }),
        ])
        expect((await outbox(bookingId)).map((row) => row.dedupeKey)).toEqual([
          `booking_cancelled:${bookingId}`,
          `watch_slot_free:${watch.id}:${bookingId}:0`,
        ])
        // Free, but a paid booking's whole price is a refund: the permission first, then this centre has no company.
        const body = { expectedFeeMinor: 0, expectedVersion: 0 }
        expect((await act(paid.bookingId, CANCEL_PATH, body)).body).toEqual(
          forbidden('A refund needs the Refund permission.'),
        )
        expect(
          (await act(paid.bookingId, CANCEL_PATH, { ...body, refund: CREDIT }, 'test-reception-refund')).body,
        ).toEqual(REFUND_UNAVAILABLE)
      } finally {
        await onJih((tx) => tx.resourceClosure.softDelete({ id: closure.id }))
        await onJih((tx) => tx.bookingWatch.delete({ where: { id: watch.id } }))
      }
    })

    it('lets only the centre admin waive the fee: no fee line, no strike, a fee_waived event', async () => {
      // 10 h before the start: the "< 12 h" tier, 50 % of 300 Kč.
      const { bookingId } = await booking(plusHours(new Date(NOW), 10))
      const body = { expectedFeeMinor: 15_000, expectedVersion: 0, waiveFee: true }
      const reception = await act(bookingId, CANCEL_PATH, body)
      expect({ status: reception.status, body: reception.body }).toEqual({
        status: 403,
        body: forbidden('Only the centre admin may waive a fee.'),
      })
      expect((await act(bookingId, CANCEL_PATH, { ...body, expectedFeeMinor: 0 }, 'test-centre-admin')).body).toEqual(
        feeChanged(15_000),
      )
      const admin = await act(bookingId, CANCEL_PATH, body, 'test-centre-admin')
      expect({ status: admin.status, debt: admin.body.customerDebtMinor }).toEqual({ status: 200, debt: 0 })
      const row = await stored(bookingId)
      expect({ order: row.order.status, lines: row.orderLines.map((l) => l.kind), events: row.events }).toEqual({
        order: 'cancelled',
        lines: ['court_time'],
        events: [
          {
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            actorKind: 'staff',
            actorAccountId: adminAccountId,
            limitStrike: false,
            details: { feeMinor: 0, refundMinor: 0, tierBeforeStartMinutes: 720 },
          },
          {
            kind: 'fee_waived',
            fromStatus: null,
            toStatus: null,
            actorKind: 'staff',
            actorAccountId: adminAccountId,
            limitStrike: false,
            details: { waivedFeeMinor: 15_000 },
          },
        ],
      })
    })

    it('refuses a stale version with the current one', async () => {
      const { bookingId } = await booking(jihAt(D, '19:00'))
      await onJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { version: 3 } }))
      const res = await act(bookingId, CANCEL_PATH, { expectedFeeMinor: 0, expectedVersion: 2 })
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: bookingChanged(3) })
    })
  })
})
