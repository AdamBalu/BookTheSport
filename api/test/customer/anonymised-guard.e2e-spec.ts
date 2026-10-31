import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BookingEligibilityService } from '../../src/booking/bookings/eligibility.service'
import { BOOKINGS_PATH, CHECK_IN_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { LIVE_PROFILE } from '../../src/customer/live-profile'
import {
  BLOCK_PATH,
  BOOKING_LIMIT_LIFT_PATH,
  CONTACT_PATH,
  DISMISSALS_PATH,
  GROUP_MEMBERSHIPS_PATH,
  MERGE_PATH,
  NOTES_PATH,
  PAY_LATER_PATH,
} from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { participate } from '../booking/check-in-fixtures'
import { cardBooking, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { customerUrl, deskUrl } from '../customer-desk/desk-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

/** Tuesday 10 November 2026, 10:00 at jih. */
const NOW = '2026-11-10T09:00:00.000Z'
const AT_11 = jihAt('2026-11-10', '11:00')
const ANONYMISED = {
  statusCode: 409,
  code: 'CUSTOMER_ANONYMISED',
  message: 'This customer was anonymised.',
}
const NO_PROFILE = {
  statusCode: 409,
  code: 'PROFILE_NOT_FOUND',
  message: 'You have no profile at this centre yet.',
}

/**
 * Customer-data design §2.2, §5.5: `LIVE_PROFILE` skips an anonymised profile; every desk write stops at the profile lock
 * with 409 `CUSTOMER_ANONYMISED`, reads stay open; a hold finds it gone, also when it held the row lock first; check-in
 * alone may still resolve a booking of an anonymised profile.
 */
describe('Anonymised profile guard', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let anonymised: string
  let live: string
  let groupId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    freezeDate(NOW)
    await onJih(async (tx) => {
      anonymised = await deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null })
      live = await deskProfile(tx, { firstName: 'Marie', lastName: 'Stálá', phoneE164: null })
      await anonymiseProfile(tx, anonymised, new Date(NOW))
      groupId = (await tx.customerGroup.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })).id
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('LIVE_PROFILE', () => {
    it('finds the live profile and not the anonymised one', async () => {
      const found = await onJih((tx) =>
        tx.customerProfile.findMany({
          where: { id: { in: [anonymised, live] }, ...LIVE_PROFILE },
          select: { id: true },
        }),
      )
      expect(found).toEqual([{ id: live }])
    })
  })

  describe('desk writes', () => {
    const writes: [string, () => request.Test][] = [
      ['contact', () => api().patch(customerUrl(CONTACT_PATH, anonymised)).set(admin()).send({ firstName: 'Nový' })],
      ['note', () => api().post(customerUrl(NOTES_PATH, anonymised)).set(admin()).send({ text: 'Poznámka' })],
      ['block', () => api().put(customerUrl(BLOCK_PATH, anonymised)).set(admin()).send({ reason: 'Důvod blokace' })],
      ['unblock', () => api().delete(customerUrl(BLOCK_PATH, anonymised)).set(admin())],
      ['limit lift', () => api().post(customerUrl(BOOKING_LIMIT_LIFT_PATH, anonymised)).set(admin()).send({})],
      ['pay later', () => api().put(customerUrl(PAY_LATER_PATH, anonymised)).set(admin()).send({ trusted: true })],
      [
        'group membership',
        () => api().post(customerUrl(GROUP_MEMBERSHIPS_PATH, anonymised)).set(admin()).send({ groupId }),
      ],
      [
        'merge, anonymised survivor',
        () => api().post(customerUrl(MERGE_PATH, anonymised)).set(admin()).send({ duplicateId: live }),
      ],
      [
        'merge, anonymised duplicate',
        () => api().post(customerUrl(MERGE_PATH, live)).set(admin()).send({ duplicateId: anonymised }),
      ],
      [
        'dismissal',
        () =>
          api()
            .post(deskUrl(DISMISSALS_PATH, {}))
            .set(admin())
            .send({ profileIds: [anonymised, live] }),
      ],
      [
        'desk booking',
        () =>
          api()
            .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}`))
            .set(admin())
            .send({
              activityId: CATALOGUE_IDS.activities.squash,
              resourceId: CATALOGUE_IDS.resources.squashKurt4,
              startsAt: '2026-11-12T18:00:00.000Z',
              minutes: 60,
              customerProfileId: anonymised,
              payment: 'at_desk',
              addOns: [],
              expectedFingerprint: 'a'.repeat(64),
            }),
      ],
    ]

    it.each(writes)('%s answers 409 CUSTOMER_ANONYMISED and changes nothing', async (_name, write) => {
      const before = await onJih((tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: anonymised } }))
      const res = await write()
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 409, body: ANONYMISED })
      expect(await onJih((tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: anonymised } }))).toEqual(before)
    })
  })

  describe('the hold', () => {
    it('finds no profile for a caller whose profile was anonymised before the request', async () => {
      const { emailNormalized } = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: PEOPLE_IDS.jihLimited },
          select: { emailNormalized: true },
        }),
      )
      expect(emailNormalized).not.toBeNull()
      await onJih((tx) => anonymiseProfile(tx, PEOPLE_IDS.jihLimited, new Date(NOW)))

      const res = await api()
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer-limited'))
        .send({
          activityId: CATALOGUE_IDS.activities.squash,
          resourceIds: [CATALOGUE_IDS.resources.squashKurt4],
          startsAt: '2026-11-12T18:00:00.000Z',
          minutes: 60,
        })
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 409, body: NO_PROFILE })
    })

    it('re-reads the profile after the row lock: an erasure that held the lock answers 404 PROFILE_NOT_FOUND', async () => {
      const eligibility = app.get(BookingEligibilityService)
      const refused = onJih((tx) => eligibility.assertCanBook(tx as never, anonymised, new Date(NOW)))
      await expect(refused).rejects.toMatchObject({ code: 'PROFILE_NOT_FOUND', status: 404 })
    })
  })

  describe('check-in', () => {
    it('may still resolve a booking of an anonymised profile', async () => {
      const { bookingId, personId } = await onJih(async (tx) => {
        const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
        const made = await cardBooking(tx, { profileId, startsAt: AT_11, status: 'confirmed_unpaid' })
        await participate(tx, made.bookingId, profileId)
        await anonymiseProfile(tx, profileId, new Date(NOW))
        const person = await tx.person.findFirstOrThrow({
          where: { customerProfileId: profileId },
          select: { id: true },
        })
        return { bookingId: made.bookingId, personId: person.id }
      })

      await api()
        .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}/${bookingId}/${CHECK_IN_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ expectedVersion: 0, via: 'manual', siblings: [] })
        .expect(200)

      const attendance = await onJih((tx) =>
        tx.attendance.findMany({ where: { bookingId }, select: { personId: true } }),
      )
      expect(attendance).toEqual([{ personId }])
    })
  })
})
