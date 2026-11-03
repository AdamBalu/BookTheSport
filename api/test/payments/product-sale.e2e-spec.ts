import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { todayIn } from '../../src/catalogue/availability/local-time'
import { RECEPTION_PRODUCT_SALES_PATH } from '../../src/payments/config'
import { VoucherIssuer } from '../../src/products/vouchers/voucher-issuer.service'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { completeCompany, CUSTOMER, JIH, PAYMENTS, productDeskFixtures, SALES, SEVER } from './product-desk-fixtures'

const ACT = CATALOGUE_IDS.activities

/** Passes design §4.2, §8.3, plan V7: a sale at the desk, paid on the spot, in one transaction. */
describe('ProductSalesController', () => {
  let f: Awaited<ReturnType<typeof productDeskFixtures>>

  beforeAll(async () => {
    f = await productDeskFixtures()
  })

  afterAll(async () => {
    await f.close()
  })

  const voucherRow = (id: string) =>
    f.onJih((tx) => tx.giftVoucher.findUniqueOrThrow({ where: { id }, select: { codeHash: true, documentId: true } }))
  const ledgerOfOrder = (orderId: string) =>
    f.onJih((tx) =>
      tx.ledgerEntry.findMany({
        where: {
          centreId: JIH,
          OR: [{ account: { orderId } }, { transaction: { entries: { some: { account: { orderId } } } } }],
        },
        orderBy: { id: 'asc' },
        select: { amountMinor: true, account: { select: { kind: true } }, transaction: { select: { kind: true } } },
      }),
    )
  const entriesOf = async (orderId: string) =>
    (await ledgerOfOrder(orderId)).map((entry) => ({
      kind: entry.transaction.kind,
      account: entry.account.kind,
      amountMinor: Number(entry.amountMinor),
    }))

  describe('security', () => {
    it('is staff only, refuses another centre and what the whitelist does not name', async () => {
      await expectStaffProtected(f.app, 'post', SALES, { minRole: StaffRoleEnum.RECEPTION })
      const severProduct = await inCentre(f.db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            updatedBy: 'seed',
            soldOnline: true,
            soldAtDesk: true,
            kind: 'gift_voucher',
            name: 'Poukaz sever',
            priceMinor: 50_000,
            vatRateBp: 0,
            voucherValueMinor: 50_000,
          },
        }),
      )
      await expectForeignCentre404(f.app, 'post', SALES, {
        clientRequestId: randomUUID(),
        customerId: CUSTOMER,
        productId: severProduct.id,
        tenders: [{ tender: 'cash', amountMinor: 50_000 }],
      })
      const product = await f.mix8({ validityMonths: null })
      const server = () => f.app.getHttpServer() as Parameters<typeof request>[0]
      const body = {
        clientRequestId: randomUUID(),
        customerId: CUSTOMER,
        productId: product.id,
        tenders: [{ tender: 'cash', amountMinor: 180_000 }],
      }
      const extra = await request(server())
        .post(SALES)
        .set(getAuthHeader('test-reception'))
        .send({ ...body, priceMinor: 1 })
        .expect(400)
      expect(extra.body.details).toEqual(['property priceMinor should not exist'])
      for (const tender of ['voucher', 'gateway']) {
        await request(server())
          .post(SALES)
          .set(getAuthHeader('test-reception'))
          .send({ ...body, tenders: [{ tender, amountMinor: 180_000 }] })
          .expect(400)
      }
    })
  })

  describe('a sale', () => {
    it('E1: a pass for cash, with its charge before the money, a receipt with a product line and the audit', async () => {
      const product = await f.mix8({ validityMonths: null })
      const res = await f.sell(product, { tenders: [{ tender: 'cash', amountMinor: 180_000, tenderedMinor: 200_000 }] })
      expect(res.status).toBe(201)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        orderId: expect.any(String),
        payments: {
          payments: [
            {
              id: expect.any(String),
              tender: 'cash',
              amountMinor: 180_000,
              roundingMinor: 0,
              tenderedMinor: 200_000,
              changeMinor: 20_000,
              receipt: expect.objectContaining({ kind: 'receipt', totalMinor: 180_000 }),
            },
          ],
        },
        pass: {
          id: expect.any(String),
          name: 'Mix 8',
          validFrom: todayIn('Europe/Prague'),
          validUntil: null,
          state: 'usable',
          fromMembership: false,
          refundable: true,
          importedVoidable: false,
          allowances: [
            expect.objectContaining({ activityId: ACT.squash, usesGranted: 5, remaining: 5 }),
            expect.objectContaining({ activityId: ACT.tenis, usesGranted: 3, remaining: 3 }),
          ],
        },
        membership: null,
        voucher: null,
      })
      expect(await entriesOf(res.body.orderId)).toEqual(
        expect.arrayContaining([
          { kind: 'order_charge', account: 'order', amountMinor: 180_000 },
          { kind: 'order_charge', account: 'pass', amountMinor: -180_000 },
          { kind: 'payment', account: 'cash', amountMinor: 180_000 },
          { kind: 'payment', account: 'order', amountMinor: -180_000 },
        ]),
      )
      expect(await f.balanceOf({ orderId: res.body.orderId })).toBe(0)
      expect(await f.balanceOf({ passId: res.body.pass.id })).toBe(-180_000)

      const document = await f.onJih((tx) =>
        tx.billingDocument.findUniqueOrThrow({ where: { id: res.body.payments.payments[0].receipt.id } }),
      )
      expect(JSON.stringify(document.snapshot)).toContain('Mix 8')

      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'ProductSale', entityId: res.body.orderId },
          select: { actorKind: true, newValues: true },
        }),
      )
      expect(audit).toEqual({
        actorKind: 'staff',
        newValues: {
          productId: product.id,
          kind: 'pass',
          priceMinor: 180_000,
          orderId: res.body.orderId,
          validFrom: null,
          customerProfileId: CUSTOMER,
        },
      })
    })

    it('a repeat of the request id answers the first sale and sells nothing more', async () => {
      const product = await f.mix8({ validityMonths: null })
      const clientRequestId = randomUUID()
      const first = await f.sell(product, { clientRequestId }).expect(201)
      const again = await f.sell(product, { clientRequestId }).expect(201)
      expect(again.body).toEqual(first.body)
      const counts = await f.onJih(async (tx) => ({
        passes: await tx.pass.count({ where: { productId: product.id } }),
        payments: await tx.payment.count({ where: { clientRequestId } }),
      }))
      expect(counts).toEqual({ passes: 1, payments: 1 })
    })

    it('an id used for another customer or product is 409, before anything is written, so nothing comes free', async () => {
      const product = await f.voucher()
      const other = await f.mix8({ validityMonths: null })
      const clientRequestId = randomUUID()
      const first = await f.sell(product, { clientRequestId }).expect(201)
      const counts = () =>
        f.onJih(async (tx) => ({
          orders: await tx.order.count({ where: { lines: { some: { productId: { in: [product.id, other.id] } } } } }),
          vouchers: await tx.giftVoucher.count({ where: { productId: product.id } }),
          passes: await tx.pass.count({ where: { productId: other.id } }),
          hashed: await tx.giftVoucher.count({ where: { productId: product.id, codeHash: { not: null } } }),
        }))
      const before = await counts()
      expect(before).toEqual({ orders: 1, vouchers: 1, passes: 0, hashed: 1 })
      const another = await f.sell(product, { clientRequestId, customerId: PEOPLE_IDS.jihWatch })
      expect([another.status, (another.body as { code: string }).code]).toEqual([409, 'CONFLICT'])
      const otherProduct = await f.sell(other, { clientRequestId })
      expect([otherProduct.status, (otherProduct.body as { code: string }).code]).toEqual([409, 'CONFLICT'])
      expect(await counts()).toEqual(before)
      expect((await f.sell(product, { clientRequestId }).expect(201)).body).toEqual(first.body)
    })

    it('splits between cash and the terminal, and refuses a sum that is not the price', async () => {
      const product = await f.mix8({ validityMonths: null })
      const res = await f
        .sell(product, {
          tenders: [
            { tender: 'cash', amountMinor: 80_000 },
            { tender: 'card_terminal', amountMinor: 100_000 },
          ],
        })
        .expect(201)
      expect(res.body.payments.payments.map((row: { tender: string }) => row.tender).sort()).toEqual([
        'card_terminal',
        'cash',
      ])
      expect(await f.balanceOf({ orderId: res.body.orderId })).toBe(0)

      const before = await f.onJih((tx) => tx.pass.count({ where: { productId: product.id } }))
      const short = await f.sell(product, { tenders: [{ tender: 'cash', amountMinor: 179_900 }] }).expect(400)
      expect(short.body).toEqual({
        statusCode: 400,
        code: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'The tenders do not add up to the price.',
      })
      expect(await f.onJih((tx) => tx.pass.count({ where: { productId: product.id } }))).toBe(before)
    })

    it('rounds cash to the crown: the order settles to the haléř and the rest goes to rounding', async () => {
      const product = await f.mix8({ validityMonths: null, priceMinor: 180_040 })
      const res = await f.sell(product).expect(201)
      expect(res.body.payments.payments[0]).toEqual(
        expect.objectContaining({ tender: 'cash', amountMinor: 180_000, roundingMinor: -40 }),
      )
      expect(await f.balanceOf({ orderId: res.body.orderId })).toBe(0)
      expect(await f.balanceOf({ passId: res.body.pass.id })).toBe(-180_040)
    })

    it('a membership grants its group; a voucher waits for its code and reads as preparing', async () => {
      const groupId = await f.membershipGroup()
      const membership = await f.membership({ grantsGroupId: groupId })
      const sold = await f.sell(membership, { customerId: PEOPLE_IDS.jihWatch }).expect(201)
      expect(sold.body).toEqual(
        expect.objectContaining({
          pass: null,
          voucher: null,
          membership: expect.objectContaining({ name: 'Členství roční', state: 'active' }),
        }),
      )
      expect(
        await f.onJih((tx) =>
          tx.customerGroupMembership.count({ where: { customerProfileId: PEOPLE_IDS.jihWatch, groupId } }),
        ),
      ).toBe(1)
    })

    it('a voucher is prepared after the commit: its code in the hash and its PDF, never in the answer', async () => {
      const voucher = await f.voucher()
      const bought = await f.sell(voucher).expect(201)
      expect(bought.body.voucher).toEqual(
        expect.objectContaining({
          state: 'usable',
          remainingMinor: 100_000,
          last4: expect.any(String),
          faceValueMinor: 100_000,
        }),
      )
      expect(bought.body.payments.payments).toHaveLength(1)
      expect(await f.balanceOf({ giftVoucherId: bought.body.voucher.id })).toBe(-100_000)
      const row = await voucherRow(bought.body.voucher.id)
      expect(row.codeHash).toEqual(expect.any(String))
      expect(row.documentId).toEqual(expect.any(String))
      expect(JSON.stringify(bought.body)).not.toContain(row.codeHash)
    })

    it('a voucher whose PDF fails is still sold, reads as preparing, and is left to the worker', async () => {
      const prepare = jest.spyOn(VoucherIssuer.prototype, 'prepare').mockRejectedValue(new Error('disk full'))
      const voucher = await f.voucher()
      const bought = await f.sell(voucher).expect(201)
      prepare.mockRestore()
      expect(bought.body.voucher).toEqual(expect.objectContaining({ state: 'preparing', last4: null }))
      const row = await voucherRow(bought.body.voucher.id)
      expect(row.codeHash).toBeNull()
      expect(await f.balanceOf({ orderId: bought.body.orderId })).toBe(0)
    })

    it('reads a product row on the day: its name, its method, in the drawer', async () => {
      const product = await f.mix8({ validityMonths: null, name: 'Mix denní' })
      const sold = await f.sell(product).expect(201)
      const res = await request(f.app.getHttpServer() as Parameters<typeof request>[0])
        .get(`${PAYMENTS}/daily?date=${todayIn('Europe/Prague')}&pageSize=100`)
        .set(getAuthHeader('test-reception'))
        .expect(200)
      const row = res.body.rows.data.find(
        (candidate: { paymentId: string }) => candidate.paymentId === sold.body.payments.payments[0].id,
      )
      expect(row).toEqual(
        expect.objectContaining({
          kind: 'payment',
          method: 'cash',
          amountMinor: 180_000,
          item: { kind: 'product', names: ['Mix denní'], withFee: false },
        }),
      )
    })
  })

  describe('refusals', () => {
    it('needs a complete company, before anything is written', async () => {
      const product = await f.mix8({ validityMonths: null })
      await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        const res = await f.sell(product).expect(409)
        expect(res.body.code).toBe('COMPANY_INCOMPLETE')
      } finally {
        await completeCompany(f.db, JIH)
      }
      expect(await f.onJih((tx) => tx.pass.count({ where: { productId: product.id } }))).toBe(0)
    })

    it('off the desk, archived or past its date reads as not on sale', async () => {
      const refused = {
        statusCode: 409,
        code: 'PRODUCT_NOT_ON_SALE',
        message: 'This product is not on sale.',
      }
      for (const data of [
        { soldAtDesk: false },
        { status: 'archived' as const },
        { validUntilDate: new Date('2020-01-01'), validityMonths: null },
      ]) {
        const product = await f.mix8({ validityMonths: null, ...data })
        const res = await f.sell(product).expect(409)
        expect(res.body).toEqual(refused)
      }
    })

    it('a write about a person: an anonymised customer and a merged duplicate are refused', async () => {
      const product = await f.mix8({ validityMonths: null })
      const gone = await f.onJih(async (tx) => {
        const profile = await tx.customerProfile.create({
          data: {
            centreId: JIH,
            language: 'cs',
            people: { create: { firstName: 'Desk', lastName: 'Profil', relation: 'self' } },
          },
          select: { id: true },
        })
        await anonymiseProfile(tx, profile.id, new Date())
        return profile.id
      })
      const anonymised = await f.sell(product, { customerId: gone }).expect(409)
      expect(anonymised.body.code).toBe('CUSTOMER_ANONYMISED')

      const merged = await f.onJih(async (tx) => {
        const profile = await tx.customerProfile.create({
          data: {
            centreId: JIH,
            language: 'cs',
            people: { create: { firstName: 'Desk', lastName: 'Profil', relation: 'self' } },
            mergedIntoId: CUSTOMER,
            mergedAt: new Date(),
          },
          select: { id: true },
        })
        return profile.id
      })
      const duplicate = await f.sell(product, { customerId: merged }).expect(409)
      expect(duplicate.body).toEqual(expect.objectContaining({ code: 'CUSTOMER_MERGED' }))
    })
  })

  describe("sever's own", () => {
    it('sells in its own centre, from its own series', async () => {
      const product = await inCentre(f.db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            updatedBy: 'seed',
            soldOnline: true,
            soldAtDesk: true,
            kind: 'pass',
            name: 'Sever 5',
            priceMinor: 100_000,
            vatRateBp: 2100,
            items: { create: [{ activityId: ACT.severTennis, uses: 5, minutesPerUse: 60 }] },
          },
        }),
      )
      const profile = await inCentre(f.db, SEVER, (tx) =>
        tx.customerProfile.findFirstOrThrow({ where: { centreId: SEVER, anonymisedAt: null, mergedIntoId: null } }),
      )
      const res = await f
        .sell(product, {
          customerId: profile.id,
          identity: 'test-sever-reception',
          url: centreUrl('sever', `/${RECEPTION_PRODUCT_SALES_PATH}`),
        })
        .expect(201)
      expect(res.body.pass.name).toBe('Sever 5')
      const payment = await inCentre(f.db, SEVER, (tx) =>
        tx.payment.findFirstOrThrow({ where: { id: res.body.payments.payments[0].id }, select: { centreId: true } }),
      )
      expect(payment.centreId).toBe(SEVER)
    })
  })
})
