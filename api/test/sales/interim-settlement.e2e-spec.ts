import { randomBytes } from 'node:crypto'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { reversalOf } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { OwnerTx } from '../utils/centre.utils'
import { at, JIH, lineOf, OrderFixtures, orderFixtures } from './order-fixtures'

/**
 * Reception-calendar T1 (design §7.1): the interim settlement counts a paid booking's price lines of revision 0 only,
 * so a moved paid booking keeps its paid amount and the difference is outstanding; the move and no-show hooks post
 * nothing. Real AppModule on PGlite.
 */
describe('InterimSettlement revisions (reception-calendar T1)', () => {
  let f: OrderFixtures
  let settlement: Settlement

  beforeAll(async () => {
    f = await orderFixtures()
    settlement = f.app.get<Settlement>(SETTLEMENT)
  })

  afterAll(async () => {
    await f.app.close()
  })

  /** Moves the booking's 300 Kč revision 0 to `toMinor` at revision 1, as the move writes it (design §2.4). */
  const move = (orderId: string, bookingId: string, toMinor: number) =>
    f.inJih((tx) =>
      f.orders.appendRevision(tx, orderId, {
        bookingId,
        revision: 1,
        reversals: [reversalOf(lineOf(bookingId, 'court_time', 30_000))],
        lines: [lineOf(bookingId, 'court_time', toMinor)],
        updatedBy: null,
      }),
    )

  it('settled and settledByBooking count revision 0 of a paid booking: a move up or down leaves them at 300 Kč', async () => {
    const up = await f.confirmedBooking(10, 9, (id) => [lineOf(id, 'court_time', 30_000)], { paid: true })
    const down = await f.confirmedBooking(10, 11, (id) => [lineOf(id, 'court_time', 30_000)], { paid: true })
    const unpaid = await f.confirmedBooking(10, 13, (id) => [lineOf(id, 'court_time', 30_000)])
    await move(up.orderId, up.bookingId, 40_000)
    await move(down.orderId, down.bookingId, 20_000)
    await move(unpaid.orderId, unpaid.bookingId, 40_000)

    const settled = await f.inJih((tx) => settlement.settled(tx, [up.orderId, down.orderId, unpaid.orderId]))
    expect([...settled.entries()]).toEqual([
      [up.orderId, 30_000],
      [down.orderId, 30_000],
      [unpaid.orderId, 0],
    ])
    const byBooking = await f.inJih((tx) =>
      settlement.settledByBooking(tx, [up.bookingId, down.bookingId, unpaid.bookingId]),
    )
    expect([...byBooking.entries()]).toEqual([
      [up.bookingId, 30_000],
      [down.bookingId, 30_000],
      [unpaid.bookingId, 0],
    ])
  })

  it('otherDebtMany equals owedPastDue per booking, excludes parts not yet due and keys every booking (check-in T1)', async () => {
    const lines = (id: string) => [lineOf(id, 'court_time', 30_000)]
    const fined = await f.confirmedBooking(12, 9, lines)
    const sibling = await f.confirmedBooking(12, 11, lines)
    await f.inJih((tx) =>
      tx.orderDuePart.createMany({
        data: [
          { centreId: JIH, orderId: fined.orderId, seq: 2, purpose: 'fee', amountMinor: 15_000, dueAt: at(12, 10) },
          { centreId: JIH, orderId: sibling.orderId, seq: 2, purpose: 'fee', amountMinor: 5_000, dueAt: at(20, 0) },
        ],
      }),
    )
    const now = at(13, 0)
    const profile = PEOPLE_IDS.jihCustomer
    const debtless = '00000000-0000-4000-8000-000000000001'
    const { owed, others } = await f.inJih(async (tx) => ({
      owed: await settlement.owedPastDue(tx, profile, now),
      others: await settlement.otherDebtMany(
        tx,
        [
          { bookingId: fined.bookingId, profileId: profile },
          { bookingId: sibling.bookingId, profileId: profile },
          { bookingId: debtless, profileId: PEOPLE_IDS.jihTrusted },
        ],
        now,
      ),
    }))
    expect(owed).toBe(15_000)
    expect([...others.entries()]).toEqual([
      [fined.bookingId, 15_000],
      [sibling.bookingId, 15_000],
      [debtless, 0],
    ])
    expect(await f.inJih((tx) => settlement.otherDebtMany(tx, [], now))).toEqual(new Map())
  })

  describe('benefit cards (benefit-cards T1, design §7.1)', () => {
    const courtTime = (id: string) => [lineOf(id, 'court_time', 30_000)]
    const multiSport = async (tx: OwnerTx) =>
      (
        await tx.benefitProvider.findFirstOrThrow({
          where: { centreId: JIH, name: 'MultiSport' },
          select: { id: true },
        })
      ).id
    /** A use on the booking: pending, or confirmed with `coveredMinor`. */
    const use = (bookingId: string, coveredMinor: number | null) =>
      f.inJih(async (tx) =>
        tx.benefitCardUse.create({
          data: {
            centreId: JIH,
            bookingId,
            providerId: await multiSport(tx),
            cardsDeclared: 2,
            minutesPerCard: 30,
            ...(coveredMinor === null ? {} : { cardsUsed: 1, coveredMinutes: 30, coveredMinor, confirmedAt: at(1, 0) }),
          },
        }),
      )
    /** A second court of the booking's order, one hour later, with its own line. */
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
          data: {
            centreId: JIH,
            orderId: first.orderId,
            bookingId: created.id,
            kind: 'court_time',
            quantity: 60,
            unitPriceMinor: amountMinor,
            amountMinor,
            vatRateBp: 2100,
          },
        })
        return created.id
      })

    it('a confirmed use counts in settled and settledByBooking, per booking; a pending one does not', async () => {
      const confirmed = await f.confirmedBooking(14, 9, courtTime)
      const secondCourt = await sibling(confirmed.bookingId, 30_000)
      const pending = await f.confirmedBooking(14, 13, courtTime)
      const without = await f.confirmedBooking(14, 15, courtTime)
      await use(confirmed.bookingId, 15_000)
      await use(secondCourt, 22_500)
      await use(pending.bookingId, null)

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
      const paid = await f.confirmedBooking(15, 9, courtTime, { paid: true })
      await use(paid.bookingId, 5_000)
      const { settled, byBooking } = await f.inJih(async (tx) => ({
        settled: await settlement.settled(tx, [paid.orderId]),
        byBooking: await settlement.settledByBooking(tx, [paid.bookingId]),
      }))
      expect(settled.get(paid.orderId)).toBe(35_000)
      expect(byBooking.get(paid.bookingId)).toBe(35_000)
    })

    it('owedPastDue is unchanged by a use: only fee parts are debt', async () => {
      const profile = PEOPLE_IDS.jihLimited
      const now = at(30, 0)
      const before = await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))
      const { bookingId } = await f.confirmedBooking(16, 9, courtTime)
      await f.inJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profile } }))
      await use(bookingId, null)
      expect(await f.inJih((tx) => settlement.owedPastDue(tx, profile, now))).toBe(before)
    })

    it("a covered sibling does not reduce a no-show court's fee", async () => {
      const covered = await f.confirmedBooking(17, 9, courtTime)
      const noShow = await sibling(covered.bookingId, 30_000)
      await f.inJih(async (tx) => {
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: covered.orderId,
            bookingId: noShow,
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
            orderId: covered.orderId,
            seq: 2,
            purpose: 'fee',
            amountMinor: 15_000,
            dueAt: at(17, 12),
          },
        })
      })
      await use(covered.bookingId, 30_000)
      const parts = await f.inJih((tx) => settlement.outstandingPastDue(tx, PEOPLE_IDS.jihCustomer, at(18, 0)))
      const part = await f.inJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { orderId: covered.orderId, purpose: 'fee' }, select: { id: true } }),
      )
      expect(parts.find((p) => p.duePartId === part.id)?.outstandingMinor).toBe(15_000)
    })

    it('the hooks post nothing', async () => {
      const { orderId, bookingId } = await f.confirmedBooking(18, 9, courtTime)
      const event = { orderId, bookingId, providerId: 'x', coveredMinor: 30_000 }
      await f.inJih(async (tx) => {
        await expect(settlement.benefitCardsConfirmed(tx, event)).resolves.toBeUndefined()
        await expect(settlement.benefitCardsUndone(tx, event)).resolves.toBeUndefined()
        expect((await settlement.settled(tx, [orderId])).get(orderId)).toBe(0)
      })
    })
  })

  it('bookingMoved and bookingNoShow post nothing', async () => {
    const { orderId } = await f.confirmedBooking(11, 9, (id) => [lineOf(id, 'court_time', 30_000)])
    await f.inJih(async (tx) => {
      await expect(
        settlement.bookingMoved(tx, { orderId, fromTotalMinor: 30_000, toTotalMinor: 40_000, chargeDuePartId: 'x' }),
      ).resolves.toBeUndefined()
      await expect(
        settlement.bookingNoShow(tx, { orderId, feeMinor: 30_000, refundMinor: 0, feeDuePartId: null }),
      ).resolves.toBeUndefined()
    })
  })
})
