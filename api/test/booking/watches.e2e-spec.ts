import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKING_PATH, WATCHES_PATH } from '../../src/booking/config'
import { watchSlotFreeRows } from '../../src/booking/watches/watch-notify'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, expectNotFound, freeTheCourts, JIH, UNKNOWN_BOOKING } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const WATCHES = `/${BOOKING_PATH}/${WATCHES_PATH}`
const watchOf = (id: string) => `${WATCHES}/${id}`
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'
const TODAY = '2026-11-10'
const D = '2026-11-12'
const SQUASH = CATALOGUE_IDS.activities.squash
const conflict = (code: string, message: string) => ({ statusCode: 409, code, message })

describe('WatchesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const save = (identity: TestUsername, body: object) =>
    request(app.getHttpServer()).put(url(WATCHES)).set(getAuthHeader(identity)).send(body)
  const remove = (identity: TestUsername, id: string) =>
    request(app.getHttpServer())
      .delete(url(watchOf(id)))
      .set(getAuthHeader(identity))
  /** Every Squash court is booked on D from `time` to midnight: that part of the day is sold out. */
  const soldOutFrom = (time: string) =>
    onJih(async (tx) => {
      for (let n = 1; n <= 6; n++)
        await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihTrusted,
          activityId: SQUASH,
          resourceId: court(n),
          startsAt: jihAt(D, time),
          endsAt: jihAt(addDays(D, 1), '00:00'),
          status: 'confirmed_unpaid',
        })
    })
  const liveWatches = () =>
    onJih((tx) =>
      tx.bookingWatch.findMany({
        where: { centreId: JIH },
        select: { customerProfileId: true, activityId: true, date: true, part: true, updatedBy: true },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.bookingWatch.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it.each([
    ['put', WATCHES],
    ['delete', watchOf(UNKNOWN_BOOKING)],
  ] as const)('[%s] %s answers 401 without a valid token', async (method, path) => {
    await expectSignedIn(app, method, url(path))
  })

  describe('watchSlotFreeRows (notifications design §7.3)', () => {
    const freed = {
      centreId: JIH,
      id: 'b-1',
      bookerProfileId: PEOPLE_IDS.jihCustomer,
      resourceId: 'r-1',
      startsAt: new Date('2026-11-12T18:00:00.000Z'),
      endsAt: new Date('2026-11-12T19:00:00.000Z'),
      version: 4,
      startMinute: 19 * 60,
      endMinute: 20 * 60,
    }
    const watcher = {
      id: 'w-1',
      customerProfileId: PEOPLE_IDS.jihWatch,
      part: 'evening' as const,
      language: 'cs' as const,
    }
    const now = new Date(NOW)

    it("a booking's row: the key carries the version, the payload the freed window", () => {
      const { rows, watchIds } = watchSlotFreeRows(freed, [watcher], now)
      expect(watchIds).toEqual(['w-1'])
      expect(rows.map((row) => [row.dedupeKey, row.payload])).toEqual([
        [
          'watch_slot_free:w-1:b-1:4',
          {
            watchId: 'w-1',
            bookingId: 'b-1',
            resourceId: 'r-1',
            startsAt: '2026-11-12T18:00:00.000Z',
            endsAt: '2026-11-12T19:00:00.000Z',
          },
        ],
      ])
    })

    it("an order's row is unchanged: one per watch and order, no window", () => {
      const { rows } = watchSlotFreeRows(freed, [watcher], now, 'o-1')
      expect(rows.map((row) => [row.dedupeKey, row.payload])).toEqual([
        ['watch_slot_free:w-1:order:o-1', { watchId: 'w-1', orderId: 'o-1' }],
      ])
    })

    it("never tells the booker's own watch", () => {
      const own = { ...watcher, customerProfileId: freed.bookerProfileId }
      expect(watchSlotFreeRows(freed, [own], now)).toEqual({ rows: [], watchIds: [] })
    })
  })

  it('watches a sold-out part of the day, and a second save changes the part in place (BKG-16)', async () => {
    await soldOutFrom('12:00')
    const created = await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(200)
    expect(created.body).toEqual({
      id: expect.any(String),
      activityId: SQUASH,
      date: D,
      part: 'evening',
      notifiedAt: null,
    })
    const changed = await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'afternoon' }).expect(200)
    expect(changed.body).toEqual({ ...created.body, part: 'afternoon' })
    expect(await liveWatches()).toEqual([
      {
        customerProfileId: PEOPLE_IDS.jihWatch,
        activityId: SQUASH,
        date: fromLocalDate(D),
        part: 'afternoon',
        updatedBy: await accountIdOf(db, 'test-customer-watch'),
      },
    ])
  })

  it('answers 409 WATCH_NOT_NEEDED while the part still has a free start for the shortest length', async () => {
    await soldOutFrom('17:00')
    for (const part of ['afternoon', 'all_day']) {
      const res = await save('test-customer-watch', { activityId: SQUASH, date: D, part }).expect(409)
      expect(res.body).toEqual(conflict('WATCH_NOT_NEEDED', 'This part of the day still has free times to book.'))
    }
    await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(200)
  })

  it('answers 409 SLOT_UNAVAILABLE for a past date and a date beyond the horizon', async () => {
    for (const date of [addDays(TODAY, -1), addDays(TODAY, 60)]) {
      const res = await save('test-customer-watch', { activityId: SQUASH, date, part: 'all_day' }).expect(409)
      expect(res.body).toEqual(conflict('SLOT_UNAVAILABLE', 'Only a day that can be booked online can be watched.'))
    }
  })

  it('keeps at most 10 live watches per profile; a watch on a past date is dead and not counted', async () => {
    await soldOutFrom('17:00')
    // One dead watch (yesterday) and ten live ones on other days than D.
    await onJih((tx) =>
      tx.bookingWatch.createMany({
        data: [-1, ...Array.from({ length: 10 }, (_, i) => i + 3)].map((offset) => ({
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihWatch,
          activityId: SQUASH,
          date: fromLocalDate(addDays(TODAY, offset)),
          part: 'all_day' as const,
        })),
      }),
    )
    const res = await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(409)
    expect(res.body).toEqual(conflict('WATCH_LIMIT_REACHED', 'At most 10 days can be watched at once.'))
    // One of the ten days passes: nine live, so D can be watched.
    await onJih((tx) =>
      tx.bookingWatch.updateMany({
        where: { centreId: JIH, date: fromLocalDate(addDays(TODAY, 12)) },
        data: { date: fromLocalDate(addDays(TODAY, -2)) },
      }),
    )
    await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(200)
  })

  it('deletes an own watch (204, soft), again 204; another customer and an unknown id → 404 (XC-3)', async () => {
    await soldOutFrom('17:00')
    const { body } = await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(200)
    const id = body.id as string
    await expectNotFound(
      [() => remove('test-customer', id), () => remove('test-customer-watch', UNKNOWN_BOOKING)],
      'The watch was not found.',
    )
    await remove('test-customer-watch', id).expect(204)
    await remove('test-customer-watch', id).expect(204)
    const row = await onJih((tx) =>
      tx.bookingWatch.findFirstOrThrow({ where: { id, deletedAt: { not: null } }, select: { deletedAt: true } }),
    )
    expect(row.deletedAt).toEqual(new Date(NOW))
    // The soft-deleted watch frees the slot of the partial unique: the day can be watched again.
    await save('test-customer-watch', { activityId: SQUASH, date: D, part: 'evening' }).expect(200)
  })

  it('validates the body (400) and answers 404 for an unknown activity, 409 without a profile here', async () => {
    const empty = await save('test-customer-watch', {}).expect(400)
    expect(empty.body).toEqual(
      invalid([
        'activityId must be a UUID',
        'date must be a calendar date YYYY-MM-DD.',
        'part must be one of the following values: all_day, afternoon, evening',
      ]),
    )
    const extra = await save('test-customer-watch', {
      activityId: SQUASH,
      date: D,
      part: 'evening',
      customerProfileId: PEOPLE_IDS.jihCustomer,
      notifiedAt: NOW,
    }).expect(400)
    expect(extra.body).toEqual(
      invalid(['property customerProfileId should not exist', 'property notifiedAt should not exist']),
    )
    const unknown = await save('test-customer-watch', { activityId: UNKNOWN_BOOKING, date: D, part: 'evening' })
    expect(unknown.status).toBe(404)
    const noProfile = await save('test-claimer', { activityId: SQUASH, date: D, part: 'evening' }).expect(409)
    expect(noProfile.body.code).toBe('PROFILE_NOT_FOUND')
  })
})
