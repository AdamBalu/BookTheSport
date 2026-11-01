import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { AppConfigService } from '../../src/config/app-config.service'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  COMGATE_NOTIFY_PATH,
  GATEWAY_MODE_PREVIEW_PATH,
  ME_PATH,
  MY_DEBT_PAYMENTS_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
  RECEPTION_PRODUCT_SALES_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { voucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { creditBalance } from '../../src/sales/ledger/balances'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { RefundsService } from '../../src/sales/refunds/refunds.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { D, NOW } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { neverWentLive } from '../utils/gateway.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, bookViaApi, freeTheCourts, JIH, squashAt } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

/** After every booking of D: what was booked for D is played. */
const AFTER_D = '2026-11-13T09:00:00.000Z'
const JANA = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
const PREVIEW_URL = `/${PAYMENT_GATEWAY_PATH}/${GATEWAY_MODE_PREVIEW_PATH}`
const SQUASH_MINOR = 22_000
const MIX8_MINOR = 180_000
const USE_VALUE_MINOR = 22_500
const VOUCHER_MINOR = 100_000
const MEMBERSHIP_MINOR = 480_000
const NOTHING = { futureBookingCount: 0, debtCount: 0, creditMinor: 0, holdingCount: 0 }

/**
 * What test money bought does not survive the switch to live (credit design §2.9, Payments plan's running notes): a pass, a
 * voucher or a membership goes with its test payment, its draws on courts still to come return, and all of it stays
 * zero-sum and happens once. The preview is the same walk, rolled back.
 */
describe('Holdings bought with test money at the switch to live', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let customer: ReturnType<ReturnType<typeof tenderFixtures>['as']>
  let clearingAtStart = 0
  let names = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const url = (path: string) => centreUrl('jih', path)
  const post = (path: string, identity: TestUsername = 'test-customer') =>
    request(server()).post(url(path)).set(getAuthHeader(identity))
  const named = () => {
    names += 1
    return `Produkt ${String(names)}`
  }

  const allowLive = () => {
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
  }
  const switchMode = (testMode: boolean) =>
    request(server()).patch(`${GATEWAY_URL}/mode`).set(getAuthHeader('test-centre-admin')).send({ testMode })
  const goLive = async () => {
    allowLive()
    await switchMode(false).expect(200)
  }
  const preview = async () =>
    (await request(server()).get(url(PREVIEW_URL)).set(getAuthHeader('test-centre-admin')).expect(200))
      .body as typeof NOTHING

  const startedId = (res: request.Response): string => {
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    return (res.body as { paymentId: string }).paymentId
  }
  const landed = async (paymentId: string) => {
    const { providerTransactionId } = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    const payment = comgateFake.pay(providerTransactionId ?? '')
    if (!payment) throw new Error('The fake knows no such payment.')
    await post(`/${COMGATE_NOTIFY_PATH}`).send(comgateFake.notificationOf(payment)).expect(200)
  }
  /** The customer buys it online on the test gateway; `credit` draws that much beside it. */
  const boughtOnline = async (product: Pick<Product, 'id'>, credit?: number) => {
    const paymentId = startedId(
      await post(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`).send({
        clientRequestId: randomUUID(),
        productId: product.id,
        channel: 'all',
        acceptTermsVersion: null,
        ...(credit === undefined ? {} : { credit: { expectedMinor: credit } }),
      }),
    )
    await landed(paymentId)
    const { orderId } = await onJih((tx) => tx.paymentPart.findFirstOrThrow({ where: { paymentId } }))
    return { paymentId, orderId }
  }
  const passBought = async () => {
    const sale = await boughtOnline(await f.mix8({ name: named() }))
    const { id } = await onJih((tx) => tx.pass.findFirstOrThrow({ where: { orderLine: { orderId: sale.orderId } } }))
    return { ...sale, passId: id }
  }
  /** Bought online, with the code `prepare` would have issued, its hash set here. */
  const voucherBought = async () => {
    const sale = await boughtOnline(await f.voucher({ name: named() }))
    names += 1
    const code = `TEST-HOLD-SWIT-${String(names).padStart(4, '0')}`
    const voucherId = await onJih(async (tx) => {
      const { id } = await tx.giftVoucher.findFirstOrThrow({ where: { orderLine: { orderId: sale.orderId } } })
      await tx.giftVoucher.update({
        where: { id },
        data: { codeHash: voucherCodeHash(code), codeLast4: code.slice(-4) },
      })
      return id
    })
    return { ...sale, voucherId, code }
  }
  const membershipBought = async () => {
    const product = await f.membership({
      name: named(),
      freeTimeActivityId: CATALOGUE_IDS.activities.squash,
      freeMinutesPerPeriod: 120,
    })
    const sale = await boughtOnline(product)
    return onJih(async (tx) => {
      const { id } = await tx.membership.findFirstOrThrow({ where: { orderLine: { orderId: sale.orderId } } })
      const free = await tx.pass.findFirstOrThrow({ where: { membershipId: id } })
      return { ...sale, membershipId: id, freePassId: free.id }
    })
  }
  const deskSold = async (product: Pick<Product, 'id'>) => {
    await post(`/${RECEPTION_PRODUCT_SALES_PATH}`, 'test-reception')
      .send({
        clientRequestId: randomUUID(),
        customerId: JANA,
        productId: product.id,
        tenders: [{ tender: 'card_terminal', amountMinor: (product as Product).priceMinor }],
      })
      .expect(201)
    return onJih((tx) => tx.pass.findFirstOrThrow({ where: { productId: product.id } }))
  }
  /** A court on D, whole by the pass or the voucher. */
  const courtBy = async (n: number, choice: { passId: string } | { voucherCode: string }) => {
    const { res, bookingIds, orderId } = await customer.checkout([{ n }], choice, 'none')
    expect({ status: res.status < 300, body: res.status < 300 ? null : (res.body as unknown) }).toEqual({
      status: true,
      body: null,
    })
    const [bookingId] = bookingIds
    if (bookingId === undefined) throw new Error('A checkout holds its courts.')
    return { bookingId, orderId }
  }

  const bookingOf = (id: string) => onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id } }))
  const passOf = (id: string) =>
    onJih((tx) =>
      tx.pass.findUniqueOrThrow({
        where: { id },
        select: { voidedAt: true, allowances: { select: { usesGranted: true, uses: { select: { delta: true } } } } },
      }),
    )
  const usesLeft = async (id: string) =>
    (await passOf(id)).allowances.reduce(
      (sum, row) => sum + row.uses.reduce((uses, use) => uses + use.delta, row.usesGranted),
      0,
    )
  const passValue = (id: string) =>
    onJih(async (tx) => (await app.get(LedgerService).passBalances(tx, [id])).get(id) ?? 0)
  const voucherValue = (id: string) =>
    onJih(async (tx) => (await app.get(LedgerService).voucherBalances(tx, [id])).get(id) ?? 0)
  const orderSum = async (orderId: string) =>
    Number(
      (await onJih((tx) => tx.ledgerEntry.aggregate({ where: { account: { orderId } }, _sum: { amountMinor: true } })))
        ._sum.amountMinor ?? 0,
    )
  const outstandingOf = (bookingId: string) =>
    onJih(async (tx) => (await app.get<Settlement>(SETTLEMENT).outstandingByBooking(tx, [bookingId])).get(bookingId))
  const stampOf = async (paymentId: string) =>
    (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))).testCreditVoidedAt
  const ledgerSum = async () =>
    Number(
      (await onJih((tx) => tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })))._sum
        .amountMinor ?? 0,
    )
  const clearingNow = async () =>
    Number(
      (
        await onJih((tx) =>
          tx.ledgerEntry.aggregate({
            where: { centreId: JIH, account: { kind: 'gateway_clearing' } },
            _sum: { amountMinor: true },
          }),
        )
      )._sum.amountMinor ?? 0,
    )
  /** What this case left on the account: test money that has gone back reads 0. */
  const clearingOf = async () => (await clearingNow()) - clearingAtStart
  const transactionCount = () => onJih((tx) => tx.ledgerTransaction.count({ where: { centreId: JIH } }))
  const balanceOf = () => onJih((tx) => creditBalance(tx, JANA))
  const setCredit = (amountMinor: number) =>
    onJih(async (tx) => {
      await plantCredit(tx, JANA, amountMinor - (await creditBalance(tx, JANA)), new Date(NOW))
    })
  const lastSwitch = async () =>
    onJih(async (tx) => {
      const rows = await tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'PaymentGatewayAccount' },
        orderBy: { id: 'desc' },
        take: 1,
      })
      return rows[0]?.newValues as Record<string, unknown>
    })
  const figuresOf = (audit: Record<string, unknown>) => ({
    futureBookingCount: audit.testFutureBookingCount,
    debtCount: audit.testDebtCount,
    creditMinor: audit.testCreditVoidedMinor,
    holdingCount: audit.testHoldingsVoidedCount,
  })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    customer = f.as('test-customer')
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(GATEWAY_URL)
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    await onJih(freeTheCourts)
    await onJih((tx) =>
      tx.centreSettings.update({
        where: { centreId: JIH },
        data: { creditTopUpPresetsMinor: [75000, 50000], creditPayoutAllowed: true },
      }),
    )
  })

  beforeEach(async () => {
    comgateFake.reset()
    freezeDate(NOW)
    await setCredit(0)
    clearingAtStart = await clearingNow()
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.payment.updateMany({
        where: { testCreditVoidedAt: null, OR: [{ testMode: true }, { tender: 'voucher' }] },
        data: { testCreditVoidedAt: new Date(NOW) },
      })
      await tx.refund.updateMany({
        where: { testCreditVoidedAt: null },
        data: { testCreditVoidedAt: new Date(NOW) },
      })
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      await tx.customerGroupMembership.updateMany({
        where: { centreId: JIH, membershipId: { not: null } },
        data: { revokedAt: new Date(NOW) },
      })
      await tx.membership.updateMany({ where: { centreId: JIH }, data: { voidedAt: new Date(NOW) } })
      await tx.pass.updateMany({ where: { centreId: JIH }, data: { voidedAt: new Date(NOW) } })
      await clearCentreLedger(tx, JIH)
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('a pass', () => {
    it('with nothing drawn is voided with no refund: order, clearing and ledger read 0', async () => {
      const { passId, paymentId, orderId } = await passBought()
      expect(await clearingOf()).toBe(MIX8_MINOR)
      await goLive()

      const pass = await passOf(passId)
      expect(pass.voidedAt).toEqual(new Date(NOW))
      expect(await usesLeft(passId)).toBe(0)
      expect(await passValue(passId)).toBe(0)
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(await stampOf(paymentId)).toEqual(new Date(NOW))
      expect(await onJih((tx) => tx.refund.count({ where: { paymentId } }))).toBe(0)
      const mine = await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}/${paymentId}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(mine.body).toMatchObject({ outcome: 'failed', status: 'paid' })
    })

    it('a use on a court still to come comes back, and the court owes its price, unpaid', async () => {
      const { passId, orderId } = await passBought()
      const { bookingId } = await courtBy(1, { passId })
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
      await goLive()

      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(bookingId)).toBe(SQUASH_MINOR)
      expect(
        await onJih((tx) => tx.passUse.findMany({ where: { bookingId }, select: { kind: true, delta: true } })),
      ).toEqual([
        { kind: 'booking', delta: -1 },
        { kind: 'return', delta: 1 },
      ])
      expect(await passValue(passId)).toBe(0)
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      const events = await onJih((tx) =>
        tx.bookingEvent.findMany({ where: { bookingId, kind: 'status_changed' }, select: { toStatus: true } }),
      )
      expect(events.at(-1)).toEqual({ toStatus: 'confirmed_unpaid' })
    })

    it('a court already played stays settled, and only what the pass still held goes back', async () => {
      const { passId, paymentId } = await passBought()
      const { bookingId } = await courtBy(1, { passId })
      freezeDate(AFTER_D)
      await goLive()

      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
      expect(await outstandingOf(bookingId)).toBe(0)
      expect((await passOf(passId)).voidedAt).not.toBeNull()
      expect(await passValue(passId)).toBe(0)
      expect(await clearingOf()).toBe(USE_VALUE_MINOR)
      expect(await ledgerSum()).toBe(0)
      expect(await stampOf(paymentId)).not.toBeNull()
    })

    it('with no value left voids at 0, and a switch does not stop on it', async () => {
      const { passId } = await passBought()
      await onJih(async (tx) => {
        const { centreId } = await tx.pass.findUniqueOrThrow({ where: { id: passId } })
        const entries = [
          { account: { kind: 'pass', passId }, amountMinor: MIX8_MINOR },
          { account: { kind: 'system', system: 'revenue' }, amountMinor: 0 - MIX8_MINOR },
        ] as const
        await app.get(LedgerService).post(tx, {
          kind: 'pass_settlement',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(NOW),
          entries,
        })
        return centreId
      })
      await goLive()
      expect((await passOf(passId)).voidedAt).not.toBeNull()
      expect(await clearingOf()).toBe(MIX8_MINOR)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('a voucher', () => {
    it('unspent is voided, and its code no longer pays', async () => {
      const { voucherId, code, orderId } = await voucherBought()
      await goLive()

      const voucher = await onJih((tx) => tx.giftVoucher.findUniqueOrThrow({ where: { id: voucherId } }))
      expect(voucher.voidedAt).toEqual(new Date(NOW))
      expect(await voucherValue(voucherId)).toBe(0)
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      const check = await customer.price([{ n: 1 }], { voucherCode: code })
      expect({ status: check.status, code: (check.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'HOLDING_VOID',
      })
    })

    it('a draw on a court still to come returns and the court owes; nothing is left of it', async () => {
      const { voucherId, code } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      expect(await voucherValue(voucherId)).toBe(VOUCHER_MINOR - SQUASH_MINOR)
      await goLive()

      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(bookingId)).toBe(SQUASH_MINOR)
      expect(await voucherValue(voucherId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a court already played stays settled, and its money can no longer become credit', async () => {
      const { voucherId, code } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      const draw = await onJih((tx) => tx.payment.findFirstOrThrow({ where: { giftVoucherId: voucherId } }))
      freezeDate(AFTER_D)
      await goLive()

      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
      expect(await outstandingOf(bookingId)).toBe(0)
      expect(await voucherValue(voucherId)).toBe(0)
      expect(await clearingOf()).toBe(SQUASH_MINOR)
      expect(await ledgerSum()).toBe(0)
      expect(await stampOf(draw.id)).not.toBeNull()
      // It paid for a court that was played, so it reads as paid, stamp or no stamp.
      const mine = await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}/${draw.id}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect((mine.body as { outcome: string }).outcome).toBe('paid')
      const refund = await post(`/payments/${draw.id}/refunds`, 'test-reception-refund').send({
        clientRequestId: randomUUID(),
        amountMinor: SQUASH_MINOR,
        target: 'credit',
        reason: 'closure',
      })
      expect(refund.status).toBeGreaterThanOrEqual(400)
      expect(await balanceOf()).toBe(0)
    })

    it('voided by staff before the switch: a court still to come owes again, and no refund makes credit of it', async () => {
      const { voucherId, code, paymentId, orderId } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      const draw = await onJih((tx) => tx.payment.findFirstOrThrow({ where: { giftVoucherId: voucherId } }))
      await post(`/reception/vouchers/${voucherId}/void`, 'test-reception-refund')
        .send({ clientRequestId: randomUUID(), target: 'original_method', reason: 'customer_request' })
        .expect(200)
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')

      await goLive()

      expect((await bookingOf(bookingId)).status).toBe('confirmed_unpaid')
      expect(await outstandingOf(bookingId)).toBe(SQUASH_MINOR)
      expect(await voucherValue(voucherId)).toBe(0)
      expect(await stampOf(draw.id)).not.toBeNull()
      expect(await stampOf(paymentId)).not.toBeNull()
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(figuresOf(await lastSwitch())).toEqual({ ...NOTHING, futureBookingCount: 1 })

      const refund = await post(`/payments/${draw.id}/refunds`, 'test-reception-refund').send({
        clientRequestId: randomUUID(),
        amountMinor: SQUASH_MINOR,
        target: 'credit',
        reason: 'closure',
      })
      expect(refund.status).toBe(409)
      expect(await balanceOf()).toBe(0)
    })

    it('voided by staff with a draw refunded to credit before the switch: that credit goes too', async () => {
      const { voucherId, code } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      await post(`/reception/vouchers/${voucherId}/void`, 'test-reception-refund')
        .send({ clientRequestId: randomUUID(), target: 'original_method', reason: 'customer_request' })
        .expect(200)
      await post(`/${ME_PATH}/bookings/${bookingId}/cancel`).send({ expectedFeeMinor: 0 }).expect(200)
      expect(await balanceOf()).toBe(SQUASH_MINOR)

      await goLive()

      expect(await balanceOf()).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('money it gave to credit once it expired cannot leave the drawer before the switch', async () => {
      const { voucherId, code } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      await onJih((tx) =>
        tx.giftVoucher.update({ where: { id: voucherId }, data: { validUntil: new Date('2026-11-09') } }),
      )
      await post(`/${ME_PATH}/bookings/${bookingId}/cancel`).send({ expectedFeeMinor: 0 }).expect(200)
      expect(await balanceOf()).toBe(SQUASH_MINOR)
      await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: true } }))
      const before = await transactionCount()

      const res = await post(`/reception/customers/${JANA}/credit/payouts`, 'test-reception-refund').send({
        clientRequestId: randomUUID(),
        expectedMinor: SQUASH_MINOR,
        tender: 'cash',
      })

      expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({
        status: 409,
        code: 'CREDIT_TEST_MONEY',
      })
      expect(await balanceOf()).toBe(SQUASH_MINOR)
      expect(await transactionCount()).toBe(before)
      await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: false } }))
    })

    it('money it gave to credit once it expired goes too', async () => {
      const { voucherId, code } = await voucherBought()
      const { bookingId } = await courtBy(1, { voucherCode: code })
      await onJih((tx) =>
        tx.giftVoucher.update({ where: { id: voucherId }, data: { validUntil: new Date('2026-11-09') } }),
      )
      await post(`/${ME_PATH}/bookings/${bookingId}/cancel`).send({ expectedFeeMinor: 0 }).expect(200)
      expect(await balanceOf()).toBe(SQUASH_MINOR)
      await goLive()

      expect(await balanceOf()).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('a membership', () => {
    it('takes its group row and free-time pass with it, and all its money', async () => {
      const { membershipId, freePassId, orderId } = await membershipBought()
      expect(await clearingOf()).toBe(MEMBERSHIP_MINOR)
      await goLive()

      const row = await onJih((tx) => tx.membership.findUniqueOrThrow({ where: { id: membershipId } }))
      expect(row.voidedAt).toEqual(new Date(NOW))
      expect((await passOf(freePassId)).voidedAt).toEqual(new Date(NOW))
      expect(await usesLeft(freePassId)).toBe(0)
      const group = await onJih((tx) => tx.customerGroupMembership.findFirst({ where: { membershipId } }))
      expect(group?.revokedAt ?? null).not.toBeNull()
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a free-time use on a court still to come is returned, and the court owes', async () => {
      const { freePassId } = await membershipBought()
      const { bookingId } = await courtBy(1, { passId: freePassId })
      await goLive()

      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(bookingId)).toBeGreaterThan(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('what stays', () => {
    it('a pass sold at the desk for real money is untouched, and so is a court on it', async () => {
      const product = await f.mix8({ name: named() })
      const pass = await deskSold(product)
      const { bookingId } = await courtBy(1, { passId: pass.id })
      const before = await transactionCount()
      await goLive()

      expect((await passOf(pass.id)).voidedAt).toBeNull()
      expect(await passValue(pass.id)).toBe(MIX8_MINOR - USE_VALUE_MINOR)
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
      expect(await transactionCount()).toBe(before)
    })

    it('part-paid by real money: the holding stands, and only the test share comes back as owed', async () => {
      const creditMinor = 50_000
      await setCredit(creditMinor)
      const { paymentId, orderId } = await boughtOnline(await f.mix8({ name: named() }), creditMinor)
      // As a draw at the desk would be: real money, whatever the mode.
      await onJih((tx) =>
        tx.payment.updateMany({ where: { tender: 'credit', parts: { some: { orderId } } }, data: { testMode: false } }),
      )
      const { id: passId } = await onJih((tx) => tx.pass.findFirstOrThrow({ where: { orderLine: { orderId } } }))
      const { bookingId } = await courtBy(1, { passId })
      expect(await preview()).toEqual({ ...NOTHING, debtCount: 1 })
      await goLive()

      expect((await passOf(passId)).voidedAt).toBeNull()
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
      expect(await orderSum(orderId)).toBe(MIX8_MINOR - creditMinor)
      expect(await stampOf(paymentId)).not.toBeNull()
      expect(await clearingOf()).toBe(0)
      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(figuresOf(await lastSwitch())).toEqual({ ...NOTHING, debtCount: 1 })
      expect(await onJih((tx) => app.get<Settlement>(SETTLEMENT).owedPastDue(tx, JANA, new Date(NOW)))).toBe(
        MIX8_MINOR - creditMinor,
      )
    })

    it('a test checkout beside a test draw is all test money: voided whole, and the draw back on the balance', async () => {
      const creditMinor = 50_000
      await setCredit(creditMinor)
      const { paymentId, orderId } = await boughtOnline(await f.mix8({ name: named() }), creditMinor)
      const { id: passId } = await onJih((tx) => tx.pass.findFirstOrThrow({ where: { orderLine: { orderId } } }))
      expect(await preview()).toEqual({ ...NOTHING, holdingCount: 1 })

      await goLive()

      expect((await passOf(passId)).voidedAt).not.toBeNull()
      expect(await balanceOf()).toBe(creditMinor)
      expect(await stampOf(paymentId)).not.toBeNull()
      expect(await orderSum(orderId)).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a holding staff voided before the switch is not voided twice', async () => {
      const { passId, paymentId } = await passBought()
      await post(`/reception/passes/${passId}/void`, 'test-reception-refund')
        .send({ clientRequestId: randomUUID(), target: 'original_method', reason: 'customer_request' })
        .expect(200)
      const before = await transactionCount()
      await goLive()

      expect(await transactionCount()).toBe(before)
      expect(await stampOf(paymentId)).toBeNull()
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('once only', () => {
    it('saving live again changes nothing', async () => {
      await passBought()
      await goLive()
      const before = await transactionCount()
      await switchMode(false).expect(200)

      expect(await transactionCount()).toBe(before)
      expect(await preview()).toEqual(NOTHING)
    })
  })

  describe('GET payment-gateway/mode/preview', () => {
    /** One of everything the switch takes back. */
    const everything = async () => {
      const pass = await passBought()
      const court = await courtBy(1, { passId: pass.passId })
      const voucher = await voucherBought()
      const voucherCourt = await courtBy(2, { voucherCode: voucher.code })
      const topUpId = startedId(
        await post(`/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`).send({ amountMinor: 75000, channel: 'all' }),
      )
      await landed(topUpId)
      const debtBooking = await bookViaApi(app, 'test-customer-trusted', squashAt(3, D, '12:00'))
      freezeDate(AFTER_D)
      const debtPayment = startedId(
        await post(`/${ME_PATH}/${MY_DEBT_PAYMENTS_PATH}`, 'test-customer-trusted').send({ channel: 'all' }),
      )
      await landed(debtPayment)
      freezeDate(NOW)
      return { pass, court, voucher, voucherCourt, debtBooking }
    }

    it('answers what the switch then does, one for one, and changes nothing itself', async () => {
      const { pass, court, voucherCourt, debtBooking } = await everything()
      const before = {
        transactions: await transactionCount(),
        balance: await balanceOf(),
        status: (await bookingOf(court.bookingId)).status,
        audit: await onJih((tx) => tx.auditLogEntry.count({ where: { centreId: JIH } })),
      }
      allowLive()

      const said = await preview()

      expect(said).toEqual({ futureBookingCount: 2, debtCount: 1, creditMinor: 75000, holdingCount: 2 })
      expect({
        transactions: await transactionCount(),
        balance: await balanceOf(),
        status: (await bookingOf(court.bookingId)).status,
        audit: await onJih((tx) => tx.auditLogEntry.count({ where: { centreId: JIH } })),
      }).toEqual(before)
      expect((await passOf(pass.passId)).voidedAt).toBeNull()
      const { account } = (await request(server()).get(GATEWAY_URL).set(getAuthHeader('test-centre-admin')).expect(200))
        .body as { account: { testMode: boolean } }
      expect(account.testMode).toBe(true)
      expect(await preview()).toEqual(said)

      await switchMode(false).expect(200)

      expect(figuresOf(await lastSwitch())).toEqual(said)
      expect(
        await onJih((tx) =>
          tx.booking.count({
            where: { id: { in: [court.bookingId, voucherCourt.bookingId] }, status: 'confirmed_unpaid' },
          }),
        ),
      ).toBe(said.futureBookingCount)
      expect(await outstandingOf(debtBooking)).toBeGreaterThan(0)
      expect(await balanceOf()).toBe(before.balance - said.creditMinor)
      expect(await ledgerSum()).toBe(0)
      expect(await preview()).toEqual(NOTHING)
    })

    it('fails where the commit would: a deferred guard fires before the rollback, and nothing stays', async () => {
      await passBought()
      const refunds = app.get(RefundsService, { strict: false })
      const walk = refunds.voidTestPayments.bind(refunds)
      jest.spyOn(refunds, 'voidTestPayments').mockImplementationOnce(async (tx, actor, now, spent) => {
        const posted = await walk(tx, actor, now, spent)
        const { id: transactionId } = await tx.ledgerTransaction.create({
          data: { centreId: JIH, kind: 'order_adjustment', actorKind: 'system', occurredAt: now, currency: 'CZK' },
        })
        const { id: accountId } = await tx.ledgerAccount.findFirstOrThrow({ where: { kind: 'gateway_clearing' } })
        await tx.ledgerEntry.create({
          data: { centreId: JIH, transactionId, accountId, amountMinor: 1 },
        })
        return posted
      })
      const before = await transactionCount()
      jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)

      await request(server()).get(url(PREVIEW_URL)).set(getAuthHeader('test-centre-admin')).expect(500)

      expect(await transactionCount()).toBe(before)
      expect(await ledgerSum()).toBe(0)
    })

    it('reads zeros with nothing to take back', async () => {
      expect(await preview()).toEqual(NOTHING)
    })

    it('the centre admin only, and only of their own centre', async () => {
      await expectStaffProtected(app, 'get', url(PREVIEW_URL), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(app, 'get', centreUrl('sever', PREVIEW_URL))
    })

    it('with no gateway connected is a 404', async () => {
      await request(server()).delete(GATEWAY_URL).set(getAuthHeader('test-centre-admin')).expect(204)
      const res = await request(server()).get(url(PREVIEW_URL)).set(getAuthHeader('test-centre-admin'))
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 404,
        code: 'NOT_FOUND',
      })
      await request(server())
        .put(GATEWAY_URL)
        .set(getAuthHeader('test-centre-admin'))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
    })
  })
})
