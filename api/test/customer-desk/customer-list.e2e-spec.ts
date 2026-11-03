import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus } from '../../generated/prisma'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { LIST_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { deskProfile, jihSquashBooking } from './customer-fixtures'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const LIST = `/${CUSTOMERS_TAG}/${LIST_PATH}`
/** 11:00 in Prague: "today" is 2026-11-04 at jih. */
const AT = '2026-11-04T10:00:00.000Z'
const UNKNOWN_ID = '0f000000-0000-4000-8000-000000000999'

interface Row {
  id: string
  firstName: string
  lastName: string
}

/** CUS-6 "Celý seznam" (customers design §4.2, §8.1): `POST /customers/list` by name, paged, by query and by group. */
describe('CustomerListController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  const ids: Record<string, string> = {}
  const id = (key: string): string => {
    const value = ids[key]
    if (value === undefined) throw new Error(`No fixture '${key}'.`)
    return value
  }
  let groupId: string
  let severGroupId: string

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await seedCatalogue(db)
    await seedPricing(db)
    for (const [key, firstName, lastName] of [
      ['zuzana', 'Zuzana', 'Listová'],
      ['adam', 'Adam', 'Listová'],
      ['cecilie', 'Cecílie', 'Lístková'],
      ['bohdan', 'Bohdan', 'Listový'],
      ['expired', 'Erik', 'Listový-Prošlý'],
      ['future', 'Filip', 'Listový-Budoucí'],
      ['revoked', 'Radek', 'Listový-Odebraný'],
    ] as const) {
      ids[key] = await deskProfile(db, JIH, { firstName, lastName })
    }
    ids.merged = await deskProfile(db, JIH, { firstName: 'Adam', lastName: 'Listová', mergedIntoId: id('adam') })
    const group = (centreId: string, name: string) =>
      inCentre(db, centreId, (tx) =>
        tx.customerGroup.create({
          data: { centreId, name, sortOrder: 50, joinRule: 'manual', validityKind: 'permanent' },
          select: { id: true },
        }),
      )
    groupId = (await group(JIH, 'Listoví')).id
    severGroupId = (await group(SEVER, 'Listoví')).id
    const day = (date: string) => new Date(`${date}T00:00:00.000Z`)
    await inCentre(db, JIH, (tx) =>
      tx.customerGroupMembership.createMany({
        data: [
          { profile: 'adam', validFrom: '2026-01-01', validUntil: null },
          { profile: 'bohdan', validFrom: '2026-11-04', validUntil: '2026-11-04' },
          { profile: 'expired', validFrom: '2026-01-01', validUntil: '2026-11-03' },
          { profile: 'future', validFrom: '2026-11-05', validUntil: null },
          {
            profile: 'revoked',
            validFrom: '2026-01-01',
            validUntil: null,
            revokedAt: new Date('2026-11-01T09:00:00Z'),
          },
        ].map((row) => ({
          centreId: JIH,
          groupId,
          customerProfileId: id(row.profile),
          source: 'manual' as const,
          validFrom: day(row.validFrom),
          validUntil: row.validUntil === null ? null : day(row.validUntil),
          revokedAt: row.revokedAt ?? null,
        })),
      }),
    )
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

  const jih = centreUrl('jih', LIST)
  const list = (body: object = {}) =>
    request(app.getHttpServer()).post(jih).set(getAuthHeader('test-reception')).send(body)
  const liveAtJih = () => db.customerProfile.count({ where: { centreId: JIH, mergedIntoId: null } })

  describe(`[POST] ${LIST}`, () => {
    it('has the staff security matrix; a foreign group answers 404', async () => {
      await expectStaffProtected(app, 'post', jih, { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(app, 'post', jih, { groupId: severGroupId })
    })

    it('pages every live profile by name with the centre total, never cached', async () => {
      const centreTotal = await liveAtJih()
      const first = await list({ pageSize: 4 }).expect(200)
      expect(first.headers['cache-control']).toBe('no-store')
      expect(first.body).toEqual({
        data: expect.any(Array),
        pageSize: 4,
        pageNumber: 0,
        pageCount: Math.ceil(centreTotal / 4),
        total: centreTotal,
        centreTotal,
      })
      const halves = [
        ...(await list({ pageSize: 2, pageNumber: 0 }).expect(200)).body.data,
        ...(await list({ pageSize: 2, pageNumber: 1 }).expect(200)).body.data,
      ]
      expect(halves).toEqual(first.body.data)
      const all = (await list({ pageSize: 100 }).expect(200)).body.data as Row[]
      expect(all.map((row) => row.id)).not.toContain(id('merged'))
      expect(all).toHaveLength(Math.min(centreTotal, 100))
    })

    it('narrows by the query without the 8-row cap, ordered by folded last name, first name', async () => {
      const res = await list({ q: 'listov' }).expect(200)
      expect(res.body).toEqual({
        data: [
          expect.objectContaining({ id: id('adam'), firstName: 'Adam', lastName: 'Listová' }),
          expect.objectContaining({ id: id('zuzana'), firstName: 'Zuzana', lastName: 'Listová' }),
          expect.objectContaining({ id: id('bohdan'), firstName: 'Bohdan', lastName: 'Listový' }),
          expect.objectContaining({ id: id('future'), lastName: 'Listový-Budoucí' }),
          expect.objectContaining({ id: id('revoked'), lastName: 'Listový-Odebraný' }),
          expect.objectContaining({ id: id('expired'), lastName: 'Listový-Prošlý' }),
        ],
        pageSize: 50,
        pageNumber: 0,
        pageCount: 1,
        total: 6,
        centreTotal: await liveAtJih(),
      })
      const page = await list({ q: 'listov', pageSize: 4, pageNumber: 1 }).expect(200)
      expect(page.body.data.map((row: Row) => row.id)).toEqual([id('revoked'), id('expired')])
      expect([page.body.total, page.body.pageCount]).toEqual([6, 2])
      const past = await list({ q: 'listov', pageSize: 4, pageNumber: 5 }).expect(200)
      expect([past.body.data, past.body.total]).toEqual([[], 6])
    })

    it('keeps the members of a group valid today, with their badges', async () => {
      const res = await list({ groupId }).expect(200)
      expect(res.body.data).toEqual([
        {
          id: id('adam'),
          customerNumber: expect.any(String),
          firstName: 'Adam',
          lastName: 'Listová',
          phoneE164: null,
          email: null,
          hasAccount: false,
          groups: [{ groupId, name: 'Listoví', joinRule: 'manual', validUntil: null }],
          owedMinor: 0,
          creditMinor: 0,
          standing: null,
          lastVisitDate: null,
          bookingCount: 0,
        },
        expect.objectContaining({
          id: id('bohdan'),
          groups: [{ groupId, name: 'Listoví', joinRule: 'manual', validUntil: '2026-11-04' }],
        }),
      ])
      expect(res.body.total).toBe(2)
      const both = await list({ groupId, q: 'zuzana' }).expect(200)
      expect(both.body.total).toBe(0)
    })

    it('treats the default group as no filter, and an unknown group as 404', async () => {
      const all = await list({ groupId: await defaultGroupIdOf(db, JIH) }).expect(200)
      expect(all.body.total).toBe(await liveAtJih())
      const unknown = await list({ groupId: UNKNOWN_ID })
      expect({ status: unknown.status, code: unknown.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it("shows the later of the source's last visit and the bookings' last visit; a sign-in is no visit", async () => {
      const profile = async (firstName: string, data: { importedLastVisitAt?: Date; lastActivityAt?: Date }) => {
        const profileId = await deskProfile(db, JIH, { firstName, lastName: 'Návštěvní' })
        await inCentre(db, JIH, (tx) => tx.customerProfile.update({ where: { id: profileId }, data }))
        return profileId
      }
      const played = async (profileId: string, startsAt: Date) => {
        await jihSquashBooking(db, JIH, profileId, startsAt, BookingStatus.completed)
        const booking = await inCentre(db, JIH, (tx) =>
          tx.booking.findFirstOrThrow({ where: { bookerProfileId: profileId }, select: { startsAt: true } }),
        )
        return booking.startsAt.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' })
      }
      // 23:30 UTC is the next day in Prague: the date is the centre's.
      const onlyImported = await profile('Ivana', { importedLastVisitAt: new Date('2026-10-19T23:30:00.000Z') })
      const bookedLater = await profile('Bára', { importedLastVisitAt: new Date('2026-01-05T10:00:00.000Z') })
      const bookedDate = await played(bookedLater, new Date('2026-11-02T09:00:00.000Z'))
      const importedLater = await profile('Ilja', { importedLastVisitAt: new Date('2026-11-03T17:00:00.000Z') })
      await played(importedLater, new Date('2026-09-10T09:00:00.000Z'))
      const signedIn = await profile('Saša', { lastActivityAt: new Date('2026-11-03T08:00:00.000Z') })

      const res = await list({ q: 'Návštěvní' }).expect(200)
      const visits = new Map(
        (res.body.data as (Row & { lastVisitDate: string | null })[]).map((row) => [row.id, row.lastVisitDate]),
      )
      expect(Object.fromEntries(visits)).toEqual({
        [onlyImported]: '2026-10-20',
        [bookedLater]: bookedDate,
        [importedLater]: '2026-11-03',
        [signedIn]: null,
      })
      expect(bookedDate > '2026-01-05').toBe(true)
    })

    it('answers 400 INVALID_SEARCH_QUERY for a query of 1 or 101 characters, and an empty page for dropped words', async () => {
      for (const q of ['a', 'x'.repeat(101)]) {
        const res = await list({ q })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 400, code: 'INVALID_SEARCH_QUERY' })
      }
      const dropped = await list({ q: 'a b' }).expect(200)
      expect([dropped.body.data, dropped.body.total]).toEqual([[], 0])
    })

    it('rejects bad paging, a bad group id and unknown properties with every validation message', async () => {
      const res = await list({ pageSize: 101, pageNumber: -1, groupId: 'x', centreId: SEVER })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property centreId should not exist',
        'pageSize must not be greater than 100',
        'groupId must be a UUID',
        'pageNumber must not be less than 0',
      ])
      const fraction = await list({ pageSize: 1.5 })
      expect(fraction.body.details).toEqual(['pageSize must be an integer number'])
    })
  })
})
