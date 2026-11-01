import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS, PRODUCT_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { SEEDED_CODES } from '../../prisma/seed/products.seed'
import { lateCancelRule, strikesOf, strikesSince } from '../../src/booking/bookings/strikes'
import { BOOKING_PATH, PRICE_PATH } from '../../src/booking/config'
import { addDays, instantAt, todayIn } from '../../src/catalogue/availability/local-time'
import { CustomLogger } from '../../src/logging/logger.service'
import { DAILY_PATH, RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { DailyPaymentsDto } from '../../src/payments/daily/daily-payments.dto'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { ProductsWorkTask } from '../../src/products/cron/products-work.task'
import { HoldingPassDto, HoldingsDto, ShopProductDto } from '../../src/products/holdings/holdings.dto'
import { owedRows } from '../../src/sales/ledger/balances'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { seedAll } from '../payments/seed-all'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const I = PRODUCT_IDS
const P = PEOPLE_IDS
const ACT = CATALOGUE_IDS.activities
const TIMEZONE = 'Europe/Prague'
const KC = 100

const usesOf = (pass: HoldingPassDto) =>
  pass.allowances.map(({ activityName, usesGranted, remaining, minutesPerUse }) => [
    activityName,
    remaining,
    usesGranted,
    minutesPerUse,
  ])

/** Passes design §12 (plan V13): what the card's screens and QE stand on; a second run and a run after QE change nothing. */
describe('Products seed', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const today = () => todayIn(TIMEZONE, new Date())
  const holdingsOf = async (user: TestUsername) => {
    const res = await api().get(centreUrl('jih', '/me/holdings')).set(getAuthHeader(user)).expect(200)
    return res.body as HoldingsDto
  }
  const deskHoldings = async (profileId: string) => {
    const res = await api()
      .get(centreUrl('jih', `/reception/customers/${profileId}/holdings`))
      .set(getAuthHeader('test-reception'))
      .expect(200)
    return res.body as HoldingsDto
  }
  const passNamed = (holdings: HoldingsDto, name: string): HoldingPassDto => {
    const pass = holdings.passes.find((row) => row.name === name)
    if (!pass) throw new Error(`No pass named ${name}.`)
    return pass
  }
  const counts = async () => {
    const of = (centreId: string) =>
      inCentre(db, centreId, async (tx) => ({
        transactions: await tx.ledgerTransaction.count({ where: { centreId } }),
        entries: await tx.ledgerEntry.count({ where: { centreId } }),
        accounts: await tx.ledgerAccount.count({ where: { centreId } }),
        payments: await tx.payment.count({ where: { centreId } }),
        parts: await tx.paymentPart.count({ where: { centreId } }),
        refunds: await tx.refund.count({ where: { centreId } }),
        documents: await tx.billingDocument.count({ where: { centreId } }),
        outbox: await tx.notificationOutbox.count({ where: { centreId } }),
        orders: await tx.order.count({ where: { centreId } }),
        lines: await tx.orderLine.count({ where: { centreId } }),
        bookings: await tx.booking.count({ where: { centreId } }),
        events: await tx.bookingEvent.count({ where: { centreId } }),
        profiles: await tx.customerProfile.count({ where: { centreId } }),
        groupRows: await tx.customerGroupMembership.count({ where: { centreId } }),
        activities: await tx.activity.count({ where: { centreId } }),
        products: await tx.product.count({ where: { centreId } }),
        items: await tx.productPassItem.count({ where: { centreId } }),
        passes: await tx.pass.count({ where: { centreId } }),
        allowances: await tx.passAllowance.count({ where: { centreId } }),
        uses: await tx.passUse.count({ where: { centreId } }),
        memberships: await tx.membership.count({ where: { centreId } }),
        vouchers: await tx.giftVoucher.count({ where: { centreId } }),
        rules: await tx.discountRule.count({ where: { centreId } }),
        codes: await tx.discountCode.count({ where: { centreId } }),
        redemptions: await tx.discountCodeRedemption.count({ where: { centreId } }),
        attempts: await tx.codeAttempt.count({ where: { centreId } }),
        series: await tx.numberSeries.findMany({
          where: { centreId },
          select: { kind: true, nextNumber: true },
          orderBy: { kind: 'asc' },
        }),
      }))
    return { jih: await of(JIH), sever: await of(SEVER) }
  }
  const moneyProblems = async () => {
    const of = (centreId: string) =>
      inCentre(db, centreId, async (tx) => {
        const sums = await tx.ledgerEntry.groupBy({
          by: ['transactionId'],
          where: { centreId },
          _sum: { amountMinor: true },
          orderBy: { transactionId: 'asc' },
        })
        return {
          unbalanced: sums.filter(({ _sum }) => _sum.amountMinor !== 0n).length,
          paidWithoutReceipt: await tx.payment.count({
            where: { centreId, status: 'paid', documents: { none: { kind: 'receipt' } } },
          }),
        }
      })
    return { jih: await of(JIH), sever: await of(SEVER) }
  }
  const NO_PROBLEMS = {
    jih: { unbalanced: 0, paidWithoutReceipt: 0 },
    sever: { unbalanced: 0, paidWithoutReceipt: 0 },
  }
  /** What a person's work could have changed on the seeded holdings. */
  const standing = async () => ({
    customer: await holdingsOf('test-customer'),
    trusted: await holdingsOf('test-customer-trusted'),
    eva: await deskHoldings(P.evaSvobodova),
  })
  const withoutIds = (body: unknown): unknown =>
    JSON.parse(JSON.stringify(body, (key, value: unknown) => (/^(id|renewProductId)$/.test(key) ? undefined : value)))
  const refund = () => ({
    clientRequestId: randomUUID(),
    target: 'original_method',
    reason: 'customer_request',
  })

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll(db)
  }, 300_000)

  afterAll(async () => {
    await app.close()
  })

  it("writes jih's catalogue with its channels, and Sauna leaves every picker", async () => {
    const products = await onJih((tx) =>
      tx.product.findMany({
        where: { centreId: JIH },
        select: {
          name: true,
          kind: true,
          status: true,
          priceMinor: true,
          soldOnline: true,
          soldAtDesk: true,
          validityMonths: true,
          periodMonths: true,
        },
        orderBy: { name: 'asc' },
      }),
    )
    const row = (
      name: string,
      kind: string,
      priceKc: number,
      months: { validity?: number; period?: number },
      extra: { status?: string; online?: boolean } = {},
    ) => ({
      name,
      kind,
      status: extra.status ?? 'active',
      priceMinor: priceKc * KC,
      soldOnline: extra.online ?? true,
      soldAtDesk: true,
      validityMonths: months.validity ?? null,
      periodMonths: months.period ?? null,
    })
    expect(products).toEqual(
      expect.arrayContaining([
        row('Mix 8', 'pass', 1_800, { validity: 6 }),
        row('Mix 8 2027', 'pass', 2_000, { validity: 6 }),
        row('Squash 10×', 'pass', 2_900, { validity: 6 }),
        row('Padel ráno 8×', 'pass', 2_400, { validity: 3 }, { online: false }),
        row('Squash 5×', 'pass', 1_500, { validity: 6 }, { status: 'archived' }),
        row('Členství roční', 'membership', 4_800, { period: 12 }),
        row('Členství měsíční', 'membership', 249, { period: 1 }),
        row('Poukaz 500 Kč', 'gift_voucher', 500, { validity: 12 }),
        row('Poukaz 1 000 Kč', 'gift_voucher', 1_000, { validity: 12 }),
        row('Poukaz 2 000 Kč', 'gift_voucher', 2_000, { validity: 12 }),
      ]),
    )
    expect(products).toHaveLength(10)
    const { group, sauna, year } = await onJih(async (tx) => ({
      group: await tx.customerGroup.findUniqueOrThrow({ where: { id: PRICING_IDS.groups.clenove } }),
      sauna: await tx.activity.findUniqueOrThrow({ where: { id: I.sauna } }),
      year: await tx.product.findUniqueOrThrow({ where: { id: I.membershipYear } }),
    }))
    expect(group.joinRule).toBe('membership')
    expect(sauna.bookable).toBe(false)
    expect(year).toEqual(
      expect.objectContaining({
        grantsGroupId: PRICING_IDS.groups.clenove,
        horizonDays: 21,
        freeTimeActivityId: ACT.squash,
        freeMinutesPerPeriod: 120,
      }),
    )
  })

  it('the shop sells online at jih and nothing at sever, and the desk there sells both', async () => {
    const shop = await api().get(centreUrl('jih', '/me/products')).set(getAuthHeader('test-customer')).expect(200)
    expect((shop.body as ShopProductDto[]).map(({ name }) => name).sort()).toEqual(
      [
        'Mix 8',
        'Mix 8 2027',
        'Squash 10×',
        'Členství roční',
        'Členství měsíční',
        'Poukaz 500 Kč',
        'Poukaz 1 000 Kč',
        'Poukaz 2 000 Kč',
      ].sort(),
    )
    const sever = await api().get(centreUrl('sever', '/me/products')).set(getAuthHeader('test-customer')).expect(200)
    expect(sever.body).toEqual([])
    const atDesk = (slug: 'jih' | 'sever') =>
      api().get(centreUrl(slug, '/me/products/at-desk')).set(getAuthHeader('test-customer')).expect(200)
    expect((await atDesk('jih')).body).toEqual([])
    expect(((await atDesk('sever')).body as ShopProductDto[]).map(({ name }) => name)).toEqual([
      'Tenis 5×',
      'Poukaz 20 €',
    ])
    const desk = await api().get(centreUrl('sever', '/reception/products')).set(getAuthHeader('test-sever-reception'))
    expect((desk.body as ShopProductDto[]).map(({ name, priceMinor }) => [name, priceMinor])).toEqual([
      ['Tenis 5×', 6_000],
      ['Poukaz 20 €', 2_000],
    ])
    const { currency } = await inCentre(db, SEVER, (tx) =>
      tx.centre.findUniqueOrThrow({ where: { id: SEVER }, select: { currency: true } }),
    )
    expect(currency).toBe('EUR')
  })

  it("carries §12's test-customer: Mix 8, the pass that ended yesterday, the voucher at 600 of 1 000", async () => {
    const holdings = await holdingsOf('test-customer')
    expect(holdings.passes.map(({ name, state }) => [name, state])).toEqual([
      ['Mix 8', 'usable'],
      ['Squash 5×', 'expired'],
    ])
    const mix = passNamed(holdings, 'Mix 8')
    expect(usesOf(mix)).toEqual([
      ['Squash', 3, 5, 60],
      ['Tenis', 2, 2, 60],
      ['Sauna', 1, 1, 60],
    ])
    expect(mix.refundable).toBe(true)
    const expired = passNamed(holdings, 'Squash 5×')
    expect(usesOf(expired)).toEqual([['Squash', 2, 5, 60]])
    expect(expired.validUntil).toBe(addDays(today(), -1))
    expect(holdings.vouchers).toEqual([
      expect.objectContaining({
        name: 'Poukaz 1 000 Kč',
        state: 'usable',
        last4: '1000',
        faceValueMinor: 1_000 * KC,
        remainingMinor: 600 * KC,
        hasPdf: false,
      }),
    ])
    expect(holdings.memberships).toEqual([])
  })

  it('offers Mix 8 for a 90-minute Squash at 2 uses, and not the expired pass', async () => {
    const res = await api()
      .post(centreUrl('jih', `/${BOOKING_PATH}/${PRICE_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: ACT.squash,
        startsAt: instantAt(addDays(today(), 10), 10 * 60, TIMEZONE).toISOString(),
        minutes: 90,
        courts: [{ resourceId: 'ca7a0000-0000-4000-8000-000000020001', addOns: [] }],
      })
      .expect(200)
    const offers = (res.body as { checkout: { passOffers: { name: string; remaining: number; usesNeeded: number }[] } })
      .checkout.passOffers
    expect(offers).toEqual([expect.objectContaining({ name: 'Mix 8', remaining: 3, usesNeeded: 2 })])
  })

  it('takes the typed voucher code, and the live discount code', async () => {
    const check = (code: string, activityId: string) =>
      api()
        .post(centreUrl('jih', `/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({ code, activityId })
        .expect(200)
    expect((await check(SEEDED_CODES.voucher, ACT.squash)).body).toEqual(
      expect.objectContaining({ kind: 'voucher', reason: null }),
    )
    expect((await check(SEEDED_CODES.leto, ACT.squash)).body).toEqual(
      expect.objectContaining({ kind: 'discount', reason: null }),
    )
    expect((await check(SEEDED_CODES.jaro, ACT.badminton)).body).toEqual(
      expect.objectContaining({ kind: 'discount', reason: 'expired' }),
    )
    const jaro = await onJih((tx) =>
      tx.discountCode.findUniqueOrThrow({
        where: { id: I.jaroCode },
        select: { maxUses: true, _count: { select: { redemptions: true } } },
      }),
    )
    expect(jaro).toEqual({ maxUses: 50, _count: { redemptions: 49 } })
  })

  it('keeps XC-26: the sold pass at 225 Kč a use, the product at 2 000 Kč', async () => {
    const value = await onJih(async (tx) => {
      const pass = await tx.pass.findFirstOrThrow({
        where: { productId: I.mix8Next },
        select: { orderLine: { select: { amountMinor: true } }, allowances: { select: { valuePerUseMinor: true } } },
      })
      return { paid: pass.orderLine?.amountMinor, perUse: [...new Set(pass.allowances.map((a) => a.valuePerUseMinor))] }
    })
    expect(value).toEqual({ paid: 1_800 * KC, perUse: [225 * KC] })
    const product = await onJih((tx) =>
      tx.product.findUniqueOrThrow({
        where: { id: I.mix8Next },
        select: { priceMinor: true, items: { select: { uses: true } } },
      }),
    )
    expect(product.priceMinor / product.items.reduce((sum, item) => sum + item.uses, 0)).toBe(250 * KC)
  })

  it("carries §12's test-customer-trusted: the membership ending in 7 days, unreminded, free time at 2 uses", async () => {
    const { memberships, passes } = await holdingsOf('test-customer-trusted')
    expect(memberships).toEqual([
      expect.objectContaining({
        name: 'Členství roční',
        state: 'active',
        endsOn: addDays(today(), 7),
        groupName: 'Členové',
        horizonDays: 21,
        freeMinutes: 120,
        renewProductId: I.membershipYear,
      }),
    ])
    expect(passes.map((pass) => [pass.fromMembership, pass.refundable, usesOf(pass)])).toEqual([
      [true, false, [['Squash', 2, 4, 30]]],
    ])
    const row = await onJih((tx) =>
      tx.membership.findFirstOrThrow({ where: { customerProfileId: P.jihTrusted }, select: { reminderSentAt: true } }),
    )
    expect(row.reminderSentAt).toBeNull()
  })

  it('gives the desk a void to demonstrate and one to refuse', async () => {
    const customer = passNamed(await holdingsOf('test-customer'), 'Mix 8')
    const preview = await api()
      .get(centreUrl('jih', `/reception/passes/${customer.id}/void/preview`))
      .set(getAuthHeader('test-reception-refund'))
      .expect(200)
    expect(preview.body).toEqual(
      expect.objectContaining({
        refundableMinor: 1_350 * KC,
        refundSplit: expect.objectContaining({ terminalMinor: 1_350 * KC }) as unknown,
      }),
    )
    const eva = await deskHoldings(P.evaSvobodova)
    expect(eva.passes.map(({ name, state }) => [name, state]).sort()).toEqual([
      ['Mix 8 2027', 'usable'],
      ['Squash 10×', 'usable'],
    ])
    const refused = await api()
      .post(centreUrl('jih', `/reception/passes/${passNamed(eva, 'Squash 10×').id}/void`))
      .set(getAuthHeader('test-reception-refund'))
      .send(refund())
      .expect(409)
    expect(refused.body).toEqual(expect.objectContaining({ code: 'PASS_HAS_UPCOMING_USES', details: [I.evaUpcoming] }))
  })

  it('adds the voucher to the day, and leaves the desk figures as they were', async () => {
    const res = await api()
      .get(centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}/${DAILY_PATH}`))
      .query({ date: today() })
      .set(getAuthHeader('test-reception'))
      .expect(200)
    const body = res.body as DailyPaymentsDto
    expect(Object.fromEntries(body.byMethod.map((row) => [row.method, [row.count, row.sumMinor]]))).toEqual(
      expect.objectContaining({
        cash: [4, 2_200 * KC],
        card_terminal: [2, 700 * KC],
        online: [0, 0],
        voucher: [1, 400 * KC],
      }),
    )
  })

  it('leaves test-customer free of debt, one strike short of the rule', async () => {
    const { owed, strikes, count } = await onJih(async (tx) => {
      const now = new Date()
      const rule = await lateCancelRule(tx, JIH)
      const profile = await tx.customerProfile.findUniqueOrThrow({
        where: { id: P.jihCustomer },
        select: { bookingLimitLiftedAt: true },
      })
      return {
        owed: await owedRows(tx, [P.jihCustomer], now),
        count: rule.count,
        strikes: (await strikesOf(tx, P.jihCustomer, strikesSince(rule, profile.bookingLimitLiftedAt, TIMEZONE, now)))
          .strikes,
      }
    })
    expect(owed).toEqual([])
    expect([strikes, count]).toEqual([1, 2])
  })

  it('a second run changes no count and no number, every transaction balances, and every paid payment has a receipt', async () => {
    const before = await counts()
    const held = await standing()
    await seedAll(db)
    expect(await counts()).toEqual(before)
    expect(withoutIds(await standing())).toEqual(withoutIds(held))
    expect(await moneyProblems()).toEqual(NO_PROBLEMS)
  }, 300_000)

  it('a rerun after QE restores uses, value, and what was bought and blocked', async () => {
    const {
      jih: { series: _series, ...before },
    } = await counts()
    const held = await standing()
    const refundStaff = getAuthHeader('test-reception-refund')
    const customer = held.customer
    const mix = passNamed(customer, 'Mix 8')
    const sauna = mix.allowances.find(({ activityName }) => activityName === 'Sauna')
    await api()
      .post(centreUrl('jih', `/reception/passes/${mix.id}/draw`))
      .set(refundStaff)
      .send({ allowanceId: sauna?.id, uses: 1, clientRequestId: randomUUID() })
      .expect(200)
    await api()
      .post(centreUrl('jih', `/reception/passes/${mix.id}/void`))
      .set(refundStaff)
      .send(refund())
      .expect(200)
    await api()
      .post(centreUrl('jih', '/reception/product-sales'))
      .set(getAuthHeader('test-reception'))
      .send({
        customerId: P.jihCustomer,
        productId: I.squash10,
        clientRequestId: randomUUID(),
        tenders: [
          { tender: 'credit', amountMinor: 1_000 * KC },
          { tender: 'cash', amountMinor: 1_900 * KC },
        ],
      })
      .expect(201)
    await onJih((tx) =>
      tx.codeAttempt.create({ data: { centreId: JIH, customerProfileId: P.jihCustomer, ipHash: 'x' } }),
    )
    expect(passNamed(await holdingsOf('test-customer'), 'Mix 8').state).toBe('void')

    await seedAll(db)

    expect(await counts()).toEqual({ jih: expect.objectContaining(before), sever: expect.anything() })
    expect(withoutIds(await standing())).toEqual(withoutIds(held))
    expect(await moneyProblems()).toEqual(NO_PROBLEMS)
    expect(await onJih((tx) => owedRows(tx, [P.jihCustomer], new Date()))).toEqual([])
  }, 300_000)

  it('the worker writes the reminder, and a reseed takes it back', async () => {
    const before = await counts()
    const task = new ProductsWorkTask(
      app.get(TransactionHost),
      app.get(TenantDb),
      null as never,
      app.get(CustomLogger, { strict: false }),
    )
    await app.get(ClsService, { strict: false }).run(() => task.run())
    const reminders = () =>
      onJih((tx) =>
        tx.notificationOutbox.findMany({
          where: { centreId: JIH, kind: 'membership_expiry' },
          select: { recipientProfileId: true, status: true },
        }),
      )
    expect(await reminders()).toEqual([{ recipientProfileId: P.jihTrusted, status: 'pending' }])

    await seedAll(db)

    expect(await reminders()).toEqual([])
    expect(await counts()).toEqual(before)
  }, 300_000)
})
