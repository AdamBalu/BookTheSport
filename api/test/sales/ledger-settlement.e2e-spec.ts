import { randomBytes } from 'node:crypto'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { reversalOf } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { OwnerTx } from '../utils/centre.utils'
import { at, JIH, lineOf, OrderFixtures, orderFixtures } from './order-fixtures'

/**
 * Payments design §2.2, §2.3 (T1): every read is a query over the ledger's entries, every hook a posting. Each case of the
 * postings table is checked with its balances. Real AppModule on PGlite, as the owner with the centre set.
 */
describe('LedgerSettlement (payments T1)', () => {
  let f: OrderFixtures
  let settlement: Settlement

  beforeAll(async () => {
    f = await orderFixtures()
    settlement = f.app.get<Settlement>(SETTLEMENT)
  })

  afterAll(async () => {
    await f.app.close()
  })

  const courtTime = (id: string) => [lineOf(id, 'court_time', 30_000)]

  /** Σ the booking's entries on its order account, per due part purpose. */
  const entriesOf = (bookingId: string) =>
    f.inJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { bookingId, account: { kind: 'order' } },
        select: { amountMinor: true, orderDuePart: { select: { purpose: true } } },
      })
      const sum = (purpose: string) =>
        rows.filter((row) => row.orderDuePart?.purpose === purpose).reduce((s, row) => s + Number(row.amountMinor), 0)
      return { charge: sum('charge'), fee: sum('fee') }
    })
  /** What every transaction of the order kept on revenue: credits are negative, so the sign is flipped. */
  const revenueOf = (orderId: string) =>
    f.inJih(async (tx) => {
      const account = await tx.ledgerAccount.findFirstOrThrow({ where: { orderId }, select: { id: true } })
      const entries = await tx.ledgerEntry.findMany({
        where: { accountId: account.id },
        select: { transactionId: true },
      })
      const rows = await tx.ledgerEntry.findMany({
        where: { transactionId: { in: entries.map((e) => e.transactionId) }, account: { kind: 'revenue' } },
        select: { amountMinor: true },
      })
      return 0 - rows.reduce((s, row) => s + Number(row.amountMinor), 0)
    })
  const settledBy = (bookingId: string) =>
    f.inJih(async (tx) => (await settlement.settledByBooking(tx, [bookingId])).get(bookingId))
  const outstandingOf = (bookingId: string) =>
    f.inJih(async (tx) => (await settlement.outstandingByBooking(tx, [bookingId])).get(bookingId))

  /** A second court of the booking's order, one hour later, with its own line, charged as a real order would be. */
  const sibling = (bookingId: string, amountMinor: number) =>
    f.inJih(async (tx) => {
      const first = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })
      const created = await tx.booking.create({
        data: {
          centreId: JIH,
          resourceId: first.resourceId,
          activityId: first.activityId,
          orderId: first.orderId,
          bookerProfileId: first.bookerProfileId,
          cancellationPolicyId: first.cancellationPolicyId,
          status: first.status,
          source: first.source,
          startsAt: first.endsAt,
          endsAt: new Date(first.endsAt.getTime() + 3_600_000),
          payLater: true,
          qrToken: randomBytes(32).toString('base64url'),
        },
        select: { id: true },
      })
      await tx.orderLine.create({
        data: { ...lineOf(created.id, 'court_time', amountMinor), centreId: JIH, orderId: first.orderId },
      })
      const part = await tx.orderDuePart.findFirstOrThrow({
        where: { orderId: first.orderId, purpose: 'charge' },
        select: { id: true },
      })
      await chargeSibling(tx, first.orderId, part.id, created.id, amountMinor)
      return created.id
    })
  const chargeSibling = async (
    tx: OwnerTx,
    orderId: string,
    orderDuePartId: string,
    bookingId: string,
    amountMinor: number,
  ) => {
    const { LedgerService } = await import('../../src/sales/ledger/ledger.service')
    const { adjustmentEntries } = await import('../../src/sales/ledger/posting')
    await f.app.get(LedgerService).post(tx, {
      kind: 'order_charge',
      actor: { kind: 'system', staffId: null },
      occurredAt: new Date(),
      entries: adjustmentEntries(orderId, { orderDuePartId, bookingId }, amountMinor),
    })
  }
  /** The fee line and part `addFee` writes, for what the settlement does not cover. */
  const fee = (orderId: string, bookingId: string, feeMinor: number, owedMinor: number, dueAt: Date) =>
    f.inJih(async (tx) => {
      const { duePartId } = await f.orders.addFee(tx, orderId, {
        line: { ...lineOf(bookingId, 'cancellation_fee', feeMinor), quantity: 1 },
        part: owedMinor > 0 ? { purpose: 'fee', amountMinor: owedMinor, dueAt } : null,
        updatedBy: null,
      })
      return duePartId
    })
  const multiSport = (tx: OwnerTx) =>
    tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' }, select: { id: true } })
  /** A card use, pending or confirmed; a confirmed one posts as the check-in does. */
  const use = (orderId: string, bookingId: string, coveredMinor: number | null) =>
    f.inJih(async (tx) => {
      const { id: providerId } = await multiSport(tx)
      await tx.benefitCardUse.create({
        data: {
          centreId: JIH,
          bookingId,
          providerId,
          cardsDeclared: 2,
          minutesPerCard: 30,
          ...(coveredMinor === null ? {} : { cardsUsed: 1, coveredMinutes: 30, coveredMinor, confirmedAt: at(1, 0) }),
        },
      })
      if (coveredMinor !== null)
        await settlement.benefitCardsConfirmed(tx, { orderId, bookingId, providerId, coveredMinor })
      return providerId
    })

  describe('bookingConfirmed', () => {
    it('posts one entry per booking, charged on the charge part; the sum of the transaction is 0', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(2, 9, courtTime)
      expect(await entriesOf(bookingId)).toEqual({ charge: 30_000, fee: 0 })
      expect(await revenueOf(orderId)).toBe(30_000)
      expect(await settledBy(bookingId)).toBe(0)
      expect(await outstandingOf(bookingId)).toBe(30_000)
    })

    it("refuses a total that is not the sum of its bookings' lines", async () => {
      const { orderId } = await f.confirmedBooking(2, 11, courtTime)
      await f.inJih((tx) =>
        expect(settlement.bookingConfirmed(tx, { orderId, totalMinor: 1 })).rejects.toThrow(
          "An order charge is the sum of its bookings' lines.",
        ),
      )
    })

    it('a held then expired order posts nothing: the charge is written only at confirmation', async () => {
      const held = await f.confirmedBooking(2, 13, courtTime, { endStatus: 'held' })
      const expired = await f.confirmedBooking(2, 15, courtTime, { endStatus: 'expired' })
      const profile = PEOPLE_IDS.jihCustomer
      expect(
        await f.inJih((tx) =>
          tx.ledgerEntry.count({ where: { bookingId: { in: [held.bookingId, expired.bookingId] } } }),
        ),
      ).toBe(0)
      const parts = await f.inJih((tx) => settlement.outstandingPastDue(tx, profile, at(30, 0)))
      expect(parts.map((part) => part.bookingId)).not.toEqual(expect.arrayContaining([expired.bookingId]))
    })
  })

  describe('bookingCancelled: the write-down of §2.3', () => {
    it('unpaid, free: W = T, the booking ends at 0 and revenue keeps nothing', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(3, 9, courtTime)
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 0, refundMinor: 0, feeDuePartId: null }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 0 })
      expect(await revenueOf(orderId)).toBe(0)
      expect(await outstandingOf(bookingId)).toBe(0)
    })

    it('unpaid with a fee: the charge is written down, the fee is the debt and revenue keeps the fee', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(3, 11, courtTime)
      const feeDuePartId = await fee(orderId, bookingId, 15_000, 15_000, at(3, 10))
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 15_000, refundMinor: 0, feeDuePartId }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 15_000 })
      expect(await revenueOf(orderId)).toBe(15_000)
      expect(await settledBy(bookingId)).toBe(0)
      expect(await outstandingOf(bookingId)).toBe(15_000)
    })

    it('paid with the whole total as fee: nothing to write down, no transaction, it reads the fee as settled', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(3, 13, courtTime, { paid: true })
      await fee(orderId, bookingId, 30_000, 0, at(3, 12))
      const count = () => f.inJih((tx) => tx.ledgerEntry.count({ where: { bookingId } }))
      const before = await count()
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 30_000, refundMinor: 0, feeDuePartId: null }),
      )
      expect(await count()).toBe(before)
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 0 })
      expect(await settledBy(bookingId)).toBe(30_000)
      expect(await revenueOf(orderId)).toBe(30_000)
    })

    it('partly paid: W = T − S, D = F − S, and order after = D, revenue kept = F', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(3, 15, courtTime)
      const money = await f.inJih(async (tx) => {
        const { id } = await tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } })
        return id
      })
      await pay(orderId, bookingId, money, 10_000)
      const feeDuePartId = await fee(orderId, bookingId, 15_000, 5_000, at(3, 14))
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 15_000, refundMinor: 0, feeDuePartId }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 5_000 })
      expect(await revenueOf(orderId)).toBe(15_000)
      expect(await outstandingOf(bookingId)).toBe(5_000)
    })

    it('a fixed fee above the total: W = 0, D is the rest, and revenue keeps the whole fee', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(4, 9, courtTime, { paid: true })
      const feeDuePartId = await fee(orderId, bookingId, 45_000, 15_000, at(4, 8))
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 45_000, refundMinor: 0, feeDuePartId }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 15_000 })
      expect(await revenueOf(orderId)).toBe(45_000)
      expect(await outstandingOf(bookingId)).toBe(15_000)
    })

    it('an overpaid booking writes down with the negative sign', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(4, 11, courtTime, { paid: true })
      const part = await f.inJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } }))
      await pay(orderId, bookingId, part.id, 5_000)
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 35_000, refundMinor: 0, feeDuePartId: null }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 0 })
      expect(await revenueOf(orderId)).toBe(35_000)
    })

    it('a fee left as debt without its due part is a programming error', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(4, 13, courtTime)
      await f.inJih((tx) =>
        expect(
          settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 15_000, refundMinor: 0, feeDuePartId: null }),
        ).rejects.toThrow('A fee left as debt needs its due part.'),
      )
    })

    it('a two-court order with one cancelled: its share is written down, no debt, the other court still owes', async () => {
      const { orderId, bookingId: kept } = await f.confirmedBooking(5, 9, courtTime)
      const cancelled = await sibling(kept, 20_000)
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, {
          orderId,
          bookingId: cancelled,
          feeMinor: 0,
          refundMinor: 0,
          feeDuePartId: null,
        }),
      )
      expect(await entriesOf(cancelled)).toEqual({ charge: 0, fee: 0 })
      expect(await entriesOf(kept)).toEqual({ charge: 30_000, fee: 0 })
      // The plan stays (the part still says 500 Kč); the ledger is what is owed: only the kept court, once past due.
      const debt = await f.inJih((tx) => settlement.outstandingPastDue(tx, PEOPLE_IDS.jihCustomer, at(5, 23)))
      const part = await f.inJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } }))
      expect(debt.find((row) => row.duePartId === part.id)).toEqual({
        duePartId: part.id,
        bookingId: kept,
        outstandingMinor: 30_000,
      })
    })
  })

  describe('bookingNoShow', () => {
    it('a played no-show of an unpaid booking: charge written down, fee owed on the fee part', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(6, 9, courtTime)
      const feeDuePartId = await fee(orderId, bookingId, 30_000, 30_000, at(6, 10))
      await f.inJih((tx) =>
        settlement.bookingNoShow(tx, { orderId, bookingId, feeMinor: 30_000, refundMinor: 0, feeDuePartId }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 30_000 })
      expect(await revenueOf(orderId)).toBe(30_000)
    })

    it('a paid no-show at the full fee posts nothing more', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(6, 11, courtTime, { paid: true })
      await f.inJih((tx) =>
        settlement.bookingNoShow(tx, { orderId, bookingId, feeMinor: 30_000, refundMinor: 0, feeDuePartId: null }),
      )
      expect(await entriesOf(bookingId)).toEqual({ charge: 0, fee: 0 })
      expect(await settledBy(bookingId)).toBe(30_000)
    })
  })

  describe('bookingMoved', () => {
    /** Writes the revision the move writes and asks the hook, as `BookingMoveService` does. */
    const move = (orderId: string, bookingId: string, fromMinor: number, toMinor: number) =>
      f.inJih(async (tx) => {
        await f.orders.appendRevision(tx, orderId, {
          bookingId,
          revision: 1,
          reversals: [reversalOf(lineOf(bookingId, 'court_time', fromMinor))],
          lines: [lineOf(bookingId, 'court_time', toMinor)],
          updatedBy: null,
        })
        const { duePartId: chargeDuePartId } = await f.orders.replanCharge(tx, orderId, {
          amountMinor: toMinor,
          dueAt: null,
          updatedBy: null,
        })
        await settlement.bookingMoved(tx, {
          orderId,
          bookingId,
          fromTotalMinor: fromMinor,
          toTotalMinor: toMinor,
          chargeDuePartId,
        })
      })

    it('a paid booking moved up keeps its settled amount and owes the delta; moved down it is overpaid', async () => {
      const up = await f.confirmedBooking(7, 9, courtTime, { paid: true })
      await move(up.orderId, up.bookingId, 30_000, 40_000)
      expect(await settledBy(up.bookingId)).toBe(30_000)
      expect(await entriesOf(up.bookingId)).toEqual({ charge: 10_000, fee: 0 })

      const down = await f.confirmedBooking(7, 11, courtTime, { paid: true })
      await move(down.orderId, down.bookingId, 30_000, 20_000)
      expect(await settledBy(down.bookingId)).toBe(30_000)
      expect(await entriesOf(down.bookingId)).toEqual({ charge: -10_000, fee: 0 })
      expect(await outstandingOf(down.bookingId)).toBe(0)
    })

    it('a move at the same price posts nothing', async () => {
      const same = await f.confirmedBooking(7, 13, courtTime)
      const count = () => f.inJih((tx) => tx.ledgerEntry.count({ where: { bookingId: same.bookingId } }))
      const before = await count()
      await move(same.orderId, same.bookingId, 30_000, 30_000)
      expect(await count()).toBe(before)
    })

    it('moving one court of a paid order leaves the other fully paid: nothing is re-walked', async () => {
      const { orderId, bookingId: moved } = await f.confirmedBooking(8, 9, courtTime)
      const other = await sibling(moved, 20_000)
      const part = await f.inJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } }))
      await pay(orderId, moved, part.id, 30_000)
      await pay(orderId, other, part.id, 20_000)
      await f.inJih(async (tx) => {
        await f.orders.appendRevision(tx, orderId, {
          bookingId: moved,
          revision: 1,
          reversals: [reversalOf(lineOf(moved, 'court_time', 30_000))],
          lines: [lineOf(moved, 'court_time', 40_000)],
          updatedBy: null,
        })
        await settlement.bookingMoved(tx, {
          orderId,
          bookingId: moved,
          fromTotalMinor: 30_000,
          toTotalMinor: 40_000,
          chargeDuePartId: part.id,
        })
      })
      expect(await settledBy(other)).toBe(20_000)
      expect(await entriesOf(other)).toEqual({ charge: 0, fee: 0 })
      expect(await entriesOf(moved)).toEqual({ charge: 10_000, fee: 0 })
    })
  })

  describe('settled and settledByBooking', () => {
    it('count the payments of each booking, order by order; every id is a key', async () => {
      const paid = await f.confirmedBooking(9, 9, courtTime, { paid: true })
      const unpaid = await f.confirmedBooking(9, 11, courtTime)
      const settled = await f.inJih((tx) => settlement.settled(tx, [paid.orderId, unpaid.orderId]))
      expect([...settled.entries()]).toEqual([
        [paid.orderId, 30_000],
        [unpaid.orderId, 0],
      ])
      const none = '00000000-0000-4000-8000-000000000009'
      const byBooking = await f.inJih((tx) => settlement.settledByBooking(tx, [paid.bookingId, none]))
      expect([...byBooking.entries()]).toEqual([
        [paid.bookingId, 30_000],
        [none, 0],
      ])
      await f.inJih(async (tx) => {
        expect(await settlement.settled(tx, [])).toEqual(new Map())
        expect(await settlement.settledByBooking(tx, [])).toEqual(new Map())
        expect(await settlement.outstandingByBooking(tx, [])).toEqual(new Map())
      })
    })

    it('imported_settlement settles too (data-migration design §15.3)', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(9, 13, courtTime)
      const part = await f.inJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose: 'charge' } }))
      await pay(orderId, bookingId, part.id, 12_000, 'imported_settlement')
      expect(await settledBy(bookingId)).toBe(12_000)
    })

    it('an order charge or adjustment settles nothing', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(9, 15, courtTime)
      await f.inJih((tx) =>
        settlement.bookingCancelled(tx, { orderId, bookingId, feeMinor: 0, refundMinor: 0, feeDuePartId: null }),
      )
      expect(await settledBy(bookingId)).toBe(0)
    })
  })

  describe('debt: owedPastDue, outstandingPastDue, otherDebtMany', () => {
    const profile = PEOPLE_IDS.jihLimited
    const asLimited = (bookingId: string, orderId: string) =>
      f.inJih(async (tx) => {
        await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profile } })
        await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profile } })
      })

    it('a played unpaid pay-later is debt once past due, and not before', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(10, 9, courtTime, { endStatus: 'completed' })
      await asLimited(bookingId, orderId)
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, at(10, 9)))).toBe(0)
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, at(10, 10)))).toBe(30_000)
    })

    it('a paid part stops being debt, overpaying one part never covers another', async () => {
      const paid = await f.confirmedBooking(10, 11, courtTime, { endStatus: 'completed', paid: true })
      await asLimited(paid.bookingId, paid.orderId)
      const part = await f.inJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { orderId: paid.orderId, purpose: 'charge' } }),
      )
      const before = await f.inJih((tx) => settlement.owedPastDue(tx, profile, at(11, 0)))
      await pay(paid.orderId, paid.bookingId, part.id, 99_000)
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, at(11, 0)))).toBe(before)
    })

    it('an unconfirmed benefit use is not debt; its charge comes back once the cards are resolved', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(12, 9, courtTime, { endStatus: 'completed' })
      await asLimited(bookingId, orderId)
      const now = at(13, 0)
      const before = await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))
      await use(orderId, bookingId, null)
      const pending = await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))
      await f.inJih((tx) => tx.benefitCardUse.deleteMany({ where: { bookingId } }))
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))).toBe(pending + 30_000)
      expect(before).toBe(pending + 30_000)
    })

    it("an unconfirmed use does not hide the booking's fee", async () => {
      const { orderId, bookingId } = await f.confirmedBooking(12, 11, courtTime)
      await asLimited(bookingId, orderId)
      await use(orderId, bookingId, null)
      const now = at(13, 0)
      const before = await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))
      const feeDuePartId = await fee(orderId, bookingId, 7_000, 7_000, at(12, 12))
      await f.inJih((tx) =>
        settlement.bookingNoShow(tx, { orderId, bookingId, feeMinor: 7_000, refundMinor: 0, feeDuePartId }),
      )
      // The fee is owed; the charge was already hidden by the use, and is written down now.
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))).toBe(before + 7_000)
    })

    it("otherDebtMany leaves the booking's own rows out, keys every booking, and excludes parts not yet due", async () => {
      const profileB = PEOPLE_IDS.jihWatch
      const lines = (id: string) => [lineOf(id, 'court_time', 30_000)]
      const own = await f.confirmedBooking(14, 9, lines, { endStatus: 'completed' })
      const other = await f.confirmedBooking(14, 11, lines, { endStatus: 'completed' })
      const future = await f.confirmedBooking(20, 11, lines)
      await f.inJih(async (tx) => {
        for (const b of [own, other, future]) {
          await tx.booking.update({ where: { id: b.bookingId }, data: { bookerProfileId: profileB } })
          await tx.order.update({ where: { id: b.orderId }, data: { customerProfileId: profileB } })
        }
      })
      const now = at(15, 0)
      const debtless = '00000000-0000-4000-8000-000000000001'
      const others = await f.inJih((tx) =>
        settlement.otherDebtMany(
          tx,
          [
            { bookingId: own.bookingId, profileId: profileB },
            { bookingId: other.bookingId, profileId: profileB },
            { bookingId: future.bookingId, profileId: profileB },
            { bookingId: debtless, profileId: PEOPLE_IDS.jihTrusted },
          ],
          now,
        ),
      )
      expect([...others.entries()]).toEqual([
        [own.bookingId, 30_000],
        [other.bookingId, 30_000],
        [future.bookingId, 60_000],
        [debtless, 0],
      ])
      expect(await f.inJih((tx) => settlement.otherDebtMany(tx, [], now))).toEqual(new Map())
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profileB, now))).toBe(60_000)
    })

    it('outstandingPastDue folds the rows per part: Σ = owedPastDue, a two-court part names no single booking', async () => {
      const profileC = PEOPLE_IDS.jihTrusted
      const { orderId, bookingId } = await f.confirmedBooking(16, 9, courtTime, { endStatus: 'completed' })
      const second = await sibling(bookingId, 20_000)
      await f.inJih(async (tx) => {
        await tx.booking.updateMany({ where: { orderId }, data: { bookerProfileId: profileC } })
        await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileC } })
      })
      expect(second).toEqual(expect.any(String))
      const now = at(17, 0)
      const { parts, owed } = await f.inJih(async (tx) => ({
        parts: await settlement.outstandingPastDue(tx, profileC, now),
        owed: await settlement.owedPastDue(tx, profileC, now),
      }))
      expect(parts).toEqual([{ duePartId: expect.any(String), bookingId: null, outstandingMinor: 50_000 }])
      expect(owed).toBe(50_000)
    })

    it('owedPastDueOf keys every profile in a fixed number of reads, however many profiles', async () => {
      const ids = [PEOPLE_IDS.jihWatch, PEOPLE_IDS.jihTrusted, PEOPLE_IDS.jihLimited, PEOPLE_IDS.jihDebt]
      const count = async (profileIds: readonly string[]) => {
        let reads = 0
        await f.inJih(async (tx) => {
          const counting = new Proxy(tx, {
            get(target, property, receiver) {
              const value = Reflect.get(target, property, receiver) as unknown
              if (property !== '$queryRaw' || typeof value !== 'function') return value
              return (...args: unknown[]) => {
                reads += 1
                return (value as (...a: unknown[]) => unknown).apply(target, args)
              }
            },
          })
          const owed = await settlement.owedPastDueOf(counting, profileIds, at(30, 0))
          expect([...owed.keys()]).toEqual([...profileIds])
        })
        return reads
      }
      expect(await count(ids.slice(0, 1))).toBe(1)
      expect(await count(ids)).toBe(1)
      expect(await f.inJih((tx) => settlement.owedPastDueOf(tx, [], at(30, 0)))).toEqual(new Map())
    })

    it('an order with no account reads settled 0 and owed 0 (dev leftovers, held orders)', async () => {
      const order = await f.inJih((tx) =>
        tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihDebt, currency: 'CZK' },
          select: { id: true },
        }),
      )
      await f.inJih(async (tx) => {
        expect((await settlement.settled(tx, [order.id])).get(order.id)).toBe(0)
        expect(await settlement.owedPastDue(tx, PEOPLE_IDS.jihDebt, at(30, 0))).toBe(0)
      })
    })
  })

  describe('benefit cards (benefit-cards design §7.1)', () => {
    it('a confirmed use settles its own booking only, on the charge part; a pending one settles nothing', async () => {
      const confirmed = await f.confirmedBooking(18, 9, courtTime)
      const secondCourt = await sibling(confirmed.bookingId, 30_000)
      const pending = await f.confirmedBooking(18, 13, courtTime)
      const without = await f.confirmedBooking(18, 15, courtTime)
      await use(confirmed.orderId, confirmed.bookingId, 15_000)
      await use(confirmed.orderId, secondCourt, 22_500)
      await use(pending.orderId, pending.bookingId, null)

      const settled = await f.inJih((tx) =>
        settlement.settled(tx, [confirmed.orderId, pending.orderId, without.orderId]),
      )
      expect([...settled.entries()]).toEqual([
        [confirmed.orderId, 37_500],
        [pending.orderId, 0],
        [without.orderId, 0],
      ])
      const byBooking = await f.inJih((tx) =>
        settlement.settledByBooking(tx, [confirmed.bookingId, secondCourt, pending.bookingId, without.bookingId]),
      )
      expect([...byBooking.entries()]).toEqual([
        [confirmed.bookingId, 15_000],
        [secondCourt, 22_500],
        [pending.bookingId, 0],
        [without.bookingId, 0],
      ])
    })

    it('a use adds to what a paid booking settled', async () => {
      const paid = await f.confirmedBooking(19, 9, courtTime, { paid: true })
      await use(paid.orderId, paid.bookingId, 5_000)
      expect(await settledBy(paid.bookingId)).toBe(35_000)
    })

    it('the undo reverses the posting with opposite signs; the provider owes nothing again', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(19, 11, courtTime)
      const providerId = await use(orderId, bookingId, 12_000)
      const providerBalance = () =>
        f.inJih(async (tx) => {
          const { _sum } = await tx.ledgerEntry.aggregate({
            where: { account: { kind: 'benefit_provider', benefitProviderId: providerId }, bookingId: null },
            _sum: { amountMinor: true },
          })
          return Number(_sum.amountMinor)
        })
      const held = await providerBalance()
      expect(await settledBy(bookingId)).toBe(12_000)
      await f.inJih((tx) => settlement.benefitCardsUndone(tx, { orderId, bookingId, providerId, coveredMinor: 12_000 }))
      expect(await settledBy(bookingId)).toBe(0)
      expect(await providerBalance()).toBe(held - 12_000)
    })

    it("a covered sibling does not reduce a no-show court's fee", async () => {
      const covered = await f.confirmedBooking(19, 13, courtTime)
      const noShow = await sibling(covered.bookingId, 30_000)
      const feeDuePartId = await fee(covered.orderId, noShow, 15_000, 15_000, at(19, 15))
      await f.inJih((tx) =>
        settlement.bookingNoShow(tx, {
          orderId: covered.orderId,
          bookingId: noShow,
          feeMinor: 15_000,
          refundMinor: 0,
          feeDuePartId,
        }),
      )
      await use(covered.orderId, covered.bookingId, 30_000)
      const parts = await f.inJih((tx) => settlement.outstandingPastDue(tx, PEOPLE_IDS.jihCustomer, at(20, 0)))
      expect(parts.find((p) => p.duePartId === feeDuePartId)?.outstandingMinor).toBe(15_000)
    })
  })

  describe('credit and refunds', () => {
    it('reads no credit without an account; money no payment backs stays unsupported, for credit too (I14)', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(21, 9, courtTime)
      await f.inJih(async (tx) => {
        expect(await settlement.creditBalance(tx, PEOPLE_IDS.jihCustomer)).toBe(0)
        const ask = { orderId, bookingId, target: 'credit' as const, initiator: 'staff' as const }
        const req = { ...ask, reason: 'closure' as const, note: null, staffId: null, updatedBy: null }
        expect(await settlement.refund(tx, { ...req, amountMinor: 1 })).toBe('unsupported')
        expect(await settlement.refund(tx, { ...req, amountMinor: 0 })).toBe('done')
        expect([
          await settlement.canRefund(tx, { ...ask, amountMinor: 1 }),
          await settlement.canRefund(tx, { ...ask, amountMinor: 0 }),
        ]).toEqual([false, true])
      })
    })

    it('reads the credit account as −Σ its entries', async () => {
      const { LedgerService } = await import('../../src/sales/ledger/ledger.service')
      await f.inJih(async (tx) => {
        await f.app.get(LedgerService).post(tx, {
          kind: 'credit_top_up',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(),
          entries: [
            { account: { kind: 'system', system: 'cash' }, amountMinor: 2_500 },
            { account: { kind: 'customer_credit', profileId: PEOPLE_IDS.jihWatch }, amountMinor: -2_500 },
          ],
        })
        expect(await settlement.creditBalance(tx, PEOPLE_IDS.jihWatch)).toBe(2_500)
      })
    })
  })

  /** Money taken on a part of the booking: what the desk's posting will write (T3). */
  async function pay(
    orderId: string,
    bookingId: string,
    orderDuePartId: string,
    amountMinor: number,
    kind: 'payment' | 'imported_settlement' = 'payment',
  ) {
    const { LedgerService } = await import('../../src/sales/ledger/ledger.service')
    await f.inJih((tx) =>
      f.app.get(LedgerService).post(tx, {
        kind,
        actor: { kind: 'system', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'cash' }, amountMinor },
          { account: { kind: 'order', orderId }, amountMinor: -amountMinor, orderDuePartId, bookingId },
        ],
      }),
    )
  }
})
