import { HttpStatus, INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ErrorCodeEnum } from '../../src/common/dto/error.dto'
import { AppException } from '../../src/common/exceptions/app.exception'
import { outboxRow } from '../../src/notifications/outbox'
import { Quote, QuoteLine, QuoteSlot } from '../../src/pricing/engine/pricing.types'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { linesFromQuote, OrderLineDraft, OrdersService } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { createTestApp } from '../create-app'
import { inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const CUSTOMER = PEOPLE_IDS.jihCustomer
const DEBT = PEOPLE_IDS.jihDebt
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
const LIST = '00000000-0000-4000-8000-00000000a001'
const ROW = '00000000-0000-4000-8000-00000000a002'
const GROUP = '00000000-0000-4000-8000-00000000a003'
const ADD_ON = '00000000-0000-4000-8000-00000000a004'
const NOW = new Date('2041-03-01T12:00:00.000Z')
/** The fixture holds' expiry: still live at `NOW`. */
const HOLD_UNTIL = new Date(NOW.getTime() + 15 * 60_000)
const at = (iso: string): Date => new Date(`2041-03-${iso}:00.000Z`)

const band = { weekdays: [1, 2, 3, 4, 5], publicHoliday: false, startMinute: 900, endMinute: 1320 }
const amounts = (amountMinor: number) => ({ unitPriceMinor: amountMinor, amountMinor, vatRateBp: 2100 })

/** A quote with the given lines and slots; the trace and totals are filler (linesFromQuote reads lines and slots). */
function quoteOf(lines: QuoteLine[], slots: QuoteSlot[]): Quote {
  const totalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0)
  return {
    currency: 'CZK',
    totalMinor,
    regularTotalMinor: totalMinor,
    lines,
    vat: [{ rateBp: 2100, grossMinor: totalMinor, vatMinor: 0 }],
    slots,
    appliedGroupIds: [GROUP],
    trace: {
      v: 1,
      quotedAt: NOW.toISOString(),
      timezone: 'Europe/Prague',
      currency: 'CZK',
      activityId: SQUASH,
      resource: { id: KURT_4, surface: null, indoor: true, floodlights: false },
      holidays: [],
      memberships: [],
      slots: [],
      surcharges: [],
      addOns: [],
      lines: [],
      totals: { totalMinor, regularTotalMinor: totalMinor, vat: [] },
    },
    fingerprint: '0'.repeat(64),
    quotedAt: NOW,
  }
}

const slot = (startsAt: Date, minutes: number, amountMinor: number): QuoteSlot => ({
  startsAt,
  endsAt: new Date(startsAt.getTime() + minutes * 60_000),
  amountMinor,
  groupId: GROUP,
})

/**
 * Customer-booking T1 foundations (design §2.3, §7.1): the order lines a quote becomes (pricing design §6.4), the
 * draft order's life (create, replace while held, fee, cancel), the interim settlement's v1 answers, the outbox row
 * and a new centre's default rules. Run against the real AppModule on PGlite.
 */
describe('Booking foundations (customer-booking T1)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let orders: OrdersService
  let settlement: Settlement
  let policyId: string

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    orders = app.get(OrdersService)
    settlement = app.get<Settlement>(SETTLEMENT)
    policyId = await inJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({
        where: { centreId: JIH, archivedAt: null },
        select: { id: true },
      })
      return policy.id
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const charge = (amountMinor: number, dueAt: Date) => ({ purpose: 'charge' as const, amountMinor, dueAt })
  const fee = (amountMinor: number, dueAt: Date) => ({ purpose: 'fee' as const, amountMinor, dueAt })

  /** An order (createDraft) with a Squash Kurt 4 booking in `status`, its lines written by replaceDraft while held. */
  async function bookingOrder(
    tx: OwnerTx,
    profileId: string,
    window: [Date, Date],
    lines: (bookingId: string) => OrderLineDraft[],
  ) {
    const part = charge(40_000, window[1])
    const order = await orders.createDraft(tx, {
      centreId: JIH,
      payerProfileId: profileId,
      currency: 'CZK',
      createdByStaffId: null,
      part,
      updatedBy: null,
    })
    const booking = await tx.booking.create({
      data: {
        centreId: JIH,
        resourceId: KURT_4,
        activityId: SQUASH,
        orderId: order.id,
        bookerProfileId: profileId,
        cancellationPolicyId: policyId,
        status: 'held',
        source: 'online',
        startsAt: window[0],
        endsAt: window[1],
        holdExpiresAt: HOLD_UNTIL,
        qrToken: randomBytes(32).toString('base64url'),
      },
      select: { id: true },
    })
    await orders.replaceDraft(tx, order.id, { lines: lines(booking.id), part, updatedBy: null, now: NOW })
    return { orderId: order.id, bookingId: booking.id }
  }

  const courtLine = (bookingId: string, amountMinor: number): OrderLineDraft => ({
    kind: 'court_time',
    bookingId,
    addOnId: null,
    priceListId: null,
    priceRowId: null,
    customerGroupId: null,
    label: null,
    quantity: 60,
    ...amounts(amountMinor),
  })
  const feeLine = (bookingId: string, amountMinor: number): OrderLineDraft => ({
    ...courtLine(bookingId, amountMinor),
    kind: 'cancellation_fee',
    quantity: 1,
  })

  const confirm = (tx: OwnerTx, bookingId: string, status: 'confirmed_unpaid' | 'confirmed_paid') =>
    Promise.all([
      tx.booking.update({ where: { id: bookingId }, data: { status, holdExpiresAt: null } }),
      tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId,
          kind: 'status_changed',
          fromStatus: 'held',
          toStatus: status,
          actorKind: 'customer',
        },
      }),
    ])

  describe('linesFromQuote (pricing design §6.4)', () => {
    it('makes one line per quote line, with the quantity, ids and label each kind carries', () => {
      const start = at('02T15:00')
      const quote = quoteOf(
        [
          {
            kind: 'court_time',
            priceListId: LIST,
            priceRowId: ROW,
            groupId: GROUP,
            band,
            startsAt: start,
            endsAt: at('02T16:00'),
            minutes: 60,
            unit: 'per_hour',
            ...amounts(40_000),
          },
          {
            kind: 'court_time',
            priceListId: LIST,
            priceRowId: null,
            groupId: GROUP,
            band,
            startsAt: at('02T16:00'),
            endsAt: at('02T17:00'),
            minutes: 60,
            unit: 'per_slot',
            unitPriceMinor: 10_000,
            amountMinor: 20_000,
            vatRateBp: 2100,
          },
          {
            kind: 'surcharge',
            priceListId: LIST,
            surchargeId: 7,
            name: 'Osvětlení',
            unit: 'per_hour',
            minutes: 90,
            ...amounts(7_500),
          },
          {
            kind: 'surcharge',
            priceListId: LIST,
            surchargeId: null,
            name: 'Úklid',
            unit: 'per_booking',
            minutes: null,
            ...amounts(5_000),
          },
          {
            kind: 'add_on',
            addOnId: ADD_ON,
            name: 'Zapůjčení rakety',
            unit: 'per_booking',
            quantity: 2,
            unitPriceMinor: 5_000,
            amountMinor: 10_000,
            vatRateBp: 2100,
          },
          {
            // Per hour: the engine prices 2 balls x 90 booked minutes at 40 Kč an hour; the line keeps the add-on quantity.
            kind: 'add_on',
            addOnId: ADD_ON,
            name: 'Míčky',
            unit: 'per_hour',
            quantity: 2,
            unitPriceMinor: 4_000,
            amountMinor: 12_000,
            vatRateBp: 2100,
          },
        ],
        [
          slot(start, 30, 20_000),
          slot(at('02T15:30'), 30, 20_000),
          slot(at('02T16:00'), 30, 10_000),
          slot(at('02T16:30'), 30, 10_000),
        ],
      )
      const none = { addOnId: null, priceListId: null, priceRowId: null, customerGroupId: null, label: null }
      expect(linesFromQuote(quote, 'b-1')).toEqual([
        {
          ...none,
          kind: 'court_time',
          bookingId: 'b-1',
          priceListId: LIST,
          priceRowId: ROW,
          customerGroupId: GROUP,
          quantity: 60,
          ...amounts(40_000),
        },
        {
          ...none,
          kind: 'court_time',
          bookingId: 'b-1',
          priceListId: LIST,
          customerGroupId: GROUP,
          quantity: 2,
          unitPriceMinor: 10_000,
          amountMinor: 20_000,
          vatRateBp: 2100,
        },
        {
          ...none,
          kind: 'surcharge',
          bookingId: 'b-1',
          priceListId: LIST,
          label: 'Osvětlení',
          quantity: 90,
          ...amounts(7_500),
        },
        {
          ...none,
          kind: 'surcharge',
          bookingId: 'b-1',
          priceListId: LIST,
          label: 'Úklid',
          quantity: 1,
          ...amounts(5_000),
        },
        {
          ...none,
          kind: 'add_on',
          bookingId: 'b-1',
          addOnId: ADD_ON,
          label: 'Zapůjčení rakety',
          quantity: 2,
          unitPriceMinor: 5_000,
          amountMinor: 10_000,
          vatRateBp: 2100,
        },
        {
          ...none,
          kind: 'add_on',
          bookingId: 'b-1',
          addOnId: ADD_ON,
          label: 'Míčky',
          quantity: 2,
          unitPriceMinor: 4_000,
          amountMinor: 12_000,
          vatRateBp: 2100,
        },
      ])
    })
  })

  describe('OrdersService', () => {
    it('createDraft opens an order with one due part; replaceDraft writes the lines while the booking is held', async () => {
      const { orderId, bookingId } = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('03T10:00'), at('03T11:00')], (id) => [courtLine(id, 40_000)]),
      )
      await inJih((tx) =>
        orders.replaceDraft(tx, orderId, {
          lines: [courtLine(bookingId, 40_000), { ...courtLine(bookingId, 5_000), kind: 'add_on', quantity: 1 }],
          part: charge(45_000, at('03T11:00')),
          updatedBy: null,
          now: NOW,
        }),
      )
      const order = await inJih((tx) =>
        tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: {
            status: true,
            currency: true,
            customerProfileId: true,
            lines: { select: { kind: true, amountMinor: true, bookingId: true }, orderBy: { id: 'asc' } },
            dueParts: { select: { seq: true, purpose: true, amountMinor: true, dueAt: true } },
          },
        }),
      )
      expect(order).toEqual({
        status: 'open',
        currency: 'CZK',
        customerProfileId: CUSTOMER,
        lines: [
          { kind: 'court_time', amountMinor: 40_000, bookingId },
          { kind: 'add_on', amountMinor: 5_000, bookingId },
        ],
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 45_000, dueAt: at('03T11:00') }],
      })
    })

    it('replaceDraft refuses once the booking is confirmed, and for an order without a booking (409 BOOKING_NOT_HELD)', async () => {
      const { orderId, bookingId } = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('04T10:00'), at('04T11:00')], (id) => [courtLine(id, 40_000)]),
      )
      await inJih((tx) => confirm(tx, bookingId, 'confirmed_unpaid'))
      const replace = (id: string) =>
        inJih((tx) => orders.replaceDraft(tx, id, { lines: [], part: charge(0, NOW), updatedBy: null, now: NOW }))
      const error = await replace(orderId).catch((err: unknown) => err)
      expect(error).toBeInstanceOf(AppException)
      const refused = error as AppException
      expect({ status: refused.getStatus(), code: refused.code, message: refused.message }).toEqual({
        status: HttpStatus.CONFLICT,
        code: ErrorCodeEnum.BOOKING_NOT_HELD,
        message: 'The order of a booking can be changed only while the booking is held.',
      })
      const empty = await inJih((tx) =>
        orders.createDraft(tx, {
          centreId: JIH,
          payerProfileId: CUSTOMER,
          currency: 'CZK',
          createdByStaffId: null,
          part: charge(0, NOW),
          updatedBy: null,
        }),
      )
      await expect(replace(empty.id)).rejects.toMatchObject({ code: ErrorCodeEnum.BOOKING_NOT_HELD })
      // The confirmed lines are untouched (PRC-7).
      const lines = await inJih((tx) => tx.orderLine.count({ where: { orderId } }))
      expect(lines).toBe(1)
    })

    it('replaceDraft refuses a hold whose time ran out, even before the sweep wrote it (409 BOOKING_NOT_HELD)', async () => {
      const { orderId } = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('04T12:00'), at('04T13:00')], (id) => [courtLine(id, 40_000)]),
      )
      const replace = (now: Date) =>
        inJih((tx) => orders.replaceDraft(tx, orderId, { lines: [], part: charge(0, NOW), updatedBy: null, now }))
      await expect(replace(HOLD_UNTIL)).rejects.toMatchObject({ code: ErrorCodeEnum.BOOKING_NOT_HELD })
      expect(await inJih((tx) => tx.orderLine.count({ where: { orderId } }))).toBe(1)
      await expect(replace(new Date(HOLD_UNTIL.getTime() - 1))).resolves.toBeUndefined()
    })

    it('addFee refuses any line but a fee, and the order of a held booking (409 CONFLICT)', async () => {
      const { orderId, bookingId } = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('05T14:00'), at('05T15:00')], (id) => [courtLine(id, 40_000)]),
      )
      const add = (line: OrderLineDraft) =>
        inJih((tx) => orders.addFee(tx, orderId, { line, part: fee(1_000, NOW), updatedBy: null }))
      await expect(add(feeLine(bookingId, 1_000))).rejects.toMatchObject({
        code: ErrorCodeEnum.CONFLICT,
        message: 'A fee is added only to the order of a confirmed booking.',
      })
      await inJih((tx) => confirm(tx, bookingId, 'confirmed_unpaid'))
      await expect(add(courtLine(bookingId, 1_000))).rejects.toMatchObject({
        code: ErrorCodeEnum.CONFLICT,
        message: 'Only a cancellation or no-show fee is added.',
      })
      const counts = await inJih(async (tx) => [
        await tx.orderLine.count({ where: { orderId } }),
        await tx.orderDuePart.count({ where: { orderId } }),
      ])
      expect(counts).toEqual([1, 1])
      // An ended hold (expired) never had a confirmed price either (review L3); a cancelled booking may take its fee.
      const ended = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('05T16:00'), at('05T17:00')], (id) => [courtLine(id, 40_000)]),
      )
      await inJih((tx) => tx.booking.update({ where: { id: ended.bookingId }, data: { status: 'expired' } }))
      await expect(
        inJih((tx) =>
          orders.addFee(tx, ended.orderId, { line: feeLine(ended.bookingId, 1_000), part: null, updatedBy: null }),
        ),
      ).rejects.toMatchObject({ code: ErrorCodeEnum.CONFLICT })
      await inJih((tx) => tx.booking.update({ where: { id: ended.bookingId }, data: { status: 'cancelled' } }))
      await expect(
        inJih((tx) =>
          orders.addFee(tx, ended.orderId, { line: feeLine(ended.bookingId, 1_000), part: null, updatedBy: null }),
        ),
      ).resolves.toEqual({ duePartId: null })
    })

    it('addFee adds the fee line and the next due part (or none); cancel closes an open order only', async () => {
      const { orderId, bookingId } = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('05T10:00'), at('05T11:00')], (id) => [courtLine(id, 40_000)]),
      )
      await inJih((tx) => confirm(tx, bookingId, 'confirmed_unpaid'))
      const withPart = await inJih((tx) =>
        orders.addFee(tx, orderId, { line: feeLine(bookingId, 20_000), part: fee(20_000, NOW), updatedBy: null }),
      )
      const without = await inJih((tx) =>
        orders.addFee(tx, orderId, { line: feeLine(bookingId, 1_000), part: null, updatedBy: null }),
      )
      expect(without).toEqual({ duePartId: null })
      const parts = await inJih((tx) =>
        tx.orderDuePart.findMany({
          where: { orderId },
          orderBy: { seq: 'asc' },
          select: { id: true, seq: true, purpose: true },
        }),
      )
      expect(parts).toEqual([
        { id: expect.any(String), seq: 1, purpose: 'charge' },
        { id: withPart.duePartId, seq: 2, purpose: 'fee' },
      ])
      await inJih((tx) => orders.cancel(tx, orderId, null))
      await inJih((tx) => tx.order.update({ where: { id: orderId }, data: { status: 'settled' } }))
      await inJih((tx) => orders.cancel(tx, orderId, null))
      const status = await inJih((tx) =>
        tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } }),
      )
      expect(status).toEqual({ status: 'settled' })
      const open = await inJih((tx) =>
        bookingOrder(tx, CUSTOMER, [at('05T12:00'), at('05T13:00')], (id) => [courtLine(id, 40_000)]),
      )
      const orderOf = (id: string) =>
        inJih((tx) => tx.order.findUniqueOrThrow({ where: { id }, select: { status: true, updatedBy: true } }))
      // Design §18.5: an order with a booking still active stays open; once every booking ended, it is cancelled.
      await inJih((tx) => orders.cancel(tx, open.orderId, 'actor-account'))
      expect(await orderOf(open.orderId)).toEqual({ status: 'open', updatedBy: null })
      await inJih((tx) => tx.booking.update({ where: { id: open.bookingId }, data: { status: 'expired' } }))
      await inJih((tx) => orders.cancel(tx, open.orderId, 'actor-account'))
      expect(await orderOf(open.orderId)).toEqual({ status: 'cancelled', updatedBy: 'actor-account' })
    })
  })

  describe('InterimSettlement (design §7.1, v1)', () => {
    it('settles only a booking that reached confirmed_paid, by its own price lines (fees excluded)', async () => {
      const [unpaid, paid] = await inJih(async (tx) => [
        await bookingOrder(tx, CUSTOMER, [at('06T10:00'), at('06T11:00')], (id) => [courtLine(id, 40_000)]),
        await bookingOrder(tx, CUSTOMER, [at('06T12:00'), at('06T13:00')], (id) => [
          courtLine(id, 40_000),
          { ...courtLine(id, 5_000), kind: 'surcharge', quantity: 60 },
        ]),
      ])
      await inJih(async (tx) => {
        await confirm(tx, unpaid.bookingId, 'confirmed_unpaid')
        await confirm(tx, paid.bookingId, 'confirmed_paid')
        await orders.addFee(tx, paid.orderId, { line: feeLine(paid.bookingId, 10_000), part: null, updatedBy: null })
      })
      const settled = await inJih((tx) => settlement.settled(tx, [unpaid.orderId, paid.orderId, LIST]))
      expect([...settled.entries()]).toEqual([
        [unpaid.orderId, 0],
        [paid.orderId, 45_000],
        [LIST, 0],
      ])
      expect(await inJih((tx) => settlement.settled(tx, []))).toEqual(new Map())
      // Design §18.5: per booking, the same rule (a booking's own price lines once it reached confirmed_paid).
      const byBooking = await inJih((tx) => settlement.settledByBooking(tx, [unpaid.bookingId, paid.bookingId]))
      expect([...byBooking.entries()]).toEqual([
        [unpaid.bookingId, 0],
        [paid.bookingId, 45_000],
      ])
      expect(await inJih((tx) => settlement.settledByBooking(tx, []))).toEqual(new Map())
    })

    it('owes only fee due parts past due, less what their order settled; charge parts never count', async () => {
      const owed = () => inJih((tx) => settlement.owedPastDue(tx, DEBT, NOW))
      expect(await owed()).toBe(0)
      const late = await inJih(async (tx) => {
        const created = await bookingOrder(tx, DEBT, [at('01T08:00'), at('01T08:30')], (id) => [courtLine(id, 15_000)])
        await confirm(tx, created.bookingId, 'confirmed_unpaid')
        return created
      })
      expect(await owed()).toBe(0) // a played pay-later charge is not debt before desk payments (§1.1)
      await inJih((tx) =>
        orders.addFee(tx, late.orderId, {
          line: { ...feeLine(late.bookingId, 15_000), kind: 'no_show_fee' },
          part: fee(15_000, at('01T08:30')),
          updatedBy: null,
        }),
      )
      expect(await owed()).toBe(15_000)
      await inJih(async (tx) => {
        const future = await bookingOrder(tx, DEBT, [at('09T08:00'), at('09T09:00')], (id) => [courtLine(id, 30_000)])
        await confirm(tx, future.bookingId, 'confirmed_unpaid')
        await orders.addFee(tx, future.orderId, {
          line: feeLine(future.bookingId, 7_500),
          part: fee(7_500, at('09T09:00')),
          updatedBy: null,
        })
        // A paid booking's fee is covered by what it settled: no debt (the seeded paid no-show).
        const paid = await bookingOrder(tx, DEBT, [at('01T10:00'), at('01T11:00')], (id) => [courtLine(id, 40_000)])
        await confirm(tx, paid.bookingId, 'confirmed_paid')
        await orders.addFee(tx, paid.orderId, {
          line: { ...feeLine(paid.bookingId, 40_000), kind: 'no_show_fee' },
          part: fee(40_000, at('01T11:00')),
          updatedBy: null,
        })
      })
      expect(await owed()).toBe(15_000) // the future fee is not due yet; the paid one is covered
      // The test customer owes the unpaid late-cancellation fee of the addFee case only (its 1 000 fee had no part).
      expect(await inJih((tx) => settlement.owedPastDue(tx, CUSTOMER, NOW))).toBe(20_000)
    })

    it('holds no credit, refuses every refund of money and posts nothing', async () => {
      await inJih(async (tx) => {
        expect(await settlement.creditBalance(tx, CUSTOMER)).toBe(0)
        expect(await settlement.refund(tx, { orderId: LIST, bookingId: LIST, amountMinor: 1, target: 'credit' })).toBe(
          'unsupported',
        )
        expect(await settlement.refund(tx, { orderId: LIST, bookingId: LIST, amountMinor: 0, target: 'credit' })).toBe(
          'done',
        )
        const ask = (amountMinor: number) =>
          settlement.canRefund(tx, { orderId: LIST, bookingId: LIST, amountMinor, target: 'credit' })
        expect([await ask(1), await ask(0)]).toEqual([false, true])
        await expect(settlement.bookingConfirmed(tx, { orderId: LIST, totalMinor: 1 })).resolves.toBeUndefined()
        await expect(
          settlement.bookingCancelled(tx, {
            orderId: LIST,
            bookingId: LIST,
            feeMinor: 0,
            refundMinor: 0,
            feeDuePartId: null,
          }),
        ).resolves.toBeUndefined()
      })
    })
  })

  describe('outboxRow', () => {
    it('builds the dedupe key from the kind and ids, so a second write of the same event is skipped', async () => {
      const row = outboxRow({
        centreId: JIH,
        recipientProfileId: CUSTOMER,
        language: 'cs',
        kind: 'watch_slot_free',
        dedupeIds: ['w-1', 'b-1', '3'],
        payload: { watchId: 'w-1', bookingId: 'b-1' },
        sendAfter: NOW,
      })
      expect(row).toEqual({
        centreId: JIH,
        recipientProfileId: CUSTOMER,
        kind: 'watch_slot_free',
        language: 'cs',
        dedupeKey: 'watch_slot_free:w-1:b-1:3',
        payload: { watchId: 'w-1', bookingId: 'b-1' },
        sendAfter: NOW,
      } satisfies Prisma.NotificationOutboxCreateManyInput)
      const written = await inJih(async (tx) => [
        await tx.notificationOutbox.createMany({ data: [row], skipDuplicates: true }),
        await tx.notificationOutbox.createMany({ data: [row], skipDuplicates: true }),
      ])
      expect(written.map((r) => r.count)).toEqual([1, 0])
      const stored = await inJih((tx) =>
        tx.notificationOutbox.findMany({
          where: { dedupeKey: row.dedupeKey },
          select: { status: true, payload: true },
        }),
      )
      expect(stored).toEqual([{ status: 'pending', payload: { watchId: 'w-1', bookingId: 'b-1' } }])
    })
  })
})
