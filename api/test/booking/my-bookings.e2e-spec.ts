import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { MY_BOOKINGS_PATH, MY_ORDERS_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import {
  bookingSpecApp,
  bookViaApi,
  court,
  expectNotFound,
  freeTheCourts,
  JIH,
  JIH_TIERS,
  ownerOrder,
  setJihTiers,
  squashAt,
  UNKNOWN_BOOKING,
} from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const LIST = `/${MY_BOOKINGS_PATH}`
const ORDERS = `/${MY_ORDERS_PATH}`
const detailOf = (id: string) => `${LIST}/${id}`
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'
const NOW_DATE = new Date(NOW)
const D = '2026-11-12'
const MINUTE_MS = 60_000

/** test-customer's bookings written as the owner (other writers: the desk, the sweep, earlier requests). */
interface Story {
  key: string
  date: string
  time: string
  resource: number
  status: BookingStatus
  holdExpiresAt?: Date
  released?: boolean
}
const STORIES: Story[] = [
  { key: 'upcomingPaid', date: '2026-11-11', time: '18:00', resource: 2, status: 'confirmed_paid' },
  { key: 'upcomingLater', date: '2026-11-14', time: '09:00', resource: 3, status: 'confirmed_unpaid' },
  { key: 'checkedInNow', date: '2026-11-10', time: '09:30', resource: 4, status: 'checked_in' },
  {
    key: 'liveHold',
    date: '2026-11-13',
    time: '10:00',
    resource: 5,
    status: 'held',
    holdExpiresAt: new Date(NOW_DATE.getTime() + 5 * MINUTE_MS),
  },
  {
    key: 'staleHold',
    date: '2026-11-13',
    time: '12:00',
    resource: 5,
    status: 'held',
    holdExpiresAt: new Date(NOW_DATE.getTime() - MINUTE_MS),
  },
  { key: 'released', date: '2026-11-13', time: '14:00', resource: 5, status: 'expired', released: true },
  { key: 'timedOut', date: '2026-11-13', time: '16:00', resource: 5, status: 'expired' },
  { key: 'cancelled', date: '2026-11-15', time: '10:00', resource: 6, status: 'cancelled' },
  { key: 'played', date: '2026-11-09', time: '18:00', resource: 2, status: 'completed' },
  { key: 'noShow', date: '2026-11-08', time: '18:00', resource: 2, status: 'no_show' },
  { key: 'endedUnpaid', date: '2026-11-07', time: '18:00', resource: 2, status: 'confirmed_unpaid' },
]

describe('MyBookingsController — lists and detail', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let ids: Record<string, string>

  const idOf = (key: string): string => {
    const value = ids[key]
    if (value === undefined) throw new Error(`No booking ${key} was written.`)
    return value
  }
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const get = (identity: TestUsername, path: string) =>
    request(app.getHttpServer()).get(url(path)).set(getAuthHeader(identity))
  const listIds = async (scope: string) => {
    const res = await get('test-customer', `${LIST}?scope=${scope}`).expect(200)
    return (res.body.data as { id: string; status: string }[]).map(({ id, status }) => [id, status])
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await onJih((tx) => setJihTiers(tx, JIH_TIERS))
    freezeDate(NOW)
    ids = { api: await bookViaApi(app, 'test-customer', squashAt(1, D, '19:00')) }
    await onJih(async (tx) => {
      for (const story of STORIES) {
        const startsAt = jihAt(story.date, story.time)
        const { bookingId } = await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihCustomer,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: court(story.resource),
          startsAt,
          endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS),
          status: story.status,
          holdExpiresAt: story.holdExpiresAt ?? null,
        })
        if (story.released)
          await tx.bookingEvent.create({
            data: {
              centreId: JIH,
              bookingId,
              kind: 'hold_released',
              fromStatus: 'held',
              toStatus: 'expired',
              actorKind: 'customer',
            },
          })
        ids[story.key] = bookingId
      }
      // Another customer's booking is never listed.
      await ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihTrusted,
        activityId: CATALOGUE_IDS.activities.squash,
        resourceId: court(6),
        startsAt: jihAt('2026-11-11', '18:00'),
        endsAt: jihAt('2026-11-11', '19:00'),
        status: 'confirmed_unpaid',
      })
    })
    jest.useRealTimers()
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await onJih(freeTheCourts)
    await app.close()
  })

  it.each([LIST, detailOf(UNKNOWN_BOOKING)])('[GET] %s answers 401 without a valid token', async (path) => {
    await expectSignedIn(app, 'get', url(path))
  })

  it('lists upcoming bookings by start ascending: confirmed and checked in, not over, no holds (BKG-11)', async () => {
    expect(await listIds('upcoming')).toEqual([
      [idOf('checkedInNow'), 'checked_in'],
      [idOf('upcomingPaid'), 'confirmed_paid'],
      [idOf('api'), 'confirmed_unpaid'],
      [idOf('upcomingLater'), 'confirmed_unpaid'],
    ])
  })

  it('lists past bookings by start descending: timed-out and stale holds shown, released holds hidden', async () => {
    expect(await listIds('past')).toEqual([
      [idOf('cancelled'), 'cancelled'],
      [idOf('timedOut'), 'expired'],
      [idOf('staleHold'), 'expired'],
      [idOf('played'), 'completed'],
      [idOf('noShow'), 'no_show'],
      [idOf('endedUnpaid'), 'confirmed_unpaid'],
    ])
  })

  it('answers the page envelope with summaries: no QR token, no lines', async () => {
    const res = await get('test-customer', `${LIST}?scope=upcoming&pageSize=1&pageNumber=2`).expect(200)
    expect(res.body).toEqual({
      data: [
        {
          id: idOf('api'),
          passUse: null,
          activity: { id: CATALOGUE_IDS.activities.squash, name: 'Squash' },
          resource: { id: court(1), name: 'Kurt 1', surface: 'wood', surfaceName: null, indoor: true },
          date: D,
          startMinute: 1140,
          endMinute: 1200,
          startsAt: '2026-11-12T18:00:00.000Z',
          endsAt: '2026-11-12T19:00:00.000Z',
          minutes: 60,
          status: 'confirmed_unpaid',
          orderId: expect.any(String),
          siblings: [],
          totalMinor: 32000,
          payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
          fee: null,
          owedMinor: 0,
          benefit: null,
          orderPayableMinor: 32000,
        },
      ],
      pageSize: 1,
      pageNumber: 2,
      pageCount: 4,
      total: 4,
    })
  })

  it('reads what each order can be charged once for the page, not per row', async () => {
    const settlement = app.get<Settlement>(SETTLEMENT)
    const page = jest.spyOn(settlement, 'payableByOrder')
    const single = jest.spyOn(settlement, 'payableOf')
    const res = await get('test-customer', `${LIST}?scope=upcoming`).expect(200)
    const rows = res.body.data as { orderId: string }[]

    expect(rows.length).toBeGreaterThan(1)
    expect(page).toHaveBeenCalledTimes(1)
    expect(page.mock.calls[0]?.[1]).toEqual([...new Set(rows.map(({ orderId }) => orderId))])
    expect(single).not.toHaveBeenCalled()
    jest.restoreAllMocks()
  })

  it('validates the scope and the page (400)', async () => {
    expect((await get('test-customer', LIST).expect(400)).body).toEqual(
      invalid(['scope must be one of the following values: upcoming, past']),
    )
    expect((await get('test-customer', `${LIST}?scope=all&pageSize=2000`).expect(400)).body).toEqual(
      invalid(['scope must be one of the following values: upcoming, past', 'pageSize must not be greater than 1000']),
    )
  })

  it('shows the detail with lines, participants, the QR token while upcoming and the cancellation preview', async () => {
    const res = await get('test-customer', detailOf(idOf('api'))).expect(200)
    expect(res.body).toEqual({
      id: idOf('api'),
      activity: { id: CATALOGUE_IDS.activities.squash, name: 'Squash' },
      resource: { id: court(1), name: 'Kurt 1', surface: 'wood', surfaceName: null, indoor: true },
      date: D,
      startMinute: 1140,
      endMinute: 1200,
      startsAt: '2026-11-12T18:00:00.000Z',
      endsAt: '2026-11-12T19:00:00.000Z',
      minutes: 60,
      status: 'confirmed_unpaid',
      orderId: expect.any(String),
      siblings: [],
      participants: [{ firstName: 'Jana', lastName: 'Nováková' }],
      lines: [
        {
          kind: 'court_time',
          label: null,
          addOnId: null,
          resourceId: court(1),
          quantity: 60,
          unitPriceMinor: 32000,
          amountMinor: 32000,
          vatRateBp: 2100,
          startsAt: '2026-11-12T18:00:00.000Z',
          endsAt: '2026-11-12T19:00:00.000Z',
        },
      ],
      totalMinor: 32000,
      payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
      fee: null,
      owedMinor: 0,
      benefit: null,
      qrToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      cancellation: {
        allowed: true,
        reason: null,
        tiers: [
          { beforeStartMinutes: 1440, feeKind: 'percent', feeValue: 2500, current: false },
          { beforeStartMinutes: 720, feeKind: 'percent', feeValue: 5000, current: false },
          { beforeStartMinutes: 360, feeKind: 'percent', feeValue: 7500, current: false },
        ],
        noShow: { feeKind: 'percent', feeValue: 10000 },
        feeMinor: 0,
        refundMinor: 0,
        refundSplit: {
          gatewayMinor: 0,
          cashMinor: 0,
          terminalMinor: 0,
          voucherMinor: 0,
          creditMinor: 0,
          importedMinor: 0,
        },
        passUsesReturned: 0,
        passUsesKept: 0,
        refundTarget: 'credit',
        becomesDebt: false,
        freeUntil: '2026-11-11T18:00:00.000Z',
      },
      emailQueued: true,
      passUse: null,
      voucherMinor: 0,
      creditMinor: 0,
      gatewayMinor: 0,
      orderPayableMinor: 32000,
      orderCreditDrawMinor: 0,
    })
  })

  it('shows the effective status: a stale hold is expired, without QR or preview; a live hold is not cancellable', async () => {
    const stale = await get('test-customer', detailOf(idOf('staleHold'))).expect(200)
    expect(stale.body).toEqual(
      expect.objectContaining({ status: 'expired', qrToken: null, cancellation: null, emailQueued: false }),
    )
    const live = await get('test-customer', detailOf(idOf('liveHold'))).expect(200)
    expect(live.body).toEqual(expect.objectContaining({ status: 'held', qrToken: null }))
    expect(live.body.cancellation).toEqual(expect.objectContaining({ allowed: false, reason: 'not_active' }))
    const played = await get('test-customer', detailOf(idOf('played'))).expect(200)
    expect(played.body).toEqual(expect.objectContaining({ status: 'completed', qrToken: null }))
  })

  it("answers 404 for another customer's booking, an unknown id and a foreign centre's host (XC-3)", async () => {
    await expectNotFound(
      [
        () => get('test-customer-trusted', detailOf(idOf('api'))),
        () => get('test-customer', detailOf(UNKNOWN_BOOKING)),
        () =>
          request(app.getHttpServer())
            .get(centreUrl('sever', detailOf(idOf('api'))))
            .set(getAuthHeader('test-customer')),
      ],
      'The booking was not found.',
    )
    expect(
      await (async () => (await get('test-customer-trusted', `${LIST}?scope=upcoming`).expect(200)).body.total)(),
    ).toBe(1)
  })

  it('answers 409 PROFILE_NOT_FOUND to a signed-in caller without a profile at this centre', async () => {
    const res = await get('test-claimer', `${LIST}?scope=upcoming`).expect(409)
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'PROFILE_NOT_FOUND',
      message: 'You have no profile at this centre yet.',
    })
  })
  it('lists the courts of one order side by side in court display order, each naming its siblings (§18.6)', async () => {
    // Written last: the two upcoming bookings would change the counts above.
    const { orderId, bookingIds } = await onJih((tx) =>
      ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [6, 5],
        startsAt: jihAt('2026-11-16', '18:00'),
        endsAt: jihAt('2026-11-16', '19:00'),
        lineMinor: 40000,
      }),
    )
    const [kurt6, kurt5] = bookingIds as [string, string]
    const res = await get('test-customer', `${LIST}?scope=upcoming`).expect(200)
    const items = res.body.data as { id: string; orderId: string; siblings: unknown[] }[]
    expect(items.slice(-2).map(({ id, orderId: order, siblings }) => ({ id, order, siblings }))).toEqual([
      { id: kurt5, order: orderId, siblings: [{ id: kurt6, resourceName: 'Kurt 6' }] },
      { id: kurt6, order: orderId, siblings: [{ id: kurt5, resourceName: 'Kurt 5' }] },
    ])
  })

  it('shows a moved booking at its current revision: its lines, total and payment (reception-calendar T1 probe)', async () => {
    // As a move writes it (reception-calendar design §2.4): revision 0, its reversals and revision 1 at 400 Kč.
    const startsAt = jihAt('2026-11-27', '07:00')
    const endsAt = new Date(startsAt.getTime() + 60 * MINUTE_MS)
    const bookingId = await onJih(async (tx) => {
      const booking = await ownerBooking(tx, {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: CATALOGUE_IDS.activities.squash,
        resourceId: court(6),
        startsAt,
        endsAt,
        status: 'confirmed_unpaid',
      })
      const line = (kind: 'court_time' | 'add_on' | 'reversal', revision: number, amountMinor: number) => ({
        centreId: JIH,
        orderId: booking.orderId,
        bookingId: booking.bookingId,
        kind,
        revision,
        quantity: kind === 'add_on' ? 1 : 60,
        unitPriceMinor: amountMinor,
        amountMinor,
        vatRateBp: 2100,
      })
      await tx.orderLine.createMany({
        data: [
          line('court_time', 0, 30_000),
          line('add_on', 0, 5_000),
          line('reversal', 1, -30_000),
          line('reversal', 1, -5_000),
          line('court_time', 1, 40_000),
        ],
      })
      return booking.bookingId
    })
    const res = await get('test-customer', detailOf(bookingId)).expect(200)
    expect({ lines: res.body.lines, totalMinor: res.body.totalMinor, payment: res.body.payment }).toEqual({
      lines: [
        {
          kind: 'court_time',
          label: null,
          addOnId: null,
          resourceId: court(6),
          quantity: 60,
          unitPriceMinor: 40_000,
          amountMinor: 40_000,
          vatRateBp: 2100,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
        },
      ],
      totalMinor: 40_000,
      payment: { state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor: 40_000 },
    })
    const page = await get('test-customer', `${LIST}?scope=upcoming&pageSize=1000`).expect(200)
    const item = (page.body.data as { id: string; totalMinor: number }[]).find((b) => b.id === bookingId)
    expect(item?.totalMinor).toBe(40_000)
  })

  it('hides a deleted booking from the lists and the detail (review of 2c02407)', async () => {
    const played = idOf('played')
    await onJih((tx) => tx.booking.update({ where: { id: played }, data: { deletedAt: new Date(NOW) } }))
    try {
      expect((await listIds('past')).map(([id]) => id)).not.toContain(played)
      await get('test-customer', detailOf(played)).expect(404)
    } finally {
      await onJih((tx) => tx.booking.update({ where: { id: played }, data: { deletedAt: null } }))
    }
  })

  describe('GET /me/orders', () => {
    interface OrderItem {
      orderId: string
      totalMinor: number
      payment: { state: string; outstandingMinor: number }
      bookings: { id: string; status: string; resource: { name: string } }[]
    }
    const orders = async (scope: string, identity: TestUsername = 'test-customer') => {
      const res = await get(identity, `${ORDERS}?scope=${scope}&pageSize=100`).expect(200)
      return res.body as { data: OrderItem[]; total: number; pageCount: number }
    }
    const write = (date: string, courts: number[]) =>
      onJih((tx) =>
        ownerOrder(tx, {
          profileId: PEOPLE_IDS.jihCustomer,
          courts,
          startsAt: jihAt(date, '18:00'),
          endsAt: jihAt(date, '19:00'),
          lineMinor: 40000,
        }),
      )
    const setStatus = (id: string, data: { status: BookingStatus; startsAt?: Date; endsAt?: Date }) =>
      onJih((tx) => tx.booking.update({ where: { id }, data }))

    it('pages by order, so the courts of one order stay together on one page', async () => {
      const { orderId, bookingIds } = await write('2026-11-20', [6, 5])
      const all = await orders('upcoming')
      const index = all.data.findIndex((item) => item.orderId === orderId)
      const res = await get('test-customer', `${ORDERS}?scope=upcoming&pageSize=1&pageNumber=${String(index)}`)
      const page = res.body as { data: OrderItem[]; total: number; pageCount: number }
      expect(page.total).toBe(all.total)
      expect(page.pageCount).toBe(all.total)
      const order = page.data[0]
      expect(page.data).toHaveLength(1)
      expect(order?.orderId).toBe(orderId)
      expect(order?.bookings.map(({ id }) => id)).toEqual([bookingIds[1], bookingIds[0]])
      expect(order?.totalMinor).toBe(80_000)
      expect(order?.payment).toMatchObject({ state: 'unpaid', outstandingMinor: 80_000 })
    })

    it('keeps a cancelled court on its order under upcoming, out of the total and of what is due', async () => {
      const { orderId, bookingIds } = await write('2026-11-21', [6, 5])
      const [kurt6, kurt5] = bookingIds as [string, string]
      await setStatus(kurt6, { status: 'cancelled' })
      const order = (await orders('upcoming')).data.find((item) => item.orderId === orderId)
      expect(order?.bookings.map(({ id, status }) => [id, status])).toEqual([
        [kurt5, 'confirmed_unpaid'],
        [kurt6, 'cancelled'],
      ])
      expect(order?.totalMinor).toBe(40_000)
      expect(order?.payment.outstandingMinor).toBe(40_000)
      expect((await orders('past')).data.map((item) => item.orderId)).not.toContain(orderId)
    })

    it('keeps a played court on its order until the last one has ended, then moves the order to past', async () => {
      const { orderId, bookingIds } = await write('2026-11-22', [6, 5])
      const [played, later] = bookingIds as [string, string]
      await setStatus(played, {
        status: 'completed',
        startsAt: jihAt('2026-11-09', '18:00'),
        endsAt: jihAt('2026-11-09', '19:00'),
      })
      const upcoming = (await orders('upcoming')).data.find((item) => item.orderId === orderId)
      expect(upcoming?.bookings.map(({ id, status }) => [id, status])).toEqual([
        [played, 'completed'],
        [later, 'confirmed_unpaid'],
      ])
      expect((await orders('past')).data.map((item) => item.orderId)).not.toContain(orderId)

      await setStatus(later, {
        status: 'completed',
        startsAt: jihAt('2026-11-09', '20:00'),
        endsAt: jihAt('2026-11-09', '21:00'),
      })
      expect((await orders('upcoming')).data.map((item) => item.orderId)).not.toContain(orderId)
      const past = await orders('past')
      expect(past.data.find((item) => item.orderId === orderId)?.bookings).toHaveLength(2)
    })

    it("shows only the caller's own courts of an order, and nothing of an order that isn't theirs", async () => {
      const { orderId, bookingIds } = await write('2026-11-23', [6, 5])
      const [own, foreign] = bookingIds as [string, string]
      await onJih((tx) =>
        tx.booking.update({ where: { id: foreign }, data: { bookerProfileId: PEOPLE_IDS.jihTrusted } }),
      )
      const order = (await orders('upcoming')).data.find((item) => item.orderId === orderId)
      expect(order?.bookings.map(({ id }) => id)).toEqual([own])
      expect(order?.totalMinor).toBe(40_000)

      const { orderId: others } = await onJih((tx) =>
        ownerOrder(tx, {
          profileId: PEOPLE_IDS.jihTrusted,
          courts: [4],
          startsAt: jihAt('2026-11-24', '18:00'),
          endsAt: jihAt('2026-11-24', '19:00'),
          lineMinor: 40000,
        }),
      )
      expect((await orders('upcoming')).data.map((item) => item.orderId)).not.toContain(others)
    })

    it('validates the scope and the page (400)', async () => {
      expect((await get('test-customer', `${ORDERS}?scope=later`).expect(400)).body).toEqual(
        invalid(['scope must be one of the following values: upcoming, past']),
      )
    })
  })
})
