import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { CHECK_IN_IDS, CREDIT_IDS, PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { todayIn } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { DAILY_PATH, RECEPTION_PAYMENTS_PATH, WALLET_ENTRIES_PATH, WALLET_PATH } from '../../src/payments/config'
import { CreditEntryDto, CustomerCreditDto, WalletDto } from '../../src/payments/credit/credit.dto'
import { DailyPaymentsDto } from '../../src/payments/daily/daily-payments.dto'
import { DailyMethodEnum } from '../../src/payments/daily/daily-payments.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { CreditExpiryTask } from '../../src/sales/credit/cron/credit-expiry.task'
import { creditBalance, owedRows } from '../../src/sales/ledger/balances'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { plantCredit } from '../sales/credit-fixtures'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { seedAll } from './seed-all'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const I = CREDIT_IDS
const P = PEOPLE_IDS
const TIMEZONE = 'Europe/Prague'
const KC = 100

/** Credit design §10 (plan C8): every figure the wallet, the desk and the expiry job stand on. */
describe('Credit seed', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const walletOf = async (user: TestUsername, slug = 'jih') => {
    const res = await api()
      .get(centreUrl(slug, `/${WALLET_PATH}`))
      .set(getAuthHeader(user))
      .expect(200)
    return res.body as WalletDto
  }
  const balanceOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))
  const counts = async () => {
    const of = (centreId: string) =>
      inCentre(db, centreId, async (tx) => ({
        transactions: await tx.ledgerTransaction.count({ where: { centreId } }),
        entries: await tx.ledgerEntry.count({ where: { centreId } }),
        payments: await tx.payment.count({ where: { centreId } }),
        parts: await tx.paymentPart.count({ where: { centreId } }),
        refunds: await tx.refund.count({ where: { centreId } }),
        documents: await tx.billingDocument.count({ where: { centreId } }),
        outbox: await tx.notificationOutbox.count({ where: { centreId } }),
        orders: await tx.order.count({ where: { centreId } }),
        bookings: await tx.booking.count({ where: { centreId } }),
        profiles: await tx.customerProfile.count({ where: { centreId } }),
        series: await tx.numberSeries.findMany({
          where: { centreId },
          select: { kind: true, nextNumber: true },
          orderBy: { kind: 'asc' },
        }),
      }))
    return { jih: await of(JIH), sever: await of(SEVER) }
  }
  const moneyProblems = () =>
    onJih(async (tx) => {
      const sums = await tx.ledgerEntry.groupBy({
        by: ['transactionId'],
        where: { centreId: JIH },
        _sum: { amountMinor: true },
        orderBy: { transactionId: 'asc' },
      })
      return {
        unbalanced: sums.filter(({ _sum }) => _sum.amountMinor !== 0n).length,
        paidWithoutReceipt: await tx.payment.count({
          where: { centreId: JIH, status: 'paid', documents: { none: { kind: 'receipt' } } },
        }),
      }
    })
  const runExpiry = () => {
    const task = new CreditExpiryTask(
      app.get(TransactionHost),
      app.get(TenantDb),
      app.get(CreditService, { strict: false }),
      app.get(CustomLogger, { strict: false }),
    )
    return app.get(ClsService, { strict: false }).run(() => task.run())
  }
  const warningsOf = (profileId: string) =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { recipientProfileId: profileId, kind: 'credit_expiry_warning' },
        select: { status: true },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll(db)
  }, 300_000)

  afterAll(async () => {
    await app.close()
  })

  it('gives jih the whole rule set and sever presets only, in EUR, with no way online', async () => {
    const jih = await walletOf('test-customer')
    expect(jih.topUp).toEqual({
      presetsMinor: [500 * KC, 1_000 * KC, 2_000 * KC, 5_000 * KC],
      custom: { minMinor: 100 * KC, maxMinor: 20_000 * KC },
      online: true,
    })
    expect(jih).toEqual(expect.objectContaining({ expiryMonths: 12, payoutAllowed: false }))
    const sever = await walletOf('test-customer', 'sever')
    expect(sever).toEqual(
      expect.objectContaining({
        balanceMinor: 0,
        currency: 'EUR',
        expiryMonths: null,
        payoutAllowed: false,
        topUp: { presetsMinor: [1_000, 2_000, 5_000], custom: null, online: false },
      }),
    )
  })

  it("carries the drawing's rows on test-customer's 1 240 Kč, free of debt", async () => {
    const wallet = await walletOf('test-customer')
    expect(wallet).toEqual(
      expect.objectContaining({
        balanceMinor: 1_240 * KC,
        availableMinor: 1_240 * KC,
        debtMinor: 0,
        depositMinor: null,
      }),
    )
    const res = await api()
      .get(centreUrl('jih', `/${WALLET_PATH}/${WALLET_ENTRIES_PATH}`))
      .set(getAuthHeader('test-customer'))
      .expect(200)
    const rows = (res.body as { data: CreditEntryDto[] }).data
    expect(rows.map((row) => [row.kind, row.amountMinor, row.method, row.booking?.activityName ?? null])).toEqual([
      ['booking', -300 * KC, null, 'Padel'],
      ['booking', -370 * KC, null, 'Squash'],
      ['cancellation_refund', 185 * KC, null, 'Squash'],
      ['booking', -275 * KC, null, 'Badminton'],
      ['top_up', 2_000 * KC, 'google_pay', null],
    ])
    expect(await onJih((tx) => owedRows(tx, [P.jihCustomer], new Date()))).toEqual([])
  })

  it('pays the future 400 Kč with 300 from credit and 100 by card, on two receipts', async () => {
    const rows = await onJih(async (tx) => ({
      booking: await tx.booking.findUniqueOrThrow({
        where: { id: I.customerMixed },
        select: { status: true, payLater: true, startsAt: true },
      }),
      payments: await tx.payment.findMany({
        where: { parts: { some: { bookingId: I.customerMixed } } },
        select: {
          tender: true,
          amountMinor: true,
          status: true,
          documents: { select: { kind: true, totalMinor: true } },
        },
        orderBy: { amountMinor: 'desc' },
      }),
    }))
    expect(rows.booking.status).toBe('confirmed_paid')
    expect(rows.booking.payLater).toBe(false)
    expect(rows.booking.startsAt.getTime()).toBeGreaterThan(Date.now())
    expect(rows.payments).toEqual([
      {
        tender: 'credit',
        amountMinor: 300 * KC,
        status: 'paid',
        documents: [{ kind: 'receipt', totalMinor: 300 * KC }],
      },
      {
        tender: 'gateway',
        amountMinor: 100 * KC,
        status: 'paid',
        documents: [{ kind: 'receipt', totalMinor: 100 * KC }],
      },
    ])
  })

  it('gives a balance with no e-mail no expiry date, because nothing can warn or lapse it', async () => {
    const creditOf = async (profileId: string) => {
      const res = await api()
        .get(centreUrl('jih', `/${CUSTOMERS_TAG}/${profileId}/credit`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      return res.body as CustomerCreditDto
    }
    expect(await creditOf(I.noEmail)).toEqual(expect.objectContaining({ balanceMinor: 200 * KC, expiresOn: null }))
    expect((await creditOf(I.warningDue)).expiresOn).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u))
  })

  it("shows Eva's 630 Kč on her card", async () => {
    const res = await api()
      .get(centreUrl('jih', `/${CUSTOMERS_TAG}/${P.evaSvobodova}/credit`))
      .set(getAuthHeader('test-reception'))
      .expect(200)
    expect((res.body as CustomerCreditDto).balanceMinor).toBe(630 * KC)
    const moved = await onJih((tx) =>
      tx.ledgerEntry.findMany({
        where: { account: { kind: 'customer_credit', customerProfileId: P.evaSvobodova } },
        select: { amountMinor: true },
        orderBy: { transaction: { occurredAt: 'asc' } },
      }),
    )
    expect(moved.map(({ amountMinor }) => Number(amountMinor))).toEqual([-1_000 * KC, 250 * KC, 120 * KC])
  })

  it('adds the desk top-up to the day: 4 cash 2 200, by test-reception', async () => {
    const res = await api()
      .get(centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}/${DAILY_PATH}`))
      .query({ date: todayIn(TIMEZONE, new Date()) })
      .set(getAuthHeader('test-reception'))
      .expect(200)
    const body = res.body as DailyPaymentsDto
    const cash = body.byMethod.find((row) => row.method === DailyMethodEnum.CASH)
    expect([cash?.count, cash?.sumMinor]).toEqual([4, 2_200 * KC])
    const { id: reception } = await onJih((tx) =>
      tx.staffMember.findFirstOrThrow({
        where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES['test-reception'].subject } },
        select: { id: true },
      }),
    )
    expect(body.byStaff.find((row) => row.staffMemberId === reception)?.sumMinor).toBe(2_200 * KC)
    expect(await balanceOf(CHECK_IN_IDS.filipNovotny)).toBe(1_000 * KC)
  })

  it('leaves BKG-13 and BKG-7 as the cards draw them', async () => {
    const debt = await walletOf('test-customer-debt')
    expect(debt.balanceMinor).toBe(100 * KC)
    expect(debt.debtMinor).toBeGreaterThan(debt.balanceMinor)
    expect(await balanceOf(I.smallBalance)).toBe(100 * KC)
    const owed = await onJih((tx) => owedRows(tx, [I.smallBalance], new Date()))
    expect(owed.map((row) => row.outstandingMinor)).toEqual([400 * KC])
    const limited = await walletOf('test-customer-limited')
    expect(limited.balanceMinor).toBe(0)
    expect(limited.depositMinor).toBeGreaterThan(0)
  })

  it('plants no test money: going live has no seeded top-up to void', async () => {
    const test = await onJih((tx) =>
      tx.payment.count({
        where: {
          centreId: JIH,
          testMode: true,
          parts: { some: { order: { lines: { some: { kind: 'credit_top_up' } } } } },
        },
      }),
    )
    expect(test).toBe(0)
  })

  it('a second run changes no count and no number, every transaction balances, and every paid payment has a receipt', async () => {
    const before = await counts()
    await seedAll(db)
    expect(await counts()).toEqual(before)
    expect(await moneyProblems()).toEqual({ unbalanced: 0, paidWithoutReceipt: 0 })
    expect(await balanceOf(P.jihCustomer)).toBe(1_240 * KC)
  }, 300_000)

  it('the expiry job warns one, lapses one, leaves the one with no e-mail, and a reseed puts it all back', async () => {
    const before = await counts()
    await runExpiry()
    expect(await warningsOf(I.warningDue)).toEqual([{ status: 'pending' }])
    expect(await balanceOf(I.warningDue)).toBe(500 * KC)
    expect(await balanceOf(I.lapsesNext)).toBe(0)
    expect(await balanceOf(I.noEmail)).toBe(200 * KC)
    expect(await warningsOf(I.noEmail)).toEqual([])
    expect(await balanceOf(I.lapsed)).toBe(0)
    expect(await onJih((tx) => new CreditService().restorable(tx, I.lapsed))).toBe(500 * KC)
    expect(await balanceOf(P.jihCustomer)).toBe(1_240 * KC)
    expect(await balanceOf(P.evaSvobodova)).toBe(630 * KC)

    await seedAll(db)

    expect(await counts()).toEqual(before)
    expect(await balanceOf(I.lapsesNext)).toBe(300 * KC)
    expect(await warningsOf(I.warningDue)).toEqual([])
  }, 300_000)

  it('takes back what a person did to a seeded balance, and leaves no debt behind', async () => {
    const before = await counts()
    await onJih((tx) => plantCredit(tx, P.jihCustomer, 77 * KC, new Date()))
    expect(await balanceOf(P.jihCustomer)).toBe(1_317 * KC)

    await seedAll(db)

    expect(await balanceOf(P.jihCustomer)).toBe(1_240 * KC)
    expect(await counts()).toEqual(before)
    expect(await moneyProblems()).toEqual({ unbalanced: 0, paidWithoutReceipt: 0 })
  }, 300_000)
})
