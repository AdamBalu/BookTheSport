import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { ActorKind, LedgerTransactionKind, Tender } from '../../generated/prisma'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BookingEligibilityService } from '../../src/booking/bookings/eligibility.service'
import { CANCEL_PATH } from '../../src/booking/config'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CARD_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { VerifyLine } from '../../src/import/report/sheets'
import { DEBT_SEQ_FROM } from '../../src/import/steps/booking-mapping'
import { DUE_PARTS_PATH, RECEPTION_PAYMENTS_PATH, WRITE_OFF_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows } from '../../src/sales/billing/default-number-series'
import { LedgerProfileMerge } from '../../src/sales/ledger/ledger-profile-merge'
import { creditExpiryEntries, paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { createTestApp } from '../create-app'
import { completeCompany } from '../payments/product-desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { changeManifest, stagedRows } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'
import { eraseProfile, mergeProfiles } from '../utils/import-erasure.utils'

const CREDIT = 'customer_id,balance,as_of'
const DEBTS = 'id,customer_id,booking_id,amount,currency,due_at,kind,label'
const ACTIVITIES = csv(
  'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
  'SQ,Squash,1,30,30,120,30;60,14,false',
)
const RESOURCES = csv('id,name,activity_id,sort_order,surface,indoor,floodlights', 'K4,Kurt 4,SQ,1,carpet,true,false')
const K = { id: 'K', first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' }
const L = { id: 'L', first_name: 'Eva', last_name: 'Vzorová', email: 'eva.vzorova@example.com' }
const CUSTOMERS = customersCsv(K, L)
const CONFIG = { activities: ACTIVITIES, resources: RESOURCES, customers: CUSTOMERS }
const AS_OF = '2030-03-23'
const FUTURE_DAY = '2030-03-26'
const PAST_DAY = '2030-03-10'
const JIH = CENTRE_IDS.jih

const booking = (id: string, cells: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  id,
  customer_id: 'K',
  resource_id: 'K4',
  activity_id: 'SQ',
  starts_at: `${FUTURE_DAY}T10:00`,
  ends_at: `${FUTURE_DAY}T11:00`,
  status: 'upcoming',
  amount: '300.00',
  paid_amount: '300.00',
  created_at: '2029-12-01T09:00',
  ...cells,
})
const past = (id: string, cells: Readonly<Record<string, string>> = {}): Record<string, string> =>
  booking(id, { starts_at: `${PAST_DAY}T10:00`, ends_at: `${PAST_DAY}T11:00`, status: 'played', ...cells })
const credit = (...rows: readonly [string, string][]): string =>
  csv(CREDIT, ...rows.map(([id, balance]) => `${id},${balance},${AS_OF}`))
const debt = (id: string, cells: Readonly<Record<string, string>> = {}): string => {
  const row: Record<string, string> = {
    id,
    customer_id: 'K',
    booking_id: '',
    amount: '200.00',
    currency: '',
    due_at: '2030-02-28T23:59',
    kind: 'charge',
    label: 'Nezaplacená rezervace',
    ...cells,
  }
  return DEBTS.split(',')
    .map((column) => row[column] ?? '')
    .join(',')
}
const differing = (lines: readonly VerifyLine[]) => lines.filter((line) => line.difference !== 0)

/** Data migration design §7.2–§7.4, §5.3, §10.3, §17.2, plan M30: what opens in the ledger at the cutover. */
describe('Commit: credit and debts', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let settlement: Settlement

  /** The fixture's own control totals say nothing of a small folder. */
  const folder = (files: Readonly<Record<string, string>>): string => {
    const dir = harness.folder(files)
    changeManifest(dir, { controlTotals: {} })
    return dir
  }

  const onCentre = <T>(centre: { id: string }, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    inCentre(db, centre.id, fn)

  const load = async (files: Readonly<Record<string, string>>, centre?: FreshCentre) => {
    const target = centre ?? (await freshCentre(db))
    const commit = await harness.commitFolder(target, folder({ ...CONFIG, ...files }))
    return { centre: target, ...commit }
  }

  const accountOf = (centre: FreshCentre, profileId: string) =>
    onCentre(centre, (tx) =>
      tx.ledgerAccount.findFirst({
        where: { centreId: centre.id, kind: 'customer_credit', customerProfileId: profileId },
      }),
    )

  /** What a customer's credit account holds, and each of its transactions, oldest first. */
  const creditOf = async (centre: FreshCentre, externalId: string) => {
    const { id } = await profileOf(db, centre.id, externalId)
    return onCentre(centre, async (tx) => {
      const entries = await tx.ledgerEntry.findMany({
        where: { account: { kind: 'customer_credit', customerProfileId: id } },
        select: { amountMinor: true, transaction: { select: { kind: true, actorKind: true, occurredAt: true } } },
        orderBy: { id: 'asc' },
      })
      return {
        profileId: id,
        balanceMinor: entries.reduce((sum, { amountMinor }) => sum - Number(amountMinor), 0),
        entries,
      }
    })
  }

  const equityOf = (centre: FreshCentre) =>
    onCentre(centre, async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: centre.id, account: { kind: 'migration_equity' } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })

  const unbalancedOf = (centre: FreshCentre) =>
    onCentre(centre, async (tx) => {
      const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT transaction_id AS id FROM ledger_entry WHERE centre_id = $1::uuid GROUP BY 1 HAVING sum(amount_minor) <> 0`,
        centre.id,
      )
      return rows.length
    })

  const partOf = async (centre: FreshCentre, externalId: string) =>
    onCentre(centre, async (tx) => {
      const ref = await tx.externalRef.findFirstOrThrow({
        where: { centreId: centre.id, entityType: 'debt', externalId },
      })
      return tx.orderDuePart.findUniqueOrThrow({
        where: { id: ref.entityId },
        include: {
          order: { include: { lines: { orderBy: { id: 'asc' } } } },
          ledgerEntries: {
            include: { transaction: { select: { kind: true, actorKind: true } } },
            orderBy: { id: 'asc' },
          },
        },
      })
    })

  const rowProblems = async (centre: FreshCentre, batchId: string, file: string, externalId: string) => {
    const rows = await stagedRows(db, centre.id, batchId)
    return rows.find((row) => row.file === file && row.external_id === externalId)
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    harness = commitHarness(app as INestApplicationContext, db)
    settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
  }, 180_000)

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  describe('credit: design §7.2', () => {
    it('opens from migration_equity at as_of, as the import, with a ref naming the account', async () => {
      const { centre, batchId } = await load({ credit_balances: credit(['K', '350.50']) })

      const { profileId, balanceMinor, entries } = await creditOf(centre, 'K')
      expect(balanceMinor).toBe(35_050)
      expect(entries).toEqual([
        {
          amountMinor: expect.anything(),
          transaction: {
            kind: LedgerTransactionKind.opening_balance,
            actorKind: ActorKind.import,
            occurredAt: new Date(`${AS_OF}T12:00:00.000Z`),
          },
        },
      ])
      expect(await equityOf(centre)).toBe(35_050)
      expect(await unbalancedOf(centre)).toBe(0)
      const account = await accountOf(centre, profileId)
      await onCentre(centre, async (tx) => {
        expect(
          await tx.externalRef.findFirst({
            where: { centreId: centre.id, entityType: 'credit_balance', externalId: 'K' },
          }),
        ).toMatchObject({
          entityId: account?.id,
          lastBatchId: batchId,
        })
      })
    }, 90_000)

    it('an as_of past the cutover opens at the cutover: an expiry never starts later than the move', async () => {
      const { centre } = await load({ credit_balances: csv(CREDIT, 'K,10.00,2031-01-01') })
      const { entries } = await creditOf(centre, 'K')
      expect(entries[0]?.transaction.occurredAt).toEqual(new Date('2030-03-23T21:00:00.000Z'))
    }, 90_000)

    it('zero credit posts nothing, with no account and no ref, and reconciles', async () => {
      const { centre, batchId } = await load({ credit_balances: credit(['K', '0.00']) })

      const { profileId } = await creditOf(centre, 'K')
      expect(await accountOf(centre, profileId)).toBeNull()
      await onCentre(centre, async (tx) => {
        expect(await tx.ledgerEntry.count({ where: { centreId: centre.id } })).toBe(0)
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'credit_balance' } })).toBe(0)
      })
      const { lines } = await harness.verify(batchId)
      expect(differing(lines)).toEqual([])
    }, 90_000)

    it('negative is refused at check', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        folder({ ...CONFIG, credit_balances: credit(['K', '-1.00']) }),
      )
      expect(report.blockerCount).toBe(1)
      const row = await rowProblems(centre, batchId, 'credit_balances', 'K')
      expect(row?.problems).toEqual([expect.objectContaining({ code: 'CREDIT_NEGATIVE', severity: 'blocker' })])
    }, 60_000)

    it('a person of two source ids holds both on one account, and an identical re-run writes nothing', async () => {
      const same = { first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' }
      const customers = customersCsv({ id: 'K', ...same }, { id: 'K2', ...same }, L)
      const files = { customers, credit_balances: credit(['K', '100.00'], ['K2', '50.00']) }
      const { centre } = await load(files)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(15_000)
      expect(await equityOf(centre)).toBe(15_000)

      const again = await load(files, centre)
      expect(writesOf(again.result)).toBe(0)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(15_000)
      expect(differing((await harness.verify(again.batchId)).lines)).toEqual([])
    }, 180_000)
  })

  describe('debts: design §7.2, plan M30', () => {
    it('a debt with no booking is a new order, one imported line, a due part and a posting', async () => {
      const { centre } = await load({ debts: csv(DEBTS, debt('D1')) })

      const part = await partOf(centre, 'D1')
      expect(part).toMatchObject({ purpose: 'charge', amountMinor: 20_000, seq: DEBT_SEQ_FROM })
      expect(part.order.lines).toEqual([
        expect.objectContaining({
          kind: 'imported',
          amountMinor: 20_000,
          bookingId: null,
          label: 'Nezaplacená rezervace',
        }),
      ])
      expect(part.order.customerProfileId).toBe((await profileOf(db, centre.id, 'K')).id)
      expect(part.ledgerEntries).toEqual([
        expect.objectContaining({ transaction: { kind: 'opening_balance', actorKind: 'import' } }),
      ])
      expect(Number(part.ledgerEntries[0]?.amountMinor)).toBe(20_000)
      expect(await equityOf(centre)).toBe(-20_000)
      expect(await unbalancedOf(centre)).toBe(0)
    }, 90_000)

    it('a fee is a cancellation_fee line with the source label, never imported', async () => {
      const { centre } = await load({
        debts: csv(DEBTS, debt('D1', { kind: 'fee', label: 'Pozdní storno', amount: '50.00' })),
      })
      const part = await partOf(centre, 'D1')
      expect(part.purpose).toBe('fee')
      expect(part.order.lines).toEqual([
        expect.objectContaining({ kind: 'cancellation_fee', amountMinor: 5_000, label: 'Pozdní storno' }),
      ])
    }, 90_000)

    it('a charge on a past booking lives on its order, with no second line, so its total stands', async () => {
      const { centre } = await load({
        bookings: bookingsCsv(past('H')),
        debts: csv(DEBTS, debt('D1', { booking_id: 'H' })),
      })
      const stored = await bookingOf(db, centre.id, 'H')
      const part = await partOf(centre, 'D1')
      expect(part.orderId).toBe(stored.orderId)
      expect(stored.orderLines.map(({ kind, amountMinor }) => [kind, amountMinor])).toEqual([['imported', 30_000]])
      expect(part.ledgerEntries[0]?.bookingId).toBe(stored.id)
      expect(stored.order.status).toBe('open')
    }, 90_000)

    it('a cancelled past booking stays cancelled, and its order opens because it owes', async () => {
      const { centre } = await load({
        bookings: bookingsCsv(past('H', { status: 'cancelled' })),
        debts: csv(DEBTS, debt('D1', { booking_id: 'H', kind: 'fee', label: 'Storno' })),
      })
      const stored = await bookingOf(db, centre.id, 'H')
      expect(stored.status).toBe('cancelled')
      expect(stored.order.status).toBe('open')
    }, 90_000)

    it('a zero writes nothing, and reconciles', async () => {
      const { centre, batchId } = await load({ debts: csv(DEBTS, debt('D1', { amount: '0.00' })) })
      await onCentre(centre, async (tx) => {
        expect(await tx.orderDuePart.count({ where: { centreId: centre.id } })).toBe(0)
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'debt' } })).toBe(0)
      })
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])
    }, 90_000)

    it.each([
      ['a future booking, which owes for itself', booking('F', { paid_amount: '100.00' }), 'K'],
      ['the past booking of someone else', past('F', { customer_id: 'L' }), 'K'],
    ])(
      'a debt naming %s blocks',
      async (_name, row, customer) => {
        const centre = await freshCentre(db)
        const { batchId, report } = await harness.prepare(
          centre,
          folder({
            ...CONFIG,
            bookings: bookingsCsv(row),
            debts: csv(DEBTS, debt('D1', { booking_id: 'F', customer_id: customer })),
          }),
        )
        expect(report.blockerCount).toBe(1)
        expect((await rowProblems(centre, batchId, 'debts', 'D1'))?.problems).toEqual([
          expect.objectContaining({ code: 'DEBT_BOOKING_INVALID', column: 'booking_id', severity: 'blocker' }),
        ])
      },
      60_000,
    )

    it('a booking a later load finds played still owes for itself: a debt naming it blocks there too', async () => {
      const { centre } = await load({ bookings: bookingsCsv(booking('F', { paid_amount: '100.00' })) })
      const { batchId, report } = await harness.prepare(
        centre,
        folder({
          ...CONFIG,
          bookings: bookingsCsv(booking('F', { status: 'played', paid_amount: '100.00' })),
          debts: csv(DEBTS, debt('D1', { booking_id: 'F' })),
        }),
      )
      expect(report.blockerCount).toBeGreaterThanOrEqual(1)
      expect((await rowProblems(centre, batchId, 'debts', 'D1'))?.problems).toEqual([
        expect.objectContaining({ code: 'DEBT_BOOKING_INVALID' }),
      ])
    }, 120_000)

    it('a debt on a past booking is never taken for the charge a later load brings to that order', async () => {
      const first = {
        bookings: bookingsCsv(past('H', { order_id: 'O' })),
        debts: csv(DEBTS, debt('D1', { booking_id: 'H' })),
      }
      const { centre } = await load(first)
      await load(
        {
          bookings: bookingsCsv(past('H', { order_id: 'O' }), booking('F', { order_id: 'O', paid_amount: '100.00' })),
          debts: first.debts,
        },
        centre,
      )

      const stored = await bookingOf(db, centre.id, 'F')
      const parts = stored.order.dueParts.map(({ seq, purpose, amountMinor }) => [seq, purpose, amountMinor])
      expect(parts).toEqual([
        [1, 'charge', 30_000],
        [DEBT_SEQ_FROM, 'charge', 20_000],
      ])
      await onCentre(centre, async (tx) => {
        expect((await settlement.outstandingByBooking(tx, [stored.id])).get(stored.id)).toBe(20_000)
      })
      // 100 Kč paid in the old system, 200 Kč owed on the past booking.
      expect(await equityOf(centre)).toBe(10_000 - 20_000)
    }, 180_000)
  })

  describe('the identity: design §7.2, §8.4', () => {
    it('each row together: Σ migration_equity = Σ credit + Σ future settled − Σ debts, and verify is all zero', async () => {
      const centre = await freshCentre(db)
      const dir = folder({
        ...CONFIG,
        bookings: bookingsCsv(booking('F', { paid_amount: '120.00' }), past('H', { customer_id: 'L' })),
        credit_balances: credit(['K', '350.00'], ['L', '0.00']),
        debts: csv(
          DEBTS,
          debt('D1', { customer_id: 'L', booking_id: 'H', amount: '75.00' }),
          debt('D2', { amount: '25.00' }),
        ),
      })
      changeManifest(dir, { controlTotals: { totalCredit: '350.00', totalDebts: '100.00' } })
      const { batchId } = await harness.commitFolder(centre, dir)

      expect(await equityOf(centre)).toBe(35_000 + 12_000 - 10_000)
      expect(await unbalancedOf(centre)).toBe(0)
      const { lines, differences } = await harness.verify(batchId)
      expect(differing(lines)).toEqual([])
      expect(differences).toBe(0)
      const line = (check: string) => lines.find((row) => row.check === check)
      expect(line('credit_amount')).toMatchObject({ source: 35_000, expected: 35_000, found: 35_000 })
      expect(line('credit_control')).toMatchObject({ source: 35_000, expected: 35_000, found: 35_000 })
      expect(line('debts_amount')).toMatchObject({ source: 10_000, expected: 10_000, found: 10_000 })
      expect(line('debts_control')).toMatchObject({ source: 10_000, expected: 10_000, found: 10_000 })
      expect(line('equity_identity')).toMatchObject({ expected: 37_000, found: 37_000 })
    }, 120_000)

    it.each([
      ['an opening entry of a credit account', 'customer_credit', 'credit_per_account'],
      ['an opening entry of a debt', 'order', 'debts_per_row'],
    ] as const)(
      'catches %s tampered after commit',
      async (_name, kind, check) => {
        const { centre, batchId } = await load({
          credit_balances: credit(['K', '100.00']),
          debts: csv(DEBTS, debt('D1')),
        })
        await onCentre(centre, async (tx) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`
          await tx.$executeRaw`UPDATE ledger_entry SET amount_minor = amount_minor + 100
                               WHERE id = (SELECT e.id FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                                           WHERE e.centre_id = ${centre.id}::uuid AND a.kind::text = ${kind} LIMIT 1)`
        })
        const { lines } = await harness.verify(batchId)
        expect(differing(lines).map((row) => row.check)).toContain(check)
      },
      120_000,
    )
  })

  describe('a re-run: design §5.3, §7.2', () => {
    it('credit: a delta while only opening entries, up and down, and the sum stays the figure of the source', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']) })

      const up = await load({ credit_balances: credit(['K', '130.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(13_000)
      expect((await creditOf(centre, 'K')).entries.map((entry) => Number(entry.amountMinor))).toEqual([-10_000, -3_000])
      expect(differing((await harness.verify(up.batchId)).lines)).toEqual([])

      const down = await load({ credit_balances: credit(['K', '40.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(4_000)
      expect(await equityOf(centre)).toBe(4_000)
      expect(differing((await harness.verify(down.batchId)).lines)).toEqual([])

      const same = await load({ credit_balances: credit(['K', '40.00']) }, centre)
      expect(writesOf(same.result)).toBe(0)
    }, 240_000)

    it('credit: down to zero keeps the ref, and a later figure is a delta again', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']) })
      await load({ credit_balances: credit(['K', '0.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(0)
      await load({ credit_balances: credit(['K', '25.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(2_500)
      expect(await equityOf(centre)).toBe(2_500)
    }, 240_000)

    it('credit: another as_of with the same sum posts nothing and needs nothing, also once spent', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']) })
      const { profileId } = await creditOf(centre, 'K')
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: LedgerTransactionKind.credit_expiry,
          actor: { kind: ActorKind.system, staffId: null },
          occurredAt: new Date('2030-03-24T00:00:00.000Z'),
          entries: creditExpiryEntries(profileId, 1_000),
        }),
      )
      const { batchId, report } = await harness.prepare(
        centre,
        folder({ ...CONFIG, credit_balances: csv(CREDIT, 'K,100.00,2030-03-22') }),
      )
      expect(report.blockerCount).toBe(0)
      const result = await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      expect(result.steps.find((step) => step.file === 'credit_balances')).toMatchObject({ inserted: 0, refs: 1 })
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(9_000)
    }, 180_000)

    it('credit: a delta refused once any other entry stands on the account', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']) })
      const { profileId } = await creditOf(centre, 'K')
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: LedgerTransactionKind.credit_expiry,
          actor: { kind: ActorKind.system, staffId: null },
          occurredAt: new Date('2030-03-24T00:00:00.000Z'),
          entries: creditExpiryEntries(profileId, 1_000),
        }),
      )
      const { batchId, report } = await harness.prepare(
        centre,
        folder({ ...CONFIG, credit_balances: credit(['K', '130.00']) }),
      )
      expect(report.blockerCount).toBe(1)
      const row = await rowProblems(centre, batchId, 'credit_balances', 'K')
      expect(row?.plan).toBeNull()
      expect(row?.problems).toEqual([
        expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD', severity: 'blocker', column: null }),
      ])
    }, 120_000)

    it('credit: a spend between the check and the commit fails the run, and the next check says so by row', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']) })
      const { profileId } = await creditOf(centre, 'K')
      const dir = folder({ ...CONFIG, credit_balances: credit(['K', '130.00']) })
      const { batchId, report } = await harness.prepare(centre, dir)
      expect(report.blockerCount).toBe(0)
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: LedgerTransactionKind.credit_expiry,
          actor: { kind: ActorKind.system, staffId: null },
          occurredAt: new Date('2030-03-24T00:00:00.000Z'),
          entries: creditExpiryEntries(profileId, 1_000),
        }),
      )
      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'CHUNK_FAILED' })
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(9_000)
      const again = await harness.check({ batchId, outDir: harness.outDir })
      expect(again.blockerCount).toBe(1)
    }, 180_000)

    it('credit: a person of two source ids: a change blocks unless the file names both', async () => {
      const same = { first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' }
      const customers = customersCsv({ id: 'K', ...same }, { id: 'K2', ...same }, L)
      const { centre } = await load({ customers, credit_balances: credit(['K', '100.00'], ['K2', '50.00']) })

      const named = await harness.prepare(
        centre,
        folder({ ...CONFIG, customers, credit_balances: credit(['K', '120.00']) }),
      )
      expect(named.report.blockerCount).toBe(1)
      expect((await rowProblems(centre, named.batchId, 'credit_balances', 'K'))?.problems).toEqual([
        expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD' }),
      ])

      await load({ customers, credit_balances: credit(['K', '120.00'], ['K2', '50.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(17_000)
      expect(await equityOf(centre)).toBe(17_000)
    }, 240_000)

    it('credit: a new source id beside one already held adds its own figure, and a change of the old one still reads right', async () => {
      const same = { first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' }
      const customers = customersCsv({ id: 'K', ...same }, { id: 'K2', ...same }, L)
      const { centre } = await load({ customers, credit_balances: credit(['K', '100.00']) })
      await load({ customers, credit_balances: credit(['K', '110.00'], ['K2', '50.00']) }, centre)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(16_000)
      expect(await equityOf(centre)).toBe(16_000)
    }, 180_000)

    it('debt: a delta while only opening entries, up and down, the part and the line following', async () => {
      const { centre } = await load({ debts: csv(DEBTS, debt('D1')) })

      const up = await load({ debts: csv(DEBTS, debt('D1', { amount: '250.00', label: 'Nově' })) }, centre)
      let part = await partOf(centre, 'D1')
      expect(part.amountMinor).toBe(25_000)
      expect(part.order.lines[0]).toMatchObject({ amountMinor: 25_000, label: 'Nově' })
      expect(part.ledgerEntries.map((entry) => Number(entry.amountMinor))).toEqual([20_000, 5_000])
      expect(await equityOf(centre)).toBe(-25_000)
      expect(differing((await harness.verify(up.batchId)).lines)).toEqual([])

      await load({ debts: csv(DEBTS, debt('D1', { amount: '10.00', label: 'Nově' })) }, centre)
      part = await partOf(centre, 'D1')
      expect(part.amountMinor).toBe(1_000)
      expect(await equityOf(centre)).toBe(-1_000)
      const same = await load({ debts: csv(DEBTS, debt('D1', { amount: '10.00', label: 'Nově' })) }, centre)
      expect(writesOf(same.result)).toBe(0)
    }, 300_000)

    it('debt: a delta refused once paid; the same amount with another date moves only the date', async () => {
      const { centre } = await load({ debts: csv(DEBTS, debt('D1')) })
      const part = await partOf(centre, 'D1')
      await onCentre(centre, (tx) =>
        postLedger(tx, {
          kind: LedgerTransactionKind.payment,
          actor: { kind: ActorKind.system, staffId: null },
          occurredAt: new Date('2030-03-24T00:00:00.000Z'),
          entries: paymentEntries({ tender: Tender.cash, amountMinor: 5_000, roundingMinor: 0 }, [
            { orderId: part.orderId, orderDuePartId: part.id, bookingId: null, amountMinor: 5_000 },
          ]),
        }),
      )
      const refused = await harness.prepare(
        centre,
        folder({ ...CONFIG, debts: csv(DEBTS, debt('D1', { amount: '250.00' })) }),
      )
      expect(refused.report.blockerCount).toBe(1)
      expect((await rowProblems(centre, refused.batchId, 'debts', 'D1'))?.problems).toEqual([
        expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD' }),
      ])

      await load({ debts: csv(DEBTS, debt('D1', { due_at: '2030-03-01T12:00' })) }, centre)
      expect((await partOf(centre, 'D1')).dueAt).toEqual(new Date('2030-03-01T11:00:00.000Z'))
    }, 240_000)

    it.each([
      ['its kind', { kind: 'fee' }],
      ['who owes it', { customer_id: 'L' }],
      ['the booking it names', { booking_id: 'H' }],
    ])(
      'debt: %s cannot follow, whatever the amount',
      async (_name, cells) => {
        const { centre } = await load({ bookings: bookingsCsv(past('H')), debts: csv(DEBTS, debt('D1')) })
        const { batchId, report } = await harness.prepare(
          centre,
          folder({ ...CONFIG, bookings: bookingsCsv(past('H')), debts: csv(DEBTS, debt('D1', cells)) }),
        )
        expect(report.blockerCount).toBeGreaterThanOrEqual(1)
        expect((await rowProblems(centre, batchId, 'debts', 'D1'))?.problems).toEqual(
          expect.arrayContaining([expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD' })]),
        )
      },
      120_000,
    )

    it('money gone from a full export blocks: DELETED_MONEY_ROW', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']), debts: csv(DEBTS, debt('D1')) })
      const dir = folder({ ...CONFIG, credit_balances: credit(['L', '5.00']), debts: csv(DEBTS, debt('D2')) })
      changeManifest(dir, { fullExport: true })
      const { report } = await harness.prepare(centre, dir)
      expect(report.blockerCount).toBeGreaterThanOrEqual(2)
    }, 120_000)
  })

  describe('reads, payment and refund, on a centre that went live', () => {
    const url = (path: string) => centreUrl('jih', path)
    const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
    const post = (path: string, body: object, identity: TestUsername = 'test-reception') =>
      request(app.getHttpServer()).post(path).set(getAuthHeader(identity)).send(body)
    const panel = async (id: string) => {
      const res = await request(app.getHttpServer())
        .get(url(`${RECEPTION_BOOKINGS}/${id}`))
        .set(getAuthHeader('test-reception-refund'))
      expect(res.status).toBe(200)
      return res.body as {
        status: string
        version: number
        actions: {
          cancel: {
            feeMinor: number
            refundMinor: number
            refundSplit: Record<'gatewayMinor' | 'cashMinor' | 'creditMinor' | 'importedMinor', number>
          }
        }
      }
    }
    const cardOf = (id: string) => url(`/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, id)}`)
    let jih: FreshCentre
    let n = 0

    /** A customer of her own each time, on jih: her debts and credit are nobody else's test. */
    const importToJih = async (
      rows: readonly Record<string, string>[],
      files: (customer: string) => Readonly<Record<string, string>>,
    ) => {
      n += 1
      const customer = `P${String(n)}`
      await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
      await harness.commitFolder(
        jih,
        folder({
          activities: ACTIVITIES,
          resources: RESOURCES,
          customers: customersCsv({ id: customer, first_name: 'Jana', last_name: 'Modelová' }),
          ...(rows.length === 0
            ? {}
            : {
                bookings: bookingsCsv(
                  ...rows.map((row) => ({ ...row, id: `${row.id ?? ''}-${String(n)}`, customer_id: customer })),
                ),
              }),
          ...files(customer),
        }),
        'money',
      )
      await db.centre.update({ where: { id: JIH }, data: { status: 'active' } })
      return { customer, profile: await profileOf(db, JIH, customer, 'money'), suffix: String(n) }
    }

    beforeAll(async () => {
      const staff = await inCentre(db, JIH, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { role: 'centre_admin' }, select: { id: true } }),
      )
      jih = { id: JIH, slug: 'jih', staffId: staff.id }
      await completeCompany(db, JIH)
      await onJih(async (tx) => {
        await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(JIH, 2030), skipDuplicates: true })
        await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(JIH, 2031), skipDuplicates: true })
      })
    })

    afterAll(async () => {
      await db.centre.update({ where: { id: JIH }, data: { status: 'active' } })
    })

    it('a past order owes nothing; its debt counts in owedPastDue, blocks online booking and reads on the card', async () => {
      const { profile } = await importToJih(
        [past('A', { starts_at: '2030-03-02T08:00', ends_at: '2030-03-02T09:00' })],
        () => ({}),
      )
      await onJih(async (tx) => {
        expect(await settlement.owedPastDue(tx, profile.id, new Date('2031-01-01T00:00:00.000Z'))).toBe(0)
      })

      const owes = await importToJih(
        [past('B', { starts_at: '2030-03-02T09:00', ends_at: '2030-03-02T10:00' })],
        (customer) => ({
          debts: csv(
            DEBTS,
            debt(`D-${customer}`, {
              customer_id: customer,
              booking_id: `B-${String(n)}`,
              amount: '150.00',
              due_at: '2030-02-28T23:59',
            }),
            debt(`F-${customer}`, { customer_id: customer, amount: '50.00', kind: 'fee', label: 'Pozdní storno' }),
            debt(`C-${customer}`, { customer_id: customer, amount: '25.00', label: 'Stará pohledávka' }),
          ),
        }),
      )
      const now = new Date('2030-03-24T08:00:00.000Z')
      await onJih(async (tx) => {
        expect(await settlement.owedPastDue(tx, owes.profile.id, now)).toBe(22_500)
      })
      const eligibility = app.get(BookingEligibilityService, { strict: false })
      await onJih(async (tx) => {
        expect(await eligibility.blockOf(tx, owes.profile.id, now)).toEqual({ reason: 'debt', owedMinor: 22_500 })
      })

      freezeDate('2030-03-24T08:00:00.000Z')
      const card = await request(app.getHttpServer())
        .get(cardOf(owes.profile.id))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(card.body.debt.owedMinor).toBe(22_500)
      expect(
        (
          card.body.debt.items as {
            kind: string
            label: string | null
            outstandingMinor: number
            bookingId: string | null
          }[]
        )
          .map(({ kind, label, outstandingMinor }) => [kind, label, outstandingMinor])
          .sort((a, b) => Number(a[2]) - Number(b[2])),
      ).toEqual([
        ['charge', 'Stará pohledávka', 2_500],
        ['cancellation_fee', 'Pozdní storno', 5_000],
        ['charge', null, 15_000],
      ])
    }, 240_000)

    it('an imported debt can be paid at the desk and written off', async () => {
      const { customer, profile } = await importToJih([], (id) => ({
        debts: csv(
          DEBTS,
          debt(`P-${id}`, { customer_id: id, amount: '80.00' }),
          debt(`W-${id}`, { customer_id: id, amount: '20.00', kind: 'fee', label: 'Poplatek' }),
        ),
      }))
      const paid = await partOf(jih, `P-${customer}`)
      const off = await partOf(jih, `W-${customer}`)
      freezeDate('2030-03-24T08:00:00.000Z')

      await post(url(`/${RECEPTION_PAYMENTS_PATH}`), {
        clientRequestId: randomUUID(),
        items: [{ duePartId: paid.id, bookingId: null, amountMinor: 8_000 }],
        tenders: [{ tender: 'card_terminal', amountMinor: 8_000 }],
      }).expect(201)
      await post(
        url(`/${DUE_PARTS_PATH}/${off.id}/${WRITE_OFF_PATH}`),
        { reason: 'bad_debt' },
        'test-centre-admin',
      ).expect(204)

      await onJih(async (tx) => {
        expect(await settlement.owedPastDue(tx, profile.id, new Date('2030-03-24T08:00:00.000Z'))).toBe(0)
      })
    }, 180_000)

    it('refund of an imported settlement goes to credit: paymentId null, accepted, and the preview says why', async () => {
      const { suffix, profile } = await importToJih(
        [booking('R', { starts_at: '2030-04-02T10:00', ends_at: '2030-04-02T11:00' })],
        () => ({}),
      )
      const paid = await bookingOf(db, JIH, `R-${suffix}`, 'money')
      freezeDate('2030-03-28T08:30:00.000Z')
      const before = await panel(paid.id)
      expect(before.actions.cancel.refundSplit).toMatchObject({
        cashMinor: 0,
        gatewayMinor: 0,
        creditMinor: 30_000,
        importedMinor: 30_000,
      })

      const res = await post(
        url(`${RECEPTION_BOOKINGS}/${paid.id}/${CANCEL_PATH}`),
        {
          expectedFeeMinor: before.actions.cancel.feeMinor,
          expectedVersion: 0,
          refund: { target: 'original_method', reason: 'customer_request' },
        },
        'test-reception-refund',
      )
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })

      await onJih(async (tx) => {
        expect(await tx.refund.findMany({ where: { bookingId: paid.id } })).toEqual([
          expect.objectContaining({
            paymentId: null,
            target: 'credit',
            tender: null,
            status: 'accepted',
            amountMinor: 30_000,
          }),
        ])
        expect(await settlement.creditAvailable(tx, profile.id, new Date('2030-03-28T08:30:00.000Z'))).toBe(30_000)
      })
    }, 180_000)

    it('a booking paid partly imported, partly native refunds each its own way', async () => {
      const { suffix } = await importToJih(
        [booking('M', { starts_at: '2030-04-03T10:00', ends_at: '2030-04-03T11:00', paid_amount: '100.00' })],
        () => ({}),
      )
      const mixed = await bookingOf(db, JIH, `M-${suffix}`, 'money')
      const [part] = mixed.order.dueParts
      if (!part) throw new Error('No charge part')
      freezeDate('2030-03-28T08:30:00.000Z')
      await post(url(`/${RECEPTION_PAYMENTS_PATH}`), {
        clientRequestId: randomUUID(),
        items: [{ duePartId: part.id, bookingId: mixed.id, amountMinor: 20_000 }],
        tenders: [{ tender: 'card_terminal', amountMinor: 20_000 }],
      }).expect(201)

      const before = await panel(mixed.id)
      expect(before.actions.cancel.refundSplit).toMatchObject({ creditMinor: 10_000, importedMinor: 10_000 })
      const res = await post(
        url(`${RECEPTION_BOOKINGS}/${mixed.id}/${CANCEL_PATH}`),
        {
          expectedFeeMinor: before.actions.cancel.feeMinor,
          expectedVersion: before.version,
          refund: { target: 'original_method', reason: 'customer_request' },
        },
        'test-reception-refund',
      )
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })

      const refunds = await onJih((tx) =>
        tx.refund.findMany({ where: { bookingId: mixed.id }, orderBy: { id: 'asc' } }),
      )
      expect(
        refunds
          .map(({ paymentId, target, status, amountMinor }) => [paymentId === null, target, status, amountMinor])
          .sort(),
      ).toEqual([
        [false, 'original_method', 'accepted', 20_000],
        [true, 'credit', 'accepted', 10_000],
      ])
    }, 180_000)
  })

  describe('erasure and merge: design §10.3, §10.4', () => {
    it('an erasure takes the credit and debt refs: nothing is left that names the source', async () => {
      const { centre } = await load({ credit_balances: credit(['K', '100.00']), debts: csv(DEBTS, debt('D1')) })
      await load({ credit_balances: credit(['K', '0.00']), debts: csv(DEBTS, debt('D1', { amount: '0.00' })) }, centre)
      const { profileId } = await creditOf(centre, 'K')

      await eraseProfile(app as INestApplicationContext, harness, centre.id, profileId)

      await onCentre(centre, async (tx) => {
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'credit_balance' } })).toBe(0)
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'debt' } })).toBe(0)
      })
      const dir = folder({
        ...CONFIG,
        credit_balances: credit(['K', '250.00'], ['L', '10.00']),
        debts: csv(DEBTS, debt('D2')),
      })
      changeManifest(dir, { controlTotals: { totalCredit: '260.00', totalDebts: '200.00' } })
      const { batchId } = await harness.commitFolder(centre, dir)

      const { lines } = await harness.verify(batchId)
      expect(differing(lines)).toEqual([])
      const line = (check: string) => lines.find((row) => row.check === check)
      expect(line('credit_of_erased')).toMatchObject({ source: 25_000, skipped: 25_000, difference: 0 })
      expect(line('credit_control')).toMatchObject({ source: 26_000, skipped: 25_000, expected: 1_000, found: 1_000 })
      expect(line('debts_control')).toMatchObject({ source: 20_000, skipped: 20_000, expected: 0, found: 0 })
    }, 300_000)

    it('credit survives a merge onto the survivor; verify still agrees, and a change after it blocks', async () => {
      const { centre, batchId } = await load({
        credit_balances: credit(['K', '100.00'], ['L', '30.00']),
        debts: csv(DEBTS, debt('D1', { customer_id: 'L' })),
      })
      const survivor = await profileOf(db, centre.id, 'K')
      const duplicate = await profileOf(db, centre.id, 'L')

      await mergeProfiles(db, centre.id, survivor.id, duplicate.id)
      const input = {
        survivorId: survivor.id,
        duplicateId: duplicate.id,
        survivorPersonId: survivor.id,
        duplicatePersonId: duplicate.id,
        now: new Date('2030-03-24T00:00:00.000Z'),
        actorAccountId: survivor.id,
      }
      await onCentre(centre, async (tx) => {
        await new LedgerProfileMerge().merge(tx, input)
        await tx.order.updateMany({
          where: { customerProfileId: duplicate.id },
          data: { customerProfileId: survivor.id },
        })
      })

      expect((await creditOf(centre, 'K')).balanceMinor).toBe(13_000)
      await onCentre(centre, async (tx) => {
        expect(await settlement.owedPastDue(tx, survivor.id, new Date('2030-03-24T08:00:00.000Z'))).toBe(20_000)
      })
      expect(differing((await harness.verify(batchId)).lines)).toEqual([])

      const unchanged = await load(
        {
          credit_balances: credit(['K', '100.00'], ['L', '30.00']),
          debts: csv(DEBTS, debt('D1', { customer_id: 'L' })),
        },
        centre,
      )
      expect(writesOf(unchanged.result)).toBe(0)
      expect((await creditOf(centre, 'K')).balanceMinor).toBe(13_000)

      const changed = await harness.prepare(centre, folder({ ...CONFIG, credit_balances: credit(['L', '40.00']) }))
      expect(changed.report.blockerCount).toBe(1)
      expect((await rowProblems(centre, changed.batchId, 'credit_balances', 'L'))?.problems).toEqual([
        expect.objectContaining({ code: 'MONEY_CHANGED_AFTER_LOAD' }),
      ])
    }, 300_000)
  })
})
