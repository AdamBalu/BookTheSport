import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { DuePartPurpose, LedgerTransactionKind, OrderLineKind, Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { WALLET_ENTRIES_PATH, WALLET_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { expiresOn } from '../../src/sales/credit/credit-rules'
import {
  creditExpiryEntries,
  creditPayoutEntries,
  creditSpendEntries,
  creditTopUpEntries,
  EntryDraft,
  postLedger,
} from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { plantWarning } from '../sales/credit-fixtures'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const WALLET = centreUrl('jih', `/${WALLET_PATH}`)
const ENTRIES = `${WALLET}/${WALLET_ENTRIES_PATH}`
const JANA = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const WATCH = PEOPLE_IDS.jihWatch
const DUPLICATE = PEOPLE_IDS.walkIn
const customerCredit = (id: string) => centreUrl('jih', `/customers/${id}/credit`)
const SYSTEM = { kind: 'system', staffId: null } as const
const ACTOR = { kind: 'customer', staffId: null } as const
const DAY_MS = 86_400_000

/** A fixed past moment per row, so "newest first" is what the test says. */
const at = (n: number): Date => new Date(Date.UTC(2026, 0, n, 12))

/** An order with no booking, its one line and one part: how a top-up or a payout is written (credit design §2.1). */
async function looseOrder(tx: OwnerTx, centreId: string, profileId: string, kind: OrderLineKind, amountMinor: number) {
  const currency = centreId === JIH ? ('CZK' as const) : ('EUR' as const)
  const order = await tx.order.create({ data: { centreId, customerProfileId: profileId, currency } })
  await tx.orderLine.create({
    data: {
      centreId,
      orderId: order.id,
      kind,
      quantity: 1,
      unitPriceMinor: amountMinor,
      amountMinor,
      vatRateBp: 0,
    },
  })
  const part = await tx.orderDuePart.create({
    data: { centreId, orderId: order.id, seq: 1, purpose: DuePartPurpose.charge, amountMinor, dueAt: at(1) },
  })
  return { orderId: order.id, duePartId: part.id, currency }
}

/** A top-up as design §5 posts it: `credit_top_up`, then the money, with its payment. */
async function plantTopUp(
  tx: OwnerTx,
  input: {
    centreId?: string
    profileId: string
    amountMinor: number
    occurredAt: Date
    tender?: Tender
    channel?: string
    gatewayAccountId?: string
  },
): Promise<{ orderId: string; duePartId: string; paymentId: string }> {
  const { profileId, amountMinor, occurredAt, centreId = JIH, tender = Tender.cash, channel, gatewayAccountId } = input
  const { orderId, duePartId, currency } = await looseOrder(
    tx,
    centreId,
    profileId,
    OrderLineKind.credit_top_up,
    amountMinor,
  )
  await postLedger(tx, {
    kind: LedgerTransactionKind.credit_top_up,
    actor: ACTOR,
    occurredAt,
    entries: creditTopUpEntries(orderId, duePartId, profileId, amountMinor),
  })
  const money = await postLedger(tx, {
    kind: LedgerTransactionKind.payment,
    actor: ACTOR,
    occurredAt,
    entries: [
      { account: { kind: 'system', system: tender === Tender.gateway ? 'gateway_clearing' : 'cash' }, amountMinor },
      { account: { kind: 'order', orderId }, amountMinor: 0 - amountMinor, orderDuePartId: duePartId },
    ],
  })
  const payment = await tx.payment.create({
    data: {
      centreId,
      customerProfileId: profileId,
      tender,
      status: 'paid',
      amountMinor,
      currency,
      paidAt: occurredAt,
      ledgerTransactionId: money?.transactionId ?? null,
      ...(tender === Tender.gateway
        ? {
            provider: 'comgate' as const,
            gatewayAccountId: gatewayAccountId ?? null,
            providerTransactionId: randomUUID(),
          }
        : {}),
      ...(channel === undefined ? {} : { channel }),
    },
  })
  await tx.paymentPart.create({
    data: { centreId, paymentId: payment.id, orderId, orderDuePartId: duePartId, amountMinor },
  })
  return { orderId, duePartId, paymentId: payment.id }
}

/** A booking of Squash Kurt 4 with one part of the given purpose. */
async function plantBookingPart(tx: OwnerTx, profileId: string, purpose: DuePartPurpose, startsAt: Date) {
  const { bookingId, orderId } = await ownerBooking(tx, {
    centreId: JIH,
    profileId,
    activityId: CATALOGUE_IDS.activities.squash,
    resourceId: CATALOGUE_IDS.resources.squashKurt4,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    status: 'confirmed_unpaid',
  })
  const part = await tx.orderDuePart.create({
    data: { centreId: JIH, orderId, seq: 1, purpose, amountMinor: 40_000, dueAt: at(1) },
  })
  await postLedger(tx, {
    kind: LedgerTransactionKind.order_adjustment,
    actor: SYSTEM,
    occurredAt: at(1),
    entries: [
      { account: { kind: 'order', orderId }, amountMinor: 40_000, orderDuePartId: part.id, bookingId },
      { account: { kind: 'system', system: 'revenue' }, amountMinor: -40_000 },
    ],
  })
  return { bookingId, orderId, duePartId: part.id }
}

/** A sum put on the account with no cause beyond the import that wrote it. */
const openingEntries = (profileId: string, amountMinor: number): EntryDraft[] => [
  { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
  { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
]

/**
 * Counts every query a transaction runs, whatever its shape: a `$queryRaw` or a model's method. A page of many rows must
 * read as often as a page of one (credit design §2.10).
 */
const countingTx = (tx: OwnerTx): { tx: OwnerTx; reads: () => number } => {
  let reads = 0
  const count = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(from, key, receiver) {
        const value: unknown = Reflect.get(from, key, receiver)
        if (typeof value === 'function')
          return (...args: unknown[]) => {
            reads += 1
            return (value as (...a: unknown[]) => unknown).apply(from, args)
          }
        return typeof value === 'object' && value !== null ? count(value) : value
      },
    })
  return { tx: count(tx), reads: () => reads }
}

describe('Credit wallet (CRD-3, CRD-6, credit design §2.2, §2.10, §4)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let gatewayAccountId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const asCustomer = (url: string, identity: Parameters<typeof getAuthHeader>[0] = 'test-customer') =>
    request(app.getHttpServer()).get(url).set(getAuthHeader(identity))
  const asReception = (url: string) => request(app.getHttpServer()).get(url).set(getAuthHeader('test-reception'))
  const setRules = (data: object, centreId = JIH) =>
    inCentre(db, centreId, (tx) => tx.centreSettings.update({ where: { centreId }, data }))

  /** A gateway payment in flight (credit design §2.4): nothing posted, a column reserves. */
  const plantReservation = (
    profileId: string,
    creditReservedMinor: number,
    status: 'created' | 'pending' = 'pending',
  ) =>
    onJih((tx) =>
      tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: profileId,
          gatewayAccountId,
          provider: 'comgate',
          tender: Tender.gateway,
          status,
          amountMinor: 100,
          currency: 'CZK',
          creditReservedMinor,
        },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultNumberSeries(db)
    gatewayAccountId = (
      await onJih((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'wallet-merchant',
            secretCiphertext: Buffer.from('not-a-secret'),
            keyRef: 'wallet-key',
          },
          select: { id: true },
        }),
      )
    ).id
    await onJih(async (tx) => {
      await tx.centreCompany.create({
        data: {
          centreId: JIH,
          legalName: 'Sportcentrum s.r.o.',
          ico: '87654321',
          addressLines: ['Hlavní 1'],
          country: 'CZ',
        },
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('access', () => {
    it('401s the wallet without a valid token', async () => {
      await expectSignedIn(app, 'get', WALLET)
      await expectSignedIn(app, 'get', ENTRIES)
    })

    it('is reception and up at the desk', async () => {
      const guard = { minRole: StaffRoleEnum.RECEPTION }
      await expectStaffProtected(app, 'get', customerCredit(JANA), guard)
      await expectStaffProtected(app, 'get', `${customerCredit(JANA)}/entries`, guard)
    })

    it("404s another centre's customer", async () => {
      await expectForeignCentre404(app, 'get', customerCredit(PEOPLE_IDS.severCustomer))
      await expectForeignCentre404(app, 'get', `${customerCredit(PEOPLE_IDS.severCustomer)}/entries`)
    })

    it('404s an unknown customer', async () => {
      await asReception(customerCredit(randomUUID())).expect(404)
    })

    it('keeps support out, even with an active grant: no money routes in v1', async () => {
      await createSupportGrant(db, 'active')
      try {
        for (const url of [customerCredit(JANA), `${customerCredit(JANA)}/entries`]) {
          const res = await request(app.getHttpServer()).get(url).set(platformAdminToken())
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        }
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('answers no-store', async () => {
      const res = await asCustomer(WALLET).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
    })

    it('409s someone with no profile here, as the booking routes do', async () => {
      const res = await asCustomer(WALLET, 'test-reception').expect(409)
      expect(res.body.code).toBe('PROFILE_NOT_FOUND')
      expect((await asCustomer(ENTRIES, 'test-reception').expect(409)).body.code).toBe('PROFILE_NOT_FOUND')
    })
  })

  describe('entries: every kind of §2.10, with sign and label', () => {
    let topUpOrder: string
    let spendBookingId: string
    let documentId: string

    beforeAll(async () => {
      await onJih(async (tx) => {
        topUpOrder = (await plantTopUp(tx, { profileId: JANA, amountMinor: 200_000, occurredAt: at(2) })).orderId
        await plantTopUp(tx, {
          profileId: JANA,
          amountMinor: 100_000,
          occurredAt: at(3),
          tender: Tender.gateway,
          gatewayAccountId,
          channel: 'google_pay',
        })
        await plantTopUp(tx, {
          profileId: JANA,
          amountMinor: 50_000,
          occurredAt: at(4),
          tender: Tender.gateway,
          gatewayAccountId,
          channel: 'apple_pay',
        })
        await plantTopUp(tx, {
          profileId: JANA,
          amountMinor: 30_000,
          occurredAt: at(5),
          tender: Tender.gateway,
          gatewayAccountId,
          channel: 'all',
        })
        await plantTopUp(tx, { profileId: JANA, amountMinor: 20_000, occurredAt: at(6), tender: Tender.card_terminal })

        // A correction: the same kind with opposite signs, on the first top-up's order.
        const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId: topUpOrder }, select: { id: true } })
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_top_up,
          actor: { kind: 'staff', staffId: null },
          occurredAt: at(7),
          entries: creditTopUpEntries(topUpOrder, part.id, JANA, -10_000),
        })

        // Spent on a court, then on a fee alone.
        const court = await plantBookingPart(tx, JANA, DuePartPurpose.charge, new Date('2042-03-02T10:00:00.000Z'))
        spendBookingId = court.bookingId
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_spend,
          actor: ACTOR,
          occurredAt: at(8),
          entries: creditSpendEntries(JANA, [
            {
              orderId: court.orderId,
              orderDuePartId: court.duePartId,
              bookingId: court.bookingId,
              amountMinor: 30_000,
            },
          ]),
        })
        const fee = await plantBookingPart(tx, JANA, DuePartPurpose.fee, new Date('2042-03-03T10:00:00.000Z'))
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_spend,
          actor: ACTOR,
          occurredAt: at(9),
          entries: creditSpendEntries(JANA, [
            { orderId: fee.orderId, orderDuePartId: fee.duePartId, bookingId: fee.bookingId, amountMinor: 5_000 },
          ]),
        })

        // Refunds to credit: for a reason, and because the customer cancelled.
        for (const [day, reason] of [
          [10, 'service_problem'],
          [11, 'customer_cancelled'],
        ] as const) {
          const posted = await postLedger(tx, {
            kind: LedgerTransactionKind.refund,
            actor: SYSTEM,
            occurredAt: at(day),
            entries: [
              {
                account: { kind: 'order', orderId: court.orderId },
                amountMinor: 1_000,
                orderDuePartId: court.duePartId,
                bookingId: court.bookingId,
              },
              { account: { kind: 'customer_credit', profileId: JANA }, amountMinor: -1_000 },
            ],
          })
          await tx.refund.create({
            data: {
              centreId: JIH,
              orderId: court.orderId,
              bookingId: court.bookingId,
              ledgerTransactionId: posted?.transactionId ?? '',
              actorKind: 'system',
              target: 'credit',
              status: 'accepted',
              reason,
              amountMinor: 1_000,
              acceptedAt: at(day),
            },
          })
        }

        // Expired, restored.
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_expiry,
          actor: SYSTEM,
          occurredAt: at(12),
          entries: creditExpiryEntries(JANA, 4_000),
        })
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_expiry,
          actor: SYSTEM,
          occurredAt: at(13),
          entries: creditExpiryEntries(JANA, -1_000),
        })

        // Paid out at the desk, with its credit note (design §2.7).
        const payout = await looseOrder(tx, JIH, JANA, OrderLineKind.credit_payout, 6_000)
        await postLedger(tx, {
          kind: LedgerTransactionKind.credit_payout,
          actor: SYSTEM,
          occurredAt: at(14),
          entries: creditPayoutEntries(payout.orderId, payout.duePartId, JANA, 6_000),
        })
        const money = await postLedger(tx, {
          kind: LedgerTransactionKind.refund,
          actor: SYSTEM,
          occurredAt: at(14),
          entries: [
            {
              account: { kind: 'order', orderId: payout.orderId },
              amountMinor: 6_000,
              orderDuePartId: payout.duePartId,
            },
            { account: { kind: 'system', system: 'cash' }, amountMinor: -6_000 },
          ],
        })
        const refund = await tx.refund.create({
          data: {
            centreId: JIH,
            orderId: payout.orderId,
            ledgerTransactionId: money?.transactionId ?? '',
            actorKind: 'system',
            target: 'original_method',
            tender: Tender.cash,
            status: 'accepted',
            reason: 'credit_payout',
            amountMinor: 6_000,
            acceptedAt: at(14),
          },
        })
        documentId = (
          await tx.billingDocument.create({
            data: {
              centreId: JIH,
              refundId: refund.id,
              orderId: payout.orderId,
              subjectProfileId: JANA,
              number: 'OPR-2026-000001',
              kind: 'credit_note',
              totalMinor: 6_000,
              currency: 'CZK',
              vatBreakdown: [],
              language: 'cs',
              issuedAt: at(14),
            },
            select: { id: true },
          })
        ).id

        // Moved over from a duplicate, and carried over from the previous system.
        await postLedger(tx, {
          kind: LedgerTransactionKind.opening_balance,
          actor: { kind: 'import', staffId: null },
          occurredAt: at(1),
          entries: openingEntries(DUPLICATE, 7_000),
        })
        await postLedger(tx, {
          kind: LedgerTransactionKind.profile_merge,
          actor: SYSTEM,
          occurredAt: at(15),
          entries: [
            { account: { kind: 'customer_credit', profileId: DUPLICATE }, amountMinor: 7_000 },
            { account: { kind: 'customer_credit', profileId: JANA }, amountMinor: -7_000 },
          ],
        })
        await postLedger(tx, {
          kind: LedgerTransactionKind.opening_balance,
          actor: { kind: 'import', staffId: null },
          occurredAt: at(1),
          entries: openingEntries(JANA, 8_000),
        })
      })
    })

    const COURT = {
      activityName: 'Squash',
      resourceName: 'Kurt 4',
      startsAt: '2042-03-02T10:00:00.000Z',
    }
    const row = (day: number, amountMinor: number, kind: string, more: object = {}) => ({
      id: expect.any(String),
      at: at(day).toISOString(),
      amountMinor,
      kind,
      method: null,
      booking: null,
      product: null,
      document: null,
      ...more,
    })
    /** Newest first. */
    const expectedRows = () => [
      row(15, 7_000, 'merge'),
      row(14, -6_000, 'payout', {
        method: 'cash',
        document: {
          id: documentId,
          number: 'OPR-2026-000001',
          kind: 'credit_note',
          issuedAt: at(14).toISOString(),
          totalMinor: 6_000,
          currency: 'CZK',
          testMode: false,
          ready: false,
        },
      }),
      row(13, 1_000, 'expiry_restored'),
      row(12, -4_000, 'expiry'),
      row(11, 1_000, 'cancellation_refund', { booking: COURT }),
      row(10, 1_000, 'refund', { booking: COURT }),
      row(9, -5_000, 'fee', { booking: { ...COURT, startsAt: '2042-03-03T10:00:00.000Z' } }),
      row(8, -30_000, 'booking', { booking: COURT }),
      row(7, -10_000, 'top_up_corrected', { method: 'cash' }),
      row(6, 20_000, 'top_up', { method: 'card_terminal' }),
      row(5, 30_000, 'top_up', { method: 'gateway' }),
      row(4, 50_000, 'top_up', { method: 'apple_pay' }),
      row(3, 100_000, 'top_up', { method: 'google_pay' }),
      row(2, 200_000, 'top_up', { method: 'cash' }),
      row(1, 8_000, 'opening'),
    ]
    const BALANCE =
      200_000 + 100_000 + 50_000 + 30_000 + 20_000 - 10_000 - 30_000 - 5_000 + 2_000 - 3_000 - 6_000 + 15_000

    it('labels each transaction from what else it touched, newest first', async () => {
      const res = await asCustomer(`${ENTRIES}?pageSize=50`).expect(200)
      expect(res.body).toEqual({
        data: expectedRows(),
        pageSize: 50,
        pageNumber: 0,
        pageCount: 1,
        total: 15,
      })
      expect(spendBookingId).toEqual(expect.any(String))
    })

    it('names no staff member in any row, and reads the same at the desk', async () => {
      const desk = await asReception(`${customerCredit(JANA)}/entries?pageSize=50`).expect(200)
      expect(desk.body.data).toEqual(expectedRows())
      expect(JSON.stringify(desk.body)).not.toMatch(/Reception|staffId|createdBy/)
    })

    it('pages, with the same total past the last row', async () => {
      const first = await asCustomer(`${ENTRIES}?pageSize=2`).expect(200)
      expect(first.body.data.map((entry: { kind: string }) => entry.kind)).toEqual(['merge', 'payout'])
      expect(first.body).toMatchObject({ pageSize: 2, pageNumber: 0, pageCount: 8, total: 15 })
      const second = await asCustomer(`${ENTRIES}?pageSize=2&pageNumber=1`).expect(200)
      expect(second.body.data.map((entry: { kind: string }) => entry.kind)).toEqual(['expiry_restored', 'expiry'])
      const past = await asCustomer(`${ENTRIES}?pageSize=2&pageNumber=9`).expect(200)
      expect(past.body).toMatchObject({ data: [], total: 15 })
    })

    it('reads as often for a long page as for a short one', async () => {
      const service = app.get(CreditService)
      const readsFor = (take: number) =>
        onJih(async (real) => {
          const counted = countingTx(real)
          await service.entries(counted.tx, JANA, { take, skip: 0 })
          return counted.reads()
        })
      const short = await readsFor(1)
      expect(await readsFor(50)).toBe(short)
      expect(short).toBeLessThanOrEqual(10)
    })

    it('makes the balance the sum of the account, never a stored number', async () => {
      const res = await asCustomer(WALLET).expect(200)
      expect(res.body.balanceMinor).toBe(BALANCE)
      expect(res.body.availableMinor).toBe(BALANCE)
      const sum = expectedRows().reduce((total, entry) => total + entry.amountMinor, 0)
      expect(sum).toBe(BALANCE)
    })

    it('shows the duplicate its own account, with the money gone', async () => {
      const res = await asReception(`${customerCredit(DUPLICATE)}/entries`).expect(200)
      expect(
        res.body.data.map((entry: { kind: string; amountMinor: number }) => [entry.kind, entry.amountMinor]),
      ).toEqual([
        ['merge', -7_000],
        ['opening', 7_000],
      ])
    })

    it('tells the reception the last top-up and what expiry still holds', async () => {
      const res = await asReception(customerCredit(JANA)).expect(200)
      expect(res.body).toEqual({
        balanceMinor: BALANCE,
        availableMinor: BALANCE,
        currency: 'CZK',
        expiresOn: null,
        lastTopUp: { at: at(6).toISOString(), amountMinor: 20_000, tender: 'card_terminal' },
        topUp: { presetsMinor: [], custom: null },
        payoutAllowed: false,
        payoutCashMinor: BALANCE,
        restorableMinor: 3_000,
      })
    })
  })

  describe('CRD-3: one person, two centres, two balances', () => {
    it('reads each centre by itself', async () => {
      await inCentre(db, SEVER, (tx) =>
        plantTopUp(tx, {
          centreId: SEVER,
          profileId: PEOPLE_IDS.severCustomer,
          amountMinor: 3_000,
          occurredAt: at(2),
        }),
      )
      const jih = await asCustomer(WALLET).expect(200)
      const sever = await asCustomer(centreUrl('sever', `/${WALLET_PATH}`)).expect(200)
      expect(sever.body).toMatchObject({ balanceMinor: 3_000, availableMinor: 3_000, currency: 'EUR' })
      expect(jih.body.currency).toBe('CZK')
      expect(jih.body.balanceMinor).not.toBe(sever.body.balanceMinor)
      const entries = await asCustomer(centreUrl('sever', `/${WALLET_PATH}/${WALLET_ENTRIES_PATH}`)).expect(200)
      expect(entries.body.total).toBe(1)
    })

    it('never reads the other centre even when the client asks for it', async () => {
      const wallet = await asCustomer(`${WALLET}?centreId=${SEVER}`).expect(200)
      expect(wallet.body.currency).toBe('CZK')
      const entries = await asCustomer(`${ENTRIES}?centreId=${SEVER}`).expect(400)
      expect(entries.body.details).toEqual(['property centreId should not exist'])
    })
  })

  describe('a customer with nothing', () => {
    it('reads zeros, the rules off and no date', async () => {
      const res = await asCustomer(WALLET, 'test-customer-watch').expect(200)
      expect(res.body).toEqual({
        balanceMinor: 0,
        availableMinor: 0,
        currency: 'CZK',
        expiresOn: null,
        expiryMonths: null,
        payoutAllowed: false,
        depositMinor: null,
        debtMinor: 0,
        topUp: { presetsMinor: [], custom: null, online: true },
      })
      const entries = await asCustomer(ENTRIES, 'test-customer-watch').expect(200)
      expect(entries.body).toEqual({ data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 })
    })
  })

  describe('the rules in the wallet', () => {
    afterEach(async () => {
      await setRules({
        creditTopUpPresetsMinor: [],
        creditCustomAmountAllowed: false,
        creditCustomMinMinor: null,
        creditCustomMaxMinor: null,
        creditExpiryMonths: null,
        creditPayoutAllowed: false,
        lateCancelLimitCount: 0,
        lateCancelDepositMinor: 0,
      })
    })

    it('states presets, range and payout as the centre set them', async () => {
      await setRules({
        creditTopUpPresetsMinor: [50_000, 100_000],
        creditCustomAmountAllowed: true,
        creditCustomMinMinor: 10_000,
        creditCustomMaxMinor: 2_000_000,
        creditPayoutAllowed: true,
      })
      const res = await asCustomer(WALLET).expect(200)
      expect(res.body).toMatchObject({
        payoutAllowed: true,
        topUp: { presetsMinor: [50_000, 100_000], custom: { minMinor: 10_000, maxMinor: 2_000_000 }, online: true },
      })
    })

    it('hides a range kept from before a custom amount was switched off', async () => {
      await setRules({ creditCustomMinMinor: 10_000, creditCustomMaxMinor: 20_000 })
      expect((await asCustomer(WALLET).expect(200)).body.topUp.custom).toBeNull()
    })

    it('states the real date of a rule switched on late: 30 days from now, not a date long past', async () => {
      await onJih((tx) =>
        plantTopUp(tx, { profileId: TRUSTED, amountMinor: 10_000, occurredAt: new Date('2020-01-15') }),
      )
      await setRules({ creditExpiryMonths: 12 })
      const res = await asCustomer(WALLET, 'test-customer-trusted').expect(200)
      expect(res.body.expiresOn).toBe(addDays(todayIn('Europe/Prague', new Date()), 30))
    })

    it('counts from the warning once it went out', async () => {
      await onJih((tx) =>
        plantTopUp(tx, { profileId: TRUSTED, amountMinor: 10_000, occurredAt: new Date('2020-01-15') }),
      )
      await setRules({ creditExpiryMonths: 12 })
      const today = todayIn('Europe/Prague', new Date())
      await plantWarning(db, JIH, TRUSTED, '2021-01-15', {
        status: 'sent',
        sentAt: new Date(Date.now() - 10 * 86_400_000),
      })
      const res = await asCustomer(WALLET, 'test-customer-trusted').expect(200)
      await onJih((tx) => tx.notificationOutbox.deleteMany({ where: { centreId: JIH, recipientProfileId: TRUSTED } }))
      expect(res.body.expiresOn).toBe(addDays(today, 20))
    })

    it('dates the balance from the newest entry when nothing else moved it', async () => {
      await onJih((tx) => plantTopUp(tx, { profileId: TRUSTED, amountMinor: 10_000, occurredAt: new Date() }))
      await setRules({ creditExpiryMonths: 12 })
      const lastDay = expiresOn(todayIn('Europe/Prague', new Date()), 12)
      const res = await asCustomer(WALLET, 'test-customer-trusted').expect(200)
      expect(res.body).toMatchObject({ expiresOn: addDays(lastDay, 1), expiryMonths: 12 })
      const desk = await asReception(customerCredit(TRUSTED)).expect(200)
      expect(desk.body.expiresOn).toBe(addDays(lastDay, 1))
    })

    it('names no rule to someone with no e-mail: no warning can go out, so nothing lapses', async () => {
      await onJih((tx) => plantTopUp(tx, { profileId: TRUSTED, amountMinor: 10_000, occurredAt: at(20) }))
      await setRules({ creditExpiryMonths: 12 })
      const { emailNormalized } = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: TRUSTED }, select: { emailNormalized: true } }),
      )
      await onJih((tx) => tx.customerProfile.update({ where: { id: TRUSTED }, data: { emailNormalized: null } }))
      try {
        const res = await asCustomer(WALLET, 'test-customer-trusted').expect(200)
        expect(res.body).toMatchObject({ expiresOn: null, expiryMonths: null })
      } finally {
        await onJih((tx) => tx.customerProfile.update({ where: { id: TRUSTED }, data: { emailNormalized } }))
      }
    })

    it('gives no date with no balance, even with a rule', async () => {
      await setRules({ creditExpiryMonths: 12 })
      const res = await asCustomer(WALLET, 'test-customer-watch').expect(200)
      expect(res.body).toMatchObject({ expiresOn: null, expiryMonths: 12 })
    })

    it('says nothing goes online with no company details or no gateway', async () => {
      await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        expect((await asCustomer(WALLET).expect(200)).body.topUp.online).toBe(false)
      } finally {
        await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: '87654321' } }))
      }
      await onJih((tx) =>
        tx.paymentGatewayAccount.update({ where: { id: gatewayAccountId }, data: { archivedAt: new Date() } }),
      )
      try {
        expect((await asCustomer(WALLET).expect(200)).body.topUp.online).toBe(false)
      } finally {
        await onJih((tx) =>
          tx.paymentGatewayAccount.update({ where: { id: gatewayAccountId }, data: { archivedAt: null } }),
        )
      }
    })

    it('says the debt the customer has', async () => {
      await onJih((tx) => plantBookingPart(tx, PEOPLE_IDS.jihDebt, DuePartPurpose.fee, at(25)))
      const res = await asCustomer(WALLET, 'test-customer-debt').expect(200)
      expect(res.body.debtMinor).toBe(40_000)
    })
  })

  describe('reservations (credit design §2.2, §2.4)', () => {
    /** A customer of their own, with 100 000 and nothing in flight. */
    const PROFILE = PEOPLE_IDS.jihLimited
    const IDENTITY = 'test-customer-limited'

    beforeAll(async () => {
      await onJih((tx) => plantTopUp(tx, { profileId: PROFILE, amountMinor: 100_000, occurredAt: at(2) }))
    })

    afterEach(async () => {
      await onJih(async (tx) => {
        await tx.payment.deleteMany({ where: { centreId: JIH, creditReservedMinor: { gt: 0 } } })
        await tx.centreSettings.update({
          where: { centreId: JIH },
          data: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 },
        })
        await tx.customerProfile.updateMany({
          where: { centreId: JIH, mergedIntoId: PROFILE },
          data: { mergedIntoId: null, mergedAt: null },
        })
        await tx.bookingEvent.updateMany({ where: { centreId: JIH, limitStrike: true }, data: { limitStrike: false } })
      })
    })

    const walletOf = async () => (await asCustomer(WALLET, IDENTITY).expect(200)).body as Record<string, number>

    it.each(['created', 'pending'] as const)('lowers available and leaves the balance while %s', async (status) => {
      await plantReservation(PROFILE, 30_000, status)
      expect(await walletOf()).toMatchObject({ balanceMinor: 100_000, availableMinor: 70_000 })
    })

    it.each(['paid', 'cancelled', 'failed'] as const)('stops counting once %s', async (status) => {
      const { id } = await plantReservation(PROFILE, 30_000)
      await onJih((tx) =>
        tx.payment.update({ where: { id }, data: { status, ...(status === 'paid' ? { paidAt: at(2) } : {}) } }),
      )
      expect(await walletOf()).toMatchObject({ balanceMinor: 100_000, availableMinor: 100_000 })
    })

    it('stops counting a stuck payment after reconcile gives up, 8 days on', async () => {
      const { id } = await plantReservation(PROFILE, 30_000)
      const age = async (ms: number) =>
        onJih((tx) => tx.payment.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } }))
      await age(8 * DAY_MS - 60_000)
      expect((await walletOf()).availableMinor).toBe(70_000)
      await age(8 * DAY_MS + 60_000)
      expect((await walletOf()).availableMinor).toBe(100_000)
    })

    it('sums every live one and never goes below 0', async () => {
      await plantReservation(PROFILE, 30_000)
      await plantReservation(PROFILE, 40_000)
      expect((await walletOf()).availableMinor).toBe(30_000)
      await plantReservation(PROFILE, 90_000)
      expect(await walletOf()).toMatchObject({ balanceMinor: 100_000, availableMinor: 0 })
    })

    it("counts a merged duplicate's payment against the survivor (§8.4)", async () => {
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.claimFixture },
          data: { mergedIntoId: PROFILE, mergedAt: new Date() },
        }),
      )
      await plantReservation(PEOPLE_IDS.claimFixture, 25_000)
      expect(await walletOf()).toMatchObject({ balanceMinor: 100_000, availableMinor: 75_000 })
    })

    it("does not count another customer's", async () => {
      await plantReservation(WATCH, 30_000)
      expect((await walletOf()).availableMinor).toBe(100_000)
    })

    it('shows the desk the same figures', async () => {
      await plantReservation(PROFILE, 30_000)
      const res = await asReception(customerCredit(PROFILE)).expect(200)
      expect(res.body).toMatchObject({ balanceMinor: 100_000, availableMinor: 70_000 })
    })

    describe('the deposit (BKG-7)', () => {
      /** Two late cancels of this customer, inside the rule's period. */
      const plantStrikes = () =>
        onJih(async (tx) => {
          for (const day of [10, 11]) {
            const { bookingId } = await ownerBooking(tx, {
              centreId: JIH,
              profileId: PROFILE,
              activityId: CATALOGUE_IDS.activities.squash,
              resourceId: CATALOGUE_IDS.resources.squashKurt4,
              startsAt: new Date(Date.UTC(2042, 3, day, 10)),
              endsAt: new Date(Date.UTC(2042, 3, day, 11)),
              status: 'cancelled',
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
            data: { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: 100_000 },
          })
        })

      it('states the deposit while the strikes reach the rule, and not before', async () => {
        expect((await walletOf()).depositMinor).toBeNull()
        await plantStrikes()
        expect((await walletOf()).depositMinor).toBe(100_000)
      })

      it('counts as limited once a live reservation takes the available below the deposit', async () => {
        await plantStrikes()
        const limitedAtTheDesk = async () =>
          (await asReception(centreUrl('jih', `/customers/${PROFILE}/card`)).expect(200)).body.limit.limited as boolean
        expect(await limitedAtTheDesk()).toBe(false)
        await plantReservation(PROFILE, 1)
        expect(await limitedAtTheDesk()).toBe(true)
      })
    })
  })

  describe('a merged profile at the desk', () => {
    it('answers 409 with the survivor, as the card does', async () => {
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.claimFixture },
          data: { mergedIntoId: WATCH, mergedAt: new Date() },
        }),
      )
      try {
        for (const url of [
          customerCredit(PEOPLE_IDS.claimFixture),
          `${customerCredit(PEOPLE_IDS.claimFixture)}/entries`,
        ]) {
          const res = await asReception(url).expect(409)
          expect(res.body).toEqual({
            statusCode: 409,
            code: 'CUSTOMER_MERGED',
            message: 'This customer was merged into another profile.',
            details: [WATCH],
          })
        }
      } finally {
        await onJih((tx) =>
          tx.customerProfile.update({
            where: { id: PEOPLE_IDS.claimFixture },
            data: { mergedIntoId: null, mergedAt: null },
          }),
        )
      }
    })
  })

  describe('the lock (credit design §2.1)', () => {
    it('takes the account of the profile, and is a no-op with no account', async () => {
      const service = app.get(CreditService)
      await expect(onJih((tx) => service.lock(tx as never, JANA))).resolves.toBeUndefined()
      await expect(onJih((tx) => service.lock(tx as never, randomUUID()))).resolves.toBeUndefined()
    })
  })
})
