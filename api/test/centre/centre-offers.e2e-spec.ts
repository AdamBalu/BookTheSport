import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { CentreOffersDto } from '../../src/centre/centre-context.dto'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCode } from '../products/code-fixtures'
import { saleFixtures } from '../products/sale-fixtures'
import { centreUrl, setCentreModules } from '../utils/centre.utils'
import { bookingSpecApp } from '../utils/my-bookings.utils'

const NOTHING = {
  passes: false,
  memberships: false,
  vouchers: false,
  voucherCodes: false,
  discountCodes: false,
  // Not a product: the seeded racket sports stay whatever each case does to what is on sale.
  racketSport: true,
  documentGroup: false,
}
const JANA = PEOPLE_IDS.jihCustomer
const PAST = new Date('2020-01-01')

describe('the offers on the centre context', () => {
  let app: INestApplication
  let fixtures: ReturnType<typeof saleFixtures>
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    const spec = await bookingSpecApp()
    app = spec.app
    db = spec.db
    fixtures = saleFixtures(app, spec.db)
  })

  afterAll(async () => {
    await app.close()
  })

  const offersOf = async (slug = 'jih'): Promise<CentreOffersDto> => {
    const res = await request(app.getHttpServer())
      .get(centreUrl(slug, `/${CENTRE_CONTEXT_TAG}`))
      .expect(200)
    return (res.body as { offers: CentreOffersDto }).offers
  }

  // Back to nothing on offer, so that each case states the whole of what it builds.
  beforeEach(() =>
    fixtures.onJih(async (tx) => {
      await tx.product.updateMany({ data: { status: 'archived' } })
      await tx.giftVoucher.updateMany({ where: { voidedAt: null }, data: { voidedAt: new Date() } })
      await tx.discountCode.updateMany({ where: { archivedAt: null }, data: { archivedAt: new Date() } })
      await tx.customerGroup.updateMany({ where: { validityKind: 'document' }, data: { archivedAt: new Date() } })
    }),
  )

  const archive = (product: Product) =>
    fixtures.onJih((tx) => tx.product.update({ where: { id: product.id }, data: { status: 'archived' } }))

  const voucherSoldThenArchived = async () => {
    const product = await fixtures.voucher()
    const { lineId } = await fixtures.sell(product, JANA)
    await archive(product)
    return lineId
  }

  it('says nothing is on offer at a centre with no products, no vouchers and no codes', async () => {
    await expect(offersOf()).resolves.toEqual(NOTHING)
  })

  it('names each kind that has a live product', async () => {
    await fixtures.mix8()
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, passes: true })
    await fixtures.membership()
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, passes: true, memberships: true })
    await fixtures.voucher()
    await expect(offersOf()).resolves.toEqual({
      ...NOTHING,
      passes: true,
      memberships: true,
      vouchers: true,
      voucherCodes: true,
    })
  })

  it('counts a product sold only online and one sold only at the desk', async () => {
    const online = await fixtures.mix8({ soldAtDesk: false })
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, passes: true })
    await archive(online)
    await fixtures.mix8({ soldOnline: false })
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, passes: true })
  })

  it('leaves out an archived product, one past its last day and one sold nowhere', async () => {
    await archive(await fixtures.mix8())
    await fixtures.mix8({ validUntilDate: PAST, validityMonths: null })
    await fixtures.mix8({ soldOnline: false, soldAtDesk: false })
    await expect(offersOf()).resolves.toEqual(NOTHING)
  })

  it('answers each centre for itself', async () => {
    await fixtures.mix8()
    await fixtures.voucher()
    await expect(offersOf('sever')).resolves.toEqual(NOTHING)
  })

  it('keeps vouchers as codes while one still holds money, after its product is archived', async () => {
    const lineId = await voucherSoldThenArchived()
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, voucherCodes: true })

    await fixtures.onJih((tx) =>
      tx.giftVoucher.updateMany({ where: { orderLineId: lineId }, data: { voidedAt: new Date() } }),
    )
    await expect(offersOf()).resolves.toEqual(NOTHING)
  })

  it('does not take an expired voucher for a code', async () => {
    const lineId = await voucherSoldThenArchived()
    await fixtures.onJih((tx) =>
      tx.giftVoucher.updateMany({ where: { orderLineId: lineId }, data: { validUntil: PAST } }),
    )
    await expect(offersOf()).resolves.toEqual(NOTHING)
  })

  it('names a discount code until it is archived, ended or used up', async () => {
    const { id } = await createCode(app, { kind: 'percent', value: 2000 })
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, discountCodes: true })

    const set = (data: { validTo?: Date | null; maxUses?: number | null; archivedAt?: Date | null }) =>
      fixtures.onJih((tx) => tx.discountCode.update({ where: { id }, data }))

    await set({ validTo: PAST })
    await expect(offersOf()).resolves.toEqual(NOTHING)
    await set({ validTo: null, maxUses: 1 })
    await expect(offersOf()).resolves.toEqual({ ...NOTHING, discountCodes: true })

    const onSale = await fixtures.mix8()
    const { orderId } = await fixtures.order(onSale, JANA)
    await archive(onSale)
    await fixtures.onJih((tx) =>
      tx.discountCodeRedemption.create({
        data: { centreId: CENTRE_IDS.jih, discountCodeId: id, orderId, customerProfileId: JANA },
      }),
    )
    await expect(offersOf()).resolves.toEqual(NOTHING)

    await set({ maxUses: null, archivedAt: new Date() })
    await expect(offersOf()).resolves.toEqual(NOTHING)
  })

  describe('with a module off (centre modules design §2, 25)', () => {
    const everythingOnSale = async () => {
      await fixtures.mix8()
      await fixtures.membership()
      await fixtures.voucher()
      await createCode(app, { kind: 'percent', value: 2000 })
      await fixtures.onJih((tx) =>
        tx.customerGroup.update({ where: { id: PRICING_IDS.groups.studenti }, data: { archivedAt: null } }),
      )
    }
    const EVERYTHING = {
      passes: true,
      memberships: true,
      vouchers: true,
      voucherCodes: true,
      discountCodes: true,
      racketSport: true,
      documentGroup: true,
    }

    afterEach(() =>
      setCentreModules(app, db, CENTRE_IDS.jih, {
        modulePasses: true,
        moduleVouchers: true,
        moduleStudentStatus: true,
      }),
    )

    it('takes passes and memberships off with Permanentky', async () => {
      await everythingOnSale()
      await expect(offersOf()).resolves.toEqual(EVERYTHING)
      await setCentreModules(app, db, CENTRE_IDS.jih, { modulePasses: false })
      await expect(offersOf()).resolves.toEqual({ ...EVERYTHING, passes: false, memberships: false })
    })

    it('takes vouchers, voucher codes and discount codes off with Poukazy', async () => {
      await everythingOnSale()
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleVouchers: false })
      await expect(offersOf()).resolves.toEqual({
        ...EVERYTHING,
        vouchers: false,
        voucherCodes: false,
        discountCodes: false,
      })
    })

    it('takes a voucher that still holds money off as a code with Poukazy, and brings it back', async () => {
      await voucherSoldThenArchived()
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleVouchers: false })
      await expect(offersOf()).resolves.toEqual(NOTHING)
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleVouchers: true })
      await expect(offersOf()).resolves.toEqual({ ...NOTHING, voucherCodes: true })
    })

    // Senioři 65+ is seeded desk verified but permanent, and stays live throughout: only a document counts.
    it('names a live document group, and not with Studentský status off or once it is archived', async () => {
      const setArchived = (archivedAt: Date | null) =>
        fixtures.onJih((tx) =>
          tx.customerGroup.update({ where: { id: PRICING_IDS.groups.studenti }, data: { archivedAt } }),
        )

      await expect(offersOf()).resolves.toEqual(NOTHING)
      await setArchived(null)
      await expect(offersOf()).resolves.toEqual({ ...NOTHING, documentGroup: true })
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleStudentStatus: false })
      await expect(offersOf()).resolves.toEqual(NOTHING)
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleStudentStatus: true })
      await expect(offersOf()).resolves.toEqual({ ...NOTHING, documentGroup: true })
      await setArchived(PAST)
      await expect(offersOf()).resolves.toEqual(NOTHING)
    })

    it('touches no other centre', async () => {
      await everythingOnSale()
      await setCentreModules(app, db, CENTRE_IDS.jih, { modulePasses: false, moduleVouchers: false })
      await expect(offersOf('sever')).resolves.toEqual(NOTHING)
    })
  })

  it('carries the same in the boot script', async () => {
    await fixtures.mix8()
    const res = await request(app.getHttpServer())
      .get(centreUrl('jih', `/${CENTRE_CONTEXT_SCRIPT_PATH}`))
      .expect(200)
    expect(res.text).toContain(JSON.stringify({ ...NOTHING, passes: true }))
  })
})
