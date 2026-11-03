import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { MY_BOOKINGS_PATH, MY_ORDERS_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HOLDINGS_PATH, ME_PATH, RECEPTION_PATH, SHOP_PATH } from '../../src/products/config'
import { HoldingsDto } from '../../src/products/holdings/holdings.dto'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'
import { JIH, saleFixtures } from './sale-fixtures'

const ME_HOLDINGS = `/${ME_PATH}/${HOLDINGS_PATH}`
const ME_SHOP = `/${ME_PATH}/${SHOP_PATH}`
const DESK_SHOP = `/${RECEPTION_PATH}/${SHOP_PATH}`
const cardHoldings = (id: string) => `/${RECEPTION_PATH}/customers/${id}/${HOLDINGS_PATH}`
const CUSTOMER = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const ACT = CATALOGUE_IDS.activities
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'
const onPg = readPgSmokeRun() ? it : it.skip

/**
 * Passes design §8.2, §15 cases 8–9, Review Focus 8, plan V4. Also on real PostgreSQL (`jest-e2e-pg.json`): the race is
 * real only there.
 */
describe('Fulfilment and holdings', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof saleFixtures>
  let ledger: LedgerService

  const url = (path: string) => centreUrl('jih', path)
  const get = (path: string, identity: Parameters<typeof getAuthHeader>[0] = 'test-customer') =>
    request(app.getHttpServer()).get(url(path)).set(getAuthHeader(identity))
  const mine = async (): Promise<HoldingsDto> => {
    const res = await get(ME_HOLDINGS).expect(200)
    return res.body as HoldingsDto
  }
  const entriesOf = (orderId: string) =>
    f.onJih((tx) =>
      tx.ledgerTransaction.findMany({
        where: { entries: { some: { account: { orderId } } } },
        select: { kind: true, entries: { select: { amountMinor: true, account: { select: { kind: true } } } } },
      }),
    )
  const accountsOf = (entries: Awaited<ReturnType<typeof entriesOf>>) =>
    entries.map(({ kind, entries: rows }) => ({
      kind,
      on: Object.fromEntries(rows.map((row) => [row.account.kind, Number(row.amountMinor)])),
    }))
  const outstanding = (orderId: string) => f.onJih((tx) => ledger.outstandingRows(tx, { orderIds: [orderId] }))

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    f = saleFixtures(app, db)
    ledger = app.get(LedgerService)
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('createOrder', () => {
    it('writes one product line and one charge part, and posts nothing', async () => {
      const product = await f.mix8()
      const sold = await f.order(product, TRUSTED)
      expect(sold.amountMinor).toBe(180_000)
      const order = await f.onJih((tx) =>
        tx.order.findUniqueOrThrow({
          where: { id: sold.orderId },
          select: {
            customerProfileId: true,
            status: true,
            lines: {
              select: { uid: true, kind: true, label: true, productId: true, amountMinor: true, vatRateBp: true },
            },
            dueParts: { select: { id: true, purpose: true, amountMinor: true, dueAt: true } },
          },
        }),
      )
      expect(order).toEqual({
        customerProfileId: TRUSTED,
        status: 'open',
        lines: [
          {
            uid: sold.lineId,
            kind: 'product',
            label: 'Mix 8',
            productId: product.id,
            amountMinor: 180_000,
            vatRateBp: 2100,
          },
        ],
        dueParts: [{ id: sold.duePartId, purpose: 'charge', amountMinor: 180_000, dueAt: new Date(NOW) }],
      })
      expect(await entriesOf(sold.orderId)).toEqual([])
    })

    it.each([
      ['archived', () => ({ status: 'archived' as const })],
      ['past its date', () => ({ validityMonths: null, validUntilDate: new Date('2026-11-09') })],
    ])('refuses a product %s with 409 PRODUCT_NOT_ON_SALE', async (_name, data) => {
      const product = await f.mix8(data())
      await expect(f.order(product, TRUSTED)).rejects.toMatchObject({
        code: 'PRODUCT_NOT_ON_SALE',
        message: 'This product is not on sale.',
      })
    })

    it('refuses a product naming a group or an activity since archived', async () => {
      const groupId = await f.membershipGroup()
      const product = await f.membership({ grantsGroupId: groupId })
      await f.onJih((tx) => tx.customerGroup.update({ where: { id: groupId }, data: { archivedAt: new Date(NOW) } }))
      await expect(f.order(product, TRUSTED)).rejects.toMatchObject({ code: 'PRODUCT_NOT_ON_SALE' })
    })
  })

  describe('an order unpaid and unfulfilled', () => {
    it('owes nothing, and shows on no card, in no holdings and in no booking list', async () => {
      const before = (await get(`/${MY_BOOKINGS_PATH}`).query({ scope: 'upcoming' })).body
      const sold = await f.order(await f.mix8({ name: 'Nezaplacená' }), CUSTOMER)
      expect(await outstanding(sold.orderId)).toEqual([])
      const holdings = await mine()
      expect(holdings.passes.map((pass) => pass.name)).not.toContain('Nezaplacená')
      const card = await get(cardHoldings(CUSTOMER), 'test-reception').expect(200)
      expect((card.body as HoldingsDto).passes.map((pass) => pass.name)).not.toContain('Nezaplacená')
      expect((await get(`/${MY_BOOKINGS_PATH}`).query({ scope: 'upcoming' })).body).toEqual(before)
      // A product order has no bookings: as an order it reads as not found, never an empty row or a 500.
      await get(`/${MY_ORDERS_PATH}/${sold.orderId}`).expect(404)
    })
  })

  describe('fulfil', () => {
    it('issues a pass with its allowances and charges the whole price to its account (E1)', async () => {
      const product = await f.mix8()
      const sold = await f.order(product, TRUSTED)
      expect(await f.fulfil(sold)).toBe('fulfilled')
      const pass = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({
          where: { orderLineId: sold.lineId },
          include: { allowances: { orderBy: { usesGranted: 'desc' } } },
        }),
      )
      expect(pass).toMatchObject({
        productId: product.id,
        holderProfileId: TRUSTED,
        membershipId: null,
        validFrom: new Date('2026-11-10'),
        validUntil: new Date('2027-05-09'),
        voidedAt: null,
      })
      expect(
        pass.allowances.map((a) => ({
          activityId: a.activityId,
          usesGranted: a.usesGranted,
          minutesPerUse: a.minutesPerUse,
          valuePerUseMinor: a.valuePerUseMinor,
        })),
      ).toEqual([
        { activityId: ACT.squash, usesGranted: 5, minutesPerUse: 60, valuePerUseMinor: 22_500 },
        { activityId: ACT.tenis, usesGranted: 3, minutesPerUse: 60, valuePerUseMinor: 22_500 },
      ])
      expect(accountsOf(await entriesOf(sold.orderId))).toEqual([
        { kind: 'order_charge', on: { order: 180_000, pass: -180_000 } },
      ])
      expect(await f.onJih((tx) => ledger.passBalances(tx, [pass.id]))).toEqual(new Map([[pass.id, 180_000]]))
    })

    it('issues a voucher with no code yet, and its value on its account (E10)', async () => {
      const sold = await f.order(await f.voucher({ validityMonths: 12 }), TRUSTED)
      expect(await f.fulfil(sold)).toBe('fulfilled')
      const voucher = await f.onJih((tx) => tx.giftVoucher.findFirstOrThrow({ where: { orderLineId: sold.lineId } }))
      expect(voucher).toMatchObject({
        purchaserProfileId: TRUSTED,
        faceValueMinor: 100_000,
        codeHash: null,
        codeLast4: null,
        documentId: null,
        validUntil: new Date('2027-11-09'),
      })
      expect(accountsOf(await entriesOf(sold.orderId))).toEqual([
        { kind: 'voucher_issue', on: { order: 100_000, gift_voucher: -100_000 } },
      ])
    })

    it('issues a membership earning on sale, with no account for its free-time pass (E15)', async () => {
      const sold = await f.order(
        await f.membership({ freeTimeActivityId: ACT.squash, freeMinutesPerPeriod: 120 }),
        TRUSTED,
      )
      expect(await f.fulfil(sold)).toBe('fulfilled')
      expect(accountsOf(await entriesOf(sold.orderId))).toEqual([
        { kind: 'order_charge', on: { order: 480_000, revenue: -480_000 } },
      ])
      const accounts = await f.onJih((tx) =>
        tx.ledgerAccount.count({ where: { pass: { membership: { orderLineId: sold.lineId } } } }),
      )
      expect(accounts).toBe(0)
    })

    it('twice gives one holding and one charge, each kind', async () => {
      for (const product of [await f.mix8(), await f.voucher(), await f.membership()]) {
        const sold = await f.order(product, TRUSTED)
        expect(await f.fulfil(sold)).toBe('fulfilled')
        expect(await f.fulfil(sold)).toBe('already')
        const holdings = await f.onJih(async (tx) => ({
          passes: await tx.pass.count({ where: { orderLineId: sold.lineId } }),
          memberships: await tx.membership.count({ where: { orderLineId: sold.lineId } }),
          vouchers: await tx.giftVoucher.count({ where: { orderLineId: sold.lineId } }),
        }))
        expect(holdings.passes + holdings.memberships + holdings.vouchers).toBe(1)
        expect(await entriesOf(sold.orderId)).toHaveLength(1)
      }
    })

    onPg('racing itself gives one holding, and the loser answers already instead of failing', async () => {
      const sold = await f.order(await f.mix8(), TRUSTED)
      const results = await Promise.all([f.fulfil(sold), f.fulfil(sold)])
      expect([...results].sort()).toEqual(['already', 'fulfilled'])
      expect(await f.onJih((tx) => tx.pass.count({ where: { orderLineId: sold.lineId } }))).toBe(1)
      expect(await entriesOf(sold.orderId)).toHaveLength(1)
    })

    it('delivers what was ordered after the product is edited or archived, at the price of the order', async () => {
      const product = await f.mix8({ name: 'Mix 8 původní' })
      const sold = await f.order(product, TRUSTED)
      await f.onJih((tx) =>
        tx.product.update({
          where: { id: product.id },
          data: { name: 'Mix 8 nový', priceMinor: 999_900, status: 'archived' },
        }),
      )
      expect(await f.fulfil(sold)).toBe('fulfilled')
      expect(accountsOf(await entriesOf(sold.orderId))).toEqual([
        { kind: 'order_charge', on: { order: 180_000, pass: -180_000 } },
      ])
      const allowance = await f.onJih((tx) =>
        tx.passAllowance.findFirstOrThrow({ where: { pass: { orderLineId: sold.lineId } } }),
      )
      expect(allowance.valuePerUseMinor).toBe(22_500)
      const card = await get(cardHoldings(TRUSTED), 'test-reception').expect(200)
      expect((card.body as HoldingsDto).passes.map((pass) => pass.name)).toContain('Mix 8 původní')
    })

    it('leaves an order owing only once fulfilled without its money, which the money then settles', async () => {
      const sold = await f.order(await f.mix8(), TRUSTED)
      expect(await outstanding(sold.orderId)).toEqual([])
      await f.fulfil(sold)
      expect((await outstanding(sold.orderId)).map((row) => row.outstandingMinor)).toEqual([180_000])
    })
  })

  describe(`[GET] ${ME_HOLDINGS}`, () => {
    it('answers Mix 8 with 5, 1, 2 left after uses, no store, and never a code or a hash', async () => {
      const sold = await f.sell(await f.mix8({ name: 'Moje Mix 8' }), CUSTOMER)
      await f.onJih(async (tx) => {
        const allowances = await tx.passAllowance.findMany({
          where: { pass: { orderLineId: sold.lineId } },
          orderBy: { usesGranted: 'desc' },
        })
        const tenis = allowances[1]
        if (!tenis) throw new Error('Mix 8 has two services.')
        await tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId: tenis.id,
            actorKind: 'system',
            kind: 'adjustment',
            delta: -2,
            reason: 'recording_error',
          },
        })
      })
      const res = await get(ME_HOLDINGS).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      const pass = (res.body as HoldingsDto).passes.find((row) => row.name === 'Moje Mix 8')
      expect(pass).toEqual({
        id: expect.any(String),
        name: 'Moje Mix 8',
        validFrom: '2026-11-10',
        validUntil: '2027-05-09',
        state: 'usable',
        fromMembership: false,
        refundable: true,
        importedVoidable: false,
        allowances: [
          expect.objectContaining({ activityId: ACT.squash, usesGranted: 5, remaining: 5, bookable: true }),
          expect.objectContaining({ activityId: ACT.tenis, usesGranted: 3, remaining: 1, bookable: true }),
        ],
      })
    })

    it('reads a voucher as preparing, with its value, and usable once it has its code', async () => {
      const sold = await f.sell(await f.voucher({ name: 'Můj poukaz' }), CUSTOMER)
      const row = () => mine().then((all) => all.vouchers.find((voucher) => voucher.name === 'Můj poukaz'))
      expect(await row()).toEqual({
        id: expect.any(String),
        name: 'Můj poukaz',
        last4: null,
        faceValueMinor: 100_000,
        remainingMinor: 100_000,
        validUntil: null,
        state: 'preparing',
        hasPdf: false,
      })
      await f.onJih((tx) =>
        tx.giftVoucher.updateMany({
          where: { orderLineId: sold.lineId },
          data: { codeHash: 'a'.repeat(64), codeLast4: 'WXYZ' },
        }),
      )
      const res = await get(ME_HOLDINGS).expect(200)
      expect(JSON.stringify(res.body)).not.toContain('a'.repeat(64))
      expect(await row()).toMatchObject({ last4: 'WXYZ', state: 'usable' })
    })

    it('lists what is usable first, then what ended, and drops what ended over 12 months ago', async () => {
      const usable = await f.sell(await f.mix8({ name: 'Platná' }), CUSTOMER)
      const expired = await f.sell(await f.mix8({ name: 'Prošlá' }), CUSTOMER)
      const old = await f.sell(await f.mix8({ name: 'Stará' }), CUSTOMER)
      await f.onJih(async (tx) => {
        await tx.pass.updateMany({
          where: { orderLineId: expired.lineId },
          data: { validFrom: new Date('2026-05-10'), validUntil: new Date('2026-11-09') },
        })
        await tx.pass.updateMany({
          where: { orderLineId: old.lineId },
          data: { validFrom: new Date('2025-05-10'), validUntil: new Date('2025-11-09') },
        })
      })
      const { passes } = await mine()
      const names = passes.map((pass) => pass.name)
      expect(names).not.toContain('Stará')
      expect(names.indexOf('Platná')).toBeLessThan(names.indexOf('Prošlá'))
      expect(passes.find((pass) => pass.name === 'Prošlá')?.state).toBe('expired')
      expect(usable.lineId).toEqual(expect.any(String))
    })

    it("reads a merged duplicate's holding for the survivor", async () => {
      await f.sell(await f.mix8({ name: 'Ze slučovaného' }), PEOPLE_IDS.walkIn)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.walkIn },
          data: { mergedIntoId: CUSTOMER, mergedAt: new Date(NOW) },
        }),
      )
      try {
        expect((await mine()).passes.map((pass) => pass.name)).toContain('Ze slučovaného')
      } finally {
        await f.onJih((tx) =>
          tx.customerProfile.update({
            where: { id: PEOPLE_IDS.walkIn },
            data: { mergedIntoId: null, mergedAt: null },
          }),
        )
      }
    })

    it('is own only: signed in, and nothing of another customer or centre (XC-3)', async () => {
      await expectSignedIn(app, 'get', url(ME_HOLDINGS))
      await f.sell(await f.mix8({ name: 'Cizí' }), TRUSTED)
      expect((await mine()).passes.map((pass) => pass.name)).not.toContain('Cizí')
      const atSever = await request(app.getHttpServer())
        .get(centreUrl('sever', ME_HOLDINGS))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(atSever.body).toEqual({ passes: [], memberships: [], vouchers: [] })
    })

    it('answers 409 PROFILE_NOT_FOUND for a caller with no profile here', async () => {
      const res = await get(ME_HOLDINGS, 'test-reception').expect(409)
      expect(res.body.code).toBe('PROFILE_NOT_FOUND')
    })
  })

  describe(`[GET] ${cardHoldings(':customerId')}`, () => {
    it('is reception and up, and 404 for a foreign or unknown customer (XC-3)', async () => {
      const path = url(cardHoldings(CUSTOMER))
      await expectStaffProtected(app, 'get', path, { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(app, 'get', url(cardHoldings(PEOPLE_IDS.severCustomer)))
      await get(cardHoldings('00000000-0000-4000-8000-00000000dead'), 'test-reception').expect(404)
    })

    it("answers another customer's holdings, no store, and 409 for a merged one", async () => {
      await f.sell(await f.mix8({ name: 'Na kartě' }), TRUSTED)
      const res = await get(cardHoldings(TRUSTED), 'test-reception').expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect((res.body as HoldingsDto).passes.map((pass) => pass.name)).toContain('Na kartě')
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.walkIn },
          data: { mergedIntoId: CUSTOMER, mergedAt: new Date(NOW) },
        }),
      )
      try {
        const merged = await get(cardHoldings(PEOPLE_IDS.walkIn), 'test-reception').expect(409)
        expect(merged.body.code).toBe('CUSTOMER_MERGED')
      } finally {
        await f.onJih((tx) =>
          tx.customerProfile.update({
            where: { id: PEOPLE_IDS.walkIn },
            data: { mergedIntoId: null, mergedAt: null },
          }),
        )
      }
    })
  })

  describe('the shop', () => {
    beforeAll(async () => {
      await f.sellsOnline()
    })

    it('sells each channel what it sells, and nothing off sale', async () => {
      await f.mix8({ name: 'Jen online', soldAtDesk: false })
      await f.mix8({ name: 'Jen recepce', soldOnline: false })
      await f.mix8({ name: 'Archivovaná', status: 'archived' })
      await f.mix8({ name: 'Prošlá nabídka', validityMonths: null, validUntilDate: new Date('2026-11-09') })
      const names = (body: unknown) => (body as { name: string }[]).map((row) => row.name)
      const online = names((await get(ME_SHOP).expect(200)).body)
      expect(online).toContain('Jen online')
      for (const name of ['Jen recepce', 'Archivovaná', 'Prošlá nabídka']) expect(online).not.toContain(name)
      const desk = names((await get(DESK_SHOP, 'test-reception').expect(200)).body)
      expect(desk).toContain('Jen recepce')
      for (const name of ['Jen online', 'Archivovaná', 'Prošlá nabídka']) expect(desk).not.toContain(name)
    })

    it('answers the facts of a product, with no dates for a pass', async () => {
      await f.mix8({ name: 'Fakta' })
      const res = await get(ME_SHOP).expect(200)
      expect((res.body as { name: string }[]).find((row) => row.name === 'Fakta')).toEqual({
        id: expect.any(String),
        kind: 'pass',
        name: 'Fakta',
        priceMinor: 180_000,
        validityMonths: 6,
        validUntilDate: null,
        periodMonths: null,
        items: [
          expect.objectContaining({ activityId: ACT.squash, uses: 5, minutesPerUse: 60 }),
          expect.objectContaining({ activityId: ACT.tenis, uses: 3, minutesPerUse: 60 }),
        ],
        grantsGroupName: null,
        horizonDays: null,
        freeMinutes: null,
        voucherValueMinor: null,
        renewsMembershipId: null,
        startChoice: null,
        startsOnIfBought: null,
        endsOnIfBought: null,
        creditDrawMinor: 0,
        gatewayOffered: true,
      })
    })

    it('protects both routes', async () => {
      await expectSignedIn(app, 'get', url(ME_SHOP))
      await expectStaffProtected(app, 'get', url(DESK_SHOP), { minRole: StaffRoleEnum.RECEPTION })
    })
  })
})
