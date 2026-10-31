import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMER_DATA_TAG, RETENTION_IMPACT_PATH, RETENTION_PATH } from '../../src/customer-data/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, createCardTestApp, deskProfile } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { JIH } from './erasure-fixtures'
import { anonymiseTaskOf, monthsBefore } from './retention-fixtures'

const NOW = '2026-11-10T09:00:00.000Z'
const now = new Date(NOW)
const monthsAgo = (months: number): Date => monthsBefore(now, months)
const URL = centreUrl('jih', `/${CUSTOMER_DATA_TAG}/${RETENTION_PATH}`)
const IMPACT_URL = centreUrl('jih', `/${CUSTOMER_DATA_TAG}/${RETENTION_IMPACT_PATH}`)

/** GDPR-2 (customer-data design §2.6, §4.1, §5.4, §11 T5, §11.1): the period, its audit, and the count the job honours. */
describe('RetentionController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  const get = () => api().get(URL).set(admin())
  const put = (body: object) => api().put(URL).set(admin()).send(body)
  const impact = (months: unknown) => api().get(IMPACT_URL).query({ months }).set(admin())
  const lastBookingMonthsAgo = async (months: number) => {
    const profileId = await onJih((tx) =>
      deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null, createdAt: monthsAgo(60) }),
    )
    await onJih((tx) => cardBooking(tx, { profileId, startsAt: monthsAgo(months), status: 'completed' }))
    return profileId
  }
  const periodEntries = async () => {
    const entries = await onJih((tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CentreSettings' },
        select: { actorAccountId: true, oldValues: true, newValues: true },
        orderBy: { createdAt: 'asc' },
      }),
    )
    return entries.filter((entry) => JSON.stringify(entry.newValues).includes('anonymiseAfterMonths'))
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    freezeDate(NOW)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security (§11.1)', () => {
    it('centre admin only, never support, no-store', async () => {
      await expectStaffProtected(app, 'get', URL, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'get', `${IMPACT_URL}?months=12`, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'put', URL, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await createSupportGrant(db, 'active')
      try {
        const support = getAuthHeader('test-platform-admin')
        for (const call of [
          () => api().get(URL).set(support),
          () => api().get(`${IMPACT_URL}?months=12`).set(support),
          () => api().put(URL).set(support).send({ anonymiseAfterMonths: 12 }),
        ]) {
          const res = await call()
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        }
      } finally {
        await deleteSupportGrants(db)
      }
      for (const res of [await get(), await impact(12), await put({ anonymiseAfterMonths: 36 })])
        expect(res.headers['cache-control']).toBe('no-store')
    })

    it.each([[6], [11], [121], [1.5], ['36'], [null]])('PUT refuses %j', async (value) => {
      const res = await put({ anonymiseAfterMonths: value }).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })

    it('PUT refuses an empty body and an undeclared property', async () => {
      await put({}).expect(400)
      const res = await put({ anonymiseAfterMonths: 36, updatedBy: 'x' }).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
      expect(res.body.details).toEqual(['property updatedBy should not exist'])
    })

    it.each([[0], [11], [121], [1.5], ['x']])('impact refuses months=%j', async (months) => {
      const res = await impact(months).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })

    it('impact refuses a missing months', async () => {
      await api().get(IMPACT_URL).set(admin()).expect(400)
    })
  })

  describe('the period', () => {
    it('reads 36 by default', async () => {
      expect((await get().expect(200)).body).toEqual({ anonymiseAfterMonths: 36, nextRunCount: 0 })
    })

    it('an unchanged value writes nothing; a change is audited with old and new, and read back', async () => {
      const read = () => onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
      const before = await read()
      const same = await put({ anonymiseAfterMonths: 36 }).expect(200)
      expect(same.body).toEqual({ anonymiseAfterMonths: 36, nextRunCount: 0 })
      expect(await periodEntries()).toEqual([])
      expect(await read()).toEqual(before)

      expect((await put({ anonymiseAfterMonths: 48 }).expect(200)).body.anonymiseAfterMonths).toBe(48)
      const actor = await accountIdOf(db, 'test-centre-admin')
      expect(await periodEntries()).toEqual([
        { actorAccountId: actor, oldValues: { anonymiseAfterMonths: 36 }, newValues: { anonymiseAfterMonths: 48 } },
      ])
      expect((await get().expect(200)).body.anonymiseAfterMonths).toBe(48)
      expect((await read()).updatedBy).toBe(actor)
      await put({ anonymiseAfterMonths: 36 }).expect(200)
    })
  })

  describe('the count (§2.6)', () => {
    it('is what the job then does, at the saved period and at a shorter one', async () => {
      const gone = await lastBookingMonthsAgo(40)
      const atTwoYears = await lastBookingMonthsAgo(20)
      const recent = await lastBookingMonthsAgo(6)
      expect((await get().expect(200)).body).toEqual({ anonymiseAfterMonths: 36, nextRunCount: 1 })
      expect((await impact(12).expect(200)).body).toEqual({ months: 12, affected: 2 })
      expect((await impact(120).expect(200)).body).toEqual({ months: 120, affected: 0 })

      const log = jest.spyOn(app.get(CustomLogger, { strict: false }), 'log')
      const task = anonymiseTaskOf(app)
      await app.get(ClsService).run(() => task.run(now))
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'CUSTOMER_ANONYMISE_DONE', anonymised: 1 }))
      expect((await get().expect(200)).body.nextRunCount).toBe(0)
      expect((await impact(12).expect(200)).body).toEqual({ months: 12, affected: 1 })

      const anonymised = await onJih((tx) =>
        tx.customerProfile.findMany({
          where: { id: { in: [gone, atTwoYears, recent] }, anonymisedAt: { not: null } },
          select: { id: true },
        }),
      )
      expect(anonymised).toEqual([{ id: gone }])
    })
  })
})
