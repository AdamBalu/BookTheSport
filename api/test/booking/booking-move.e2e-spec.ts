import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CANCEL_PATH, MOVE_PATH, MOVE_PREVIEW_PATH } from '../../src/booking/config'
import { DeskBookingsService } from '../../src/booking/desk/desk-bookings.service'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { postLedger } from '../../src/sales/ledger/posting'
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
import { cancelActiveBookings, D, jihUrl, KURT_4, NOW, RECEPTION_BOOKINGS, severBookingId } from './reception-fixtures'

type Route = typeof MOVE_PREVIEW_PATH | typeof MOVE_PATH

const KURT_5 = 'ca7a0000-0000-4000-8000-000000020005'
const TENIS_KURT_3 = 'ca7a0000-0000-4000-8000-000000020015'
const SQUASH = CATALOGUE_IDS.activities.squash
const routeUrl = (id: string, route: Route) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${route}`)
const ZEROS = '0'.repeat(64)

const conflict = (code: string, message: string, details?: string[]) => ({
  statusCode: 409,
  code,
  message,
  ...(details ? { details } : {}),
})
const bookingChanged = (version: number) =>
  conflict('BOOKING_CHANGED', 'The booking has changed since it was shown.', [String(version)])
const notMovable = (reason: string, message: string) => conflict('BOOKING_NOT_MOVABLE', message, [reason])
const SLOT_TAKEN = (resourceId: string) =>
  conflict('SLOT_TAKEN', 'Someone else has just booked this time.', [resourceId])
/** One hour of Squash court time at the default group's price, as the engine quotes it (per hour: 60 minutes). */
const courtLine = (amountMinor: number, resourceId: string, startsAt: Date) => ({
  kind: 'court_time',
  label: null,
  addOnId: null,
  resourceId,
  quantity: 60,
  unitPriceMinor: amountMinor,
  amountMinor,
  vatRateBp: 2100,
  startsAt: startsAt.toISOString(),
  endsAt: plusHours(startsAt, 1).toISOString(),
})

describe('ReceptionBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionAccountId: string

  const onJih = <T>(fn: Parameters<typeof inCentre<T>>[2]) => inCentre(db, JIH, fn)
  const post = (
    id: string,
    route: Route,
    body: Record<string, unknown>,
    identity: TestUsername = 'test-reception',
  ): request.Test => request(app.getHttpServer()).post(routeUrl(id, route)).set(getAuthHeader(identity)).send(body)
  /** A fresh desk profile per booking (default group), on Kurt 4 unless the caller moves it. */
  const booking = async (startsAt: Date, extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'QE', lastName: 'Přesun', phoneE164: null })
      return { profileId, ...(await cardBooking(tx, { profileId, startsAt, status: 'confirmed_unpaid', ...extra })) }
    })
  /** The preview of `target`, then the move with its fingerprint. */
  const previewAndMove = async (
    id: string,
    target: Record<string, unknown>,
    version: number,
    identity?: TestUsername,
  ) => {
    const preview = await post(id, MOVE_PREVIEW_PATH, target, identity).expect(200)
    const fingerprint = (preview.body as { fingerprint: string }).fingerprint
    const move = await post(
      id,
      MOVE_PATH,
      { ...target, expectedFingerprint: fingerprint, expectedVersion: version },
      identity,
    )
    return { preview, move }
  }
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          resourceId: true,
          startsAt: true,
          endsAt: true,
          version: true,
          updatedBy: true,
          order: {
            select: {
              dueParts: { select: { purpose: true, amountMinor: true, dueAt: true }, orderBy: { seq: 'asc' } },
            },
          },
          orderLines: { select: { kind: true, revision: true, amountMinor: true }, orderBy: { id: 'asc' } },
          events: {
            where: { kind: 'moved' },
            select: { actorKind: true, actorAccountId: true, details: true },
            orderBy: { createdAt: 'asc' },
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

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    receptionAccountId = await accountIdOf(db, 'test-reception')
    await seedDefaultNumberSeries(db)
    await onJih((tx) =>
      tx.centreCompany.create({
        data: {
          centreId: JIH,
          legalName: 'Sportcentrum s.r.o.',
          ico: '87654321',
          addressLines: ['Hlavní 1'],
          country: 'CZ',
        },
      }),
    )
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

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${MOVE_PREVIEW_PATH} and /${MOVE_PATH}`, () => {
    it('have the staff security matrix, and no foreign staff, support or foreign booking gets through', async () => {
      const { bookingId } = await booking(jihAt(D, '9:00'))
      const severId = await severBookingId(db)
      const target = { resourceId: KURT_5, startsAt: jihAt(D, '18:00').toISOString() }
      const bodies = {
        [MOVE_PREVIEW_PATH]: target,
        [MOVE_PATH]: { ...target, expectedFingerprint: ZEROS, expectedVersion: 0 },
      }
      for (const route of [MOVE_PREVIEW_PATH, MOVE_PATH] as const) {
        await expectStaffProtected(app, 'post', routeUrl(bookingId, route), { minRole: StaffRoleEnum.RECEPTION })
        const sever = await post(bookingId, route, bodies[route], 'test-sever-reception')
        expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        try {
          await createSupportGrant(db, 'active')
          const support = await post(bookingId, route, bodies[route], 'test-platform-admin')
          expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        } finally {
          await deleteSupportGrants(db)
        }
        await expectForeignCentre404(app, 'post', routeUrl(severId, route), bodies[route])
        await expectForeignCentre404(
          app,
          'post',
          routeUrl('00000000-0000-4000-8000-000000000000', route),
          bodies[route],
        )
      }
      // A foreign court as the target is a 404 too (XC-3).
      const foreignCourt = { ...target, resourceId: CATALOGUE_IDS.resources.severCourt1 }
      await expectForeignCentre404(app, 'post', routeUrl(bookingId, MOVE_PREVIEW_PATH), foreignCourt)
      expect((await stored(bookingId)).version).toBe(0)
    })

    it('validate the body and reject every forged field (XC-8: only the fingerprint is compared)', async () => {
      const { bookingId } = await booking(jihAt(D, '9:00'))
      expect((await post(bookingId, MOVE_PREVIEW_PATH, {})).body).toEqual(
        invalid([
          'resourceId must be a UUID',
          'startsAt and its end must lie in the years 2000-2100.',
          'startsAt must name its offset (Z or ±hh:mm).',
          'startsAt must be a valid ISO 8601 date string',
        ]),
      )
      const naive = await post(bookingId, MOVE_PREVIEW_PATH, { resourceId: KURT_5, startsAt: '2026-11-12T18:00:00' })
      expect(naive.body).toEqual(invalid(['startsAt must name its offset (Z or ±hh:mm).']))
      expect((await post(bookingId, MOVE_PATH, { resourceId: KURT_5, startsAt: jihAt(D, '18:00') })).body).toEqual(
        invalid([
          'expectedFingerprint must be 64 lower-case hex digits.',
          'expectedVersion must not be less than 0',
          'expectedVersion must be an integer number',
        ]),
      )
      const forged = {
        activityId: CATALOGUE_IDS.activities.squash,
        status: 'confirmed_paid',
        source: 'desk',
        origin: 'native',
        createdByStaffId: bookingId,
        bookerProfileId: bookingId,
        orderId: bookingId,
        payLater: true,
        priceMinor: 0,
        totalMinor: 0,
        amountMinor: 0,
        qrToken: 'x',
        holdExpiresAt: NOW,
        cancellationPolicyId: bookingId,
        revision: 5,
      }
      const body = { resourceId: KURT_5, startsAt: jihAt(D, '18:00'), expectedFingerprint: ZEROS, expectedVersion: 0 }
      const extras = invalid(Object.keys(forged).map((key) => `property ${key} should not exist`))
      expect((await post(bookingId, MOVE_PREVIEW_PATH, { ...body, ...forged })).body).toEqual(
        invalid([
          'property expectedFingerprint should not exist',
          'property expectedVersion should not exist',
          ...extras.details,
        ]),
      )
      expect((await post(bookingId, MOVE_PATH, { ...body, ...forged })).body).toEqual(extras)
    })

    it('refuse a target outside the desk rules, with the move answering as its preview', async () => {
      const { bookingId } = await booking(jihAt(D, '9:00'))
      const cases: { target: Record<string, unknown>; status: number; body: unknown }[] = [
        {
          target: { resourceId: TENIS_KURT_3, startsAt: jihAt(D, '18:00') },
          status: 400,
          body: {
            statusCode: 400,
            code: 'RESOURCE_NOT_FOR_ACTIVITY',
            message: 'The resource does not serve this activity.',
          },
        },
        {
          target: { resourceId: KURT_5, startsAt: jihAt(D, '18:00'), minutes: 45 },
          status: 400,
          body: {
            statusCode: 400,
            code: 'INVALID_BOOKING_LENGTHS',
            message: 'The length must be a multiple of 30 minutes from 30 to 120.',
          },
        },
        {
          target: { resourceId: KURT_5, startsAt: jihAt(D, '18:15') },
          status: 400,
          body: {
            statusCode: 400,
            code: 'INVALID_BOOKING_LENGTHS',
            message: "The start must be on the activity's 30-minute grid.",
          },
        },
        {
          target: { resourceId: KURT_5, startsAt: jihAt(D, '21:30') },
          status: 409,
          body: conflict('SLOT_UNAVAILABLE', 'This time cannot be booked at the desk.', [KURT_5]),
        },
        {
          target: { resourceId: KURT_5, startsAt: jihAt('2026-11-10', '8:00') },
          status: 409,
          body: conflict('SLOT_UNAVAILABLE', 'This time cannot be booked at the desk.', [KURT_5]),
        },
      ]
      for (const { target, status, body } of cases) {
        const preview = await post(bookingId, MOVE_PREVIEW_PATH, target)
        const move = await post(bookingId, MOVE_PATH, { ...target, expectedFingerprint: ZEROS, expectedVersion: 0 })
        expect({ preview: [preview.status, preview.body], move: [move.status, move.body] }).toEqual({
          preview: [status, body],
          move: [status, body],
        })
      }
      // A changed price: the move names the current total and fingerprint.
      const target = { resourceId: KURT_5, startsAt: jihAt(D, '18:00') }
      const { fingerprint } = (await post(bookingId, MOVE_PREVIEW_PATH, target).expect(200)).body as {
        fingerprint: string
      }
      const stale = await post(bookingId, MOVE_PATH, { ...target, expectedFingerprint: ZEROS, expectedVersion: 0 })
      expect({ status: stale.status, body: stale.body }).toEqual({
        status: 409,
        body: conflict('PRICE_CHANGED', 'The price has changed since it was shown.', ['40000', fingerprint]),
      })
      expect((await stored(bookingId)).version).toBe(0)
    })

    it('move only a confirmed booking that has not ended (the preview says why not)', async () => {
      const cases = [
        {
          input: { startsAt: jihAt(D, '9:00'), status: 'held' as const, holdExpiresAt: plusHours(new Date(NOW), 0.25) },
          reason: 'held',
          message: 'A booking that is still held cannot be moved.',
        },
        {
          input: { startsAt: plusHours(new Date(NOW), -2), status: 'confirmed_unpaid' as const },
          reason: 'ended',
          message: 'A booking that has ended cannot be moved.',
        },
        {
          input: { startsAt: plusHours(new Date(NOW), -0.5), status: 'checked_in' as const },
          reason: 'not_active',
          message: 'Only a confirmed booking can be moved.',
        },
        {
          input: { startsAt: jihAt(D, '11:00'), status: 'cancelled' as const },
          reason: 'not_active',
          message: 'Only a confirmed booking can be moved.',
        },
      ]
      const target = { resourceId: KURT_5, startsAt: jihAt(D, '18:00') }
      for (const { input, reason, message } of cases) {
        const { bookingId } = await booking(input.startsAt, input)
        const preview = await post(bookingId, MOVE_PREVIEW_PATH, target)
        expect({ reason, status: preview.status, allowed: preview.body.allowed, shown: preview.body.reason }).toEqual({
          reason,
          status: 200,
          allowed: false,
          shown: reason,
        })
        const move = await post(bookingId, MOVE_PATH, { ...target, expectedFingerprint: ZEROS, expectedVersion: 0 })
        expect({ status: move.status, body: move.body }).toEqual({ status: 409, body: notMovable(reason, message) })
      }
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${MOVE_PATH}`, () => {
    it('moves an unpaid pay-later booking up in price: reversal, revision 1, the charge and its due time follow', async () => {
      const from = jihAt(D, '9:00')
      const to = jihAt(D, '18:00')
      const { bookingId, profileId } = await booking(from, { payLater: true })
      const target = { resourceId: KURT_5, startsAt: to.toISOString() }
      const { preview, move } = await previewAndMove(bookingId, target, 0)

      expect(preview.body).toEqual({
        allowed: true,
        reason: null,
        target: {
          resourceId: KURT_5,
          resourceName: 'Kurt 5',
          date: D,
          startMinute: 1080,
          endMinute: 1140,
          minutes: 60,
        },
        fromTotalMinor: 30_000,
        toTotalMinor: 40_000,
        differenceMinor: 10_000,
        settledMinor: 0,
        outstandingAfterMinor: 40_000,
        passAfterMove: null,
        refundMinor: 0,
        refundSplit: {
          gatewayMinor: 0,
          cashMinor: 0,
          terminalMinor: 0,
          voucherMinor: 0,
          creditMinor: 0,
          importedMinor: 0,
        },
        refundTarget: 'credit',
        refundCreditAllowed: false,
        refundAllowed: false,
        lines: [courtLine(40_000, KURT_5, to)],
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        slotFree: true,
      })
      expect(preview.headers['cache-control']).toBe('no-store')
      expect(move.status).toBe(200)
      expect({
        version: move.body.version,
        resource: move.body.resource,
        date: move.body.date,
        startMinute: move.body.startMinute,
        endMinute: move.body.endMinute,
        lines: move.body.lines,
        totalMinor: move.body.totalMinor,
        payment: move.body.payment,
        history: move.body.history[0],
      }).toEqual({
        version: 1,
        resource: expect.objectContaining({ id: KURT_5, name: 'Kurt 5' }),
        date: D,
        startMinute: 1080,
        endMinute: 1140,
        // The preview is the move: the same lines and total.
        lines: preview.body.lines,
        totalMinor: preview.body.toTotalMinor,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 40_000 },
        history: {
          kind: 'moved',
          fromStatus: null,
          toStatus: null,
          actorKind: 'staff',
          actorName: 'Test R.',
          at: expect.any(String),
          details: { fromResourceName: 'Kurt 4', fromStartMinute: 540, fromDate: D },
        },
      })

      // Back to Kurt 4 at 9:00 with the new version: revision 2 reverses revision 1.
      const back = await previewAndMove(bookingId, { resourceId: KURT_4, startsAt: from.toISOString() }, 1)
      expect({ status: back.move.status, total: back.move.body.totalMinor }).toEqual({ status: 200, total: 30_000 })

      expect(await stored(bookingId)).toEqual({
        resourceId: KURT_4,
        startsAt: from,
        endsAt: plusHours(from, 1),
        version: 2,
        updatedBy: receptionAccountId,
        order: { dueParts: [{ purpose: 'charge', amountMinor: 30_000, dueAt: plusHours(from, 1) }] },
        orderLines: [
          { kind: 'court_time', revision: 0, amountMinor: 30_000 },
          { kind: 'reversal', revision: 1, amountMinor: -30_000 },
          { kind: 'court_time', revision: 1, amountMinor: 40_000 },
          { kind: 'reversal', revision: 2, amountMinor: -40_000 },
          { kind: 'court_time', revision: 2, amountMinor: 30_000 },
        ],
        events: [
          {
            actorKind: 'staff',
            actorAccountId: receptionAccountId,
            details: {
              fromResourceId: KURT_4,
              fromStartsAt: from.toISOString(),
              fromEndsAt: plusHours(from, 1).toISOString(),
              fromTotalMinor: 30_000,
              toTotalMinor: 40_000,
              revision: 1,
            },
          },
          {
            actorKind: 'staff',
            actorAccountId: receptionAccountId,
            details: {
              fromResourceId: KURT_5,
              fromStartsAt: to.toISOString(),
              fromEndsAt: plusHours(to, 1).toISOString(),
              fromTotalMinor: 40_000,
              toTotalMinor: 30_000,
              revision: 2,
            },
          },
        ],
      })
      // One e-mail row per revision (dedupe `booking_moved:<id>:<revision>`).
      expect(await outbox(bookingId)).toEqual(
        [1, 2].map((revision) => ({
          kind: 'booking_moved',
          dedupeKey: `booking_moved:${bookingId}:${String(revision)}`,
          recipientProfileId: profileId,
          payload: { bookingId, revision },
        })),
      )
      // The old version is refused with the current one.
      const again = await post(bookingId, MOVE_PATH, {
        ...target,
        expectedFingerprint: (preview.body as { fingerprint: string }).fingerprint,
        expectedVersion: 0,
      })
      expect({ status: again.status, body: again.body }).toEqual({ status: 409, body: bookingChanged(2) })
    })

    it('moves a paid booking up (the difference is outstanding) and at the same price, the due time following', async () => {
      const from = jihAt(D, '9:00')
      const { bookingId } = await booking(from, { status: 'confirmed_paid', paid: true })
      const up = await previewAndMove(bookingId, { resourceId: KURT_5, startsAt: jihAt(D, '18:00') }, 0)
      expect({ settled: up.preview.body.settledMinor, after: up.preview.body.outstandingAfterMinor }).toEqual({
        settled: 30_000,
        after: 10_000,
      })
      expect(up.move.body.payment).toEqual({ state: 'partly_paid', settledMinor: 30_000, outstandingMinor: 10_000 })
      // The status follows the money (payments design §2.6): the difference reads as unpaid.
      expect(await onJih(async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).status)).toBe(
        'confirmed_unpaid',
      )

      const other = await booking(jihAt(D, '10:00'), { status: 'confirmed_paid', paid: true })
      const same = await previewAndMove(other.bookingId, { resourceId: KURT_5, startsAt: jihAt(D, '11:00') }, 0)
      expect({
        difference: same.preview.body.differenceMinor,
        refund: same.preview.body.refundMinor,
        payment: same.move.body.payment,
      }).toEqual({ difference: 0, refund: 0, payment: { state: 'paid', settledMinor: 30_000, outstandingMinor: 0 } })
      // Re-priced even at the same price (BKG-8): revision 1, and the charge falls due at the new end (payments §13.10).
      const row = await stored(other.bookingId)
      expect({ lines: row.orderLines, parts: row.order.dueParts }).toEqual({
        lines: [
          { kind: 'court_time', revision: 0, amountMinor: 30_000 },
          { kind: 'reversal', revision: 1, amountMinor: -30_000 },
          { kind: 'court_time', revision: 1, amountMinor: 30_000 },
        ],
        parts: [{ purpose: 'charge', amountMinor: 30_000, dueAt: jihAt(D, '12:00') }],
      })
    })

    it('moves down in price: unpaid, the charge follows; paid, the refund needs the permission and its reason, then is made', async () => {
      const evening = jihAt(D, '18:00')
      const unpaid = await booking(evening, { priceMinor: 40_000 })
      const down = await previewAndMove(unpaid.bookingId, { resourceId: KURT_4, startsAt: jihAt(D, '9:00') }, 0)
      expect({ difference: down.preview.body.differenceMinor, refund: down.preview.body.refundMinor }).toEqual({
        difference: -10_000,
        refund: 0,
      })
      expect(down.move.body.payment).toEqual({ state: 'unpaid', settledMinor: 0, outstandingMinor: 30_000 })
      expect((await stored(unpaid.bookingId)).order.dueParts).toEqual([
        { purpose: 'charge', amountMinor: 30_000, dueAt: jihAt(D, '10:00') },
      ])

      const paid = await booking(plusHours(evening, 1), { status: 'confirmed_paid', paid: true, priceMinor: 40_000 })
      const target = { resourceId: KURT_4, startsAt: jihAt(D, '10:00') }
      const preview = await post(paid.bookingId, MOVE_PREVIEW_PATH, target).expect(200)
      expect({
        refund: preview.body.refundMinor,
        allowed: preview.body.refundAllowed,
        split: preview.body.refundSplit,
        target: preview.body.refundTarget,
        credit: preview.body.refundCreditAllowed,
      }).toEqual({
        refund: 10_000,
        allowed: false,
        split: {
          gatewayMinor: 0,
          cashMinor: 0,
          terminalMinor: 10_000,
          voucherMinor: 0,
          creditMinor: 0,
          importedMinor: 0,
        },
        target: 'credit',
        credit: false,
      })
      // Credit is offered only to whom may refund (breaker S2).
      const permitted = await post(paid.bookingId, MOVE_PREVIEW_PATH, target, 'test-reception-refund').expect(200)
      expect({ allowed: permitted.body.refundAllowed, credit: permitted.body.refundCreditAllowed }).toEqual({
        allowed: true,
        credit: true,
      })
      const body = { ...target, expectedFingerprint: preview.body.fingerprint, expectedVersion: 0 }
      const reception = await post(paid.bookingId, MOVE_PATH, body)
      expect({ status: reception.status, body: reception.body }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
      const unsaid = await post(paid.bookingId, MOVE_PATH, body, 'test-reception-refund')
      expect({ status: unsaid.status, code: unsaid.body.code }).toEqual({
        status: 400,
        code: 'REFUND_REASON_REQUIRED',
      })
      const untouched = await stored(paid.bookingId)
      expect({ start: untouched.startsAt, version: untouched.version, lines: untouched.orderLines.length }).toEqual({
        start: plusHours(evening, 1),
        version: 0,
        lines: 1,
      })
      expect(await outbox(paid.bookingId)).toEqual([])

      const refund = await post(
        paid.bookingId,
        MOVE_PATH,
        { ...body, refund: { target: 'credit', reason: 'price_change' } },
        'test-reception-refund',
      )
      expect({ status: refund.status, payment: refund.body.payment }).toEqual({
        status: 200,
        payment: { state: 'paid', settledMinor: 30_000, outstandingMinor: 0 },
      })
      const moved = await onJih(async (tx) => ({
        status: (await tx.booking.findUniqueOrThrow({ where: { id: paid.bookingId } })).status,
        refunds: await tx.refund.findMany({
          where: { bookingId: paid.bookingId },
          select: { amountMinor: true, target: true, tender: true, status: true, reason: true },
        }),
        document: await tx.billingDocument.count({ where: { refund: { bookingId: paid.bookingId } } }),
      }))
      expect(moved).toEqual({
        status: 'confirmed_paid',
        refunds: [{ amountMinor: 10_000, target: 'credit', tender: null, status: 'accepted', reason: 'price_change' }],
        document: 1,
      })
    })

    it('moves down what credit paid: the difference returns to credit, even asked for the original method', async () => {
      const paid = await booking(jihAt(D, '19:00'), { priceMinor: 40_000 })
      const part = await onJih(async (tx) => {
        await postLedger(tx, {
          kind: 'opening_balance',
          actor: { kind: 'import', staffId: null },
          occurredAt: new Date(),
          entries: [
            { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 40_000 },
            { account: { kind: 'customer_credit', profileId: paid.profileId }, amountMinor: -40_000 },
          ],
        })
        const { order } = await tx.booking.findUniqueOrThrow({
          where: { id: paid.bookingId },
          select: { order: { select: { dueParts: { select: { id: true } } } } },
        })
        return order.dueParts[0]?.id ?? ''
      })
      await request(app.getHttpServer())
        .post(jihUrl(`/${RECEPTION_PAYMENTS_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({
          clientRequestId: randomUUID(),
          items: [{ duePartId: part, bookingId: paid.bookingId, amountMinor: 40_000 }],
          tenders: [{ tender: 'credit', amountMinor: 40_000 }],
        })
        .expect(201)
      const { version } = await stored(paid.bookingId)
      const target = { resourceId: KURT_4, startsAt: jihAt(D, '10:00') }
      const preview = await post(paid.bookingId, MOVE_PREVIEW_PATH, target).expect(200)
      expect({ refund: preview.body.refundMinor, split: preview.body.refundSplit }).toEqual({
        refund: 10_000,
        split: {
          gatewayMinor: 0,
          cashMinor: 0,
          terminalMinor: 0,
          voucherMinor: 0,
          creditMinor: 10_000,
          importedMinor: 0,
        },
      })

      const moved = await post(
        paid.bookingId,
        MOVE_PATH,
        {
          ...target,
          expectedFingerprint: preview.body.fingerprint,
          expectedVersion: version,
          refund: { target: 'original_method', reason: 'price_change' },
        },
        'test-reception-refund',
      )

      expect({ status: moved.status, payment: moved.body.payment }).toEqual({
        status: 200,
        payment: { state: 'paid', settledMinor: 30_000, outstandingMinor: 0 },
      })
      const after = await onJih(async (tx) => ({
        balance: await creditBalance(tx, paid.profileId),
        refunds: await tx.refund.findMany({
          where: { bookingId: paid.bookingId },
          select: { amountMinor: true, target: true, tender: true, status: true },
        }),
      }))
      expect(after).toEqual({
        balance: 10_000,
        refunds: [{ amountMinor: 10_000, target: 'credit', tender: null, status: 'accepted' }],
      })
    })

    it('refuses a taken target (the pre-check and the XC-7 exclusion alike) and moves over its own time', async () => {
      const { bookingId } = await booking(jihAt(D, '9:00'))
      await booking(jihAt(D, '18:00'))
      const target = { resourceId: KURT_4, startsAt: jihAt(D, '18:30') }
      const preview = await post(bookingId, MOVE_PREVIEW_PATH, target).expect(200)
      expect(preview.body.slotFree).toBe(false)
      const body = { ...target, expectedFingerprint: preview.body.fingerprint, expectedVersion: 0 }
      const taken = await post(bookingId, MOVE_PATH, body)
      expect({ status: taken.status, body: taken.body }).toEqual({ status: 409, body: SLOT_TAKEN(KURT_4) })
      // Past the courtesy pre-check, the database's exclusion refuses it the same way (23P01 → SLOT_TAKEN).
      jest.spyOn(app.get(DeskBookingsService), 'isTaken').mockResolvedValue(false)
      const excluded = await post(bookingId, MOVE_PATH, body)
      expect({ status: excluded.status, body: excluded.body }).toEqual({ status: 409, body: SLOT_TAKEN(KURT_4) })
      jest.restoreAllMocks()
      expect((await stored(bookingId)).version).toBe(0)

      // Shifted by one slot on the same court: the booking overlaps only itself.
      const shifted = await previewAndMove(bookingId, { resourceId: KURT_4, startsAt: jihAt(D, '9:30') }, 0)
      expect({ status: shifted.move.status, start: shifted.move.body.startMinute }).toEqual({ status: 200, start: 570 })
    })

    it('loses a race with 409 BOOKING_CHANGED, never 404', async () => {
      const { bookingId } = await booking(jihAt(D, '9:00'))
      const target = { resourceId: KURT_5, startsAt: jihAt(D, '18:00') }
      const { fingerprint } = (await post(bookingId, MOVE_PREVIEW_PATH, target).expect(200)).body as {
        fingerprint: string
      }
      // Between the move's read and its version-checked update, another writer changes the booking.
      const settlement = app.get<Settlement>(SETTLEMENT)
      const read = settlement.settledByBooking.bind(settlement)
      jest.spyOn(settlement, 'settledByBooking').mockImplementationOnce(async (tx, ids) => {
        await tx.booking.update({ where: { id: bookingId }, data: { version: { increment: 1 } } })
        return read(tx, ids)
      })
      const race = await post(bookingId, MOVE_PATH, { ...target, expectedFingerprint: fingerprint, expectedVersion: 0 })
      expect({ status: race.status, body: race.body }).toEqual({ status: 409, body: bookingChanged(1) })
      const row = await stored(bookingId)
      expect({ resourceId: row.resourceId, lines: row.orderLines.length }).toEqual({ resourceId: KURT_4, lines: 1 })
    })

    describe('a court of an order whose sibling has ended', () => {
      const STAFF_CANCEL = (id: string) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${CANCEL_PATH}`)
      const orderOf = (orderId: string) =>
        onJih((tx) =>
          tx.order.findUniqueOrThrow({
            where: { id: orderId },
            select: {
              status: true,
              dueParts: { select: { purpose: true, amountMinor: true, dueAt: true }, orderBy: { seq: 'asc' } },
              bookings: {
                select: {
                  resourceId: true,
                  status: true,
                  orderLines: { select: { kind: true, revision: true, amountMinor: true }, orderBy: { id: 'asc' } },
                },
                orderBy: { resource: { sortOrder: 'asc' } },
              },
            },
          }),
        )
      /** A pay-later desk order of Kurt 4 and Kurt 5 at 9:00 on D (300 each): the first court's panel. */
      const twoCourts = async () => {
        const { profileId } = await booking(jihAt(D, '7:00'))
        await onJih((tx) => tx.customerProfile.update({ where: { id: profileId }, data: { trustedPayLater: true } }))
        const slot = {
          activityId: SQUASH,
          startsAt: jihAt(D, '9:00').toISOString(),
          minutes: 60,
          courts: [KURT_4, KURT_5].map((resourceId) => ({ resourceId, addOns: [] })),
        }
        const server = app.getHttpServer()
        const quote = await request(server)
          .post(jihUrl(`/${PRICING_PATH}/${DESK_QUOTES_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({ ...slot, customerProfileId: profileId })
          .expect(200)
        const created = await request(server)
          .post(jihUrl(RECEPTION_BOOKINGS))
          .set(getAuthHeader('test-reception'))
          .send({
            ...slot,
            customerProfileId: profileId,
            payment: 'pay_later',
            expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
          })
          .expect(201)
        return {
          first: created.body as { id: string; orderId: string; siblings: { id: string }[] },
          siblingId: (created.body as { siblings: { id: string }[] }).siblings[0]?.id ?? '',
        }
      }
      const COURT_LINES = [{ kind: 'court_time', revision: 0, amountMinor: 30_000 }]
      const MOVED_LINES = [
        { kind: 'court_time', revision: 0, amountMinor: 30_000 },
        { kind: 'reversal', revision: 1, amountMinor: -30_000 },
        { kind: 'court_time', revision: 1, amountMinor: 40_000 },
      ]

      it('moves it after the sibling was cancelled: the charge covers the live court, the sibling stays as it is', async () => {
        const { first, siblingId } = await twoCourts()
        const cancel = await request(app.getHttpServer())
          .post(STAFF_CANCEL(first.id))
          .set(getAuthHeader('test-reception'))
          .send({ expectedFeeMinor: 0, expectedVersion: 0 })
        expect(cancel.status).toBe(200)

        const panel = await request(app.getHttpServer())
          .get(jihUrl(`${RECEPTION_BOOKINGS}/${siblingId}`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
        expect(panel.body.actions.move).toEqual({ allowed: true, reason: null })
        // The cancelled court is no longer among the panel's siblings.
        expect(panel.body.siblings).toEqual([])

        const to = jihAt(D, '18:00')
        const { preview, move } = await previewAndMove(siblingId, { resourceId: KURT_5, startsAt: to }, 0)
        expect(preview.body).toMatchObject({ allowed: true, fromTotalMinor: 30_000, toTotalMinor: 40_000 })
        expect({ status: move.status, total: move.body.totalMinor, payment: move.body.payment }).toEqual({
          status: 200,
          total: 40_000,
          payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 40_000 },
        })
        expect(await orderOf(first.orderId)).toEqual({
          status: 'open',
          // Σ the live court alone, due at its new end.
          dueParts: [{ purpose: 'charge', amountMinor: 40_000, dueAt: plusHours(to, 1) }],
          bookings: [
            { resourceId: KURT_4, status: 'cancelled', orderLines: COURT_LINES },
            { resourceId: KURT_5, status: 'confirmed_unpaid', orderLines: MOVED_LINES },
          ],
        })
      })

      it("moves it after the sibling's no-show with a fee: the fee part and line stay, and the last live end is due", async () => {
        const { first, siblingId } = await twoCourts()
        const feeDue = jihAt(D, '9:30')
        await onJih(async (tx) => {
          await tx.booking.update({ where: { id: first.id }, data: { status: 'no_show' } })
          await tx.orderLine.create({
            data: {
              centreId: JIH,
              orderId: first.orderId,
              bookingId: first.id,
              kind: 'no_show_fee',
              quantity: 1,
              unitPriceMinor: 15_000,
              amountMinor: 15_000,
              vatRateBp: 2100,
            },
          })
          await tx.orderDuePart.create({
            data: {
              centreId: JIH,
              orderId: first.orderId,
              seq: 2,
              purpose: 'fee',
              amountMinor: 15_000,
              dueAt: feeDue,
            },
          })
        })

        const to = jihAt(D, '18:00')
        const { move } = await previewAndMove(siblingId, { resourceId: KURT_5, startsAt: to }, 0)
        expect(move.status).toBe(200)
        expect(await orderOf(first.orderId)).toEqual({
          status: 'open',
          dueParts: [
            { purpose: 'charge', amountMinor: 40_000, dueAt: plusHours(to, 1) },
            { purpose: 'fee', amountMinor: 15_000, dueAt: feeDue },
          ],
          bookings: [
            {
              resourceId: KURT_4,
              status: 'no_show',
              orderLines: [...COURT_LINES, { kind: 'no_show_fee', revision: 0, amountMinor: 15_000 }],
            },
            { resourceId: KURT_5, status: 'confirmed_unpaid', orderLines: MOVED_LINES },
          ],
        })
      })

      it('with both courts live the charge still covers both', async () => {
        const { first, siblingId } = await twoCourts()
        const { move } = await previewAndMove(siblingId, { resourceId: KURT_5, startsAt: jihAt(D, '18:00') }, 0)
        expect(move.status).toBe(200)
        expect((await orderOf(first.orderId)).dueParts).toEqual([
          { purpose: 'charge', amountMinor: 70_000, dueAt: plusHours(jihAt(D, '18:00'), 1) },
        ])
      })
    })

    it("tells the watchers of the freed time only, never the booker's own watch", async () => {
      const watch = (customerProfileId: string, part: 'afternoon' | 'evening') =>
        onJih((tx) =>
          tx.bookingWatch.create({
            data: {
              centreId: JIH,
              customerProfileId,
              activityId: CATALOGUE_IDS.activities.squash,
              date: fromLocalDate(D),
              part,
            },
          }),
        )
      const afternoon = await watch(PEOPLE_IDS.jihCustomer, 'afternoon')
      const evening = await watch(PEOPLE_IDS.evaSvobodova, 'evening')
      try {
        // 16:00–17:00 → 16:30–17:30 on the same court frees 16:00–16:30 (afternoon), not the evening.
        const shifted = await booking(jihAt(D, '16:00'))
        await previewAndMove(shifted.bookingId, { resourceId: KURT_4, startsAt: jihAt(D, '16:30') }, 0)
        expect((await outbox(shifted.bookingId)).map((row) => row.dedupeKey)).toEqual([
          `booking_moved:${shifted.bookingId}:1`,
          `watch_slot_free:${afternoon.id}:${shifted.bookingId}:0`,
        ])
        // The freed part, not the booking's new time.
        expect((await outbox(shifted.bookingId))[1]?.payload).toEqual({
          watchId: afternoon.id,
          bookingId: shifted.bookingId,
          resourceId: KURT_4,
          startsAt: jihAt(D, '16:00').toISOString(),
          endsAt: jihAt(D, '16:30').toISOString(),
        })
        // To another court: the whole old window is free.
        const away = await booking(jihAt(D, '19:00'))
        await previewAndMove(away.bookingId, { resourceId: KURT_5, startsAt: jihAt(D, '20:00') }, 0)
        expect((await outbox(away.bookingId)).map((row) => row.dedupeKey)).toEqual([
          `booking_moved:${away.bookingId}:1`,
          `watch_slot_free:${evening.id}:${away.bookingId}:0`,
        ])
      } finally {
        await onJih((tx) => tx.bookingWatch.deleteMany({ where: { id: { in: [afternoon.id, evening.id] } } }))
      }
    })

    it('tells a watcher again when a booking moved out and back is then cancelled (notifications design §7.3)', async () => {
      const watch = await onJih((tx) =>
        tx.bookingWatch.create({
          data: {
            centreId: JIH,
            customerProfileId: PEOPLE_IDS.evaSvobodova,
            activityId: SQUASH,
            date: fromLocalDate(D),
            part: 'evening',
          },
        }),
      )
      try {
        const { bookingId } = await booking(jihAt(D, '19:00'))
        const out = await previewAndMove(bookingId, { resourceId: KURT_5, startsAt: jihAt(D, '19:00') }, 0)
        expect(out.move.status).toBe(200)
        const back = await previewAndMove(bookingId, { resourceId: KURT_4, startsAt: jihAt(D, '19:00') }, 1)
        expect(back.move.status).toBe(200)
        const cancelled = await request(app.getHttpServer())
          .post(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${CANCEL_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({ expectedFeeMinor: 0, expectedVersion: 2 })
        expect(cancelled.status).toBe(200)
        const window = { startsAt: jihAt(D, '19:00').toISOString(), endsAt: jihAt(D, '20:00').toISOString() }
        const base = { watchId: watch.id, bookingId, ...window }
        const rows = (await outbox(bookingId)).filter((row) => row.kind === 'watch_slot_free')
        expect(rows.map((row) => ({ key: row.dedupeKey, payload: row.payload }))).toEqual([
          { key: `watch_slot_free:${watch.id}:${bookingId}:0`, payload: { ...base, resourceId: KURT_4 } },
          { key: `watch_slot_free:${watch.id}:${bookingId}:1`, payload: { ...base, resourceId: KURT_5 } },
          { key: `watch_slot_free:${watch.id}:${bookingId}:2`, payload: { ...base, resourceId: KURT_4 } },
        ])
      } finally {
        await onJih((tx) => tx.bookingWatch.deleteMany({ where: { id: watch.id } }))
      }
    })
  })
})
