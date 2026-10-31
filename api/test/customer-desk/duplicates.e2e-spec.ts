import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { DISMISSALS_PATH, DUPLICATES_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { cardBooking, createCardTestApp, deskProfile, JIH } from './card-fixtures'

const SEVER = CENTRE_IDS.sever
const listUrl = (query = '') => centreUrl('jih', `/${CUSTOMERS_TAG}/${DUPLICATES_PATH}${query}`)
const dismissUrl = centreUrl('jih', `/${CUSTOMERS_TAG}/${DISMISSALS_PATH}`)
const PHONE = '+420608111222'
const NOT_A_PAIR = {
  statusCode: 400,
  code: 'NOT_A_DUPLICATE_PAIR',
  message: 'These two customers are not a possible duplicate.',
}

/**
 * Customers T6 (design §2.9, §4.1, §8.4; CUS-4, architect's call 12): `GET /customers/duplicates` lists every pair of
 * live profiles of the centre sharing a phone (three sharing one are three pairs), newest pair first, without merged
 * or dismissed ones; `POST /customers/duplicates/dismissals` stores "not the same person" once per ordered pair.
 */
describe('CustomerDuplicatesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  /** Three Černý profiles sharing PHONE, oldest first, and one merged into the first. */
  const ids = {} as Record<'oldest' | 'middle' | 'newest' | 'merged' | 'otherPhone', string>
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await onJih(async (tx) => {
      const cerny = (lastName: string, createdAt: string, phoneE164: string | null = PHONE) =>
        deskProfile(tx, { firstName: 'Tomáš', lastName, phoneE164, createdAt: new Date(createdAt) })
      ids.oldest = await cerny('Černý', '2025-01-10T10:00:00.000Z')
      ids.middle = await cerny('Cerny', '2026-03-01T10:00:00.000Z')
      ids.newest = await cerny('Černý ml.', '2026-10-01T10:00:00.000Z')
      ids.merged = await cerny('Černý', '2026-10-20T10:00:00.000Z')
      ids.otherPhone = await cerny('Černý', '2026-10-21T10:00:00.000Z', '+420608999000')
      await tx.customerProfile.update({
        where: { id: ids.merged },
        data: { mergedIntoId: ids.oldest, mergedAt: new Date('2026-10-22T10:00:00.000Z') },
      })
      await cardBooking(tx, {
        profileId: ids.middle,
        startsAt: jihAt('2026-09-01', '18:00'),
        status: BookingStatus.completed,
      })
    })
    // The same phone at sever is not a jih pair (XC-3).
    await inCentre(db, SEVER, async (tx) => {
      const profile = await tx.customerProfile.create({
        data: { centreId: SEVER, phoneE164: PHONE, language: 'cs' },
        select: { id: true },
      })
      await tx.person.create({
        data: { centreId: SEVER, customerProfileId: profile.id, firstName: 'Tomáš', lastName: 'Černý' },
      })
    })
  })

  afterEach(async () => {
    await onJih((tx) => tx.customerDuplicateDismissal.deleteMany({ where: { centreId: JIH } }))
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const list = (query = '') => api().get(listUrl(query)).set(getAuthHeader('test-reception'))
  const dismiss = (profileIds: unknown) =>
    api().post(dismissUrl).set(getAuthHeader('test-reception')).send({ profileIds })
  const side = (id: string, lastName: string, createdAt: string, bookingCount = 0) => ({
    id,
    customerNumber: expect.any(String),
    firstName: 'Tomáš',
    lastName,
    phoneE164: PHONE,
    email: null,
    hasAccount: false,
    createdAt,
    bookingCount,
  })
  const oldest = () => side(ids.oldest, 'Černý', '2025-01-10T10:00:00.000Z')
  const middle = () => side(ids.middle, 'Cerny', '2026-03-01T10:00:00.000Z', 1)
  const newest = () => side(ids.newest, 'Černý ml.', '2026-10-01T10:00:00.000Z')
  const pair = (a: object, b: object) => ({ a, b, reason: 'same_phone' })
  const page = (data: object[], pageSize: number, pageNumber: number, total: number) => ({
    data,
    pageSize,
    pageNumber,
    pageCount: Math.ceil(total / pageSize),
    total,
  })

  describe(`[GET] /${CUSTOMERS_TAG}/${DUPLICATES_PATH}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      await expectStaffProtected(app, 'get', listUrl(), { minRole: StaffRoleEnum.RECEPTION })
    })

    it('answers jih reception on another centre like a route that does not exist', async () => {
      const res = await api()
        .get(centreUrl('sever', `/${CUSTOMERS_TAG}/${DUPLICATES_PATH}`))
        .set(getAuthHeader('test-reception'))
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('lists three profiles sharing a phone as three pairs, newest pair first, older side as a', async () => {
      const res = await list().expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual(
        page([pair(oldest(), newest()), pair(middle(), newest()), pair(oldest(), middle())], 20, 0, 3),
      )
    })

    it('pages the pairs and caps the page at 20', async () => {
      expect((await list('?pageSize=2&pageNumber=1').expect(200)).body).toEqual(
        page([pair(oldest(), middle())], 2, 1, 3),
      )
      expect((await list('?pageSize=2&pageNumber=5').expect(200)).body).toEqual(page([], 2, 5, 3))
      const big = await list('?pageSize=21&foo=1').expect(400)
      expect(big.body).toEqual(invalid(['property foo should not exist', 'pageSize must not be greater than 20']))
    })

    it('leaves out a dismissed pair', async () => {
      await dismiss([ids.newest, ids.oldest]).expect(204)
      expect((await list().expect(200)).body).toEqual(
        page([pair(middle(), newest()), pair(oldest(), middle())], 20, 0, 2),
      )
    })
  })

  describe(`[POST] /${CUSTOMERS_TAG}/${DISMISSALS_PATH}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      await expectStaffProtected(app, 'post', dismissUrl, { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's profile, and an unknown id, with 404", async () => {
      const sever = await inCentre(db, SEVER, (tx) =>
        tx.customerProfile.findFirstOrThrow({ where: { centreId: SEVER, phoneE164: PHONE }, select: { id: true } }),
      )
      await expectForeignCentre404(app, 'post', dismissUrl, { profileIds: [ids.oldest, sever.id] })
      await expectForeignCentre404(app, 'post', dismissUrl, { profileIds: [ids.oldest, PEOPLE_IDS.severCustomer] })
      await expectForeignCentre404(app, 'post', dismissUrl, {
        profileIds: [ids.oldest, '00000000-0000-4000-8000-000000000000'],
      })
    })

    it('400 with every message for a wrong shape and for any extra property', async () => {
      expect((await dismiss([ids.oldest]).expect(400)).body).toEqual(
        invalid(['profileIds must contain at least 2 elements']),
      )
      expect((await dismiss([ids.oldest, ids.middle, ids.newest]).expect(400)).body).toEqual(
        invalid(['profileIds must contain no more than 2 elements']),
      )
      expect((await dismiss([ids.oldest, 'nope']).expect(400)).body).toEqual(
        invalid(['each value in profileIds must be a UUID']),
      )
      const extra = await api()
        .post(dismissUrl)
        .set(getAuthHeader('test-reception'))
        .send({ profileIds: [ids.oldest, ids.middle], dismissedByStaffId: ids.oldest })
        .expect(400)
      expect(extra.body).toEqual(invalid(['property dismissedByStaffId should not exist']))
    })

    it('400 NOT_A_DUPLICATE_PAIR for different phones, no phone, or one profile twice', async () => {
      expect((await dismiss([ids.oldest, ids.otherPhone]).expect(400)).body).toEqual(NOT_A_PAIR)
      expect((await dismiss([ids.oldest, ids.oldest]).expect(400)).body).toEqual(NOT_A_PAIR)
      expect((await dismiss([ids.oldest, ids.oldest.toUpperCase()]).expect(400)).body).toEqual(NOT_A_PAIR)
      const noPhone = await onJih((tx) => deskProfile(tx, { firstName: 'Bez', lastName: 'Telefonu', phoneE164: null }))
      const other = await onJih((tx) => deskProfile(tx, { firstName: 'Bez', lastName: 'Telefonu', phoneE164: null }))
      expect((await dismiss([noPhone, other]).expect(400)).body).toEqual(NOT_A_PAIR)
    })

    it('409 CUSTOMER_MERGED with the survivor for a merged profile', async () => {
      const res = await dismiss([ids.merged, ids.middle]).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CUSTOMER_MERGED',
        message: 'This customer was merged into another profile.',
        details: [ids.oldest],
      })
    })

    it('stores the ordered pair once, whichever order and case it is sent in, under the shared profile locks', async () => {
      const lock = app.get(CustomerProfileLock)
      const shareMany = jest.spyOn(lock, 'shareMany')
      try {
        await dismiss([ids.newest.toUpperCase(), ids.middle]).expect(204)
        await dismiss([ids.middle, ids.newest]).expect(204)
        expect(shareMany.mock.calls.map(([, profileIds]) => [...profileIds].sort())).toEqual([
          [ids.middle, ids.newest].sort(),
          [ids.middle, ids.newest].sort(),
        ])
      } finally {
        shareMany.mockRestore()
      }
      const [profileAId, profileBId] = [ids.middle, ids.newest].sort()
      // The second request stored nothing, so it logged nothing; the entry holds the two ids only.
      const stored = await onJih((tx) =>
        tx.customerDuplicateDismissal.findFirstOrThrow({
          where: { profileAId, profileBId },
          select: { id: true },
        }),
      )
      const entries = await onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'CustomerDuplicateDismissal', entityId: String(stored.id) },
          select: { actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
        }),
      )
      expect(entries).toEqual([
        {
          actorKind: 'staff',
          actorAccountId: await accountIdOf(db, 'test-reception'),
          oldValues: null,
          newValues: { profileAId, profileBId },
        },
      ])
      const rows = await onJih((tx) =>
        tx.customerDuplicateDismissal.findMany({
          select: { profileAId: true, profileBId: true, dismissedByStaffId: true, updatedBy: true },
        }),
      )
      const reception = await accountIdOf(db, 'test-reception')
      const staff = await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: reception } })
      expect(rows).toEqual([{ profileAId, profileBId, dismissedByStaffId: staff.id, updatedBy: reception }])
    })
  })
})
