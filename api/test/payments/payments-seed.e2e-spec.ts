import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedAuditLog } from '../../prisma/seed/audit-log.seed'
import { seedBenefitCards } from '../../prisma/seed/benefit-cards.seed'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedCheckIn } from '../../prisma/seed/check-in.seed'
import { seedCustomerData } from '../../prisma/seed/customer-data.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { clearSeededLedger } from '../../prisma/seed/ledger.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { PAYMENT_SEED_IDS, seedPayments } from '../../prisma/seed/payments.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedCoveredSportsPricing, seedPricing } from '../../prisma/seed/pricing.seed'
import { seedReception } from '../../prisma/seed/reception.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { seedStudentStatus } from '../../prisma/seed/student-status.seed'
import { BOOKING_PATH, DAY_PATH } from '../../src/booking/config'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { AppConfigService } from '../../src/config/app-config.service'
import { DAILY_PATH, RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { DailyPaymentsDto } from '../../src/payments/daily/daily-payments.dto'
import { GatewaySecretCipher } from '../../src/payments/gateway-account/gateway-secret.cipher'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance, owedRows } from '../../src/sales/ledger/balances'
import { adjustmentEntries, paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const I = PAYMENT_SEED_IDS
const TIMEZONE = 'Europe/Prague'
const DAILY = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}/${DAILY_PATH}`)
const DAY = centreUrl('jih', `/${BOOKING_PATH}/${DAY_PATH}`)
const FIXTURE_ORDER = 'fa5e0000-0000-4000-8000-00000000f001'

/** Payments design §9 (plan T9): what the card's screens stand on, a second run changes nothing, a person's work survives. */
describe('Payments seed', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const seedAll = async () => {
    await seedCentres(db)
    await seedIdentities(db)
    await seedSite(db, null)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedCoveredSportsPricing(db)
    await seedBookings(db)
    await seedCustomers(db)
    await seedReception(db)
    await seedCheckIn(db)
    await seedStudentStatus(db)
    await seedBenefitCards(db)
    await seedNotifications(db)
    await seedAuditLog(db)
    await seedCustomerData(db)
    await seedPayments(db)
  }
  const numberOf = (bookingId: string, kind: 'receipt' | 'invoice' | 'credit_note') =>
    onJih(async (tx) => {
      const { number } = await tx.billingDocument.findFirstOrThrow({
        where: { kind, payment: { parts: { some: { bookingId } } } },
        select: { number: true },
      })
      return number
    })
  const counts = async () => {
    const of = (centreId: string) =>
      inCentre(db, centreId, async (tx) => ({
        transactions: await tx.ledgerTransaction.count({ where: { centreId } }),
        entries: await tx.ledgerEntry.count({ where: { centreId } }),
        payments: await tx.payment.count({ where: { centreId } }),
        refunds: await tx.refund.count({ where: { centreId } }),
        documents: await tx.billingDocument.count({ where: { centreId } }),
        mails: await tx.notificationOutbox.count({
          where: { centreId, kind: { in: ['payment_receipt', 'refund_issued'] } },
        }),
        bookings: await tx.booking.count({ where: { centreId } }),
      }))
    return { jih: await of(JIH), sever: await of(SEVER) }
  }
  const moneyProblems = async () => {
    const of = (centreId: string) =>
      inCentre(db, centreId, async (tx) => {
        const unbalanced = await tx.ledgerEntry.groupBy({
          by: ['transactionId'],
          where: { centreId },
          _sum: { amountMinor: true },
          orderBy: { transactionId: 'asc' },
        })
        return {
          unbalanced: unbalanced.filter(({ _sum }) => _sum.amountMinor !== 0n).length,
          paidWithoutReceipt: await tx.payment.count({
            where: {
              centreId,
              status: 'paid',
              tender: { in: ['cash', 'card_terminal', 'gateway'] },
              documents: { none: { kind: 'receipt' } },
            },
          }),
        }
      })
    return { jih: await of(JIH), sever: await of(SEVER) }
  }
  const NO_PROBLEMS = {
    jih: { unbalanced: 0, paidWithoutReceipt: 0 },
    sever: { unbalanced: 0, paidWithoutReceipt: 0 },
  }
  const today = () => todayIn(TIMEZONE, new Date())
  const blockOfTestCustomer = async () => {
    const res = await request(app.getHttpServer())
      .get(DAY)
      .query({ activityId: CATALOGUE_IDS.activities.squash, date: addDays(today(), 1) })
      .set(getAuthHeader('test-customer'))
      .expect(200)
    return (res.body as { me: { blocked: unknown } }).me.blocked
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll()
  }, 300_000)

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  it('fills in the companies and the series, and a centre with no gateway stays without one', async () => {
    const jih = await onJih((tx) => tx.centreCompany.findUniqueOrThrow({ where: { centreId: JIH } }))
    expect(jih).toEqual(
      expect.objectContaining({ legalName: 'Sportcentrum Jih s.r.o.', ico: '87654321', country: 'CZ', vatPayer: true }),
    )
    const sever = await inCentre(db, SEVER, async (tx) => ({
      company: await tx.centreCompany.findUniqueOrThrow({ where: { centreId: SEVER } }),
      accounts: await tx.paymentGatewayAccount.count({ where: { centreId: SEVER, archivedAt: null } }),
    }))
    expect(sever.company.country).toBe('SK')
    expect(sever.accounts).toBe(0)
    const patterns = await onJih((tx) =>
      tx.numberSeries.findMany({
        where: { centreId: JIH },
        select: { kind: true, pattern: true },
        orderBy: { kind: 'asc' },
      }),
    )
    expect(patterns).toEqual([
      { kind: 'receipt', pattern: 'JIH-{YYYY}-{NNNNNN}' },
      { kind: 'invoice', pattern: 'F{YYYY}-{NNNN}' },
      { kind: 'credit_note', pattern: 'O{YYYY}-{NNNN}' },
    ])
  })

  it("seals jih's account under the dev placeholder, in test mode", async () => {
    const account = await onJih((tx) =>
      tx.paymentGatewayAccount.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } }),
    )
    expect(account).toEqual(
      expect.objectContaining({
        id: I.gatewayAccount,
        provider: 'comgate',
        merchantId: 'fake-merchant-1',
        keyRef: 'dev-placeholder',
        testMode: true,
      }),
    )
    // The suite's own keyring is a test key: open it the way the dev keyring of `.example.env` does.
    const devKeyring = {
      payments: {
        secretKeys: new Map([
          ['dev-placeholder', Buffer.from('REVWLU9OTFktUEFZTUVOVC1LRVktTk9ULVNFQ1JFVCE=', 'base64')],
        ]),
        secretKeyId: 'dev-placeholder',
      },
    } as unknown as AppConfigService
    const secret = new GatewaySecretCipher(devKeyring).decrypt(
      { centreId: JIH, provider: account.provider, merchantId: account.merchantId },
      account.keyRef,
      account.secretCiphertext,
    )
    expect(secret).toBe('fake-secret-1-not-real')
  })

  it("carries §9's figures into the day: 3 cash 1 200, 2 terminal 700, by staff", async () => {
    const res = await request(app.getHttpServer())
      .get(DAILY)
      .query({ date: today() })
      .set(getAuthHeader('test-reception'))
      .expect(200)
    const body = res.body as DailyPaymentsDto
    const bySum = Object.fromEntries(body.byMethod.map((row) => [row.method, [row.count, row.sumMinor]]))
    expect(bySum).toEqual(expect.objectContaining({ cash: [3, 120_000], card_terminal: [2, 70_000], online: [0, 0] }))
    const staffOf = (username: string) =>
      onJih(async (tx) => {
        const { id } = await tx.staffMember.findFirstOrThrow({
          where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES[username as TestUsername].subject } },
          select: { id: true },
        })
        return id
      })
    expect(body.byStaff.map((row) => [row.staffMemberId, row.count, row.sumMinor])).toEqual(
      expect.arrayContaining([
        [await staffOf('test-reception'), 3, 120_000],
        [await staffOf('test-reception-refund'), 2, 70_000],
      ]),
    )
    expect(body.byStaff).toHaveLength(2)
  })

  it('numbers the first desk receipt 123, the invoice 33, and the card payment TEST-', async () => {
    const year = today().slice(0, 4)
    const [firstCash] = I.deskCash
    expect(await numberOf(firstCash, 'receipt')).toBe(`JIH-${year}-000123`)
    const [, invoiced] = I.deskTerminal
    expect(await numberOf(invoiced, 'invoice')).toBe(`F${year}-0033`)
    expect(await numberOf(I.squashByCard, 'receipt')).toMatch(/^TEST-[0-9a-f]{8}$/)
    const invoice = await onJih((tx) =>
      tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, kind: 'invoice' }, select: { buyer: true } }),
    )
    expect(invoice.buyer).toEqual(
      expect.objectContaining({ companyName: 'Firma s.r.o.', ico: '12345678', dic: 'CZ12345678' }),
    )
  })

  it('has the three refunds for "Vrácení", and a gateway one always names its payment at the gateway', async () => {
    const rows = await onJih((tx) =>
      tx.refund.findMany({
        where: { centreId: JIH, bookingId: { in: [I.refundedToCredit, I.refundNeedsCheck, I.refundFailed] } },
        select: {
          bookingId: true,
          status: true,
          target: true,
          tender: true,
          reason: true,
          amountMinor: true,
          reversalTransactionId: true,
          staff: { select: { userAccount: { select: { email: true } } } },
          documents: { select: { kind: true, number: true, totalMinor: true } },
          payment: { select: { providerTransactionId: true, gatewayAccountId: true, testMode: true } },
        },
      }),
    )
    const of = (bookingId: string) => rows.find((row) => row.bookingId === bookingId)
    expect(of(I.refundedToCredit)).toEqual(
      expect.objectContaining({
        status: 'accepted',
        target: 'credit',
        tender: null,
        reason: 'closure',
        amountMinor: 40_000,
        documents: [{ kind: 'credit_note', number: `O${today().slice(0, 4)}-0001`, totalMinor: 40_000 }],
      }),
    )
    expect(of(I.refundedToCredit)?.staff?.userAccount.email).toContain('test-reception-refund')
    expect(await onJih((tx) => creditBalance(tx, PEOPLE_IDS.martinKratky))).toBe(40_000)
    for (const [bookingId, status] of [
      [I.refundNeedsCheck, 'needs_check'],
      [I.refundFailed, 'failed'],
    ] as const) {
      const row = of(bookingId)
      expect(row?.status).toBe(status)
      expect(row?.tender).toBe('gateway')
      expect(row?.payment?.providerTransactionId).toEqual(expect.any(String))
      expect(row?.payment?.gatewayAccountId).toBe(I.gatewayAccount)
    }
    expect(of(I.refundNeedsCheck)?.reversalTransactionId).toBeNull()
    expect(of(I.refundFailed)?.reversalTransactionId).toEqual(expect.any(String))
  })

  it("leaves the card's debts and the online payment where §9 says", async () => {
    const owed = await onJih((tx) =>
      owedRows(tx, [PEOPLE_IDS.jihTrusted, PEOPLE_IDS.jihDebt, PEOPLE_IDS.jihCustomer], new Date()),
    )
    expect(owed.filter((row) => row.bookingId === I.playedUnpaid).map((row) => row.outstandingMinor)).toEqual([40_000])
    expect(owed.some((row) => row.profileId === PEOPLE_IDS.jihDebt)).toBe(true)
    expect(owed.some((row) => row.profileId === PEOPLE_IDS.jihCustomer)).toBe(false)
    const anonymisedOwes = await onJih(async (tx) => {
      const anonymised = await tx.customerProfile.findMany({
        where: { centreId: JIH, anonymisedAt: { not: null } },
        select: { id: true },
      })
      return (
        await owedRows(
          tx,
          anonymised.map(({ id }) => id),
          new Date(),
        )
      ).length
    })
    expect(anonymisedOwes).toBeGreaterThan(0)
    const unpaid = await onJih((tx) =>
      tx.booking.count({
        where: { bookerProfileId: PEOPLE_IDS.jihCustomer, status: 'confirmed_unpaid', payLater: true },
      }),
    )
    expect(unpaid).toBe(1)
  })

  it('a second run changes no count and no number, every transaction balances, and every paid payment has a receipt', async () => {
    const before = await counts()
    const [firstCash] = I.deskCash
    const first = await numberOf(firstCash, 'receipt')
    const series = () =>
      onJih((tx) => tx.numberSeries.findMany({ where: { centreId: JIH }, select: { kind: true, nextNumber: true } }))
    const nextBefore = await series()
    await seedAll()
    expect(await counts()).toEqual(before)
    expect(await numberOf(firstCash, 'receipt')).toBe(first)
    expect(await series()).toEqual(nextBefore)
    expect(await moneyProblems()).toEqual(NO_PROBLEMS)
  }, 300_000)

  it('sends no mail for what it seeded, and leaves every document to the render', async () => {
    const rows = await onJih(async (tx) => ({
      unrendered: await tx.billingDocument.count({ where: { centreId: JIH, renderedAt: null } }),
      documents: await tx.billingDocument.count({ where: { centreId: JIH } }),
      pending: await tx.notificationOutbox.count({
        where: { centreId: JIH, status: 'pending', kind: { in: ['payment_receipt', 'refund_issued'] } },
      }),
    }))
    expect(rows.unrendered).toBe(rows.documents)
    expect(rows.pending).toBe(0)
  })

  describe('what a person did through the app', () => {
    it("keeps a person's document and its number, and the series never goes down", async () => {
      const year = today().slice(0, 4)
      const series = await onJih((tx) =>
        tx.numberSeries.findFirstOrThrow({ where: { centreId: JIH, kind: 'receipt' } }),
      )
      const number = `JIH-${year}-${String(series.nextNumber).padStart(6, '0')}`
      await onJih(async (tx) => {
        await tx.billingDocument.create({
          data: {
            centreId: JIH,
            numberSeriesId: series.id,
            number,
            kind: 'receipt',
            totalMinor: 100,
            currency: 'CZK',
            vatBreakdown: [],
            language: 'cs',
            issuedAt: new Date(),
          },
        })
        await tx.numberSeries.update({ where: { id: series.id }, data: { nextNumber: series.nextNumber + 1 } })
      })
      await seedPayments(db)
      const after = await onJih(async (tx) => ({
        kept: await tx.billingDocument.count({ where: { centreId: JIH, number } }),
        next: (await tx.numberSeries.findUniqueOrThrow({ where: { id: series.id } })).nextNumber,
      }))
      expect(after).toEqual({ kept: 1, next: series.nextNumber + 1 })
      expect(await moneyProblems()).toEqual(NO_PROBLEMS)
      const [firstCash] = I.deskCash
      expect(await numberOf(firstCash, 'receipt')).toBe(`JIH-${year}-000123`)
    }, 120_000)

    it('takes back an account a person connected, and frees a seeded profile from what they left behind', async () => {
      await onJih(async (tx) => {
        await tx.paymentGatewayAccount.updateMany({ where: { centreId: JIH }, data: { archivedAt: new Date() } })
        await tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'someones-merchant',
            secretCiphertext: Buffer.from('sealed'),
            keyRef: 'dev-placeholder',
            testMode: false,
          },
        })
        // A played booking of test-customer's that nobody paid: an order of the person's, the seed owns none of it.
        const order = await tx.order.create({
          data: {
            id: FIXTURE_ORDER,
            centreId: JIH,
            customerProfileId: PEOPLE_IDS.jihCustomer,
            status: 'open',
            currency: 'CZK',
          },
        })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: order.id,
            seq: 1,
            purpose: 'charge',
            amountMinor: 25_000,
            dueAt: new Date(Date.now() - 3_600_000),
          },
        })
        await postLedger(tx, {
          kind: 'order_adjustment',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(),
          entries: adjustmentEntries(order.id, { orderDuePartId: part.id, bookingId: null }, 25_000),
        })
      })
      expect(await blockOfTestCustomer()).toEqual(expect.objectContaining({ reason: 'debt', owedMinor: 25_000 }))

      await seedPayments(db)

      expect(await blockOfTestCustomer()).toBeNull()
      const accounts = await onJih((tx) =>
        tx.paymentGatewayAccount.findMany({ where: { centreId: JIH, archivedAt: null }, select: { merchantId: true } }),
      )
      expect(accounts).toEqual([{ merchantId: 'fake-merchant-1' }])
    }, 120_000)
  })

  it('clears an order with no booking whole: its money, its payment, its refund and its documents', async () => {
    const orderId = 'fa5e0000-0000-4000-8000-00000000f002'
    await onJih(async (tx) => {
      await tx.order.create({
        data: { id: orderId, centreId: JIH, customerProfileId: PEOPLE_IDS.jihWatch, status: 'open', currency: 'CZK' },
      })
      const part = await tx.orderDuePart.create({
        data: { centreId: JIH, orderId, seq: 1, purpose: 'charge', amountMinor: 10_000, dueAt: new Date() },
      })
      await postLedger(tx, {
        kind: 'order_adjustment',
        actor: { kind: 'system', staffId: null },
        occurredAt: new Date(),
        entries: adjustmentEntries(orderId, { orderDuePartId: part.id, bookingId: null }, 10_000),
      })
      const posted = await postLedger(tx, {
        kind: 'payment',
        actor: { kind: 'system', staffId: null },
        occurredAt: new Date(),
        entries: paymentEntries({ tender: 'cash', amountMinor: 10_000, roundingMinor: 0 }, [
          { orderId, orderDuePartId: part.id, bookingId: null, amountMinor: 10_000 },
        ]),
      })
      const payment = await tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihWatch,
          ledgerTransactionId: posted?.transactionId ?? null,
          tender: 'cash',
          status: 'paid',
          amountMinor: 10_000,
          currency: 'CZK',
          paidAt: new Date(),
        },
      })
      await tx.paymentPart.create({
        data: {
          centreId: JIH,
          paymentId: payment.id,
          orderId,
          orderDuePartId: part.id,
          bookingId: null,
          amountMinor: 10_000,
        },
      })
      await tx.billingDocument.create({
        data: {
          centreId: JIH,
          paymentId: payment.id,
          orderId,
          number: 'NO-BOOKING-1',
          kind: 'receipt',
          totalMinor: 10_000,
          currency: 'CZK',
          vatBreakdown: [],
          language: 'cs',
          issuedAt: new Date(),
        },
      })
    })

    await onJih((tx) => clearSeededLedger(tx, [orderId], []))

    const left = await onJih(async (tx) => ({
      accounts: await tx.ledgerAccount.count({ where: { orderId } }),
      payments: await tx.payment.count({ where: { parts: { some: { orderId } } } }),
      documents: await tx.billingDocument.count({ where: { number: 'NO-BOOKING-1' } }),
      entries: await tx.ledgerEntry.count({ where: { orderDuePart: { orderId } } }),
    }))
    expect(left).toEqual({ accounts: 0, payments: 0, documents: 0, entries: 0 })
    expect(await moneyProblems()).toEqual(NO_PROBLEMS)
  })

  describe('at any hour of any day', () => {
    // Sunday late, Saturday just after midnight, New Year's Eve just before and New Year's Day just after.
    it.each([
      ['2026-11-01T22:50:00.000Z'],
      ['2026-11-06T23:05:00.000Z'],
      ['2026-12-31T22:30:00.000Z'],
      ['2026-12-31T23:10:00.000Z'],
    ])(
      'test-customer is free to book when the seed ran at %s, and for the five days after',
      async (instant) => {
        freezeDate(instant)
        await seedAll()

        expect(await blockOfTestCustomer()).toBeNull()
        for (const days of [1, 2, 3, 4, 5]) {
          const later = new Date(new Date(instant).getTime() + days * 24 * 3_600_000)
          expect(await onJih((tx) => owedRows(tx, [PEOPLE_IDS.jihCustomer], later))).toEqual([])
        }
        const res = await request(app.getHttpServer())
          .get(DAILY)
          .query({ date: today() })
          .set(getAuthHeader('test-reception'))
          .expect(200)
        const sums = Object.fromEntries(
          (res.body as DailyPaymentsDto).byMethod.map((row) => [row.method, row.sumMinor]),
        )
        expect(sums).toEqual(expect.objectContaining({ cash: 120_000, card_terminal: 70_000 }))
        expect(await moneyProblems()).toEqual(NO_PROBLEMS)
      },
      300_000,
    )
  })
})
