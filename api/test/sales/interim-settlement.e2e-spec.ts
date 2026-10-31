import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { reversalOf } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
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
