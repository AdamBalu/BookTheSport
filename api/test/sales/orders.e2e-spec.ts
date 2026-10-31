import { HttpStatus } from '@nestjs/common'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { ErrorCodeEnum } from '../../src/common/dto/error.dto'
import { AppException } from '../../src/common/exceptions/app.exception'
import {
  currentPriceLines,
  OrderLineDraft,
  OrdersService,
  PRICE_LINE_KINDS,
  reversalOf,
  TOTAL_LINE_KINDS,
} from '../../src/sales/orders/orders.service'
import { ownerBooking } from '../utils/booking.utils'
import { at, JIH, lineOf, OrderFixtures, orderFixtures } from './order-fixtures'

/**
 * Reception-calendar T1 (design §2.4, §7.1, §8.2): the confirmed booking's lines are append-only. `writeConfirmed`
 * writes revision 0 of a booking created confirmed, `appendRevision` appends a move's reversals and next revision,
 * `replanCharge` re-plans the single charge part in place; each refuses what would break that. Real AppModule on PGlite.
 */
describe('OrdersService (reception-calendar T1)', () => {
  let f: OrderFixtures
  let orders: OrdersService

  beforeAll(async () => {
    f = await orderFixtures()
    orders = f.orders
  })

  afterAll(async () => {
    await f.app.close()
  })

  const refusal = async (promise: Promise<unknown>) => {
    const error = await promise.catch((err: unknown) => err)
    expect(error).toBeInstanceOf(AppException)
    const refused = error as AppException
    return { status: refused.getStatus(), code: refused.code, message: refused.message }
  }
  const conflict = (message: string) => ({ status: HttpStatus.CONFLICT, code: ErrorCodeEnum.CONFLICT, message })

  const linesOf = (orderId: string) =>
    f.inJih((tx) =>
      tx.orderLine.findMany({
        where: { orderId },
        select: { kind: true, revision: true, label: true, quantity: true, unitPriceMinor: true, amountMinor: true },
        orderBy: { id: 'asc' },
      }),
    )
  const partsOf = (orderId: string) =>
    f.inJih((tx) =>
      tx.orderDuePart.findMany({
        where: { orderId },
        select: { seq: true, purpose: true, amountMinor: true, dueAt: true, updatedBy: true },
        orderBy: { seq: 'asc' },
      }),
    )

  describe('kind lists and pure helpers', () => {
    it('PRICE_LINE_KINDS are a booking price; TOTAL_LINE_KINDS add the reversal; fees are in neither', () => {
      expect(PRICE_LINE_KINDS).toEqual(['court_time', 'surcharge', 'add_on', 'discount', 'imported'])
      expect(TOTAL_LINE_KINDS).toEqual(['court_time', 'surcharge', 'add_on', 'discount', 'imported', 'reversal'])
    })

    it('reversalOf negates the amounts and keeps the label, quantity, VAT and references', () => {
      const line: OrderLineDraft = { ...lineOf('b-1', 'surcharge', 5_000, 1), addOnId: 'a-1', priceListId: 'p-1' }
      expect(reversalOf(line)).toEqual({
        ...line,
        kind: 'reversal',
        unitPriceMinor: -5_000,
        amountMinor: -5_000,
      })
      // A free line reverses to 0, never -0.
      expect(Object.is(reversalOf(lineOf('b-1', 'add_on', 0, 1)).amountMinor, 0)).toBe(true)
    })

    it('currentPriceLines keeps the price lines of the highest revision, in order', () => {
      const rows = [
        { kind: 'court_time' as const, revision: 0, id: 1 },
        { kind: 'add_on' as const, revision: 0, id: 2 },
        { kind: 'reversal' as const, revision: 1, id: 3 },
        { kind: 'court_time' as const, revision: 1, id: 4 },
        { kind: 'cancellation_fee' as const, revision: 1, id: 5 },
        { kind: 'add_on' as const, revision: 1, id: 6 },
      ]
      expect(currentPriceLines(rows).map((row) => row.id)).toEqual([4, 6])
      expect(currentPriceLines(rows.slice(0, 2)).map((row) => row.id)).toEqual([1, 2])
      expect(currentPriceLines([])).toEqual([])
    })
  })

  describe('writeConfirmed (design §8.2)', () => {
    it('writes revision 0 of a booking created confirmed; refuses a second write and any non-price line', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(2, 9, (id) => [
        lineOf(id, 'court_time', 30_000),
        lineOf(id, 'add_on', 5_000, 2),
      ])
      expect(await linesOf(orderId)).toEqual([
        { kind: 'court_time', revision: 0, label: null, quantity: 60, unitPriceMinor: 30_000, amountMinor: 30_000 },
        { kind: 'add_on', revision: 0, label: null, quantity: 2, unitPriceMinor: 5_000, amountMinor: 5_000 },
      ])
      const write = (lines: OrderLineDraft[]) =>
        f.inJih((tx) => orders.writeConfirmed(tx, orderId, { lines, updatedBy: null }))
      expect(await refusal(write([lineOf(bookingId, 'court_time', 1_000)]))).toEqual(
        conflict('The order already has its lines.'),
      )
      expect(await refusal(write([lineOf(bookingId, 'no_show_fee', 1_000, 1)]))).toEqual(
        conflict('Only price lines are written at confirmation.'),
      )
      expect(await linesOf(orderId)).toHaveLength(2)
    })

    it('refuses the order of a booking that is not confirmed (a hold is replaceDraft’s)', async () => {
      await expect(
        f.confirmedBooking(2, 11, (id) => [lineOf(id, 'court_time', 30_000)], { status: 'held' }),
      ).rejects.toMatchObject({
        code: ErrorCodeEnum.CONFLICT,
        message: 'Lines are written only for the order of a confirmed booking.',
      })
    })
  })

  describe('appendRevision (design §2.4)', () => {
    it('appends the reversals of the current revision and the next revision; Σ total = the current lines', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(3, 9, (id) => [
        lineOf(id, 'court_time', 30_000),
        lineOf(id, 'add_on', 5_000, 1),
      ])
      const current = [lineOf(bookingId, 'court_time', 30_000), lineOf(bookingId, 'add_on', 5_000, 1)]
      await f.inJih((tx) =>
        orders.appendRevision(tx, orderId, {
          bookingId,
          revision: 1,
          reversals: current.map(reversalOf),
          lines: [lineOf(bookingId, 'court_time', 40_000), lineOf(bookingId, 'add_on', 5_000, 1)],
          updatedBy: 'staff-account',
        }),
      )
      const second = [lineOf(bookingId, 'court_time', 40_000), lineOf(bookingId, 'add_on', 5_000, 1)]
      await f.inJih((tx) =>
        orders.appendRevision(tx, orderId, {
          bookingId,
          revision: 2,
          reversals: second.map(reversalOf),
          lines: [lineOf(bookingId, 'court_time', 30_000)],
          updatedBy: 'staff-account',
        }),
      )
      const line = (kind: string, revision: number, amountMinor: number, quantity = 60) => ({
        kind,
        revision,
        label: null,
        quantity,
        unitPriceMinor: amountMinor,
        amountMinor,
      })
      const lines = await linesOf(orderId)
      expect(lines).toEqual([
        line('court_time', 0, 30_000),
        line('add_on', 0, 5_000, 1),
        line('reversal', 1, -30_000),
        line('reversal', 1, -5_000, 1),
        line('court_time', 1, 40_000),
        line('add_on', 1, 5_000, 1),
        line('reversal', 2, -40_000),
        line('reversal', 2, -5_000, 1),
        line('court_time', 2, 30_000),
      ])
      const total = lines.filter((l) => TOTAL_LINE_KINDS.includes(l.kind)).reduce((sum, l) => sum + l.amountMinor, 0)
      expect(total).toBe(30_000)
      expect(currentPriceLines(lines)).toEqual([line('court_time', 2, 30_000)])
      const audit = await f.inJih((tx) =>
        tx.orderLine.count({ where: { orderId, revision: { gt: 0 }, updatedBy: 'staff-account' } }),
      )
      expect(audit).toBe(7)
    })

    it('refuses a skipped or repeated revision, reversals that do not negate the current lines, and foreign lines', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(4, 9, (id) => [lineOf(id, 'court_time', 30_000)])
      const reversal = reversalOf(lineOf(bookingId, 'court_time', 30_000))
      const append = (input: { revision?: number; reversals?: OrderLineDraft[]; lines?: OrderLineDraft[] }) =>
        f.inJih((tx) =>
          orders.appendRevision(tx, orderId, {
            bookingId,
            revision: input.revision ?? 1,
            reversals: input.reversals ?? [reversal],
            lines: input.lines ?? [lineOf(bookingId, 'court_time', 40_000)],
            updatedBy: null,
          }),
        )
      expect(await refusal(append({ revision: 2 }))).toEqual(conflict('A revision follows the current one.'))
      expect(await refusal(append({ revision: 0 }))).toEqual(conflict('A revision follows the current one.'))
      expect(await refusal(append({ reversals: [] }))).toEqual(conflict('The reversals negate the current revision.'))
      expect(await refusal(append({ reversals: [{ ...reversal, amountMinor: -20_000 }] }))).toEqual(
        conflict('The reversals negate the current revision.'),
      )
      expect(await refusal(append({ reversals: [reversal, reversalOf(lineOf(bookingId, 'add_on', 0, 1))] }))).toEqual(
        conflict('The reversals negate the current revision.'),
      )
      expect(await refusal(append({ reversals: [lineOf(bookingId, 'discount', -30_000, 1)] }))).toEqual(
        conflict('A revision reverses with reversal lines of the booking.'),
      )
      expect(await refusal(append({ lines: [lineOf(bookingId, 'no_show_fee', 1_000, 1)] }))).toEqual(
        conflict("A revision's lines are the booking's price lines."),
      )
      expect(await refusal(append({ lines: [lineOf('other-booking', 'court_time', 40_000)] }))).toEqual(
        conflict("A revision's lines are the booking's price lines."),
      )
      await append({})
      expect(await refusal(append({}))).toEqual(conflict('A revision follows the current one.'))
      expect(await linesOf(orderId)).toHaveLength(3)
    })

    it('refuses a booking that is no longer confirmed', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(4, 11, (id) => [lineOf(id, 'court_time', 30_000)])
      await f.inJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { status: 'cancelled' } }))
      const append = f.inJih((tx) =>
        orders.appendRevision(tx, orderId, {
          bookingId,
          revision: 1,
          reversals: [reversalOf(lineOf(bookingId, 'court_time', 30_000))],
          lines: [lineOf(bookingId, 'court_time', 40_000)],
          updatedBy: null,
        }),
      )
      expect(await refusal(append)).toEqual(conflict('A revision is appended only to a confirmed booking.'))
    })
  })

  describe('replanCharge (design §2.4, ERD Choice 61)', () => {
    it('re-plans the single charge part in place: the amount, and the due time only when given', async () => {
      const { orderId } = await f.confirmedBooking(5, 9, (id) => [lineOf(id, 'court_time', 30_000)])
      const [before] = await partsOf(orderId)
      const { duePartId } = await f.inJih((tx) =>
        orders.replanCharge(tx, orderId, { amountMinor: 40_000, dueAt: at(5, 19), updatedBy: 'staff-account' }),
      )
      expect(await partsOf(orderId)).toEqual([
        { seq: 1, purpose: 'charge', amountMinor: 40_000, dueAt: at(5, 19), updatedBy: 'staff-account' },
      ])
      await f.inJih((tx) => orders.replanCharge(tx, orderId, { amountMinor: 35_000, dueAt: null, updatedBy: null }))
      expect(await partsOf(orderId)).toEqual([
        { seq: 1, purpose: 'charge', amountMinor: 35_000, dueAt: at(5, 19), updatedBy: null },
      ])
      const ids = await f.inJih((tx) => tx.orderDuePart.findMany({ where: { orderId }, select: { id: true } }))
      expect(ids).toEqual([{ id: duePartId }])
      expect(before?.dueAt).toEqual(at(5, 10))
    })

    it('re-plans next to a fee part and an ended sibling, which never change; refuses no charge part, a draft and a negative amount', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(6, 9, (id) => [lineOf(id, 'court_time', 30_000)])
      const replan = (id: string) =>
        f.inJih((tx) => orders.replanCharge(tx, id, { amountMinor: 1_000, dueAt: null, updatedBy: null }))
      await f.inJih((tx) =>
        orders.addFee(tx, orderId, {
          line: lineOf(bookingId, 'no_show_fee', 15_000, 1),
          part: { purpose: 'fee', amountMinor: 15_000, dueAt: at(6, 10) },
          updatedBy: null,
        }),
      )
      // A sibling court of the order ended: the charge of the live one is still re-planned.
      await f.inJih(async (tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId: (await tx.order.findUniqueOrThrow({ where: { id: orderId } })).customerProfileId,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          startsAt: at(6, 9),
          endsAt: at(6, 10),
          status: 'cancelled',
          orderId,
        }),
      )
      await replan(orderId)
      expect((await partsOf(orderId)).map((p) => [p.purpose, p.amountMinor])).toEqual([
        ['charge', 1_000],
        ['fee', 15_000],
      ])

      const feeOnly = await f.confirmedBooking(6, 13, (id) => [lineOf(id, 'court_time', 30_000)])
      await f.inJih((tx) =>
        tx.orderDuePart.updateMany({ where: { orderId: feeOnly.orderId }, data: { purpose: 'fee' } }),
      )
      expect(await refusal(replan(feeOnly.orderId))).toEqual(
        conflict('Only an order with one charge part is re-planned.'),
      )

      const held = await f.inJih(async (tx) => {
        const order = await orders.createDraft(tx, {
          centreId: JIH,
          payerProfileId: (await tx.order.findUniqueOrThrow({ where: { id: orderId } })).customerProfileId,
          currency: 'CZK',
          createdByStaffId: null,
          part: { purpose: 'charge', amountMinor: 0, dueAt: at(6, 12) },
          updatedBy: null,
        })
        return order.id
      })
      // An order without a booking (or with a hold) is a draft: replaceDraft's.
      expect(await refusal(replan(held))).toEqual(conflict('Only the charge of a confirmed booking is re-planned.'))

      const other = await f.confirmedBooking(6, 11, (id) => [lineOf(id, 'court_time', 30_000)])
      await expect(
        f.inJih((tx) => orders.replanCharge(tx, other.orderId, { amountMinor: -1, dueAt: null, updatedBy: null })),
      ).rejects.toThrow('A due part amount is a non-negative integer.')
    })
  })
})
