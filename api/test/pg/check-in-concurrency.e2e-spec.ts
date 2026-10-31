import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BOOKINGS_PATH, CHECK_IN_PATH, NO_SHOW_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { participate } from '../booking/check-in-fixtures'
import { cardBooking, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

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
  const booking = () =>
    inCentre(db, JIH, async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Závod', lastName: 'Recepce', phoneE164: null })
      const startsAt = jihAt(day, `${String(hour++).padStart(2, '0')}:00`)
      const made = await cardBooking(tx, { profileId, startsAt, status: 'confirmed_unpaid' })
      await participate(tx, made.bookingId, profileId)
      return { profileId, startsAt, ...made }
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
})
