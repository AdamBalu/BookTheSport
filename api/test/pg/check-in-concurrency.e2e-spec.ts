import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import { BookingCompletionService } from '../../src/booking/completion/booking-completion.service'
import {
  BOOKINGS_PATH,
  CHECK_IN_PATH,
  NO_SHOW_PATH,
  RECEPTION_PATH,
  SELF_CHECK_IN_PATH,
} from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { paidOrder, participate } from '../booking/check-in-fixtures'
import { cardBooking, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const RECEPTION_BOOKINGS = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`
const HOUR_MS = 3_600_000
const BOOKING_CHANGED = { statusCode: 409, code: 'BOOKING_CHANGED', message: expect.any(String), details: ['1'] }

/**
 * Check-in design §6 on the real PostgreSQL: a check-in racing another check-in or a no-show on concurrent connections
 * has exactly one winner, and the loser answers 409 `BOOKING_CHANGED`, never the global 404 or a 500. The unique backstop
 * maps under `@prisma/adapter-pg` too (ADR-0042). PGlite (one connection) cannot race. T6 and T7 add their races here.
 */
describe('Check-in concurrency on real PostgreSQL (§6)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  /** Every booking takes the next hour of that day on Kurt 4, so the tests never overlap. */
  let hour = 8
  const day = addDays(todayIn(PRAGUE), -2)

  const post = (url: string, body: object) =>
    request(app.getHttpServer()).post(centreUrl('jih', url)).set(getAuthHeader('test-reception')).send(body)
  const booking = (status: 'confirmed_unpaid' | 'confirmed_paid' = 'confirmed_unpaid') =>
    inCentre(db, JIH, async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Závod', lastName: 'Recepce', phoneE164: null })
      const startsAt = jihAt(day, `${String(hour++).padStart(2, '0')}:00`)
      const made = await cardBooking(tx, { profileId, startsAt, status, paid: status === 'confirmed_paid' })
      await participate(tx, made.bookingId, profileId)
      return { profileId, startsAt, endsAt: new Date(startsAt.getTime() + HOUR_MS), ...made }
    })
  const liveAttendance = (bookingId: string) => inCentre(db, JIH, (tx) => tx.attendance.count({ where: { bookingId } }))
  const checkInBody = { expectedVersion: 0, via: 'manual', siblings: [] }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  afterAll(async () => {
    await app.close()
  })

  it('two desks on one booking: exactly one attendance, the loser 409 BOOKING_CHANGED', async () => {
    const { bookingId } = await booking()
    const url = `${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`
    const responses = await Promise.all([post(url, checkInBody), post(url, checkInBody)])

    expect(responses.map((res) => res.status).sort()).toEqual([200, 409])
    expect(responses.find((res) => res.status === 409)?.body).toEqual(BOOKING_CHANGED)
    expect(await liveAttendance(bookingId)).toBe(1)
    const events = await inCentre(db, JIH, (tx) =>
      tx.bookingEvent.count({ where: { bookingId, toStatus: 'checked_in' } }),
    )
    expect(events).toBe(1)
  })

  it('a check-in and a no-show on one booking: one wins, the other 409, the rows agree', async () => {
    const { bookingId } = await booking()
    const base = `${RECEPTION_BOOKINGS}/${bookingId}`
    const [checkedIn, noShow] = await Promise.all([
      post(`${base}/${CHECK_IN_PATH}`, checkInBody),
      post(`${base}/${NO_SHOW_PATH}`, { expectedVersion: 0, expectedFeeMinor: 30_000 }),
    ])

    expect([checkedIn.status, noShow.status].sort()).toEqual([200, 409])
    const stored = await inCentre(db, JIH, (tx) =>
      tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true, version: true } }),
    )
    expect(stored).toEqual({ status: checkedIn.status === 200 ? 'checked_in' : 'no_show', version: 1 })
    expect(await liveAttendance(bookingId)).toBe(checkedIn.status === 200 ? 1 : 0)
  })

  it('maps a live attendance the status does not show to 409 BOOKING_CHANGED under the real adapter', async () => {
    const { bookingId, profileId, startsAt } = await booking()
    await inCentre(db, JIH, async (tx) => {
      const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId } })
      await tx.attendance.create({
        data: {
          centreId: JIH,
          bookingId,
          personId: person.id,
          day: new Date(`${day}T00:00:00.000Z`),
          method: 'desk_manual',
          checkedInAt: new Date(startsAt.getTime() + HOUR_MS),
        },
      })
    })
    const res = await post(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`, checkInBody)
    expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
      status: 409,
      code: 'BOOKING_CHANGED',
      details: ['0'],
    })
  })

  describe('with a kiosk', () => {
    let token: string
    /** A paid booking under way: `Date` moves into it, since a kiosk stops at the end and opens an hour before the start. */
    const liveBooking = async () => {
      const made = await booking('confirmed_paid')
      freezeDate(new Date(made.startsAt.getTime() + HOUR_MS / 2).toISOString())
      return made
    }
    const scan = (qr: string) =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${SELF_CHECK_IN_PATH}`))
        .set({ 'X-Kiosk-Token': token })
        .send({ qr })
    const qrOf = async (id: string) =>
      (await inCentre(db, JIH, (tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { qrToken: true } })))
        .qrToken

    beforeAll(async () => {
      const kiosk = createKioskToken()
      token = kiosk.token
      await inCentre(db, JIH, async (tx) => {
        await tx.centreSettings.update({ where: { centreId: JIH }, data: { selfCheckInEnabled: true } })
        const staff = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
        await tx.checkInKiosk.create({ data: { centreId: JIH, tokenHash: kiosk.hash, createdByStaffId: staff.id } })
      })
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('a desk and a kiosk on one booking: one attendance, the kiosk always 200, the desk 200 or 409', async () => {
      const { bookingId } = await liveBooking()
      const qr = await qrOf(bookingId)
      const [desk, kiosk] = await Promise.all([
        post(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`, checkInBody),
        scan(qr),
      ])

      expect(kiosk.status).toBe(200)
      expect(kiosk.body.outcome).toBe(desk.status === 200 ? 'already_checked_in' : 'checked_in')
      expect(desk.status === 200 ? null : desk.body).toEqual(desk.status === 200 ? null : BOOKING_CHANGED)
      expect(await liveAttendance(bookingId)).toBe(1)
      const events = await inCentre(db, JIH, (tx) =>
        tx.bookingEvent.findMany({
          where: { bookingId, toStatus: 'checked_in' },
          select: { actorKind: true },
        }),
      )
      expect(events).toEqual([{ actorKind: desk.status === 200 ? 'staff' : 'customer' }])
    })

    it('two kiosks on one booking: both 200, one checked_in, one already_checked_in', async () => {
      const { bookingId } = await liveBooking()
      const qr = await qrOf(bookingId)
      const responses = await Promise.all([scan(qr), scan(qr)])

      expect(responses.map((res) => res.status)).toEqual([200, 200])
      expect(responses.map((res) => res.body.outcome).sort()).toEqual(['already_checked_in', 'checked_in'])
      expect(await liveAttendance(bookingId)).toBe(1)
    })

    it('a desk and a kiosk taking two courts of one order in opposite order: no deadlock, every court once', async () => {
      const startsAt = jihAt(day, `${String(hour++).padStart(2, '0')}:00`)
      const { bookingIds } = await inCentre(db, JIH, (tx) => paidOrder(tx, [2, 3], startsAt))
      const [first, second] = bookingIds as [string, string]
      freezeDate(new Date(startsAt.getTime() + HOUR_MS / 2).toISOString())
      const qr = await qrOf(first)
      const [desk, kiosk] = await Promise.all([
        post(`${RECEPTION_BOOKINGS}/${second}/${CHECK_IN_PATH}`, {
          expectedVersion: 0,
          via: 'manual',
          siblings: [{ bookingId: first, expectedVersion: 0 }],
        }),
        scan(qr),
      ])

      expect(kiosk.status).toBe(200)
      expect([200, 409]).toContain(desk.status)
      for (const id of bookingIds) expect(await liveAttendance(id)).toBe(1)
    })
  })

  it('the sweep and a check-in on an ended booking: one final status, the events agree', async () => {
    const { bookingId, endsAt } = await booking('confirmed_paid')
    const now = new Date(endsAt.getTime() + 60_000)
    freezeDate(now.toISOString())
    try {
      const completion = app.get(BookingCompletionService, { strict: false })
      const tenantDb = app.get(TenantDb)
      const [checkedIn] = await Promise.all([
        post(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`, checkInBody),
        tenantDb.run(JIH, (tx) => completion.completeBatch(tx, now, null, 200)),
      ])

      const final = checkedIn.status === 200 ? 'checked_in' : 'completed'
      if (checkedIn.status !== 200) expect(checkedIn.body).toEqual(BOOKING_CHANGED)
      const stored = await inCentre(db, JIH, (tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true, version: true } }),
      )
      expect(stored).toEqual({ status: final, version: 1 })
      const events = await inCentre(db, JIH, (tx) =>
        tx.bookingEvent.findMany({
          where: { bookingId, toStatus: { in: ['checked_in', 'completed'] } },
          select: { toStatus: true },
        }),
      )
      expect(events).toEqual([{ toStatus: final }])
      expect(await liveAttendance(bookingId)).toBe(final === 'checked_in' ? 1 : 0)
    } finally {
      jest.useRealTimers()
    }
  })
})
