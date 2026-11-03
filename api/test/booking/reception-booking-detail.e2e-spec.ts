import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, createCardTestApp, JIH, plusHours } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import {
  cancelActiveBookings,
  D,
  EVA,
  expectNoForeignStaffOrSupport,
  jihUrl,
  KURT_4,
  kurt4Closure,
  NOW,
  RECEPTION_BOOKINGS,
  seedEvaDebt,
  severBookingId,
  viewsOf,
} from './reception-fixtures'

const KURT_5 = 'ca7a0000-0000-4000-8000-000000020005'
const panelUrl = (id: string) => jihUrl(`${RECEPTION_BOOKINGS}/${id}`)
const NO_STRIKE = { ruleOn: true, adds: false, strikesAfter: 1, limitCount: 2, reachesLimit: false }
const ADDS_STRIKE = { ruleOn: true, adds: true, strikesAfter: 2, limitCount: 2, reachesLimit: true }
const NOT_STARTED = {
  allowed: false,
  reason: 'not_started',
  feeKind: 'percent',
  feeValue: 10_000,
  feeMinor: 0,
  debtMinor: 0,
  refundMinor: 0,
  passUsesReturned: 0,
  passUsesKept: 0,
  refundSplit: { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 },
  refundTarget: 'credit',
  refundCreditAllowed: false,
  refundAllowed: false,
  strike: NO_STRIKE,
}
const CANCEL_FREE = {
  allowed: true,
  reason: null,
  feeMinor: 0,
  tierBeforeStartMinutes: null,
  free: null,
  waivable: false,
  debtMinor: 0,
  refundMinor: 0,
  refundIfWaivedMinor: 0,
  passUsesReturnedIfWaived: 0,
  refundSplitIfWaived: {
    gatewayMinor: 0,
    cashMinor: 0,
    terminalMinor: 0,
    voucherMinor: 0,
    creditMinor: 0,
    importedMinor: 0,
  },
  passUsesReturned: 0,
  passUsesKept: 0,
  refundSplit: { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 },
  refundTarget: 'credit',
  refundCreditAllowed: false,
  refundAllowed: false,
  strike: NO_STRIKE,
}
const CANCEL_STARTED = { ...CANCEL_FREE, allowed: false, reason: 'started' }

describe('ReceptionBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionAccountId: string

  const onJih = <T>(fn: Parameters<typeof inCentre<T>>[2]) => inCentre(db, JIH, fn)
  const get = (id: string, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).get(panelUrl(id)).set(getAuthHeader(identity))
  /** The panel's answer, asserted 200 first. */
  const panel = async (id: string, identity: TestUsername = 'test-reception') => {
    const res = await get(id, identity)
    expect({ status: res.status, body: res.status === 200 ? undefined : res.body }).toEqual({
      status: 200,
      body: undefined,
    })
    return res.body as Record<string, unknown> & { actions: Record<string, unknown> }
  }
  /** One hour of Squash on Kurt 4 for Eva, 300 Kč (the card fixtures). */
  const evaBooking = (startsAt: Date, extra: Partial<Parameters<typeof cardBooking>[1]> = {}) =>
    onJih((tx) => cardBooking(tx, { profileId: EVA, startsAt, status: 'confirmed_unpaid', ...extra }))

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await seedEvaDebt(db)
    receptionAccountId = await accountIdOf(db, 'test-reception')
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await cancelActiveBookings(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[GET] ${RECEPTION_BOOKINGS}/:bookingId`, () => {
    it('has the staff security matrix, and no foreign staff, support or foreign booking gets through', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      await expectStaffProtected(app, 'get', panelUrl(bookingId), { minRole: StaffRoleEnum.RECEPTION })
      await expectNoForeignStaffOrSupport(app, db, panelUrl(bookingId))
      await expectForeignCentre404(app, 'get', panelUrl(await severBookingId(db)))
      await expectForeignCentre404(app, 'get', panelUrl('00000000-0000-4000-8000-000000000000'))
      const notUuid = await get('pay-later-not-a-uuid')
      expect({ status: notUuid.status, code: notUuid.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
    })

    it('shows every field of an unpaid booking ahead, with the debt, the previews and the history, no-store', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      const res = await get(bookingId)

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        id: bookingId,
        passUse: null,
        activity: { id: expect.any(String), name: 'Squash' },
        resource: { id: KURT_4, name: 'Kurt 4', surface: 'wood', surfaceName: null, indoor: true },
        date: D,
        startMinute: 1140,
        endMinute: 1200,
        startsAt: '2026-11-12T18:00:00.000Z',
        endsAt: '2026-11-12T19:00:00.000Z',
        minutes: 60,
        version: 0,
        status: 'confirmed_unpaid',
        attention: 'unpaid',
        flags: { closure: null, outsideHours: false },
        source: 'online',
        origin: 'native',
        customer: { id: EVA, name: 'Eva Svobodová', phoneE164: '+420605987654', hasAccount: false, creditMinor: 0 },
        createdByName: null,
        paidInSourceMinor: null,
        payLater: false,
        lines: [
          {
            kind: 'court_time',
            label: null,
            addOnId: null,
            resourceId: KURT_4,
            quantity: 1,
            unitPriceMinor: 30_000,
            amountMinor: 30_000,
            vatRateBp: 2100,
            startsAt: '2026-11-12T18:00:00.000Z',
            endsAt: '2026-11-12T19:00:00.000Z',
          },
        ],
        totalMinor: 30_000,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 30_000 },
        benefit: null,
        customerDebtMinor: 15_000,
        payments: [],
        customerOtherDebtMinor: 15_000,
        orderId: expect.any(String),
        siblings: [],
        actions: {
          move: { allowed: true, reason: null },
          noShow: NOT_STARTED,
          cancel: CANCEL_FREE,
          checkIn: { allowed: false, reason: 'too_early' },
          undoCheckIn: { allowed: false },
        },
        history: [
          {
            kind: 'created',
            fromStatus: null,
            toStatus: 'confirmed_unpaid',
            actorKind: 'system',
            actorName: null,
            at: expect.any(String),
            details: {},
          },
        ],
      })
    })

    it('writes one booking_view per staff member and customer per 5 minutes, apart from the hover card', async () => {
      // Later than every other test's clock, so their views lie outside the window.
      freezeDate('2026-11-10T12:00:00.000Z')
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      const before = await viewsOf(db, 'booking_view')
      const hoversBefore = await viewsOf(db, 'hover_view')

      await panel(bookingId)
      await panel(bookingId)
      expect(await viewsOf(db, 'booking_view')).toBe(before + 1)
      freezeDate('2026-11-10T12:05:01.000Z')
      await panel(bookingId)
      expect(await viewsOf(db, 'booking_view')).toBe(before + 2)
      await panel(bookingId, 'test-centre-admin')
      expect(await viewsOf(db, 'booking_view')).toBe(before + 3)
      expect(await viewsOf(db, 'hover_view')).toBe(hoversBefore)
    })

    it('previews a no-show of a started paid booking at the no-show tier, counted as a strike that reaches the limit', async () => {
      const { bookingId } = await evaBooking(plusHours(new Date(NOW), -0.5), { paid: true })
      const body = await panel(bookingId)

      expect({ status: body.status, attention: body.attention, payment: body.payment }).toEqual({
        status: 'confirmed_unpaid',
        attention: null,
        payment: { state: 'paid', settledMinor: 30_000, outstandingMinor: 0 },
      })
      expect(body.actions).toEqual({
        move: { allowed: true, reason: null },
        noShow: { ...NOT_STARTED, allowed: true, reason: null, feeMinor: 30_000, strike: ADDS_STRIKE },
        cancel: CANCEL_STARTED,
        checkIn: { allowed: true, reason: null },
        undoCheckIn: { allowed: false },
      })
    })

    it('still counts a no-show at a 0 % tier as a strike, and splits a fee below the settled amount into a refund', async () => {
      const policy = await onJih((tx) => tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } }))
      const { bookingId } = await evaBooking(plusHours(new Date(NOW), -0.5), { paid: true })
      try {
        await onJih((tx) =>
          tx.cancellationTier.updateMany({ where: { policyId: policy.id, noShow: true }, data: { feeValue: 0 } }),
        )
        expect((await panel(bookingId)).actions.noShow).toEqual({
          ...NOT_STARTED,
          allowed: true,
          reason: null,
          feeValue: 0,
          refundMinor: 30_000,
          // This suite's centre has no company, so a refund cannot be documented and credit is not offered.
          refundSplit: {
            gatewayMinor: 0,
            cashMinor: 0,
            terminalMinor: 30_000,
            voucherMinor: 0,
            creditMinor: 0,
            importedMinor: 0,
          },
          refundCreditAllowed: false,
          strike: ADDS_STRIKE,
        })
        await onJih((tx) =>
          tx.cancellationTier.updateMany({
            where: { policyId: policy.id, noShow: true },
            data: { feeKind: 'fixed', feeValue: 10_000 },
          }),
        )
        // The refund needs the Refund permission: the centre admin and test-reception-refund may give it.
        const fixed = {
          ...NOT_STARTED,
          allowed: true,
          reason: null,
          feeKind: 'fixed',
          feeMinor: 10_000,
          refundMinor: 20_000,
          refundSplit: {
            gatewayMinor: 0,
            cashMinor: 0,
            terminalMinor: 20_000,
            voucherMinor: 0,
            creditMinor: 0,
            importedMinor: 0,
          },
          refundCreditAllowed: false,
          strike: ADDS_STRIKE,
        }
        expect((await panel(bookingId)).actions.noShow).toEqual(fixed)
        expect((await panel(bookingId, 'test-reception-refund')).actions.noShow).toEqual({
          ...fixed,
          refundAllowed: true,
        })
        expect((await panel(bookingId, 'test-centre-admin')).actions.noShow).toEqual({ ...fixed, refundAllowed: true })
      } finally {
        await onJih((tx) =>
          tx.cancellationTier.updateMany({
            where: { policyId: policy.id, noShow: true },
            data: { feeKind: 'percent', feeValue: 10_000 },
          }),
        )
      }
    })

    it('previews a staff cancellation at the tier of now, with a strike, waivable by the centre admin only', async () => {
      // 10 h before the start: the "< 12 h" tier, 50 % of 300 Kč.
      const { bookingId } = await evaBooking(plusHours(new Date(NOW), 10))
      const tier = {
        ...CANCEL_FREE,
        feeMinor: 15_000,
        tierBeforeStartMinutes: 720,
        debtMinor: 15_000,
        strike: ADDS_STRIKE,
      }

      expect((await panel(bookingId)).actions.cancel).toEqual(tier)
      expect((await panel(bookingId, 'test-reception-refund')).actions.cancel).toEqual({
        ...tier,
        refundAllowed: true,
        refundCreditAllowed: true,
      })
      expect((await panel(bookingId, 'test-centre-admin')).actions.cancel).toEqual({
        ...tier,
        waivable: true,
        refundAllowed: true,
        refundCreditAllowed: true,
      })
    })

    it('flags a booking under a closure: free and strike-free to cancel, also after its start until its end', async () => {
      const { bookingId } = await evaBooking(plusHours(new Date(NOW), -0.5))
      const closure = await kurt4Closure(db, -2, 2)
      try {
        const body = await panel(bookingId)
        expect({ attention: body.attention, flags: body.flags, cancel: body.actions.cancel }).toEqual({
          attention: 'closure',
          flags: {
            closure: { closureId: closure.id, reasonKind: 'repair', reason: 'Oprava podlahy' },
            outsideHours: false,
          },
          cancel: { ...CANCEL_FREE, free: 'closure' },
        })
        freezeDate(plusHours(new Date(NOW), 0.5).toISOString())
        expect((await panel(bookingId)).actions.cancel).toEqual(CANCEL_STARTED)
      } finally {
        await onJih((tx) => tx.resourceClosure.softDelete({ id: closure.id }))
      }
    })

    it('flags a booking outside the court open hours of its day: free to cancel, never an unpaid mark', async () => {
      // Squash opens at 7:00 on weekdays; a booking from 5:00 lies outside the hours (§2.6).
      const { bookingId } = await evaBooking(jihAt(D, '05:00'))
      const body = await panel(bookingId)

      expect({ attention: body.attention, flags: body.flags, cancel: body.actions.cancel }).toEqual({
        attention: 'outside_hours',
        flags: { closure: null, outsideHours: true },
        cancel: { ...CANCEL_FREE, free: 'outside_hours' },
      })
    })

    it('blocks every action on a hold and on a cancelled booking', async () => {
      const held = await evaBooking(jihAt(D, '19:00'), {
        status: 'held',
        holdExpiresAt: plusHours(new Date(NOW), 0.25),
      })
      const notActive = { ...NOT_STARTED, reason: 'not_active' }
      expect((await panel(held.bookingId)).actions).toEqual({
        move: { allowed: false, reason: 'held' },
        noShow: notActive,
        cancel: { ...CANCEL_FREE, allowed: false, reason: 'not_active' },
        checkIn: { allowed: false, reason: 'not_active' },
        undoCheckIn: { allowed: false },
      })
      const cancelled = await evaBooking(jihAt(D, '20:00'), { status: 'cancelled' })
      const body = await panel(cancelled.bookingId)
      expect({ status: body.status, attention: body.attention, move: body.actions.move }).toEqual({
        status: 'cancelled',
        attention: null,
        move: { allowed: false, reason: 'not_active' },
      })
    })

    it('shows the current revision after a move, and the history newest first with staff names and moved details', async () => {
      const { bookingId, orderId } = await evaBooking(jihAt(D, '09:00'))
      // A move as T5 writes it (design §2.4): the reversal of revision 0, the new quote at revision 1, the new window.
      await onJih(async (tx) => {
        const line = { centreId: JIH, orderId, bookingId, quantity: 1, vatRateBp: 2100 }
        await tx.orderLine.createMany({
          data: [
            { ...line, kind: 'reversal', revision: 1, unitPriceMinor: -30_000, amountMinor: -30_000 },
            { ...line, kind: 'court_time', revision: 1, unitPriceMinor: 40_000, amountMinor: 40_000 },
          ],
        })
        await tx.booking.update({
          where: { id: bookingId },
          data: { resourceId: KURT_5, startsAt: jihAt(D, '18:00'), endsAt: jihAt(D, '19:00'), version: 1 },
        })
        const event = { centreId: JIH, bookingId, actorKind: 'staff' as const, actorAccountId: receptionAccountId }
        // A customer's event: its amounts and reason are shown, never a name; the tier is not a detail of the panel.
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId,
            actorKind: 'customer',
            actorAccountId: receptionAccountId,
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'confirmed_unpaid',
            createdAt: new Date('2026-11-10T09:05:00.000Z'),
            details: { feeMinor: 0, refundMinor: 0, tierBeforeStartMinutes: null, reason: 'closure' },
          },
        })
        await tx.bookingEvent.create({
          data: {
            ...event,
            kind: 'moved',
            createdAt: new Date('2026-11-10T09:10:00.000Z'),
            details: {
              fromResourceId: KURT_4,
              fromStartsAt: jihAt(D, '09:00').toISOString(),
              fromEndsAt: jihAt(D, '10:00').toISOString(),
              fromTotalMinor: 30_000,
              toTotalMinor: 40_000,
              revision: 1,
            },
          },
        })
        await tx.bookingEvent.create({
          data: {
            ...event,
            kind: 'fee_waived',
            createdAt: new Date('2026-11-10T09:20:00.000Z'),
            details: { waivedFeeMinor: 7_500 },
          },
        })
      })
      const body = await panel(bookingId)

      expect({
        resource: body.resource,
        startMinute: body.startMinute,
        version: body.version,
        lines: body.lines,
        totalMinor: body.totalMinor,
        payment: body.payment,
      }).toEqual({
        resource: { id: KURT_5, name: 'Kurt 5', surface: 'wood', surfaceName: null, indoor: true },
        startMinute: 1080,
        version: 1,
        lines: [expect.objectContaining({ kind: 'court_time', amountMinor: 40_000, resourceId: KURT_5 })],
        totalMinor: 40_000,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 40_000 },
      })
      expect(body.history).toEqual([
        {
          kind: 'fee_waived',
          fromStatus: null,
          toStatus: null,
          actorKind: 'staff',
          actorName: 'Test R.',
          at: '2026-11-10T09:20:00.000Z',
          details: { waivedFeeMinor: 7_500 },
        },
        {
          kind: 'moved',
          fromStatus: null,
          toStatus: null,
          actorKind: 'staff',
          actorName: 'Test R.',
          at: '2026-11-10T09:10:00.000Z',
          details: { fromResourceName: 'Kurt 4', fromStartMinute: 540, fromDate: D },
        },
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_unpaid',
          toStatus: 'confirmed_unpaid',
          actorKind: 'customer',
          actorName: null,
          at: '2026-11-10T09:05:00.000Z',
          details: { feeMinor: 0, refundMinor: 0, reason: 'closure' },
        },
        expect.objectContaining({ kind: 'created', actorKind: 'system', actorName: null }),
      ])
    })
  })
})
