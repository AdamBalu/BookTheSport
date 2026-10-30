import { BookingTouch } from '../../src/booking/calendar/booking-touch'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'

/**
 * Reception-calendar T1 (design §2.7): the touch rule. `BookingTouch.touch` moves `updatedAt` and `updatedBy` of the
 * given bookings (so the calendar stamp changes) and nothing else: the version stays, so an open panel stays current.
 */
describe('BookingTouch (reception-calendar T1)', () => {
  let f: OrderFixtures
  let touch: BookingTouch

  beforeAll(async () => {
    f = await orderFixtures()
    touch = f.app.get(BookingTouch)
  })

  afterAll(async () => {
    await f.app.close()
  })

  const rowOf = (id: string) =>
    f.inJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: { updatedAt: true, updatedBy: true, version: true, status: true },
      }),
    )

  it('touches only the given bookings: updatedAt and updatedBy, never the version or status', async () => {
    const a = await f.confirmedBooking(20, 9, (id) => [lineOf(id, 'court_time', 30_000)])
    const b = await f.confirmedBooking(20, 11, (id) => [lineOf(id, 'court_time', 30_000)])
    const [beforeA, beforeB] = [await rowOf(a.bookingId), await rowOf(b.bookingId)]
    await new Promise((resolve) => setTimeout(resolve, 5))
    await f.inJih((tx) => touch.touch(tx, [a.bookingId], 'staff-account'))
    const afterA = await rowOf(a.bookingId)
    expect(afterA.updatedAt.getTime()).toBeGreaterThan(beforeA.updatedAt.getTime())
    expect(afterA).toEqual({
      updatedAt: afterA.updatedAt,
      updatedBy: 'staff-account',
      version: beforeA.version,
      status: 'confirmed_unpaid',
    })
    expect(await rowOf(b.bookingId)).toEqual(beforeB)
    await f.inJih((tx) => touch.touch(tx, [], null))
    expect(await rowOf(b.bookingId)).toEqual(beforeB)
  })
})
