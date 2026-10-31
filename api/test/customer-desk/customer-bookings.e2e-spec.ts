import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { BOOKINGS_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { cardBooking, createCardTestApp, deskProfile, JIH } from './card-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'
const day = (n: number) => addDays(TODAY, n)
const EVA = PEOPLE_IDS.evaSvobodova
const bookingsOf = (id: string) => `/${CUSTOMERS_TAG}/${BOOKINGS_PATH.replace(`:${CUSTOMER_PARAM}`, id)}`
const jih = (id: string, query = '') => centreUrl('jih', `${bookingsOf(id)}${query}`)

/**
 * Customers T3 (design §4.1, §4.2, §8.2): the card's booking history, `GET /customers/:customerId/bookings?scope=…`,
 * upcoming by start ascending and past by start descending, in the ADR-0022 page envelope; a merged profile answers
 * 409 as the card does, another centre's 404, and it is never cached.
 */
describe('CustomerBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  const upcoming: string[] = []
  const past: string[] = []
  let merged: string

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await inCentre(db, JIH, async (tx) => {
      for (const n of [3, 1, 2])
        upcoming[n - 1] = (
          await cardBooking(tx, {
            profileId: EVA,
            startsAt: jihAt(day(n), '18:00'),
            status: BookingStatus.confirmed_unpaid,
          })
        ).bookingId
      for (const n of [1, 3, 2])
        past[n - 1] = (
          await cardBooking(tx, {
            profileId: EVA,
            startsAt: jihAt(day(-n), '18:00'),
            status: n === 2 ? BookingStatus.no_show : BookingStatus.completed,
          })
        ).bookingId
      // Never confirmed: in neither list.
      await cardBooking(tx, { profileId: EVA, startsAt: jihAt(day(-4), '12:00'), status: BookingStatus.expired })
      merged = await deskProfile(tx, { firstName: 'Eva', lastName: 'Svobodová', phoneE164: null })
      await tx.customerProfile.update({ where: { id: merged }, data: { mergedIntoId: EVA, mergedAt: new Date(AT) } })
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  const get = (url: string) => request(app.getHttpServer()).get(url).set(getAuthHeader('test-reception'))
  const row = (id: string, date: string, status: string) => ({
    id,
    date,
    startMinute: 18 * 60,
    endMinute: 19 * 60,
    minutes: 60,
    activityName: 'Squash',
    resourceName: 'Kurt 4',
    status,
    payment: { state: 'unpaid', payLater: false, outstandingMinor: 30_000 },
    feeMinor: null,
  })
  const validation = (message: string[]) => ({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: expect.any(String),
    details: message,
  })

  describe(`[GET] ${bookingsOf(`:${CUSTOMER_PARAM}`)}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      await expectStaffProtected(app, 'get', jih(EVA, '?scope=upcoming'), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer with 404", async () => {
      await expectForeignCentre404(app, 'get', jih(PEOPLE_IDS.severCustomer, '?scope=past'))
    })

    it('pages the upcoming bookings by start ascending, never cached', async () => {
      const res = await get(jih(EVA, '?scope=upcoming&pageSize=2&pageNumber=0'))
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        data: [row(upcoming[0] ?? '', day(1), 'confirmed_unpaid'), row(upcoming[1] ?? '', day(2), 'confirmed_unpaid')],
        pageSize: 2,
        pageNumber: 0,
        pageCount: 2,
        total: 3,
      })
    })

    it('pages the past bookings by start descending', async () => {
      const res = await get(jih(EVA, '?scope=past'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        data: [
          row(past[0] ?? '', day(-1), 'completed'),
          // A no-show's charge is written down: nothing is left to pay (payments design §2.2).
          {
            ...row(past[1] ?? '', day(-2), 'no_show'),
            payment: { state: 'unpaid', payLater: false, outstandingMinor: 0 },
          },
          row(past[2] ?? '', day(-3), 'completed'),
        ],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 3,
      })
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED and the survivor', async () => {
      const res = await get(jih(merged, '?scope=past'))
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'CUSTOMER_MERGED',
          message: 'This customer was merged into another profile.',
          details: [EVA],
        },
      })
    })

    it('refuses a missing or unknown scope, a bad page and an unknown parameter', async () => {
      const cases: [string, string[]][] = [
        ['', ['scope must be one of the following values: upcoming, past']],
        ['?scope=all', ['scope must be one of the following values: upcoming, past']],
        ['?scope=past&pageSize=0', ['pageSize must not be less than 1']],
        ['?scope=past&customerProfileId=x', ['property customerProfileId should not exist']],
      ]
      for (const [query, details] of cases) {
        const res = await get(jih(EVA, query))
        expect({ query, status: res.status, body: res.body }).toEqual({ query, status: 400, body: validation(details) })
      }
    })
  })
})
