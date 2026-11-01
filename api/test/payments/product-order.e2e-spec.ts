import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import {
  COMGATE_NOTIFY_PATH,
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HOLDINGS_PATH, SHOP_PATH } from '../../src/products/config'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { jih, NOW } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const WATCH = PEOPLE_IDS.jihWatch
const SEVER = CENTRE_IDS.sever
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ORDERS = jih(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`)
const SHOP = jih(`/${ME_PATH}/${SHOP_PATH}`)
const HOLDINGS = jih(`/${ME_PATH}/${HOLDINGS_PATH}`)
const MIX_MINOR = 180_000

interface Holdings {
  passes: { name: string; allowances: { activityId: string; remaining: number }[] }[]
  memberships: { name: string; state: string }[]
  vouchers: { name: string; state: string; faceValueMinor: number; remainingMinor: number }[]
}

/** Passes design §8.3, §14 "Exactly-once fulfilment", plan V9, Review Focus 8: buying online on the real gateway path. */
describe('Buying a product online', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let clock = Date.parse(NOW)

  const server = () => app.getHttpServer()
  const post = (body: object, identity: TestUsername = 'test-customer', url = ORDERS) =>
    request(server()).post(url).set(getAuthHeader(identity)).send(body)
  const buy = (productId: string, identity: TestUsername = 'test-customer', extra: object = {}) =>
    post({ clientRequestId: randomUUID(), productId, channel: 'all', acceptTermsVersion: null, ...extra }, identity)
  const expectRefused = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({ status, code })
  }
  const started = async (product: Product, identity: TestUsername = 'test-customer') => {
    const res = await buy(product.id, identity)
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const body = res.body as { paymentId: string; redirectUrl: string; fulfilled: boolean }
    const payment = await f.onJih((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: body.paymentId }, include: { parts: true } }),
    )
    return { ...body, payment, transId: payment.providerTransactionId ?? '', orderId: payment.parts[0]?.orderId ?? '' }
  }
  const refresh = async (paymentId: string, identity: TestUsername = 'test-customer') => {
    clock += 6_000
    freezeDate(new Date(clock).toISOString())
    const res = await request(server())
      .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
      .set(getAuthHeader(identity))
      .expect(200)
    return res.body as {
      status: string
      outcome: string
      productName: string | null
      topUp: boolean
      orderIds: string[]
    }
  }
  const paid = async (product: Product, identity: TestUsername = 'test-customer') => {
    const start = await started(product, identity)
    comgateFake.pay(start.transId)
    const answer = await refresh(start.paymentId, identity)
    return { ...start, answer }
  }
  const holdings = async (identity: TestUsername = 'test-customer') =>
    (await request(server()).get(HOLDINGS).set(getAuthHeader(identity)).expect(200)).body as Holdings
  const shop = async (identity: TestUsername = 'test-customer', url = SHOP) =>
    (await request(server()).get(url).set(getAuthHeader(identity)).expect(200)).body as { id: string }[]

  /** The transactions on an order, by kind and sides, in a fixed order. */
  const postingsOf = (orderId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerTransaction.findMany({
        where: { entries: { some: { account: { kind: 'order', orderId } } } },
        select: { kind: true, entries: { select: { amountMinor: true, account: { select: { kind: true } } } } },
      })
      return rows
        .map(({ kind, entries }) => ({
          kind,
          entries: entries
            .map(({ amountMinor, account }): [string, number] => [account.kind, Number(amountMinor)])
            .sort(([a], [b]) => a.localeCompare(b)),
        }))
        .sort((a, b) => a.kind.localeCompare(b.kind))
    })
  const passesOfLine = (orderId: string) => f.onJih((tx) => tx.pass.count({ where: { orderLine: { orderId } } }))
  const orderCount = (profileId: string) => f.onJih((tx) => tx.order.count({ where: { customerProfileId: profileId } }))
  const ledgerSum = () =>
    f.onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(jih(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    await f.onJih(freeTheCourts)
  })

  beforeEach(() => {
    comgateFake.reset()
    clock = Date.parse(NOW)
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await f.onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('401 without a token', async () => {
      await expectSignedIn(app, 'post', ORDERS)
    })

    it('whitelists the body: a client-sent price or profile, no channel, no terms field', async () => {
      const { id } = await f.mix8()
      const extra = await buy(id, 'test-customer', { priceMinor: 1, customerId: TRUSTED }).expect(400)
      expect((extra.body as { details: string[] }).details).toEqual([
        'property priceMinor should not exist',
        'property customerId should not exist',
      ])
      await post({ productId: id, acceptTermsVersion: null }).expect(400)
      await post({ productId: id, channel: 'all' }).expect(400)
      await post({ productId: 'not-a-uuid', channel: 'all', acceptTermsVersion: null }).expect(400)
    })

    it('a product of another centre, or none, is 404', async () => {
      const foreign = await inCentre(db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            kind: 'gift_voucher',
            name: 'Cizí poukaz',
            priceMinor: 10_000,
            voucherValueMinor: 10_000,
            vatRateBp: 0,
            soldOnline: true,
            soldAtDesk: true,
            updatedBy: 'seed',
          },
        }),
      )
      await buy(foreign.id).expect(404)
      await buy('00000000-0000-4000-8000-000000000099').expect(404)
    })
  })

  describe('before the money', () => {
    it('writes the order and the payment, posts nothing, and no holding exists', async () => {
      const product = await f.mix8({ name: 'Mix 8 před platbou' })
      const before = await ledgerSum()
      const start = await started(product)

      expect(start.fulfilled).toBe(false)
      expect(start.redirectUrl).toContain('fake-comgate-page')
      expect(start.payment).toMatchObject({
        tender: 'gateway',
        status: 'pending',
        amountMinor: MIX_MINOR,
        heldOrderId: null,
        creditReservedMinor: 0,
      })
      expect(start.payment.parts.map((part) => [part.bookingId, part.amountMinor])).toEqual([[null, MIX_MINOR]])
      expect(await postingsOf(start.orderId)).toEqual([])
      expect(await passesOfLine(start.orderId)).toBe(0)
      expect((await holdings()).passes.map((pass) => pass.name)).not.toContain('Mix 8 před platbou')
      expect(await ledgerSum()).toBe(before)
    })

    it('tells the gateway the product, cut to the 16 characters it takes', async () => {
      const product = await f.mix8({ name: 'Permanentka na celý rok' })
      await started(product)
      const create = comgateFake.requests.find((row) => row.method === 'POST' && row.path.endsWith('/payment.json'))
      expect((create?.body as { label: string }).label).toBe('Permanentka na c')
    })

    it('a cancelled purchase owes nothing and delivers nothing', async () => {
      const product = await f.mix8({ name: 'Mix 8 zrušený' })
      const start = await started(product)
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${start.paymentId}/${PAYMENT_CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(await postingsOf(start.orderId)).toEqual([])
      expect(await passesOfLine(start.orderId)).toBe(0)
    })

    it('one live payment per profile: the second start is refused, naming the first', async () => {
      const first = await started(await f.mix8())
      const res = await buy((await f.mix8()).id)
      expectRefused(res, 409, 'PAYMENT_IN_PROGRESS')
      expect((res.body as { details: string[] }).details).toEqual([first.paymentId])
    })

    it('a gateway that fails ends the attempt: 502, no holding, and a new try goes through', async () => {
      const product = await f.mix8()
      comgateFake.failNextCreate()
      expectRefused(await buy(product.id), 502, 'GATEWAY_UNAVAILABLE')
      await started(product)
    })
  })

  describe('refusals', () => {
    it('a staff block: 409, nothing written (ADR-0064)', async () => {
      const product = await f.mix8()
      const orders = await orderCount(TRUSTED)
      await f.onJih(async (tx) => {
        const { id: blockedByStaffId } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
        await tx.customerProfile.update({
          where: { id: TRUSTED },
          data: { blockedAt: new Date(NOW), blockReason: 'Testing.', blockedByStaffId },
        })
      })
      try {
        expectRefused(await buy(product.id, 'test-customer-trusted'), 409, 'BOOKING_BLOCKED')
        expect(await orderCount(TRUSTED)).toBe(orders)
      } finally {
        await f.onJih((tx) =>
          tx.customerProfile.update({
            where: { id: TRUSTED },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      }
    })

    it('terms changed: 409 naming the version; accepted, it is recorded with the purchase', async () => {
      const product = await f.mix8()
      const { termsVersion } = await f.onJih((tx) =>
        tx.centreSite.update({
          where: { centreId: JIH },
          data: { termsVersion: { increment: 1 } },
          select: { termsVersion: true },
        }),
      )
      try {
        const refused = await buy(product.id)
        expectRefused(refused, 409, 'TERMS_CONSENT_REQUIRED')
        expect((refused.body as { details: string[] }).details).toEqual([String(termsVersion)])
        const orders = await orderCount(CUSTOMER)
        expectRefused(
          await buy(product.id, 'test-customer', { acceptTermsVersion: termsVersion - 1 }),
          409,
          'TERMS_CONSENT_REQUIRED',
        )
        expect(await orderCount(CUSTOMER)).toBe(orders)
        await buy(product.id, 'test-customer', { acceptTermsVersion: termsVersion }).expect(201)
        expect(
          await f.onJih((tx) =>
            tx.consentRecord.count({
              where: { customerProfileId: CUSTOMER, kind: 'terms', termsVersion, source: 'checkout' },
            }),
          ),
        ).toBe(1)
      } finally {
        await f.onJih((tx) =>
          tx.consentRecord.deleteMany({ where: { customerProfileId: CUSTOMER, termsVersion, source: 'checkout' } }),
        )
        await f.onJih((tx) =>
          tx.centreSite.update({ where: { centreId: JIH }, data: { termsVersion: { decrement: 1 } } }),
        )
      }
    })

    it.each([
      ['not sold online', { soldOnline: false }],
      ['archived', { status: 'archived' as const }],
      ['past its last sale date', { validityMonths: null, validUntilDate: new Date('2026-11-09') }],
    ])('%s: 409 PRODUCT_NOT_ON_SALE, and not in the shop', async (_name, data) => {
      const product = await f.mix8(data)
      expectRefused(await buy(product.id), 409, 'PRODUCT_NOT_ON_SALE')
      expect((await shop()).map(({ id }) => id)).not.toContain(product.id)
    })

    it('a customer with no e-mail or phone: the gateway needs one', async () => {
      const product = await f.mix8()
      const contact = await f.onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: TRUSTED },
          select: { emailNormalized: true, phoneE164: true },
        }),
      )
      await f.onJih((tx) =>
        tx.customerProfile.update({ where: { id: TRUSTED }, data: { emailNormalized: null, phoneE164: null } }),
      )
      try {
        expectRefused(await buy(product.id, 'test-customer-trusted'), 409, 'PAYMENT_METHOD_UNAVAILABLE')
      } finally {
        await f.onJih((tx) => tx.customerProfile.update({ where: { id: TRUSTED }, data: contact }))
      }
    })

    it('no gateway: not offered, and refused with nothing written', async () => {
      const product = await f.mix8()
      expect((await shop()).map(({ id }) => id)).toContain(product.id)
      const orders = await orderCount(CUSTOMER)
      await f.onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      try {
        expect(await shop()).toEqual([])
        expectRefused(await buy(product.id), 409, 'PAYMENT_METHOD_UNAVAILABLE')
        expect(await orderCount(CUSTOMER)).toBe(orders)
      } finally {
        await f.onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: null } }))
      }
    })

    it('company incomplete: not offered, 409 COMPANY_INCOMPLETE', async () => {
      const product = await f.mix8()
      await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        expect(await shop()).toEqual([])
        expectRefused(await buy(product.id), 409, 'COMPANY_INCOMPLETE')
      } finally {
        await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: '87654321' } }))
      }
    })

    it('sever has no gateway: its shop offers nothing and its own product is refused (CRD-3)', async () => {
      const product = await inCentre(db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            kind: 'gift_voucher',
            name: 'Poukaz sever',
            priceMinor: 50_000,
            voucherValueMinor: 50_000,
            vatRateBp: 0,
            soldOnline: true,
            soldAtDesk: true,
            updatedBy: 'seed',
          },
        }),
      )
      await inCentre(db, SEVER, (tx) =>
        tx.centreCompany.create({
          data: {
            centreId: SEVER,
            legalName: 'Sever s.r.o.',
            ico: '12345678',
            addressLines: ['Severní 1'],
            country: 'CZ',
          },
        }),
      )
      expect(await shop('test-customer', centreUrl('sever', `/${ME_PATH}/${SHOP_PATH}`))).toEqual([])
      const res = await post(
        { clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null },
        'test-customer',
        centreUrl('sever', `/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`),
      )
      expectRefused(res, 409, 'PAYMENT_METHOD_UNAVAILABLE')
    })
  })

  describe('on PAID, when it can no longer be delivered', () => {
    const TOMORROW = '2026-11-11T09:00:00.000Z'
    const TODAY = new Date('2026-11-10T00:00:00.000Z')
    const refundsOf = (paymentId: string) =>
      f.onJih((tx) =>
        tx.refund.findMany({
          where: { paymentId },
          select: { amountMinor: true, reason: true, status: true, tender: true },
        }),
      )
    /** Nothing delivered, nothing charged, and the whole amount on its way back through the gateway. */
    const expectReturned = async (start: { paymentId: string; orderId: string }, amountMinor: number) => {
      const row = await f.onJih((tx) =>
        tx.payment.findUniqueOrThrow({ where: { id: start.paymentId }, select: { status: true } }),
      )
      expect(row.status).toBe('paid')
      expect(await f.onJih((tx) => tx.pass.count({ where: { orderLine: { orderId: start.orderId } } }))).toBe(0)
      expect(await f.onJih((tx) => tx.giftVoucher.count({ where: { orderLine: { orderId: start.orderId } } }))).toBe(0)
      expect(await f.onJih((tx) => tx.membership.count({ where: { orderLine: { orderId: start.orderId } } }))).toBe(0)
      expect((await postingsOf(start.orderId)).map((posting) => posting.kind)).not.toContain('order_charge')
      expect(await refundsOf(start.paymentId)).toEqual([
        { amountMinor, reason: 'payment_too_late', status: 'pending', tender: 'gateway' },
      ])
    }
    const afterMidnight = () => {
      clock = Date.parse(TOMORROW)
      freezeDate(TOMORROW)
    }

    it.each([
      ['a pass', () => f.mix8({ validityMonths: null, validUntilDate: TODAY })],
      ['a voucher', () => f.voucher({ validUntilDate: TODAY })],
    ])('%s bought on its last day, paid after midnight: refunded whole, nothing issued', async (_kind, product) => {
      const sold = await product()
      const start = await started(sold, 'test-customer-trusted')
      comgateFake.pay(start.transId)
      afterMidnight()

      const answer = await refresh(start.paymentId, 'test-customer-trusted')

      expect(answer.outcome).toBe('returned')
      await expectReturned(start, sold.priceMinor)
    })

    it('paid before midnight on its last day it is delivered', async () => {
      const sold = await f.mix8({ validityMonths: null, validUntilDate: TODAY })
      const start = await paid(sold)
      expect(start.answer.outcome).toBe('paid')
      expect(await passesOfLine(start.orderId)).toBe(1)
    })

    it('a PAID after a local cancel, past the end, goes back too, and repeating changes nothing', async () => {
      const sold = await f.mix8({ validityMonths: null, validUntilDate: TODAY })
      const start = await started(sold)
      await f.onJih((tx) => tx.payment.update({ where: { id: start.paymentId }, data: { status: 'cancelled' } }))
      comgateFake.pay(start.transId)
      afterMidnight()

      await app.get(PaymentConfirmer).sync(JIH, start.paymentId, 'reconcile')
      await app.get(PaymentConfirmer).sync(JIH, start.paymentId, 'reconcile')

      await expectReturned(start, sold.priceMinor)
    })

    it('GROUP_MEMBERSHIP_OVERLAP at PAID: a row with no end came meanwhile, and the money goes back', async () => {
      const sold = await f.membership()
      const start = await started(sold, 'test-customer-trusted')
      const row = await f.onJih((tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId: sold.grantsGroupId ?? '',
            customerProfileId: TRUSTED,
            source: 'manual',
            validFrom: TODAY,
            validUntil: null,
            updatedBy: 'seed',
          },
        }),
      )
      comgateFake.pay(start.transId)

      await refresh(start.paymentId, 'test-customer-trusted')

      await expectReturned(start, sold.priceMinor)
      await f.onJih((tx) => tx.customerGroupMembership.delete({ where: { id: row.id } }))
    })

    it('a failure nothing foresaw, here a CHECK, is caught at the savepoint: the money goes back', async () => {
      const sold = await f.mix8({ validityMonths: null, validUntilDate: TODAY })
      const start = await started(sold)
      comgateFake.pay(start.transId)
      afterMidnight()
      jest.spyOn(app.get(ProductSalesService), 'undeliverable').mockResolvedValue(null)

      await refresh(start.paymentId)

      await expectReturned(start, sold.priceMinor)
    })

    it('what may pass by itself is not refunded: it rolls back and the next ask delivers', async () => {
      const sold = await f.mix8({ name: 'Mix po zámku' })
      const start = await started(sold)
      comgateFake.pay(start.transId)
      const spy = jest
        .spyOn(app.get(ProductSalesService), 'fulfil')
        .mockRejectedValueOnce(new Error('deadlock detected'))

      await expect(app.get(PaymentConfirmer).sync(JIH, start.paymentId, 'reconcile')).rejects.toThrow('deadlock')
      expect(await refundsOf(start.paymentId)).toEqual([])
      spy.mockRestore()
      await app.get(PaymentConfirmer).sync(JIH, start.paymentId, 'reconcile')

      expect(await passesOfLine(start.orderId)).toBe(1)
      expect(await refundsOf(start.paymentId)).toEqual([])
    })
  })

  describe('as sold, whatever is edited while the customer is at the gateway (§8.2, M4)', () => {
    it('a pass keeps its items and validity', async () => {
      const sold = await f.mix8({ name: 'Mix jak prodán', validityMonths: 6 })
      const start = await started(sold)
      await f.onJih(async (tx) => {
        await tx.productPassItem.updateMany({ where: { productId: sold.id }, data: { uses: 1, minutesPerUse: 30 } })
        await tx.product.update({ where: { id: sold.id }, data: { validityMonths: 1, name: 'Přejmenováno' } })
      })
      comgateFake.pay(start.transId)

      await refresh(start.paymentId)

      const pass = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({
          where: { orderLine: { orderId: start.orderId } },
          select: {
            validUntil: true,
            allowances: { select: { usesGranted: true, minutesPerUse: true }, orderBy: { usesGranted: 'desc' } },
          },
        }),
      )
      expect(pass.allowances).toEqual([
        { usesGranted: 5, minutesPerUse: 60 },
        { usesGranted: 3, minutesPerUse: 60 },
      ])
      expect(pass.validUntil?.toISOString().slice(0, 10)).toBe('2027-05-09')
    })

    it('a voucher keeps its fixed end, moved earlier or later', async () => {
      const sold = await f.voucher({ validUntilDate: new Date('2027-01-31T00:00:00.000Z') })
      const start = await started(sold, 'test-customer-trusted')
      await f.onJih((tx) =>
        tx.product.update({ where: { id: sold.id }, data: { validUntilDate: new Date('2026-11-10T00:00:00.000Z') } }),
      )
      comgateFake.pay(start.transId)

      await refresh(start.paymentId, 'test-customer-trusted')

      const voucher = await f.onJih((tx) =>
        tx.giftVoucher.findFirstOrThrow({ where: { orderLine: { orderId: start.orderId } } }),
      )
      expect(voucher.validUntil?.toISOString().slice(0, 10)).toBe('2027-01-31')
    })

    it('a membership keeps its period, horizon, group and free time', async () => {
      const sold = await f.membership({
        periodMonths: 12,
        horizonDays: 21,
        freeTimeActivityId: CATALOGUE_IDS.activities.squash,
        freeMinutesPerPeriod: 120,
      })
      const otherGroup = await f.membershipGroup()
      const start = await started(sold, 'test-customer-trusted')
      await f.onJih((tx) =>
        tx.product.update({
          where: { id: sold.id },
          data: { periodMonths: 1, horizonDays: 3, grantsGroupId: otherGroup, freeMinutesPerPeriod: 30 },
        }),
      )
      comgateFake.pay(start.transId)

      await refresh(start.paymentId, 'test-customer-trusted')

      const membership = await f.onJih((tx) =>
        tx.membership.findFirstOrThrow({ where: { orderLine: { orderId: start.orderId } } }),
      )
      expect(membership).toMatchObject({ horizonDays: 21, freeMinutesPerPeriod: 120 })
      expect(membership.endsOn.toISOString().slice(0, 4)).toBe('2027')
      const group = await f.onJih((tx) =>
        tx.customerGroupMembership.findFirstOrThrow({ where: { membershipId: membership.id } }),
      )
      expect(group.groupId).toBe(sold.grantsGroupId)
      const free = await f.onJih((tx) =>
        tx.passAllowance.findFirstOrThrow({ where: { pass: { membershipId: membership.id } } }),
      )
      expect(free.usesGranted).toBe(4)
    })
  })

  describe('on PAID', () => {
    it('a pass: the holding, the charge, then the money; a receipt; "Moje platby" names it', async () => {
      const product = await f.mix8({ name: 'Mix 8 zaplacený' })
      const { answer, orderId, paymentId } = await paid(product)

      expect(answer).toMatchObject({ status: 'paid', outcome: 'paid', productName: 'Mix 8 zaplacený', topUp: false })
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'order_charge',
          entries: [
            ['order', MIX_MINOR],
            ['pass', 0 - MIX_MINOR],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', MIX_MINOR],
            ['order', 0 - MIX_MINOR],
          ],
        },
      ])
      expect(await passesOfLine(orderId)).toBe(1)
      const held = (await holdings()).passes.find((pass) => pass.name === 'Mix 8 zaplacený')
      expect(held?.allowances.map((row) => row.remaining).sort()).toEqual([3, 5])
      expect(await f.onJih((tx) => tx.billingDocument.count({ where: { paymentId } }))).toBe(1)
      expect(await f.onJih((tx) => tx.refund.count({ where: { paymentId } }))).toBe(0)
      expect(await ledgerSum()).toBe(0)
      const list = await request(server())
        .get(jih(`/${MY_PAYMENTS_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      const [row] = (list.body as { data: { id: string; productName: string | null }[] }).data.filter(
        ({ id }) => id === paymentId,
      )
      expect(row?.productName).toBe('Mix 8 zaplacený')
    })

    it('a voucher: its issue, preparing until the worker, no booking anywhere', async () => {
      const product = await f.voucher({ name: 'Poukaz 500', priceMinor: 50_000, voucherValueMinor: 50_000 })
      const { orderId } = await paid(product)
      expect((await postingsOf(orderId)).map(({ kind }) => kind)).toEqual(['payment', 'voucher_issue'])
      const held = (await holdings()).vouchers.find((voucher) => voucher.name === 'Poukaz 500')
      expect(held).toMatchObject({ state: 'preparing', faceValueMinor: 50_000, remainingMinor: 50_000 })
      const stored = await f.onJih((tx) => tx.giftVoucher.findFirstOrThrow({ where: { orderLine: { orderId } } }))
      expect(stored.codeHash).toBeNull()
    })

    it('a membership: its group row, and the revenue', async () => {
      const product = await f.membership({ name: 'Členství online' })
      const { orderId, answer } = await paid(product, 'test-customer-watch')
      expect(answer).toMatchObject({
        productName: 'Členství online',
        productKind: 'membership',
        membership: { startsOn: expect.any(String) as string, endsOn: expect.any(String) as string },
        creditDrawMinor: 0,
      })
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'order_charge',
          entries: [
            ['order', product.priceMinor],
            ['revenue', 0 - product.priceMinor],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', product.priceMinor],
            ['order', 0 - product.priceMinor],
          ],
        },
      ])
      expect((await holdings('test-customer-watch')).memberships.map((row) => row.name)).toContain('Členství online')
      expect(
        await f.onJih((tx) =>
          tx.customerGroupMembership.count({
            where: { customerProfileId: WATCH, groupId: product.grantsGroupId ?? '', source: 'membership' },
          }),
        ),
      ).toBe(1)
    })

    it('the same notification twice: one holding, one charge, one receipt (Review Focus 8)', async () => {
      const start = await started(await f.mix8())
      const fake = comgateFake.pay(start.transId)
      if (!fake) throw new Error('The fake knows no such payment.')
      const push = () =>
        request(server())
          .post(jih(`/${COMGATE_NOTIFY_PATH}`))
          .send(comgateFake.notificationOf(fake))
          .expect(200)

      await push()
      await push()
      await app.get(PaymentConfirmer, { strict: false }).sync(JIH, start.paymentId, 'reconcile')

      expect((await postingsOf(start.orderId)).map(({ kind }) => kind)).toEqual(['order_charge', 'payment'])
      expect(await passesOfLine(start.orderId)).toBe(1)
      expect(await f.onJih((tx) => tx.billingDocument.count({ where: { paymentId: start.paymentId } }))).toBe(1)
      expect(await f.onJih((tx) => tx.refund.count({ where: { paymentId: start.paymentId } }))).toBe(0)
    })

    it('late money still delivers: nothing scarce was held', async () => {
      const start = await started(await f.mix8())
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${start.paymentId}/${PAYMENT_CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(await passesOfLine(start.orderId)).toBe(0)
      comgateFake.payLate(start.transId)
      const answer = await refresh(start.paymentId)
      expect(answer.outcome).toBe('paid')
      expect(await passesOfLine(start.orderId)).toBe(1)
      expect((await postingsOf(start.orderId)).map(({ kind }) => kind)).toEqual(['order_charge', 'payment'])
    })

    it('archived and repriced before PAID: delivered as sold (§8.2)', async () => {
      const product = await f.mix8({ name: 'Mix 8 archivovaný' })
      const start = await started(product)
      await f.onJih((tx) =>
        tx.product.update({ where: { id: product.id }, data: { status: 'archived', priceMinor: 1_000, name: 'Jiný' } }),
      )
      comgateFake.pay(start.transId)
      const answer = await refresh(start.paymentId)
      expect(answer).toMatchObject({ outcome: 'paid', productName: 'Mix 8 archivovaný' })
      expect(await postingsOf(start.orderId)).toMatchObject([
        {
          kind: 'order_charge',
          entries: [
            ['order', MIX_MINOR],
            ['pass', 0 - MIX_MINOR],
          ],
        },
        { kind: 'payment' },
      ])
    })
  })

  it('names the activities of a pass as bought', async () => {
    const { orderId } = await paid(await f.mix8())
    const rows = await f.onJih((tx) =>
      tx.passAllowance.findMany({ where: { pass: { orderLine: { orderId } } }, select: { activityId: true } }),
    )
    expect(rows.map(({ activityId }) => activityId).sort()).toEqual(
      [CATALOGUE_IDS.activities.squash, CATALOGUE_IDS.activities.tenis].sort(),
    )
  })
})
