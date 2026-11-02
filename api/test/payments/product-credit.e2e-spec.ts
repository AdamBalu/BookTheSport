import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Language, Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { MailCentre, OutboxRowView } from '../../src/notifications/notification-source.port'
import {
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  MY_SHOP_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  RECEPTION_PATH,
  RECEPTION_PRODUCT_SALES_PATH,
  WALLET_ENTRIES_PATH,
  WALLET_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { BillingDocumentsRenderStep } from '../../src/payments/documents/billing-documents-render.step'
import { PaymentMailSource } from '../../src/payments/mail/payment-mail.source'
import { ModuleLiveKindEnum } from '../../src/platform/centres/module-live.port'
import { ModuleLiveReader } from '../../src/platform/centres/module-live.reader'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { HOLDINGS_PATH } from '../../src/products/config'
import { creditBalance } from '../../src/sales/ledger/balances'
import { postLedger } from '../../src/sales/ledger/posting'
import { deskDrawEntries } from '../../src/sales/ledger/product-postings'
import { CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { jih, NOW } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt } from '../utils/ledger.utils'
import { court, freeTheCourts, JIH, seedBookingSpec } from '../utils/my-bookings.utils'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const LIMITED = PEOPLE_IDS.jihLimited
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ORDERS = jih(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`)
const SHOP = jih(`/${ME_PATH}/${MY_SHOP_PATH}`)
const HOLDINGS = jih(`/${ME_PATH}/${HOLDINGS_PATH}`)
const SALES = jih(`/${RECEPTION_PRODUCT_SALES_PATH}`)
const WALLET = jih(`/${WALLET_PATH}`)
const MIX = 180_000
const DEPOSIT = 100_000

interface ShopRow {
  id: string
  name: string
  creditDrawMinor: number
  gatewayOffered: boolean
}

/** Credit design §8.6, passes design §8.3, plan V14: credit pays for a pass or a membership, online and at the desk. */
describe('Credit buying a product', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let clock = Date.parse(NOW)

  const server = () => app.getHttpServer()
  const buy = (
    product: Pick<Product, 'id'>,
    credit: number | null,
    identity: TestUsername = 'test-customer',
    extra: object = {},
  ) =>
    request(server())
      .post(ORDERS)
      .set(getAuthHeader(identity))
      .send({
        clientRequestId: randomUUID(),
        productId: product.id,
        channel: 'all',
        acceptTermsVersion: null,
        ...(credit === null ? {} : { credit: { expectedMinor: credit } }),
        ...extra,
      })
  const sell = (product: Pick<Product, 'id'>, tenders: object[], clientRequestId: string = randomUUID()) =>
    request(server())
      .post(SALES)
      .set(getAuthHeader('test-reception'))
      .send({ clientRequestId, customerId: CUSTOMER, productId: product.id, tenders })
  const expectRefused = (res: request.Response, status: number, code: string, details?: string[]) => {
    expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({ status, code })
    if (details) expect((res.body as { details: string[] }).details).toEqual(details)
  }

  /** Exactly this much on the account, whatever earlier cases left. */
  const setCredit = (amountMinor: number, profileId: string = CUSTOMER) =>
    f.onJih(async (tx) => {
      const current = await creditBalance(tx, profileId)
      if (current !== amountMinor) await plantCredit(tx, profileId, amountMinor - current, new Date(NOW))
    })
  const balance = (profileId: string = CUSTOMER) => f.onJih((tx) => creditBalance(tx, profileId))
  const wallet = async (identity: TestUsername = 'test-customer') =>
    (await request(server()).get(WALLET).set(getAuthHeader(identity)).expect(200)).body as {
      balanceMinor: number
      availableMinor: number
    }
  const shop = async (identity: TestUsername = 'test-customer') =>
    (await request(server()).get(SHOP).set(getAuthHeader(identity)).expect(200)).body as ShopRow[]
  const shopRow = async (product: Pick<Product, 'id'>, identity: TestUsername = 'test-customer') =>
    (await shop(identity)).find((row) => row.id === product.id)
  const passNames = async () =>
    (
      (await request(server()).get(HOLDINGS).set(getAuthHeader('test-customer')).expect(200)).body as {
        passes: { name: string }[]
      }
    ).passes.map((pass) => pass.name)
  const walletRowOf = async (name: string) => {
    const { body } = await request(server())
      .get(`${WALLET}/${WALLET_ENTRIES_PATH}`)
      .set(getAuthHeader('test-customer'))
      .expect(200)
    return (body as { data: { product: { name: string } | null }[] }).data.find((row) => row.product?.name === name)
  }
  const paymentOf = (paymentId: string) =>
    f.onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }))
  const refresh = async (paymentId: string) => {
    clock += 6_000
    freezeDate(new Date(clock).toISOString())
    return (
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
    ).body as { status: string; outcome: string; productName: string | null }
  }
  /** The money on an order: what posted, by kind and sides, in a fixed order. */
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
  /** Debit positive: an order that owes nothing sums to 0. */
  const orderSum = (orderId: string) =>
    f.onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    f.onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const orderCount = () => f.onJih((tx) => tx.order.count({ where: { customerProfileId: CUSTOMER } }))
  const receiptsOf = (paymentId: string) =>
    f.onJih((tx) => tx.billingDocument.count({ where: { paymentId, kind: 'receipt' } }))
  const refundsOf = (paymentId: string) =>
    f.onJih((tx) =>
      tx.refund.findMany({ where: { paymentId }, select: { amountMinor: true, reason: true, status: true } }),
    )
  const creditPaymentsOf = (orderId: string) =>
    f.onJih((tx) =>
      tx.payment.findMany({
        where: { tender: 'credit', parts: { some: { orderId } } },
        select: { id: true, amountMinor: true, status: true, testMode: true },
      }),
    )
  /** A partly credit purchase, started: the gateway's payment and the order it stands on. */
  const startedPartly = async (product: Product, drawMinor: number) => {
    const res = await buy(product, drawMinor)
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const body = res.body as { paymentId: string; redirectUrl: string | null; fulfilled: boolean }
    const payment = await paymentOf(body.paymentId)
    return { ...body, payment, transId: payment.providerTransactionId ?? '', orderId: payment.parts[0]?.orderId ?? '' }
  }
  const limitRuleOn = (profileId: string) =>
    f.onJih(async (tx) => {
      const { id: orderId } = await tx.order.create({
        data: { centreId: JIH, customerProfileId: profileId, currency: 'CZK' },
        select: { id: true },
      })
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null }, select: { id: true } })
      const { id: resourceId } = await tx.resource.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })
      const { id: activityId } = await tx.activity.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })
      for (const hour of [8, 9]) {
        const { id: bookingId } = await tx.booking.create({
          data: {
            centreId: JIH,
            resourceId,
            activityId,
            orderId,
            bookerProfileId: profileId,
            cancellationPolicyId: policy.id,
            status: 'cancelled',
            source: 'online',
            startsAt: new Date(Date.UTC(2026, 9, 2, hour)),
            endsAt: new Date(Date.UTC(2026, 9, 2, hour + 1)),
            qrToken: randomUUID(),
          },
          select: { id: true },
        })
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId,
            kind: 'status_changed',
            actorKind: 'customer',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            limitStrike: true,
          },
        })
      }
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: DEPOSIT },
      })
    })
  const limitRuleOff = () =>
    f.onJih(async (tx) => {
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 },
      })
      await tx.bookingEvent.updateMany({ where: { centreId: JIH, limitStrike: true }, data: { limitStrike: false } })
    })

  beforeAll(async () => {
    app = await createTestApp({ imports: [PaymentsCronModule] })
    db = await seedTestCentres(app)
    await seedBookingSpec(db)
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

  describe('online, whole by credit', () => {
    it('holds the pass with no gateway: redirect null, wallet down, one receipt, every transaction zero-sum', async () => {
      const product = await f.mix8({ name: 'Squash 10×' })
      await setCredit(MIX + 5_000)
      const before = await ledgerSum()
      expect(await shopRow(product)).toMatchObject({ creditDrawMinor: MIX, gatewayOffered: true })

      const res = await buy(product, MIX).expect(201)

      const { paymentId, redirectUrl, fulfilled } = res.body as {
        paymentId: string
        redirectUrl: string | null
        fulfilled: boolean
      }
      expect({ redirectUrl, fulfilled }).toEqual({ redirectUrl: null, fulfilled: true })
      expect(comgateFake.requests).toEqual([])
      const payment = await paymentOf(paymentId)
      expect(payment).toMatchObject({
        tender: 'credit',
        status: 'paid',
        amountMinor: MIX,
        provider: null,
        heldOrderId: null,
        creditReservedMinor: 0,
      })
      const orderId = payment.parts[0]?.orderId ?? ''
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'credit_spend',
          entries: [
            ['customer_credit', MIX],
            ['order', -MIX],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', MIX],
            ['pass', -MIX],
          ],
        },
      ])
      expect(await orderSum(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(await balance()).toBe(5_000)
      expect(await passNames()).toContain('Squash 10×')
      expect(await receiptsOf(paymentId)).toBe(1)
      expect(
        await request(server())
          .get(jih(`/${MY_PAYMENTS_PATH}/${paymentId}`))
          .set(getAuthHeader('test-customer')),
      ).toMatchObject({ status: 200, body: { status: 'paid', outcome: 'paid', productName: 'Squash 10×' } })
    })

    it('a membership too: its group row and a charge to revenue', async () => {
      const product = await f.membership({ name: 'Členství kreditem' })
      await setCredit(product.priceMinor)
      const res = await buy(product, product.priceMinor).expect(201)
      expect(res.body).toMatchObject({ redirectUrl: null, fulfilled: true })
      const { parts } = await paymentOf((res.body as { paymentId: string }).paymentId)
      const orderId = parts[0]?.orderId ?? ''
      expect(await postingsOf(orderId)).toEqual([
        {
          kind: 'credit_spend',
          entries: [
            ['customer_credit', product.priceMinor],
            ['order', -product.priceMinor],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', product.priceMinor],
            ['revenue', -product.priceMinor],
          ],
        },
      ])
      expect(
        await f.onJih((tx) => tx.membership.count({ where: { orderLine: { orderId }, customerProfileId: CUSTOMER } })),
      ).toBe(1)
      expect(await balance()).toBe(0)
    })

    it('reads the centre as test mode pins it, so a test centre burns no live number', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      const { body } = await buy(product, MIX).expect(201)
      const payment = await paymentOf((body as { paymentId: string }).paymentId)
      const { testMode } = await f.onJih((tx) =>
        tx.paymentGatewayAccount.findFirstOrThrow({ where: { archivedAt: null }, select: { testMode: true } }),
      )
      expect(payment.testMode).toBe(testMode)
    })

    it('the wallet reads a row for the product, with the name as sold', async () => {
      const product = await f.mix8({ name: 'Squash řádek' })
      await setCredit(MIX)
      await buy(product, MIX).expect(201)
      expect(await walletRowOf('Squash řádek')).toEqual({
        id: expect.any(String),
        at: expect.any(String),
        amountMinor: -MIX,
        kind: 'product',
        method: null,
        booking: null,
        product: { kind: 'pass', name: 'Squash řádek' },
        document: null,
      })
    })

    it('a figure other than what the shop showed is refused, and writes nothing', async () => {
      const product = await f.mix8()
      await setCredit(MIX - 100)
      const orders = await orderCount()
      expectRefused(await buy(product, MIX), 409, 'CREDIT_CHANGED', [String(MIX - 100)])
      expect(await orderCount()).toBe(orders)
      expect(await balance()).toBe(MIX - 100)
    })

    it('what a live payment reserves is not there to spend', async () => {
      const other = await f.mix8()
      await setCredit(MIX)
      const live = await startedPartly(await f.mix8({ priceMinor: MIX + 10_000 }), MIX)
      expect(live.payment.creditReservedMinor).toBe(MIX)
      expect(await wallet()).toMatchObject({ balanceMinor: MIX, availableMinor: 0 })
      expect(await shopRow(other)).toMatchObject({ creditDrawMinor: 0 })
      expectRefused(await buy(other, MIX), 409, 'CREDIT_CHANGED', ['0'])
    })

    it('the terms and the company gate refuse as with the gateway', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      const { termsVersion } = await f.onJih((tx) =>
        tx.centreSite.update({
          where: { centreId: JIH },
          data: { termsVersion: { increment: 1 } },
          select: { termsVersion: true },
        }),
      )
      try {
        const refused = await buy(product, MIX)
        expectRefused(refused, 409, 'TERMS_CONSENT_REQUIRED', [String(termsVersion)])
        expect(await balance()).toBe(MIX)
      } finally {
        await f.onJih((tx) =>
          tx.centreSite.update({ where: { centreId: JIH }, data: { termsVersion: { decrement: 1 } } }),
        )
      }
      const { legalName } = await f.onJih((tx) => tx.centreCompany.findUniqueOrThrow({ where: { centreId: JIH } }))
      await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { legalName: '' } }))
      try {
        expectRefused(await buy(product, MIX), 409, 'COMPANY_INCOMPLETE')
        expect(await shop()).toEqual([])
      } finally {
        await f.onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { legalName } }))
      }
    })

    it('a staff block refuses credit as it does the gateway (ADR-0064)', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      await f.onJih(async (tx) => {
        const { id: blockedByStaffId } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
        await tx.customerProfile.update({
          where: { id: CUSTOMER },
          data: { blockedAt: new Date(NOW), blockReason: 'Testing.', blockedByStaffId },
        })
      })
      try {
        expectRefused(await buy(product, MIX), 409, 'BOOKING_BLOCKED')
        expect(await balance()).toBe(MIX)
      } finally {
        await f.onJih((tx) =>
          tx.customerProfile.update({
            where: { id: CUSTOMER },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      }
    })

    it('whitelists the body: an amount of the client is no draw, and the draw is at least 1', async () => {
      const product = await f.mix8()
      const extra = await buy(product, null, 'test-customer', { credit: { expectedMinor: 100, amountMinor: 100 } })
      expect(extra.status).toBe(400)
      expect(JSON.stringify(extra.body)).toContain('property amountMinor should not exist')
      expect((await buy(product, 0)).status).toBe(400)
    })
  })

  describe('with no gateway', () => {
    const withoutGateway = async (run: () => Promise<void>) => {
      await f.onJih((tx) =>
        tx.paymentGatewayAccount.updateMany({ where: { centreId: JIH }, data: { archivedAt: new Date(NOW) } }),
      )
      try {
        await run()
      } finally {
        await f.onJih((tx) =>
          tx.paymentGatewayAccount.updateMany({ where: { centreId: JIH }, data: { archivedAt: null } }),
        )
      }
    }

    it('offers only what credit covers, and sells it; a partial draw has nowhere to go', async () => {
      const covered = await f.mix8({ priceMinor: 50_000, name: 'Malá kreditem' })
      const tooDear = await f.mix8({ priceMinor: 50_100, name: 'Velká' })
      const voucher = await f.voucher({ priceMinor: 10_000, voucherValueMinor: 10_000 })
      await setCredit(50_000)
      await withoutGateway(async () => {
        const rows = await shop()
        expect(rows.find((row) => row.id === covered.id)).toMatchObject({
          creditDrawMinor: 50_000,
          gatewayOffered: false,
        })
        expect(rows.find((row) => row.id === tooDear.id)).toBeUndefined()
        expect(rows.find((row) => row.id === voucher.id)).toBeUndefined()
        expectRefused(await buy(tooDear, 50_000), 409, 'PAYMENT_METHOD_UNAVAILABLE')
        const res = await buy(covered, 50_000).expect(201)
        expect(res.body).toMatchObject({ redirectUrl: null, fulfilled: true })
        expect(await balance()).toBe(0)
        const { testMode } = await paymentOf((res.body as { paymentId: string }).paymentId)
        expect(testMode).toBe(false)
      })
    })

    it('offers nothing with no credit', async () => {
      await f.mix8()
      await setCredit(0)
      await withoutGateway(async () => {
        expect(await shop()).toEqual([])
      })
    })
  })

  describe('online, credit beside the gateway', () => {
    it('reserves the draw, asks the gateway the rest, posts nothing, and holds nothing', async () => {
      const product = await f.mix8({ name: 'Mix napůl' })
      await setCredit(50_000)
      const before = await ledgerSum()
      expect(await shopRow(product)).toMatchObject({ creditDrawMinor: 50_000 })

      const start = await startedPartly(product, 50_000)

      expect(start.fulfilled).toBe(false)
      expect(start.redirectUrl).toContain('fake-comgate-page')
      expect(start.payment).toMatchObject({
        tender: 'gateway',
        status: 'pending',
        amountMinor: MIX - 50_000,
        creditReservedMinor: 50_000,
        heldOrderId: null,
      })
      expect(start.payment.parts.map((part) => part.amountMinor)).toEqual([MIX - 50_000])
      const create = comgateFake.requests.find((row) => row.method === 'POST' && row.path.endsWith('/payment.json'))
      expect((create?.body as { price: number | string }).price.toString()).toBe(String(MIX - 50_000))
      expect(await postingsOf(start.orderId)).toEqual([])
      expect(await passNames()).not.toContain('Mix napůl')
      expect(await wallet()).toMatchObject({ balanceMinor: 50_000, availableMinor: 0 })
      expect(await ledgerSum()).toBe(before)
    })

    it('on PAID: holding, credit, then the gateway; order 0, two receipts, no refund, and a repeat changes nothing', async () => {
      const product = await f.mix8({ name: 'Mix zaplacený' })
      await setCredit(50_000)
      const before = await ledgerSum()
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      comgateFake.pay(transId)

      expect(await refresh(paymentId)).toMatchObject({
        status: 'paid',
        outcome: 'paid',
        productName: 'Mix zaplacený',
        productKind: 'pass',
        membership: null,
        creditDrawMinor: 50_000,
      })

      const expected = [
        {
          kind: 'credit_spend',
          entries: [
            ['customer_credit', 50_000],
            ['order', -50_000],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', MIX],
            ['pass', -MIX],
          ],
        },
        {
          kind: 'payment',
          entries: [
            ['gateway_clearing', MIX - 50_000],
            ['order', 50_000 - MIX],
          ],
        },
      ]
      expect(await postingsOf(orderId)).toEqual(expected)
      expect(await orderSum(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(await wallet()).toMatchObject({ balanceMinor: 0, availableMinor: 0 })
      expect(await passNames()).toContain('Mix zaplacený')
      const credit = await creditPaymentsOf(orderId)
      expect(credit).toEqual([{ id: expect.any(String), amountMinor: 50_000, status: 'paid', testMode: true }])
      expect(await receiptsOf(paymentId)).toBe(1)
      expect(await receiptsOf(credit[0]?.id ?? '')).toBe(1)
      expect(await refundsOf(paymentId)).toEqual([])

      await refresh(paymentId)
      expect(await postingsOf(orderId)).toEqual(expected)
      expect(await creditPaymentsOf(orderId)).toHaveLength(1)
    })

    it('a cancel gives the reservation back; nothing was ever posted', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const { paymentId, orderId } = await startedPartly(product, 50_000)
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(await wallet()).toMatchObject({ balanceMinor: 50_000, availableMinor: 50_000 })
      expect(await postingsOf(orderId)).toEqual([])
    })

    it('a reservation stops counting after 8 days', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const { paymentId } = await startedPartly(product, 50_000)
      freezeDate(new Date(Date.parse(NOW) + 8 * 24 * 3_600_000 + 60_000).toISOString())
      expect(await wallet()).toMatchObject({ availableMinor: 50_000 })
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status: 'cancelled' } }))
    })

    it('credit short at PAID: nothing delivered, the whole gateway amount goes back, credit untouched', async () => {
      const product = await f.mix8({ name: 'Mix bez kreditu' })
      await setCredit(50_000)
      const before = await ledgerSum()
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      await f.onJih((tx) => plantCredit(tx, CUSTOMER, -1, new Date(NOW)))
      comgateFake.pay(transId)

      expect(await refresh(paymentId)).toMatchObject({ status: 'paid', productName: 'Mix bez kreditu' })

      expect(await passNames()).not.toContain('Mix bez kreditu')
      expect(await f.onJih((tx) => tx.pass.count({ where: { orderLine: { orderId } } }))).toBe(0)
      expect(await creditPaymentsOf(orderId)).toEqual([])
      expect(await refundsOf(paymentId)).toEqual([
        { amountMinor: MIX - 50_000, reason: 'payment_too_late', status: 'pending' },
      ])
      expect(await balance()).toBe(49_999)
      expect(await ledgerSum()).toBe(before)
    })

    it('a local cancel, the credit spent elsewhere, then the gateway says PAID: the money goes back', async () => {
      const product = await f.mix8({ name: 'Mix pozdě' })
      const small = await f.mix8({ priceMinor: 50_000 })
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status: 'cancelled' } }))
      await buy(small, 50_000).expect(201)
      expect(await balance()).toBe(0)
      comgateFake.pay(transId)

      await refresh(paymentId)

      expect((await paymentOf(paymentId)).status).toBe('paid')
      expect(await f.onJih((tx) => tx.pass.count({ where: { orderLine: { orderId } } }))).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([
        { amountMinor: MIX - 50_000, reason: 'payment_too_late', status: 'pending' },
      ])
    })

    it('past the product end with a part reserved: no draw, the gateway share goes back, the credit stays', async () => {
      const lastDay = new Date('2026-11-10T00:00:00.000Z')
      const product = await f.mix8({ name: 'Mix do půlnoci', validityMonths: null, validUntilDate: lastDay })
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      comgateFake.pay(transId)
      clock = Date.parse('2026-11-11T09:00:00.000Z')

      await refresh(paymentId)

      expect(await balance()).toBe(50_000)
      expect(await f.onJih((tx) => tx.pass.count({ where: { orderLine: { orderId } } }))).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([
        { amountMinor: MIX - 50_000, reason: 'payment_too_late', status: 'pending' },
      ])
    })

    it('a local cancel with the credit still there: still delivered, as any product paid late', async () => {
      const product = await f.mix8({ name: 'Mix pozdě a dost' })
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status: 'cancelled' } }))
      comgateFake.pay(transId)

      await refresh(paymentId)

      expect(await passNames()).toContain('Mix pozdě a dost')
      expect(await orderSum(orderId)).toBe(0)
      expect(await balance()).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([])
    })

    it('a payment left on a merged duplicate draws from the survivor, who holds the credit now', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      const { id: duplicate } = await f.onJih((tx) =>
        tx.customerProfile.create({
          data: { centreId: JIH, language: 'cs', mergedIntoId: CUSTOMER, mergedAt: new Date(NOW) },
          select: { id: true },
        }),
      )
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { customerProfileId: duplicate } }))
      comgateFake.pay(transId)
      clock += 6_000
      freezeDate(new Date(clock).toISOString())
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)

      expect(await orderSum(orderId)).toBe(0)
      expect(await balance()).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([])
    })

    it('stale figures are refused: lower, higher, and one that has become the whole price', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const orders = await orderCount()
      expectRefused(await buy(product, 60_000), 409, 'CREDIT_CHANGED', ['50000'])
      expectRefused(await buy(product, 40_000), 409, 'CREDIT_CHANGED', ['50000'])
      await setCredit(MIX)
      expectRefused(await buy(product, 50_000), 409, 'CREDIT_CHANGED', [String(MIX)])
      expect(await orderCount()).toBe(orders)
    })

    it('a remainder under the gateway minimum has no gateway', async () => {
      const product = await f.mix8()
      await setCredit(MIX - 1)
      expectRefused(await buy(product, MIX - 1), 409, 'PAYMENT_METHOD_UNAVAILABLE')
    })

    it('with a payment already live the answer names it, rather than calling its own reservation a change', async () => {
      await setCredit(50_000)
      const first = await startedPartly(await f.mix8(), 50_000)
      const res = await buy(await f.mix8(), 50_000)
      expectRefused(res, 409, 'PAYMENT_IN_PROGRESS', [first.paymentId])
    })

    it('a purchase with no credit in the body draws none, whatever is there', async () => {
      await setCredit(50_000)
      const { body } = await buy(await f.mix8(), null).expect(201)
      expect(await paymentOf((body as { paymentId: string }).paymentId)).toMatchObject({
        amountMinor: MIX,
        creditReservedMinor: 0,
      })
    })
  })

  describe('a repeat of the request (clientRequestId)', () => {
    const buyAs = (
      product: Pick<Product, 'id'>,
      credit: number | null,
      clientRequestId: string,
      identity: TestUsername = 'test-customer',
    ) => buy(product, credit, identity, { clientRequestId })
    const started = (res: request.Response) =>
      res.body as { paymentId: string; redirectUrl: string | null; fulfilled: boolean }

    it('is required, and a uuid', async () => {
      const product = await f.mix8()
      const refused = await buy(product, null, 'test-customer', { clientRequestId: 'not-a-uuid' }).expect(400)
      expect(JSON.stringify(refused.body)).toContain('clientRequestId must be a UUID')
      await request(server())
        .post(ORDERS)
        .set(getAuthHeader('test-customer'))
        .send({ productId: product.id, channel: 'all', acceptTermsVersion: null })
        .expect(400)
    })

    it('whole by credit: the same payment, one pass, one spend, with credit left for a second', async () => {
      const product = await f.mix8({ name: 'Mix jednou' })
      await setCredit(2 * MIX)
      const id = randomUUID()
      const first = await buyAs(product, MIX, id).expect(201)
      const again = await buyAs(product, MIX, id).expect(201)

      expect(again.body).toEqual(first.body)
      expect(started(again)).toMatchObject({ redirectUrl: null, fulfilled: true })
      expect(await balance()).toBe(MIX)
      expect((await passNames()).filter((name) => name === 'Mix jednou')).toHaveLength(1)
    })

    it('whole by credit: answers the first payment even if credit has since run out', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      const id = randomUUID()
      const first = await buyAs(product, MIX, id).expect(201)
      expect(await balance()).toBe(0)
      expect((await buyAs(product, MIX, id).expect(201)).body).toEqual(first.body)
    })

    it('partly by credit: the same payment and page while live, no second order; after PAID no page and the holding', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const id = randomUUID()
      const orders = await orderCount()
      const first = await buyAs(product, 50_000, id).expect(201)
      expect((await buyAs(product, 50_000, id).expect(201)).body).toEqual(first.body)
      expect(await orderCount()).toBe(orders + 1)
      const { paymentId } = started(first)
      const payment = await paymentOf(paymentId)
      expect(payment.clientRequestId).toBe(id)

      comgateFake.pay(payment.providerTransactionId ?? '')
      await refresh(paymentId)

      expect((await buyAs(product, 50_000, id).expect(201)).body).toEqual({
        paymentId,
        redirectUrl: null,
        fulfilled: true,
      })
      expect(await creditPaymentsOf(payment.parts[0]?.orderId ?? '')).toHaveLength(1)
    })

    it('holds Permanentky on while a sale is on the gateway page (centre modules design §5)', async () => {
      const unfinished = async () =>
        (await app.get(ModuleLiveReader).moduleLiveOf(JIH, CentreModuleEnum.PASSES)).find(
          ({ kind }) => kind === ModuleLiveKindEnum.LIVE_PAYMENTS,
        )?.count ?? 0
      const before = await unfinished()
      await buyAs(await f.mix8(), null, randomUUID()).expect(201)
      expect(await unfinished()).toBe(before + 1)
    })

    it('the gateway alone: the same payment and page, not PAYMENT_IN_PROGRESS', async () => {
      const product = await f.mix8()
      const id = randomUUID()
      const first = await buyAs(product, null, id).expect(201)
      expect(started(first).redirectUrl).toContain('fake-comgate-page')
      expect((await buyAs(product, null, id).expect(201)).body).toEqual(first.body)
    })

    it('an attempt that ended answers as it is, with no page; a new id starts again', async () => {
      const product = await f.mix8()
      const id = randomUUID()
      const first = await buyAs(product, null, id).expect(201)
      const { paymentId } = started(first)
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_CANCEL_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect((await buyAs(product, null, id).expect(201)).body).toEqual({
        paymentId,
        redirectUrl: null,
        fulfilled: false,
      })
      expect(started(await buyAs(product, null, randomUUID()).expect(201)).paymentId).not.toBe(paymentId)
    })

    it('a refused request leaves its id free: the retry with more credit goes through', async () => {
      const product = await f.mix8()
      await setCredit(MIX - 100)
      const id = randomUUID()
      expectRefused(await buyAs(product, MIX, id), 409, 'CREDIT_CHANGED', [String(MIX - 100)])
      await setCredit(MIX)
      expect(started(await buyAs(product, MIX, id).expect(201)).fulfilled).toBe(true)
    })

    it('another customer’s id answers nothing of theirs: 409, no payment named', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      await setCredit(MIX, LIMITED)
      const id = randomUUID()
      await buyAs(product, MIX, id).expect(201)
      const res = await buyAs(product, MIX, id, 'test-customer-limited')
      expect(res.status).toBe(409)
      expect(res.body).not.toHaveProperty('paymentId')
      expect(await balance(LIMITED)).toBe(MIX)
    })
  })

  describe('a debt (BKG-13, G-V6)', () => {
    const DEBTOR = PEOPLE_IDS.jihDebt
    const IDENTITY = 'test-customer-debt'
    const OWED = 15_000
    const ordersOfDebtor = () => f.onJih((tx) => tx.order.count({ where: { customerProfileId: DEBTOR } }))

    beforeAll(async () => {
      await f.onJih(async (tx) => {
        const { orderId, bookingId } = await ownerBooking(tx, {
          centreId: JIH,
          profileId: DEBTOR,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: court(5),
          startsAt: jihAt('2026-11-05', '08:00'),
          endsAt: jihAt('2026-11-05', '08:30'),
          status: 'no_show',
        })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId,
            seq: 1,
            purpose: 'fee',
            amountMinor: OWED,
            dueAt: jihAt('2026-11-05', '08:30'),
          },
        })
        await postFixtureDebt(tx, part, bookingId)
      })
    })

    const refused = async (credit: number | null) => {
      const orders = await ordersOfDebtor()
      const before = await balance(DEBTOR)
      expectRefused(await buy(await f.mix8(), credit, IDENTITY), 409, 'BOOKING_BLOCKED_DEBT', [String(OWED)])
      expect(await ordersOfDebtor()).toBe(orders)
      expect(await balance(DEBTOR)).toBe(before)
    }

    it('through the gateway: 409 with what is owed, nothing written', async () => {
      await refused(null)
    })

    it('part by credit: the same', async () => {
      await setCredit(50_000, DEBTOR)
      await refused(50_000)
    })

    it('whole by credit: the same, and the credit stays', async () => {
      await setCredit(MIX, DEBTOR)
      await refused(MIX)
    })

    it('the wallet reads the same figure the route refuses on', async () => {
      const { body } = await request(server()).get(WALLET).set(getAuthHeader(IDENTITY)).expect(200)
      expect((body as { debtMinor: number }).debtMinor).toBe(OWED)
    })
  })

  describe('the receipt mail', () => {
    /** The mails the render step queues for what these payments' receipts say, as the worker runs it. */
    const mailsOf = async (paymentIds: string[]) => {
      await app.get(BillingDocumentsRenderStep, { strict: false }).run(JIH)
      return f.onJih(async (tx) => {
        const documents = await tx.billingDocument.findMany({
          where: { paymentId: { in: paymentIds }, kind: 'receipt' },
          select: { id: true, payment: { select: { tender: true } } },
        })
        const rows = []
        for (const { id, payment } of documents)
          rows.push({
            tender: payment?.tender,
            mails: await tx.notificationOutbox.count({
              where: { centreId: JIH, kind: 'payment_receipt', dedupeKey: { endsWith: id } },
            }),
          })
        return rows.sort((a, b) => String(a.tender).localeCompare(String(b.tender)))
      })
    }

    /** What the receipt mail of this payment says, as the send task reads it. */
    const mailTextOf = (paymentId: string, language: Language) =>
      f.onJih(async (tx) => {
        const { id } = await tx.billingDocument.findFirstOrThrow({
          where: { paymentId, kind: 'receipt' },
          select: { id: true },
        })
        const content = await new PaymentMailSource().load(
          tx,
          { kind: 'payment_receipt', payload: { billingDocumentId: id }, language } as OutboxRowView,
          { name: 'Sportcentrum Jih', origin: 'https://jih.test' } as MailCentre,
          new Date(NOW),
        )
        return content !== null && 'heading' in content ? { heading: content.heading, blocks: content.blocks } : content
      })

    it('online, whole by credit: its receipt is mailed, the only record the customer gets', async () => {
      await setCredit(MIX)
      const { body } = await buy(await f.mix8({ name: 'Mix z kreditu' }), MIX).expect(201)
      const { paymentId } = body as { paymentId: string }
      expect(await mailsOf([paymentId])).toEqual([{ tender: 'credit', mails: 1 }])
      expect(await mailTextOf(paymentId, 'cs')).toMatchObject({
        heading: 'Zakoupeno z kreditu',
        blocks: [{}, { text: 'Zakoupili jste Mix z kreditu z kreditu. Doklad je v příloze.' }],
      })
      expect(await mailTextOf(paymentId, 'en')).toMatchObject({
        heading: 'Bought with credit',
        blocks: [{}, { text: 'You have bought Mix z kreditu with your credit. The receipt is attached.' }],
      })
    })

    it("online, partly by credit: one mail in all, the gateway's", async () => {
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(await f.mix8(), 50_000)
      comgateFake.pay(transId)
      await refresh(paymentId)
      const [credit] = await creditPaymentsOf(orderId)
      expect(await mailsOf([paymentId, credit?.id ?? ''])).toEqual([
        { tender: 'credit', mails: 0 },
        { tender: 'gateway', mails: 1 },
      ])
      expect(JSON.stringify(await mailTextOf(paymentId, 'cs'))).toContain('jsme přijali')
    })

    it('at the desk: whole by credit mails its receipt; beside cash, only the cash receipt is mailed', async () => {
      await setCredit(MIX)
      const whole = await sell(await f.mix8(), [{ tender: 'credit', amountMinor: MIX }]).expect(201)
      const idsOf = (res: request.Response) =>
        (res.body as { payments: { payments: { id: string }[] } }).payments.payments.map(({ id }) => id)
      expect(await mailsOf(idsOf(whole))).toEqual([{ tender: 'credit', mails: 1 }])
      const [wholeId = ''] = idsOf(whole)
      expect(JSON.stringify(await mailTextOf(wholeId, 'cs'))).toContain(' z kreditu. Doklad je v příloze.')
      expect(JSON.stringify(await mailTextOf(wholeId, 'cs'))).not.toContain('jsme přijali')
      await setCredit(50_000)
      const split = await sell(await f.mix8(), [
        { tender: 'credit', amountMinor: 50_000 },
        { tender: 'cash', amountMinor: MIX - 50_000 },
      ]).expect(201)
      expect(await mailsOf(idsOf(split))).toEqual([
        { tender: 'cash', mails: 1 },
        { tender: 'credit', mails: 0 },
      ])
    })
  })

  describe('the deposit (BKG-7)', () => {
    const IDENTITY = 'test-customer-limited'

    afterEach(limitRuleOff)

    it('credit keeps the deposit: the shop shows what is left, and a purchase leaves the deposit behind', async () => {
      const product = await f.mix8({ priceMinor: 30_000 })
      await limitRuleOn(LIMITED)
      await setCredit(DEPOSIT + 30_000, LIMITED)
      expect(await shopRow(product, IDENTITY)).toMatchObject({ creditDrawMinor: 30_000 })
      expectRefused(await buy(product, 30_000 + 1, IDENTITY), 409, 'CREDIT_CHANGED', ['30000'])
      await buy(product, 30_000, IDENTITY).expect(201)
      expect(await balance(LIMITED)).toBe(DEPOSIT)
    })

    it('the same balance below the price plus the deposit draws only what stands above the deposit', async () => {
      const product = await f.mix8({ priceMinor: 30_000 })
      await limitRuleOn(LIMITED)
      await setCredit(DEPOSIT + 10_000, LIMITED)
      expect(await shopRow(product, IDENTITY)).toMatchObject({ creditDrawMinor: 10_000 })
      expectRefused(await buy(product, 30_000, IDENTITY), 409, 'CREDIT_CHANGED', ['10000'])
      const { body } = await buy(product, 10_000, IDENTITY).expect(201)
      expect(await paymentOf((body as { paymentId: string }).paymentId)).toMatchObject({
        amountMinor: 20_000,
        creditReservedMinor: 10_000,
      })
    })

    it('the desk asks no such thing (ADR-0064)', async () => {
      const product = await f.mix8({ priceMinor: 30_000 })
      await limitRuleOn(LIMITED)
      await setCredit(30_000, LIMITED)
      await request(server())
        .post(SALES)
        .set(getAuthHeader('test-reception'))
        .send({
          clientRequestId: randomUUID(),
          customerId: LIMITED,
          productId: product.id,
          tenders: [{ tender: 'credit', amountMinor: 30_000 }],
        })
        .expect(201)
      expect(await balance(LIMITED)).toBe(0)
    })
  })

  describe('a voucher is not bought with credit (§17 call 8)', () => {
    it('online: 409 and nothing moves, whatever the figure; the shop says 0', async () => {
      const voucher = await f.voucher()
      await setCredit(voucher.priceMinor)
      expect(await shopRow(voucher)).toMatchObject({ creditDrawMinor: 0 })
      const orders = await orderCount()
      expectRefused(await buy(voucher, voucher.priceMinor), 409, 'PAYMENT_METHOD_UNAVAILABLE')
      expectRefused(await buy(voucher, 100), 409, 'PAYMENT_METHOD_UNAVAILABLE')
      expect(await orderCount()).toBe(orders)
      expect(await balance()).toBe(voucher.priceMinor)
    })

    it('at the desk: 409, even for part of it', async () => {
      const voucher = await f.voucher()
      await setCredit(voucher.priceMinor)
      const orders = await orderCount()
      expectRefused(
        await sell(voucher, [
          { tender: 'credit', amountMinor: 100 },
          { tender: 'cash', amountMinor: voucher.priceMinor - 100 },
        ]),
        409,
        'PAYMENT_METHOD_UNAVAILABLE',
      )
      expect(await orderCount()).toBe(orders)
    })
  })

  describe('at the desk', () => {
    const paymentsOfSale = (res: request.Response) =>
      (res.body as { payments: { payments: { id: string }[] } }).payments.payments.map(({ id }) => id)

    it('whole by credit: the holding, the charge, the spend, a receipt', async () => {
      const product = await f.mix8({ name: 'Desk kreditem' })
      await setCredit(MIX)
      const res = await sell(product, [{ tender: 'credit', amountMinor: MIX }]).expect(201)
      const body = res.body as { orderId: string; pass: { name: string } }
      expect(body.pass.name).toBe('Desk kreditem')
      expect(await postingsOf(body.orderId)).toEqual([
        {
          kind: 'credit_spend',
          entries: [
            ['customer_credit', MIX],
            ['order', -MIX],
          ],
        },
        {
          kind: 'order_charge',
          entries: [
            ['order', MIX],
            ['pass', -MIX],
          ],
        },
      ])
      expect(await balance()).toBe(0)
      const [paymentId] = paymentsOfSale(res)
      expect(await receiptsOf(paymentId ?? '')).toBe(1)
    })

    it('half credit, half cash: the order is square, the cash rounds, the drawer gets the cash alone', async () => {
      const product = await f.mix8({ priceMinor: 100_050 })
      await setCredit(50_000)
      const before = await ledgerSum()
      const res = await sell(product, [
        { tender: 'credit', amountMinor: 50_000 },
        { tender: 'cash', amountMinor: 50_050, tenderedMinor: 60_000 },
      ]).expect(201)
      const { orderId } = res.body as { orderId: string }
      expect(await orderSum(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(await balance()).toBe(0)
      const rows = await f.onJih((tx) =>
        tx.payment.findMany({
          where: { id: { in: paymentsOfSale(res) } },
          select: { tender: true, amountMinor: true, roundingMinor: true },
          orderBy: { tender: 'asc' },
        }),
      )
      expect(rows).toEqual(
        expect.arrayContaining([
          { tender: 'credit', amountMinor: 50_000, roundingMinor: 0 },
          expect.objectContaining({ tender: 'cash' }),
        ]),
      )
      expect(rows.find((row) => row.tender === 'credit')?.roundingMinor).toBe(0)
    })

    it('three tenders are the most, and they must add up', async () => {
      const product = await f.mix8()
      await setCredit(60_000)
      await sell(product, [
        { tender: 'credit', amountMinor: 60_000 },
        { tender: 'cash', amountMinor: 60_000 },
        { tender: 'card_terminal', amountMinor: 60_000 },
      ]).expect(201)
      await setCredit(100)
      expectRefused(
        await sell(product, [
          { tender: 'credit', amountMinor: 100 },
          { tender: 'cash', amountMinor: 100 },
        ]),
        400,
        'PAYMENT_AMOUNT_MISMATCH',
      )
      const tooMany = await sell(product, [
        { tender: 'credit', amountMinor: 100 },
        { tender: 'cash', amountMinor: 100 },
        { tender: 'card_terminal', amountMinor: 100 },
        { tender: 'cash', amountMinor: MIX - 300 },
      ])
      expect(tooMany.status).toBe(400)
    })

    it('more than the credit available: 409, nothing sold, the figure named', async () => {
      const product = await f.mix8()
      await setCredit(MIX - 100)
      const orders = await orderCount()
      expectRefused(await sell(product, [{ tender: 'credit', amountMinor: MIX }]), 409, 'CREDIT_INSUFFICIENT', [
        String(MIX - 100),
      ])
      expect(await orderCount()).toBe(orders)
      expect(await balance()).toBe(MIX - 100)
    })

    it('a live payment’s reservation holds at the desk too', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      await startedPartly(await f.mix8(), 50_000)
      expectRefused(
        await sell(product, [
          { tender: 'credit', amountMinor: 50_000 },
          { tender: 'cash', amountMinor: MIX - 50_000 },
        ]),
        409,
        'CREDIT_INSUFFICIENT',
        ['0'],
      )
    })

    it('a repeat of the request answers the first sale and spends nothing more', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      const id = randomUUID()
      const first = await sell(product, [{ tender: 'credit', amountMinor: MIX }], id).expect(201)
      const again = await sell(product, [{ tender: 'credit', amountMinor: MIX }], id).expect(201)
      expect((again.body as { orderId: string }).orderId).toBe((first.body as { orderId: string }).orderId)
      expect(paymentsOfSale(again)).toEqual(paymentsOfSale(first))
      expect(await balance()).toBe(0)
    })

    it('credit takes nothing tendered', async () => {
      const product = await f.mix8()
      await setCredit(MIX)
      expectRefused(
        await sell(product, [{ tender: 'credit', amountMinor: MIX, tenderedMinor: MIX + 100 }]),
        400,
        'PAYMENT_AMOUNT_MISMATCH',
      )
      expect(await balance()).toBe(MIX)
    })

    it('the wallet reads a desk purchase as a product too', async () => {
      const product = await f.membership({ name: 'Členství na recepci' })
      await setCredit(product.priceMinor)
      await sell(product, [{ tender: 'credit', amountMinor: product.priceMinor }]).expect(201)
      expect(await walletRowOf('Členství na recepci')).toMatchObject({
        kind: 'product',
        product: { kind: 'membership', name: 'Členství na recepci' },
      })
    })
  })

  describe('a void (E17 with credit, plan V14, V10)', () => {
    const voidPass = (passId: string, target = 'original_method') =>
      request(server())
        .post(jih(`/${RECEPTION_PATH}/passes/${passId}/void`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), target, reason: 'customer_request' })
    const previewOf = (passId: string) =>
      request(server())
        .get(jih(`/${RECEPTION_PATH}/passes/${passId}/void/preview`))
        .set(getAuthHeader('test-reception-refund'))
        .expect(200)
    const passOf = (orderId: string) =>
      f.onJih((tx) =>
        tx.pass.findFirstOrThrow({
          where: { orderLine: { orderId } },
          select: { id: true, allowances: { orderBy: { id: 'asc' }, take: 1, select: { id: true } } },
        }),
      )
    /** One use of 225 Kč already drawn, as a visit at the desk posts it. */
    const drawOne = (pass: Awaited<ReturnType<typeof passOf>>) =>
      f.onJih(async (tx) => {
        await postLedger(tx, {
          kind: 'pass_settlement',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(NOW),
          entries: deskDrawEntries(pass.id, 22_500),
        })
        await tx.passUse.create({
          data: {
            centreId: JIH,
            allowanceId: pass.allowances[0]?.id ?? '',
            actorKind: 'system',
            kind: 'desk_visit',
            delta: -1,
          },
        })
      })
    const refundRowsOf = (orderId: string) =>
      f.onJih(async (tx) =>
        (
          await tx.refund.findMany({
            where: { orderId },
            select: { amountMinor: true, target: true, tender: true, status: true },
          })
        ).sort((a, b) => a.amountMinor - b.amountMinor),
      )
    const holds = (passId: string) =>
      f.onJih(async (tx) => {
        const { _sum } = await tx.ledgerEntry.aggregate({
          where: { centreId: JIH, account: { passId } },
          _sum: { amountMinor: true },
        })
        return Number(_sum.amountMinor ?? 0n)
      })

    it('bought by credit alone: the rest goes to credit whatever was asked, and nothing to a tender', async () => {
      const product = await f.mix8({ name: 'Mix na kredit' })
      await setCredit(MIX)
      const before = await ledgerSum()
      const res = await buy(product, MIX).expect(201)
      const { parts } = await paymentOf((res.body as { paymentId: string }).paymentId)
      const orderId = parts[0]?.orderId ?? ''
      const pass = await passOf(orderId)
      await drawOne(pass)
      expect(await balance()).toBe(0)

      const { body: preview } = await previewOf(pass.id)
      expect(preview).toEqual({
        refundableMinor: 157_500,
        refundSplit: { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, creditMinor: 157_500 },
      })
      const voided = await voidPass(pass.id).expect(200)
      expect(voided.body).toEqual([
        expect.objectContaining({ amountMinor: 157_500, target: 'credit', tender: null, status: 'accepted' }),
      ])

      expect(await balance()).toBe(157_500)
      expect(await holds(pass.id)).toBe(0)
      expect(await orderSum(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(comgateFake.requests).toEqual([])
      expect(await postingsOf(orderId)).toContainEqual({
        kind: 'refund',
        entries: [
          ['customer_credit', -157_500],
          ['order', 157_500],
        ],
      })
    })

    it('partly by credit: credit money goes to credit, gateway money to the gateway, every crown once', async () => {
      const product = await f.mix8({ name: 'Mix napůl' })
      await setCredit(50_000)
      const before = await ledgerSum()
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      comgateFake.pay(transId)
      await refresh(paymentId)
      const pass = await passOf(orderId)
      expect(await balance()).toBe(0)

      const { body: preview } = await previewOf(pass.id)
      expect(preview).toEqual({
        refundableMinor: MIX,
        refundSplit: { gatewayMinor: MIX - 50_000, cashMinor: 0, terminalMinor: 0, creditMinor: 50_000 },
      })
      await voidPass(pass.id).expect(200)

      expect(await refundRowsOf(orderId)).toEqual([
        { amountMinor: 50_000, target: 'credit', tender: null, status: 'accepted' },
        { amountMinor: MIX - 50_000, target: 'original_method', tender: 'gateway', status: 'pending' },
      ])
      expect(await balance()).toBe(50_000)
      expect(await holds(pass.id)).toBe(0)
      expect(await orderSum(orderId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
    })

    it('partly by credit, after a use: what the use kept comes off one tender and the two rows make the rest', async () => {
      const product = await f.mix8({ name: 'Mix napůl použitý' })
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      comgateFake.pay(transId)
      await refresh(paymentId)
      const pass = await passOf(orderId)
      await drawOne(pass)

      await voidPass(pass.id).expect(200)
      const rows = await refundRowsOf(orderId)
      expect(rows.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(157_500)
      const toCredit = rows.filter((row) => row.tender === null)
      const toGateway = rows.filter((row) => row.tender === 'gateway')
      expect(toCredit.reduce((sum, row) => sum + row.amountMinor, 0)).toBeLessThanOrEqual(50_000)
      expect(toGateway.reduce((sum, row) => sum + row.amountMinor, 0)).toBeLessThanOrEqual(MIX - 50_000)
      expect(await balance()).toBe(toCredit.reduce((sum, row) => sum + row.amountMinor, 0))
      expect(await orderSum(orderId)).toBe(0)
    })

    it('asked to credit, the gateway money goes there too, and the gateway is never called', async () => {
      const product = await f.mix8({ name: 'Mix na kredit celý' })
      await setCredit(50_000)
      const { paymentId, transId, orderId } = await startedPartly(product, 50_000)
      comgateFake.pay(transId)
      await refresh(paymentId)
      const pass = await passOf(orderId)

      await voidPass(pass.id, 'credit').expect(200)

      expect((await refundRowsOf(orderId)).map((row) => [row.target, row.tender, row.status])).toEqual([
        ['credit', null, 'accepted'],
        ['credit', null, 'accepted'],
      ])
      expect(await balance()).toBe(MIX)
      expect(await orderSum(orderId)).toBe(0)
    })
  })
})
