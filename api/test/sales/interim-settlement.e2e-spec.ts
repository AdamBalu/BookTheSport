import { reversalOf } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { lineOf, OrderFixtures, orderFixtures } from './order-fixtures'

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
