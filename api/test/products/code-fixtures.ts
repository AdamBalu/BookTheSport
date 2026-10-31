import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { BOOKING_PATH, BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH, PRICE_PATH } from '../../src/booking/config'
import { DISCOUNT_CODES_TAG } from '../../src/products/config'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl } from '../utils/centre.utils'
import { court } from '../utils/my-bookings.utils'

/** Tuesday 10 November 2026, 10:00 at jih (CET). */
export const NOW = '2026-11-10T09:00:00.000Z'
export const TODAY = '2026-11-10'
/** Thursday: Squash costs 300 an hour until 15:00, test-customer (Studenti and Členové) 220, and may pay later. */
export const D = '2026-11-12'
export const AT_10 = jihAt(D, '10:00').toISOString()
export const WRONG_CODE = 'NEEXISTUJE-000000000'

export const jih = (path: string) => centreUrl('jih', path)
const squashOn = (courts: readonly number[], minutes = 60) => ({
  activityId: CATALOGUE_IDS.activities.squash,
  resourceIds: courts.map(court),
  startsAt: AT_10,
  minutes,
})

/** The calls of a checkout, as `identity`. */
export const checkoutOf = (app: INestApplication, identity: TestUsername = 'test-customer') => {
  const server = () => app.getHttpServer()
  const auth = getAuthHeader(identity)
  return {
    price: (courts: readonly number[], discountCode?: string, minutes = 60) =>
      request(server())
        .post(jih(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(auth)
        .send({
          activityId: CATALOGUE_IDS.activities.squash,
          startsAt: AT_10,
          minutes,
          courts: courts.map((n) => ({ resourceId: court(n), addOns: [] })),
          ...(discountCode === undefined ? {} : { discountCode }),
        }),
    hold: async (courts: readonly number[], minutes = 60): Promise<{ orderId: string; bookingIds: string[] }> => {
      const res = await request(server())
        .post(jih(`/${BOOKINGS_PATH}`))
        .set(auth)
        .send(squashOn(courts, minutes))
      expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
      const body = res.body as { orderId: string; bookings: { id: string }[] }
      return { orderId: body.orderId, bookingIds: body.bookings.map((booking) => booking.id) }
    },
    /** With a code, `expectedRemainderMinor` is what the price answered. */
    confirm: (orderId: string, expectedFingerprint: string, discountCode?: string, expectedRemainderMinor = 0) =>
      request(server())
        .post(jih(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${CONFIRM_PATH}`))
        .set(auth)
        .send({
          remainder: 'pay_later',
          addOns: [],
          expectedFingerprint,
          acceptTermsVersion: null,
          ...(discountCode === undefined ? {} : { discountCode, expectedRemainderMinor }),
        }),
  }
}

/** A code through the admin route; its generated string and id. */
export const createCode = async (app: INestApplication, body: object): Promise<{ id: string; code: string }> => {
  const res = await request(app.getHttpServer())
    .post(jih(`/${DISCOUNT_CODES_TAG}`))
    .set(getAuthHeader('test-centre-admin'))
    .send(body)
  expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  return res.body as { id: string; code: string }
}
