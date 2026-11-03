import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { BOOKING_PATH, PRICE_PATH } from '../../src/booking/config'
import { addDays } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HOLDINGS_PATH, ME_PATH, SHOP_PATH } from '../../src/products/config'
import { HoldingsDto, ShopProductDto } from '../../src/products/holdings/holdings.dto'
import { membershipDates, periodEnd, periodMonthsOf } from '../../src/products/memberships/membership-dates'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, squashAt } from '../utils/my-bookings.utils'
import { JIH, saleFixtures } from './sale-fixtures'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const WATCH = PEOPLE_IDS.jihWatch
const ACT = CATALOGUE_IDS.activities
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'

/** MEM-1, MEM-2 (passes design §2.3, plan V4). The horizon has its own suite, `test/booking/horizon.e2e-spec.ts`. */
describe('Memberships', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof saleFixtures>

  const get = (path: string, identity: Parameters<typeof getAuthHeader>[0] = 'test-customer-watch') =>
    request(app.getHttpServer()).get(centreUrl('jih', path)).set(getAuthHeader(identity))
  const memberships = async (profileId: string) =>
    f.onJih((tx) =>
      tx.membership.findMany({
        where: { customerProfileId: profileId },
        orderBy: { startsOn: 'asc' },
        select: { startsOn: true, endsOn: true, horizonDays: true, freeMinutesPerPeriod: true, id: true },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = saleFixtures(app, db)
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('dates', () => {
    it('ends the day before the same date next period, in local dates', () => {
      expect(membershipDates('2026-11-10', null, 12)).toEqual({ startsOn: '2026-11-10', endsOn: '2027-11-09' })
      expect(membershipDates('2026-03-01', null, 1)).toEqual({ startsOn: '2026-03-01', endsOn: '2026-03-31' })
      // Over the change of clocks: dates, never instants.
      expect(membershipDates('2026-03-29', null, 1)).toEqual({ startsOn: '2026-03-29', endsOn: '2026-04-28' })
      expect(membershipDates('2026-10-25', null, 1)).toEqual({ startsOn: '2026-10-25', endsOn: '2026-11-24' })
    })

    it('clamps to the end of a shorter month', () => {
      expect(periodEnd('2026-01-31', 1)).toBe('2026-02-28')
      expect(periodEnd('2026-01-29', 1)).toBe('2026-02-28')
      expect(periodEnd('2026-01-28', 1)).toBe('2026-02-27')
      expect(periodEnd('2028-01-31', 1)).toBe('2028-02-29')
      expect(periodEnd('2028-02-29', 12)).toBe('2029-02-28')
      expect(periodEnd('2026-10-31', 6)).toBe('2027-04-30')
    })

    it('lasts any period from 1 to 36 months', () => {
      expect(membershipDates('2026-11-10', null, 6)).toEqual({ startsOn: '2026-11-10', endsOn: '2027-05-09' })
      expect(membershipDates('2026-11-10', null, 2).endsOn).toBe('2027-01-09')
      expect(membershipDates('2026-11-10', null, 36).endsOn).toBe('2029-11-09')
      expect(membershipDates('2026-11-10', '2027-05-09', 6)).toEqual({ startsOn: '2027-05-10', endsOn: '2027-11-09' })
      expect(periodEnd('2026-08-31', 6)).toBe('2027-02-28')
      expect(periodEnd('2027-08-31', 6)).toBe('2028-02-29')
    })

    it('starts the day after the latest end, or today when that has passed', () => {
      expect(membershipDates('2026-11-10', '2026-12-31', 1)).toEqual({ startsOn: '2027-01-01', endsOn: '2027-01-31' })
      expect(membershipDates('2026-11-10', '2026-11-09', 1).startsOn).toBe('2026-11-10')
      expect(membershipDates('2026-11-10', '2026-11-10', 1).startsOn).toBe('2026-11-11')
    })

    it('reads a period back from its dates', () => {
      expect(periodMonthsOf('2026-11-10', '2027-11-09')).toBe(12)
      expect(periodMonthsOf('2026-01-31', '2026-02-28')).toBe(1)
      expect(periodMonthsOf('2026-11-10', '2027-05-09')).toBe(6)
      expect(periodMonthsOf('2026-03-01', '2026-03-31')).toBe(1)
    })

    it('reads every period back from its dates, whichever day it starts on', () => {
      const days = Array.from({ length: 1461 }, (_, day) => addDays('2026-01-01', day))
      for (let months = 1; months <= 36; months += 1)
        for (const from of days) expect([from, periodMonthsOf(from, periodEnd(from, months))]).toEqual([from, months])
    })
  })

  describe('a sale', () => {
    it('writes the membership with its terms copied, its group row and its free-time pass, in one go', async () => {
      const groupId = await f.membershipGroup()
      const product = await f.membership({
        grantsGroupId: groupId,
        horizonDays: 30,
        freeTimeActivityId: ACT.squash,
        freeMinutesPerPeriod: 150,
      })
      const sold = await f.sell(product, TRUSTED)
      const [membership] = await memberships(TRUSTED)
      expect(membership).toMatchObject({
        startsOn: new Date('2026-11-10'),
        endsOn: new Date('2027-11-09'),
        horizonDays: 30,
        freeMinutesPerPeriod: 150,
      })
      const row = await f.onJih((tx) =>
        tx.customerGroupMembership.findFirstOrThrow({ where: { groupId, customerProfileId: TRUSTED } }),
      )
      expect(row).toMatchObject({
        source: 'membership',
        membershipId: membership?.id,
        validFrom: new Date('2026-11-10'),
        validUntil: new Date('2027-11-09'),
        revokedAt: null,
        grantedByStaffId: null,
      })
      const pass = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({ where: { membershipId: membership?.id }, include: { allowances: true } }),
      )
      expect(pass).toMatchObject({
        holderProfileId: TRUSTED,
        orderLineId: null,
        productId: product.id,
        validFrom: new Date('2026-11-10'),
        validUntil: new Date('2027-11-09'),
      })
      // Squash's shortest booking is 30 minutes in the seed: 150 / 30 = 5 uses, worth nothing.
      expect(pass.allowances.map((a) => [a.activityId, a.usesGranted, a.minutesPerUse, a.valuePerUseMinor])).toEqual([
        [ACT.squash, 5, 30, 0],
      ])
      expect(sold.amountMinor).toBe(480_000)
    })

    it('gives no pass for free minutes shorter than one use', async () => {
      const product = await f.membership({ freeTimeActivityId: ACT.squash, freeMinutesPerPeriod: 20 })
      const sold = await f.sell(product, TRUSTED)
      const count = await f.onJih((tx) => tx.pass.count({ where: { membership: { orderLineId: sold.lineId } } }))
      expect(count).toBe(0)
    })

    it('renews contiguously, without an overlap, when bought early', async () => {
      const product = await f.membership({ periodMonths: 1 })
      await f.sell(product, WATCH)
      await f.sell(product, WATCH)
      await f.sell(product, WATCH)
      const rows = await memberships(WATCH)
      expect(rows.map((row) => [row.startsOn, row.endsOn])).toEqual([
        [new Date('2026-11-10'), new Date('2026-12-09')],
        [new Date('2026-12-10'), new Date('2027-01-09')],
        [new Date('2027-01-10'), new Date('2027-02-09')],
      ])
    })

    it('sells and renews a period of 6 months, contiguously', async () => {
      const product = await f.membership({ grantsGroupId: await f.membershipGroup(), periodMonths: 6 })
      await f.sell(product, WATCH)
      await f.sell(product, WATCH)
      const rows = await f.onJih((tx) =>
        tx.membership.findMany({
          where: { productId: product.id },
          orderBy: { startsOn: 'asc' },
          select: { startsOn: true, endsOn: true },
        }),
      )
      expect(rows.map((row) => [row.startsOn, row.endsOn])).toEqual([
        [new Date('2026-11-10'), new Date('2027-05-09')],
        [new Date('2027-05-10'), new Date('2027-11-09')],
      ])
    })

    it('reads an imported row of the group as what a renewal follows', async () => {
      const groupId = await f.membershipGroup()
      await f.onJih((tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId,
            customerProfileId: TRUSTED,
            source: 'imported',
            validFrom: new Date('2026-01-01'),
            validUntil: new Date('2026-12-31'),
          },
        }),
      )
      const sold = await f.sell(await f.membership({ grantsGroupId: groupId, periodMonths: 1 }), TRUSTED)
      const membership = await f.onJih((tx) => tx.membership.findFirstOrThrow({ where: { orderLineId: sold.lineId } }))
      expect(membership.startsOn).toEqual(new Date('2027-01-01'))
    })

    it('refuses before any money when an imported row of the group has no end', async () => {
      const groupId = await f.membershipGroup()
      await f.onJih((tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId,
            customerProfileId: TRUSTED,
            source: 'imported',
            validFrom: new Date('2026-01-01'),
            validUntil: null,
          },
        }),
      )
      await expect(f.order(await f.membership({ grantsGroupId: groupId }), TRUSTED)).rejects.toMatchObject({
        code: 'GROUP_MEMBERSHIP_OVERLAP',
      })
    })

    it('keeps a sold row out of staff hands: the desk route refuses to revoke it', async () => {
      const groupId = await f.membershipGroup()
      await f.sell(await f.membership({ grantsGroupId: groupId }), TRUSTED)
      const row = await f.onJih((tx) =>
        tx.customerGroupMembership.findFirstOrThrow({ where: { groupId, customerProfileId: TRUSTED } }),
      )
      const res = await request(app.getHttpServer())
        .post(centreUrl('jih', `/customers/${TRUSTED}/group-memberships/${String(row.id)}/revoke`))
        .set(getAuthHeader('test-reception'))
      expect(res.body.code).toBe('GROUP_MEMBERSHIP_MANAGED')
    })
  })

  describe('member prices', () => {
    const priced = async (identity: Parameters<typeof getAuthHeader>[0], date: string): Promise<number> => {
      const { resourceIds, ...slot } = squashAt(1, date, '19:00')
      const res = await request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(getAuthHeader(identity))
        .send({ ...slot, resourceId: resourceIds[0], addOns: [] })
      expect(res.status).toBe(200)
      return res.body.totalMinor as number
    }

    it('reads the group from the membership: its price from its first day to its last', async () => {
      const product = await f.membership({ grantsGroupId: PRICING_IDS.groups.clenove, periodMonths: 1 })
      const date = '2026-11-12'
      const before = await priced('test-customer-blocked', date)
      await f.sell(product, PEOPLE_IDS.jihBlocked)
      const after = await priced('test-customer-blocked', date)
      expect(after).toBeLessThan(before)
    })

    it('its group archived meanwhile: the paid period runs its course, and it can no longer be bought or renewed', async () => {
      const groupId = await f.membershipGroup()
      const product = await f.membership({ grantsGroupId: groupId, periodMonths: 1 })
      const { lineId } = await f.sell(product, WATCH)
      await f.onJih((tx) => tx.customerGroup.update({ where: { id: groupId }, data: { archivedAt: new Date(NOW) } }))
      const held = (await get(`/${ME_PATH}/${HOLDINGS_PATH}`).expect(200)).body as {
        memberships: { state: string; groupName: string }[]
      }
      expect(held.memberships).toContainEqual(expect.objectContaining({ state: 'active' }))
      const row = await f.onJih((tx) =>
        tx.customerGroupMembership.findFirstOrThrow({
          where: { membership: { orderLineId: lineId } },
          select: { revokedAt: true },
        }),
      )
      expect(row.revokedAt).toBeNull()
      await expect(f.order(product, WATCH)).rejects.toMatchObject({ code: 'PRODUCT_NOT_ON_SALE' })
    })
  })

  describe('holdings', () => {
    it('reads active, upcoming and ended, with what renewal needs, by the dates of each', async () => {
      const groupId = await f.membershipGroup()
      const product = await f.membership({ grantsGroupId: groupId, periodMonths: 1, name: 'Měsíční', horizonDays: 21 })
      await f.sell(product, PEOPLE_IDS.jihCustomer)
      await f.sell(product, PEOPLE_IDS.jihCustomer)
      const ended = await f.onJih((tx) =>
        tx.membership.create({
          data: {
            centreId: JIH,
            productId: product.id,
            customerProfileId: CUSTOMER,
            startsOn: new Date('2026-09-01'),
            endsOn: new Date('2026-09-30'),
          },
          select: { id: true },
        }),
      )
      const res = await get(`/${ME_PATH}/${HOLDINGS_PATH}`, 'test-customer').expect(200)
      const rows = (res.body as HoldingsDto).memberships.filter((row) => row.name === 'Měsíční')
      expect(rows.map((row) => [row.state, row.startsOn, row.endsOn])).toEqual([
        ['active', '2026-11-10', '2026-12-09'],
        ['upcoming', '2026-12-10', '2027-01-09'],
        ['ended', '2026-09-01', '2026-09-30'],
      ])
      expect(rows[0]).toEqual({
        id: expect.any(String),
        name: 'Měsíční',
        periodMonths: 1,
        startsOn: '2026-11-10',
        endsOn: '2026-12-09',
        state: 'active',
        groupName: expect.stringContaining('Členové'),
        horizonDays: 21,
        freeMinutes: null,
        renewProductId: product.id,
        importedVoidable: false,
      })
      expect(ended.id).toEqual(expect.any(String))

      await f.onJih((tx) => tx.product.update({ where: { id: product.id }, data: { status: 'archived' } }))
      const off = await get(`/${ME_PATH}/${HOLDINGS_PATH}`, 'test-customer').expect(200)
      const offRows = (off.body as HoldingsDto).memberships.filter((row) => row.name === 'Měsíční')
      expect(offRows.map((row) => row.renewProductId)).toEqual([null, null, null])
      expect(offRows[0]?.state).toBe('active')
    })

    it('marks a free-time pass as from the membership', async () => {
      await f.sell(
        await f.membership({ name: 'S volnými hodinami', freeTimeActivityId: ACT.squash, freeMinutesPerPeriod: 120 }),
        CUSTOMER,
      )
      const res = await get(`/${ME_PATH}/${HOLDINGS_PATH}`, 'test-customer').expect(200)
      const pass = (res.body as HoldingsDto).passes.find((row) => row.name === 'S volnými hodinami')
      expect(pass).toMatchObject({ fromMembership: true, state: 'usable' })
    })
  })

  describe('the shop', () => {
    beforeAll(async () => {
      await f.sellsOnline()
    })

    it('answers a membership with its dates if bought today, and the membership a purchase follows', async () => {
      const groupId = await f.membershipGroup()
      const product = await f.membership({
        grantsGroupId: groupId,
        name: 'V nabídce',
        periodMonths: 1,
        horizonDays: 30,
        freeTimeActivityId: ACT.squash,
        freeMinutesPerPeriod: 120,
      })
      const row = async () =>
        ((await get(`/${ME_PATH}/${SHOP_PATH}`, 'test-customer-trusted').expect(200)).body as ShopProductDto[]).find(
          (shop) => shop.id === product.id,
        )
      expect(await row()).toMatchObject({
        kind: 'membership',
        periodMonths: 1,
        horizonDays: 30,
        freeMinutes: 120,
        grantsGroupName: expect.stringContaining('Členové'),
        renewsMembershipId: null,
        startsOnIfBought: '2026-11-10',
        endsOnIfBought: '2026-12-09',
      })
      const sold = await f.sell(product, TRUSTED)
      const held = await f.onJih((tx) => tx.membership.findFirstOrThrow({ where: { orderLineId: sold.lineId } }))
      expect(await row()).toMatchObject({
        renewsMembershipId: held.id,
        startsOnIfBought: '2026-12-10',
        endsOnIfBought: '2027-01-09',
      })
    })
  })
})
