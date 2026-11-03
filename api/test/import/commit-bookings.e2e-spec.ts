import { INestApplication, INestApplicationContext } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { CANCEL_PATH, CHECK_IN_PATH, MOVE_PATH, MOVE_PREVIEW_PATH } from '../../src/booking/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb } from '../../src/import/db/import-db.service'
import { DEBT_SEQ_FROM } from '../../src/import/steps/booking-mapping'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows } from '../../src/sales/billing/default-number-series'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { createTestApp } from '../create-app'
import { completeCompany } from '../payments/product-desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { stagedRows } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  loadableFixture,
  profileOf,
} from '../utils/import-commit.utils'

const ACTIVITIES = csv(
  'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
  'SQ,Squash,1,30,30,120,30;60,14,false',
)
const RESOURCES = csv(
  'id,name,activity_id,sort_order,surface,indoor,floodlights',
  'K4,Kurt 4,SQ,1,carpet,true,false',
  'K5,Kurt 5,SQ,2,carpet,true,false',
)
const PROVIDERS = csv('id,name,mark,activity_id,minutes_per_card', 'BEN,Benefit Testov,BT,SQ,30')
const CUSTOMERS = customersCsv(
  { id: 'K', first_name: 'Jana', last_name: 'Modelová', email: 'jana.modelova@example.com' },
  { id: 'L', first_name: 'Eva', last_name: 'Vzorová', email: 'eva.vzorova@example.com' },
)
const CONFIG = { activities: ACTIVITIES, resources: RESOURCES, customers: CUSTOMERS }

/** After the harness's cutover, 2030-03-23 22:00 at +01:00. A Tuesday, so no seeded closure. */
const FUTURE_DAY = '2030-03-26'
const PAST_DAY = '2030-03-10'
/** Half an hour before a 10:00 booking at jih: check-in opens an hour before. */
const THEN = `${FUTURE_DAY}T08:30:00.000Z`
const AMOUNT_MINOR = 30_000
const PAID_MINOR = 10_000
const JIH = CENTRE_IDS.jih
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
const KURT_5 = 'ca7a0000-0000-4000-8000-000000020005'
const DESK_QUOTE = `/${PRICING_PATH}/${DESK_QUOTES_PATH}`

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

/** Data migration design §8.1, §7.1–§7.3, §17.2, §20 cases 1–3, plan review focus 8, 9: what a booking becomes. */
describe('Commit: bookings, visits and past payments', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const onCentre = <T>(centre: { id: string }, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    inCentre(db, centre.id, fn)

  const loaded = async (rows: readonly Record<string, string>[], files: Readonly<Record<string, string>> = {}) => {
    const centre = await freshCentre(db)
    const commit = await harness.commitFolder(
      centre,
      harness.folder({ ...CONFIG, bookings: bookingsCsv(...rows), ...files }),
    )
    return { centre, ...commit }
  }

  /** Every transaction of the centre, summed: the deferred trigger holds them to 0, and this says so of what is there. */
  const ledgerOf = (centre: { id: string }) =>
    onCentre(centre, async (tx) => {
      const [row] = await tx.$queryRawUnsafe<{ transactions: number; unbalanced: number; equity: number }[]>(
        `SELECT (SELECT count(*)::int FROM ledger_transaction WHERE centre_id = $1::uuid) AS transactions,
                (SELECT count(*)::int FROM (SELECT transaction_id FROM ledger_entry WHERE centre_id = $1::uuid GROUP BY 1
                                            HAVING sum(amount_minor) <> 0) t) AS unbalanced,
                (SELECT coalesce(sum(e.amount_minor), 0)::int FROM ledger_entry e
                 JOIN ledger_account a ON a.id = e.account_id
                 WHERE a.kind = 'migration_equity' AND e.centre_id = $1::uuid) AS equity`,
        centre.id,
      )
      return row
    })

  const entriesOf = (centre: { id: string }, bookingId: string) =>
    onCentre(centre, (tx) =>
      tx.ledgerEntry.findMany({
        where: { bookingId },
        select: { amountMinor: true, orderDuePartId: true, transaction: { select: { kind: true, actorKind: true } } },
        orderBy: { id: 'asc' },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    harness = commitHarness(app as INestApplicationContext, db)
  }, 180_000)

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  describe('the mapping of design §8.1', () => {
    it.each([
      ['played', past, {}, 'completed', 'imported_history', false],
      ['no_show', past, { status: 'no_show' }, 'no_show', 'imported_history', false],
      ['cancelled in the past', past, { status: 'cancelled' }, 'cancelled', 'imported_history', false],
      ['cancelled in the future', booking, { status: 'cancelled' }, 'cancelled', 'imported_history', false],
      ['future and paid in full', booking, {}, 'confirmed_paid', 'imported', false],
      ['future and not paid in full', booking, { paid_amount: '100.00' }, 'confirmed_unpaid', 'imported', true],
      [
        'under way at the cutover',
        booking,
        { starts_at: '2030-03-23T21:00', ends_at: '2030-03-23T22:30' },
        'confirmed_paid',
        'imported',
        false,
      ],
    ] as const)(
      '%s',
      async (_name, row, cells, status, origin, payLater) => {
        const { centre } = await loaded([row('R', cells)])
        const stored = await bookingOf(db, centre.id, 'R')
        expect(stored).toMatchObject({
          status,
          origin,
          payLater,
          source: 'desk',
          createdByStaffId: null,
          pricingTrace: null,
          version: 0,
          holdExpiresAt: null,
        })
        expect(stored.createdAt).toEqual(new Date('2029-12-01T08:00:00.000Z'))
      },
      90_000,
    )

    it('a past upcoming and a future played block at check', async () => {
      const centre = await freshCentre(db)
      const { report } = await harness.prepare(
        centre,
        harness.folder({
          ...CONFIG,
          bookings: bookingsCsv(past('A', { status: 'upcoming' }), booking('B', { status: 'played' })),
        }),
      )
      expect(report.blockerCount).toBe(2)
    }, 60_000)

    it('on hold does not move, and no booking is ever held', async () => {
      const { centre, report } = await loaded([past('H', { status: 'on_hold', paid_amount: '' })])
      expect(report.skipCount).toBe(1)
      await onCentre(centre, async (tx) => {
        expect(await tx.booking.count({ where: { centreId: centre.id } })).toBe(0)
      })
    }, 60_000)

    it('a booking in the order of another customer blocks at check, when it is still to come', async () => {
      const centre = await freshCentre(db)
      const { report } = await harness.prepare(
        centre,
        harness.folder({
          ...CONFIG,
          bookings: bookingsCsv(booking('A', { order_id: 'O' }), past('B', { order_id: 'O', customer_id: 'L' })),
        }),
      )
      expect(report.blockerCount).toBe(1)
      const pastOnly = await freshCentre(db)
      const allowed = await harness.prepare(
        pastOnly,
        harness.folder({
          ...CONFIG,
          bookings: bookingsCsv(past('A', { order_id: 'O' }), past('B', { order_id: 'O', customer_id: 'L' })),
        }),
      )
      expect(allowed.report.blockerCount).toBe(0)
    }, 60_000)

    it('an amount the order line cannot hold blocks at check instead of failing a chunk at midnight', async () => {
      const centre = await freshCentre(db)
      const { report } = await harness.prepare(
        centre,
        harness.folder({ ...CONFIG, bookings: bookingsCsv(booking('A', { amount: '1000000.01' })) }),
      )
      expect(report.blockerCount).toBe(1)
    }, 60_000)

    it('what is written once per booking: order, line, participant, event, policies, and no strike', async () => {
      const { centre, batchId } = await loaded([
        past('H', { vat_bp: '1200', label: 'Hodina', channel: 'online' }),
        booking('F', { channel: 'online' }),
      ])
      const history = await bookingOf(db, centre.id, 'H')
      const future = await bookingOf(db, centre.id, 'F')
      const profile = await profileOf(db, centre.id, 'K')
      const self = profile.people.find(({ relation }) => relation === 'self')

      expect(history.orderLines).toEqual([
        expect.objectContaining({
          kind: 'imported',
          quantity: 1,
          unitPriceMinor: AMOUNT_MINOR,
          amountMinor: AMOUNT_MINOR,
          vatRateBp: 1200,
          label: 'Hodina',
          revision: 0,
        }),
      ])
      expect(future.orderLines).toEqual([expect.objectContaining({ vatRateBp: 2100, label: null })])
      for (const row of [history, future]) {
        expect(row.source).toBe('online')
        expect(row.bookerProfileId).toBe(profile.id)
        expect(row.participants.map(({ personId }) => personId)).toEqual([self?.id])
        expect(row.events).toEqual([
          expect.objectContaining({
            kind: 'created',
            actorKind: 'import',
            actorAccountId: null,
            limitStrike: false,
            toStatus: row.status,
            details: { batchId },
            createdAt: new Date('2029-12-01T08:00:00.000Z'),
          }),
        ])
        expect(row.order).toMatchObject({ customerProfileId: profile.id, createdByStaffId: null, currency: 'CZK' })
      }
      await onCentre(centre, async (tx) => {
        const current = await tx.cancellationPolicy.findFirstOrThrow({
          where: { centreId: centre.id, archivedAt: null },
        })
        expect(future.cancellationPolicyId).toBe(current.id)
        const archived = await tx.cancellationPolicy.findUniqueOrThrow({
          where: { id: history.cancellationPolicyId },
          include: { tiers: true },
        })
        expect(archived.archivedAt).not.toBeNull()
        expect(archived.tiers).toEqual([])
      })
    }, 90_000)

    it('one archived policy per centre, whatever the number of batches', async () => {
      const { centre } = await loaded([past('H')])
      await harness.commitFolder(centre, harness.folder({ ...CONFIG, bookings: bookingsCsv(past('H2')) }))
      await onCentre(centre, async (tx) => {
        expect(await tx.cancellationPolicy.count({ where: { centreId: centre.id, archivedAt: { not: null } } })).toBe(1)
      })
    }, 90_000)

    it('no qr token equals a source value, every token is its own, none sits in staging', async () => {
      const { centre, batchId } = await loaded([past('H'), booking('F')])
      const first = await bookingOf(db, centre.id, 'H')
      const second = await bookingOf(db, centre.id, 'F')
      expect(first.qrToken).toMatch(/^[\w-]{43}$/)
      expect(first.qrToken).not.toBe(second.qrToken)
      const staged = JSON.stringify(await stagedRows(db, centre.id, batchId))
      expect(staged).not.toContain(first.qrToken)
      expect(staged).not.toContain(second.qrToken)
    }, 90_000)
  })

  describe('money', () => {
    it('a history row owes 0 and writes no due part, no posting', async () => {
      const { centre } = await loaded([past('H', { paid_amount: '0.00' })])
      const stored = await bookingOf(db, centre.id, 'H')
      expect(stored.order.dueParts).toEqual([])
      expect(await entriesOf(centre, stored.id)).toEqual([])
      expect(await ledgerOf(centre)).toEqual({ transactions: 0, unbalanced: 0, equity: 0 })
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      await onCentre(centre, async (tx) => {
        expect(await settlement.owedPastDue(tx, stored.bookerProfileId, new Date('2031-01-01T00:00:00Z'))).toBe(0)
      })
    }, 60_000)

    it('a paid future booking: charge, then settlement by part and booking, as the import, at the cutover', async () => {
      const { centre } = await loaded([booking('F')])
      const stored = await bookingOf(db, centre.id, 'F')
      const [part] = stored.order.dueParts
      expect(part).toMatchObject({
        seq: 1,
        purpose: 'charge',
        amountMinor: AMOUNT_MINOR,
        dueAt: new Date('2030-03-26T10:00:00.000Z'),
      })
      const share = BigInt(AMOUNT_MINOR)
      expect(await entriesOf(centre, stored.id)).toEqual([
        { amountMinor: share, orderDuePartId: part?.id, transaction: { kind: 'order_charge', actorKind: 'import' } },
        {
          amountMinor: 0n - share,
          orderDuePartId: part?.id,
          transaction: { kind: 'imported_settlement', actorKind: 'import' },
        },
      ])
      await onCentre(centre, async (tx) => {
        const occurred = await tx.ledgerTransaction.findMany({
          where: { centreId: centre.id },
          select: { occurredAt: true, actorStaffId: true },
        })
        expect(occurred).toEqual(
          occurred.map(() => ({ occurredAt: new Date('2030-03-23T21:00:00.000Z'), actorStaffId: null })),
        )
      })
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      await onCentre(centre, async (tx) => {
        expect((await settlement.settledByBooking(tx, [stored.id])).get(stored.id)).toBe(AMOUNT_MINOR)
      })
      expect(await ledgerOf(centre)).toEqual({ transactions: 2, unbalanced: 0, equity: AMOUNT_MINOR })
    }, 60_000)

    it('an unpaid future booking reads owed at its end, and not before', async () => {
      const { centre } = await loaded([booking('F', { paid_amount: '100.00' })])
      const stored = await bookingOf(db, centre.id, 'F')
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      await onCentre(centre, async (tx) => {
        const profile = stored.bookerProfileId
        expect(await settlement.owedPastDue(tx, profile, new Date('2030-03-26T09:59:00.000Z'))).toBe(0)
        expect(await settlement.owedPastDue(tx, profile, new Date('2030-03-26T10:00:01.000Z'))).toBe(
          AMOUNT_MINOR - PAID_MINOR,
        )
      })
      expect(await ledgerOf(centre)).toEqual({ transactions: 2, unbalanced: 0, equity: PAID_MINOR })
    }, 60_000)

    it('a mixed order: the charge part and the postings are its future lines only', async () => {
      const { centre } = await loaded([
        past('H', { order_id: 'O' }),
        booking('F', { order_id: 'O', amount: '100.00', paid_amount: '0.00' }),
      ])
      const history = await bookingOf(db, centre.id, 'H')
      const future = await bookingOf(db, centre.id, 'F')
      expect(history.orderId).toBe(future.orderId)
      expect(future.order.dueParts).toEqual([expect.objectContaining({ amountMinor: PAID_MINOR, purpose: 'charge' })])
      expect(await entriesOf(centre, history.id)).toEqual([])
      expect((await entriesOf(centre, future.id)).map(({ amountMinor }) => amountMinor)).toEqual([BigInt(PAID_MINOR)])
      expect(future.order.status).toBe('open')
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      await onCentre(centre, async (tx) => {
        expect(await settlement.owedPastDue(tx, future.bookerProfileId, new Date('2031-01-01T00:00:00Z'))).toBe(
          PAID_MINOR,
        )
      })
    }, 60_000)

    it('one order, two courts, spanning chunks: one order, one charge part of both, each share on its booking', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          ...CONFIG,
          bookings: bookingsCsv(
            booking('A', { order_id: 'O', paid_amount: '0.00' }),
            booking('B', { order_id: 'O', resource_id: 'K5', ends_at: `${FUTURE_DAY}T12:00` }),
          ),
        }),
      )
      const stepsModule = await import('../../src/import/commit/chunks')
      const chunks = jest.spyOn(stepsModule, 'chunkRanges').mockImplementation((from, to, size) => {
        const ranges = []
        for (let at = from; at <= to; at += 1) ranges.push({ from: at, to: at })
        return size === undefined ? ranges : [{ from, to }]
      })
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      chunks.mockRestore()

      const first = await bookingOf(db, centre.id, 'A')
      const second = await bookingOf(db, centre.id, 'B')
      expect(first.orderId).toBe(second.orderId)
      expect(second.order.dueParts).toEqual([
        expect.objectContaining({
          amountMinor: 2 * AMOUNT_MINOR,
          dueAt: new Date('2030-03-26T11:00:00.000Z'),
        }),
      ])
      expect(await ledgerOf(centre)).toEqual({ transactions: 3, unbalanced: 0, equity: AMOUNT_MINOR })
      await onCentre(centre, async (tx) => {
        expect(
          await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'order', externalId: 'O' } }),
        ).toBe(1)
        expect(await tx.order.count({ where: { centreId: centre.id } })).toBe(1)
      })
    }, 90_000)

    it('an order whose every booking ended is cancelled; one played stays open; settled is never written', async () => {
      const { centre } = await loaded([
        past('A', { order_id: 'ENDED', status: 'cancelled' }),
        past('B', {
          order_id: 'ENDED',
          status: 'no_show',
          starts_at: `${PAST_DAY}T12:00`,
          ends_at: `${PAST_DAY}T13:00`,
        }),
        past('C', { order_id: 'PLAYED' }),
        past('D', {
          order_id: 'PLAYED',
          status: 'cancelled',
          starts_at: `${PAST_DAY}T14:00`,
          ends_at: `${PAST_DAY}T15:00`,
        }),
      ])
      expect((await bookingOf(db, centre.id, 'A')).order.status).toBe('cancelled')
      expect((await bookingOf(db, centre.id, 'C')).order.status).toBe('open')
    }, 60_000)

    it('the whole fixture: every transaction sums to 0, the identity holds, no booking without a participant', async () => {
      const centre = await freshCentre(db)
      const { report, result } = await harness.commitFolder(centre, harness.remember(loadableFixture()))
      expect(report.blockerCount).toBe(0)
      expect(result.steps.map(({ file }) => file)).toEqual(
        expect.arrayContaining(['bookings', 'visits', 'past_payments']),
      )
      let settled = 0
      await onCentre(centre, async (tx) => {
        const [row] = await tx.$queryRawUnsafe<
          { bookings: number; lonely: number; eventless: number; settled: number; history_parts: number }[]
        >(
          `SELECT (SELECT count(*)::int FROM booking WHERE centre_id = $1::uuid) AS bookings,
                  (SELECT count(*)::int FROM booking b WHERE b.centre_id = $1::uuid AND NOT EXISTS
                    (SELECT 1 FROM booking_participant p WHERE p.booking_id = b.id)) AS lonely,
                  (SELECT count(*)::int FROM booking b WHERE b.centre_id = $1::uuid AND
                    (SELECT count(*) FROM booking_event e WHERE e.booking_id = b.id) <> 1) AS eventless,
                  (SELECT coalesce(0 - sum(e.amount_minor), 0)::int FROM ledger_entry e
                   JOIN ledger_transaction t ON t.id = e.transaction_id
                   JOIN ledger_account a ON a.id = e.account_id
                   WHERE e.centre_id = $1::uuid AND t.kind = 'imported_settlement' AND a.kind = 'order') AS settled,
                  (SELECT count(*)::int FROM sales_order_due_part p WHERE p.centre_id = $1::uuid AND NOT EXISTS
                    (SELECT 1 FROM booking b WHERE b.order_id = p.order_id AND b.origin = 'imported')
                    AND p.seq < ${String(DEBT_SEQ_FROM)}) AS history_parts`,
          centre.id,
        )
        expect(row).toMatchObject({ lonely: 0, eventless: 0, history_parts: 0 })
        expect(row?.bookings).toBeGreaterThan(2_900)
        settled = row?.settled ?? -1
        expect(await tx.notificationOutbox.count({ where: { centreId: centre.id } })).toBe(0)
        expect(await tx.payment.count({ where: { centreId: centre.id } })).toBe(0)
      })
      const { unbalanced, equity } = (await ledgerOf(centre)) ?? { unbalanced: -1, equity: -1 }
      expect(unbalanced).toBe(0)
      // What the fixture's credit, debts and holdings add: credit less debts (design §7.2), its vouchers and its passes' value (passes design §9.5).
      expect(equity).toBe(settled + 2_213_550 - 595_000 + 625_000 + 1_326_000)
      expect(equity).toBeGreaterThan(0)
    }, 300_000)
  })

  describe('what bts_import may do to history', () => {
    it('update and delete of an imported_history row are refused, and a live cancellation path never reaches it', async () => {
      const { centre } = await loaded([past('H')])
      const stored = await bookingOf(db, centre.id, 'H')
      const importDb = app.get(ImportDb, { strict: false })
      await expect(
        importDb.step(centre.id, (tx) =>
          tx.$executeRawUnsafe(`UPDATE booking SET status = 'cancelled' WHERE id = $1::uuid`, stored.id),
        ),
      ).rejects.toThrow(/booking_imported_history_immutable/)
      await expect(
        importDb.step(centre.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM booking WHERE id = $1::uuid`, stored.id)),
      ).rejects.toThrow(/booking_imported_history_immutable|permission denied/)
      expect((await bookingOf(db, centre.id, 'H')).status).toBe('completed')
    }, 60_000)
  })

  describe('benefit cards', () => {
    it('past uses confirmed, future ones declared, a cancelled one has none, and none of it posts', async () => {
      const { centre } = await loaded(
        [
          past('P', { benefit_provider_id: 'BEN', benefit_cards: '2', benefit_cards_used: '1' }),
          past('C', {
            status: 'cancelled',
            starts_at: `${PAST_DAY}T12:00`,
            ends_at: `${PAST_DAY}T13:00`,
            benefit_provider_id: 'BEN',
            benefit_cards: '1',
          }),
          booking('F', { benefit_provider_id: 'BEN', benefit_cards: '2' }),
        ],
        { benefit_providers: PROVIDERS },
      )
      const played = await bookingOf(db, centre.id, 'P')
      const future = await bookingOf(db, centre.id, 'F')
      const cancelled = await bookingOf(db, centre.id, 'C')
      expect(played.benefitCardUse).toMatchObject({
        cardsDeclared: 2,
        minutesPerCard: 30,
        cardsUsed: 1,
        coveredMinutes: 30,
        coveredMinor: AMOUNT_MINOR / 2,
        confirmedByStaffId: null,
        confirmedAt: played.endsAt,
      })
      expect(future.benefitCardUse).toMatchObject({
        cardsDeclared: 2,
        minutesPerCard: 30,
        cardsUsed: null,
        coveredMinutes: null,
        coveredMinor: null,
        confirmedAt: null,
      })
      expect(cancelled.benefitCardUse).toBeNull()
      await onCentre(centre, async (tx) => {
        expect(await tx.ledgerEntry.count({ where: { bookingId: played.id } })).toBe(0)
        expect(await tx.ledgerAccount.count({ where: { centreId: centre.id, kind: 'benefit_provider' } })).toBe(0)
      })
    }, 60_000)
  })

  describe('visits', () => {
    const VISITS = 'id,customer_id,booking_id,day,checked_in_at'

    it('Attendance with method imported, of the self person, with a booking or none, and a repeat of a day is one row', async () => {
      const { centre, result } = await loaded([past('H')], {
        visits: csv(
          VISITS,
          `V1,K,H,${PAST_DAY},${PAST_DAY}T09:55`,
          `V2,K,H,${PAST_DAY},${PAST_DAY}T10:05`,
          `V3,L,,${PAST_DAY},`,
          `V4,K,H,2030-03-11,`,
        ),
      })
      const stored = await bookingOf(db, centre.id, 'H')
      const profile = await profileOf(db, centre.id, 'K')
      const other = await profileOf(db, centre.id, 'L')
      await onCentre(centre, async (tx) => {
        const rows = await tx.attendance.findMany({
          where: { centreId: centre.id },
          orderBy: [{ day: 'asc' }, { checkedInAt: 'asc' }],
        })
        expect(rows).toEqual([
          expect.objectContaining({
            bookingId: null,
            personId: other.people[0]?.id,
            method: 'imported',
            staffId: null,
            kioskId: null,
            // No time: the morning of its day, in the centre's time.
            checkedInAt: new Date('2030-03-09T23:00:00.000Z'),
          }),
          expect.objectContaining({
            bookingId: stored.id,
            personId: profile.people[0]?.id,
            method: 'imported',
            checkedInAt: new Date('2030-03-10T08:55:00.000Z'),
          }),
          // No time, but a booking: its start.
          expect.objectContaining({ bookingId: stored.id, checkedInAt: stored.startsAt }),
        ])
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'visit' } })).toBe(4)
      })
      expect(result.steps.find(({ file }) => file === 'visits')).toMatchObject({ inserted: 3, refs: 4 })
    }, 60_000)
  })

  describe('past payments', () => {
    const PAYMENTS = 'id,customer_id,order_id,booking_id,paid_at,amount,currency,method_label,reference'

    it('a read-only record of the order, signed, never a Payment, and no ledger entry', async () => {
      const { centre, batchId } = await loaded([past('H', { order_id: 'O' }), past('I')], {
        past_payments: csv(
          PAYMENTS,
          `P1,K,O,,${PAST_DAY}T09:00,300.00,CZK,Kartou,DOK-1`,
          `P2,K,,I,${PAST_DAY}T09:30,-50.00,CZK,,`,
          `P3,L,NEZNAMA,,${PAST_DAY}T09:45,10.00,CZK,,`,
        ),
      })
      const byOrder = await bookingOf(db, centre.id, 'H')
      const byBooking = await bookingOf(db, centre.id, 'I')
      const profile = await profileOf(db, centre.id, 'K')
      await onCentre(centre, async (tx) => {
        const rows = await tx.importedPayment.findMany({ where: { centreId: centre.id }, orderBy: { paidAt: 'asc' } })
        expect(rows).toEqual([
          expect.objectContaining({
            orderId: byOrder.orderId,
            customerProfileId: profile.id,
            importBatchId: batchId,
            amountMinor: 30_000,
            currency: 'CZK',
            methodLabel: 'Kartou',
            reference: 'DOK-1',
            paidAt: new Date('2030-03-10T08:00:00.000Z'),
          }),
          expect.objectContaining({ orderId: byBooking.orderId, amountMinor: -5_000, methodLabel: null }),
          expect.objectContaining({ orderId: null, amountMinor: 1_000 }),
        ])
        expect(await tx.payment.count({ where: { centreId: centre.id } })).toBe(0)
        expect(await tx.ledgerEntry.count({ where: { centreId: centre.id } })).toBe(0)
      })
    }, 60_000)
  })

  describe('at the desk, on a centre that went live', () => {
    const PAYMENTS = 'id,customer_id,order_id,booking_id,paid_at,amount,currency,method_label,reference'
    const url = (path: string) => centreUrl('jih', path)
    const panelUrl = (id: string) => url(`${RECEPTION_BOOKINGS}/${id}`)
    const post = (id: string, route: string, body: object, identity: TestUsername = 'test-reception') =>
      request(app.getHttpServer())
        .post(url(`${RECEPTION_BOOKINGS}/${id}/${route}`))
        .set(getAuthHeader(identity))
        .send(body)
    const panel = async (id: string) => {
      const res = await request(app.getHttpServer()).get(panelUrl(id)).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      return res.body as {
        status: string
        origin: string
        totalMinor: number
        payment: { state: string; settledMinor: number; outstandingMinor: number }
        paidInSourceMinor: number | null
        version: number
        actions: { cancel: { feeMinor: number; refundMinor: number } }
      }
    }
    const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
    let centre: FreshCentre
    let n = 0

    /** Courts adopted by name (design §3.4). Imported, then opened: `golive` is I13's. */
    const importToJih = async (
      rows: readonly Record<string, string>[],
      files: Readonly<Record<string, string>> = {},
    ) => {
      n += 1
      await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
      const unique = rows.map((row) => ({ ...row, id: `${row.id ?? ''}-${String(n)}` }))
      await harness.commitFolder(
        centre,
        harness.folder({
          activities: ACTIVITIES,
          resources: RESOURCES,
          customers: customersCsv({ id: 'K', first_name: 'Jana', last_name: 'Modelová' }),
          bookings: bookingsCsv(...unique),
          ...files,
        }),
        'desk',
      )
      await db.centre.update({ where: { id: JIH }, data: { status: 'active' } })
      return Promise.all(unique.map((row) => bookingOf(db, JIH, row.id, 'desk')))
    }

    beforeAll(async () => {
      const staff = await inCentre(db, JIH, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { role: 'centre_admin' }, select: { id: true } }),
      )
      centre = { id: JIH, slug: 'jih', staffId: staff.id }
      // The seed's lists end long before the harness's cutover, and the move and the desk need a price then.
      await onJih(async (tx) => {
        const list = await tx.priceList.findFirstOrThrow({
          where: { centreId: JIH, activityId: SQUASH, status: 'published' },
          orderBy: { validFrom: 'desc' },
        })
        await tx.priceList.update({ where: { id: list.id }, data: { validTo: null } })
      })
    })

    afterAll(async () => {
      await db.centre.update({ where: { id: JIH }, data: { status: 'active' } })
    })

    it('a future imported booking checks in and writes its attendance', async () => {
      const [stored] = await importToJih([booking('CI')])
      if (!stored) throw new Error('Not imported')
      freezeDate(THEN)
      const res = await post(stored.id, CHECK_IN_PATH, { expectedVersion: 0, via: 'manual', siblings: [] })
      expect({ status: res.status, body: res.status === 200 ? undefined : res.body }).toEqual({
        status: 200,
        body: undefined,
      })
      await onJih(async (tx) => {
        const row = await tx.booking.findUniqueOrThrow({ where: { id: stored.id } })
        expect(row.status).toBe('checked_in')
        expect(await tx.attendance.findMany({ where: { bookingId: stored.id } })).toEqual([
          expect.objectContaining({
            personId: stored.participants[0]?.personId,
            method: 'desk_manual',
          }),
        ])
      })
    }, 120_000)

    it('blocks a native booking at its time (23P01 maps to 409), and history does not', async () => {
      const startsAt = jihAt('2030-03-28', '10:00')
      const end = new Date(startsAt.getTime() + 3_600_000)
      const local = (hour: string) => `2030-03-28T${hour}`
      await importToJih([
        booking('BL', { starts_at: local('10:00'), ends_at: local('11:00') }),
        past('HI', { starts_at: `${PAST_DAY}T15:00`, ends_at: `${PAST_DAY}T16:00` }),
      ])
      const insert = (tx: OwnerTx, id: string, from: Date, to: Date, origin: 'native' | 'imported_history') =>
        tx.$executeRawUnsafe(
          `INSERT INTO booking (id, centre_id, resource_id, activity_id, order_id, booker_profile_id, cancellation_policy_id,
                                status, source, origin, starts_at, ends_at, qr_token, updated_at)
           SELECT gen_random_uuid(), b.centre_id, b.resource_id, b.activity_id, b.order_id, b.booker_profile_id,
                  b.cancellation_policy_id, 'confirmed_unpaid', 'desk', $2::booking_origin, $3::timestamptz, $4::timestamptz,
                  gen_random_uuid()::text, now()
           FROM booking b WHERE b.id = $1::uuid`,
          id,
          origin,
          from,
          to,
        )
      const future = await bookingOf(db, JIH, `BL-${String(n)}`, 'desk')
      await expect(onJih((tx) => insert(tx, future.id, startsAt, end, 'native'))).rejects.toThrow(/booking_no_overlap/)

      freezeDate(THEN)
      const slot = { activityId: SQUASH, resourceId: KURT_4, startsAt: startsAt.toISOString(), minutes: 60, addOns: [] }
      const quote = await request(app.getHttpServer())
        .post(url(DESK_QUOTE))
        .set(getAuthHeader('test-reception'))
        .send({ ...slot, customerProfileId: null })
      expect({ status: quote.status, body: quote.status === 200 ? undefined : quote.body }).toEqual({
        status: 200,
        body: undefined,
      })
      const res = await request(app.getHttpServer())
        .post(url(RECEPTION_BOOKINGS))
        .set(getAuthHeader('test-reception'))
        .send({
          ...slot,
          walkIn: { firstName: 'Martin', lastName: 'Šťastný', phone: '608 220 000' },
          payment: 'at_desk',
          expectedFingerprint: quote.body.fingerprint,
        })
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'SLOT_TAKEN' })

      // History sits outside the exclusion: a native booking may lie over it.
      const history = await bookingOf(db, JIH, `HI-${String(n)}`, 'desk')
      await expect(onJih((tx) => insert(tx, history.id, history.startsAt, history.endsAt, 'native'))).resolves.toBe(1)
    }, 120_000)

    it('move and cancel post natively on imported lines', async () => {
      const local = (hour: string) => `2030-03-29T${hour}`
      const [moved, cancelled] = await importToJih([
        booking('MV', { starts_at: local('10:00'), ends_at: local('11:00'), paid_amount: '0.00' }),
        booking('CA', { starts_at: local('12:00'), ends_at: local('13:00'), paid_amount: '0.00' }),
      ])
      if (!moved || !cancelled) throw new Error('Not imported')
      freezeDate(THEN)
      const target = { resourceId: KURT_5, startsAt: jihAt('2030-03-29', '15:00').toISOString() }
      const preview = await post(moved.id, MOVE_PREVIEW_PATH, target)
      expect({ status: preview.status, body: preview.status === 200 ? undefined : preview.body }).toEqual({
        status: 200,
        body: undefined,
      })
      expect(preview.body.fromTotalMinor).toBe(AMOUNT_MINOR)
      const move = await post(moved.id, MOVE_PATH, {
        ...target,
        expectedFingerprint: preview.body.fingerprint,
        expectedVersion: 0,
      })
      expect({ status: move.status, code: move.body.code }).toEqual({ status: 200, code: undefined })
      const after = await panel(moved.id)
      expect(after.totalMinor).toBe(preview.body.toTotalMinor)

      const res = await post(cancelled.id, CANCEL_PATH, { expectedFeeMinor: 0, expectedVersion: 0 })
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })
      await onJih(async (tx) => {
        const stored = await tx.booking.findUniqueOrThrow({ where: { id: cancelled.id } })
        expect(stored.status).toBe('cancelled')
        const [row] = await tx.$queryRawUnsafe<{ balance: number }[]>(
          `SELECT coalesce(sum(e.amount_minor), 0)::int AS balance FROM ledger_entry e
           JOIN ledger_account a ON a.id = e.account_id AND a.kind = 'order' WHERE e.booking_id = $1::uuid`,
          cancelled.id,
        )
        expect(row?.balance).toBe(0)
      })
    }, 120_000)

    it('a booking paid in the old system refunds to credit with no payment behind it, and with no company is refused', async () => {
      const local = (hour: string) => `2030-03-30T${hour}`
      const [paid] = await importToJih([booking('RF', { starts_at: local('10:00'), ends_at: local('11:00') })])
      if (!paid) throw new Error('Not imported')
      freezeDate(THEN)
      const before = await panel(paid.id)
      expect(before.payment).toMatchObject({ state: 'paid', settledMinor: AMOUNT_MINOR, outstandingMinor: 0 })
      const res = await post(
        paid.id,
        CANCEL_PATH,
        {
          expectedFeeMinor: before.actions.cancel.feeMinor,
          expectedVersion: 0,
          refund: { target: 'credit', reason: 'customer_request' },
        },
        'test-reception-refund',
      )
      expect(res.body).toMatchObject({ code: 'REFUND_UNAVAILABLE' })
      expect((await panel(paid.id)).status).toBe('confirmed_paid')

      await completeCompany(db, JIH)
      await onJih((tx) =>
        tx.numberSeries.createMany({ data: defaultNumberSeriesRows(JIH, 2030), skipDuplicates: true }),
      )
      const refunded = await post(
        paid.id,
        CANCEL_PATH,
        {
          expectedFeeMinor: before.actions.cancel.feeMinor,
          expectedVersion: 0,
          refund: { target: 'original_method', reason: 'customer_request' },
        },
        'test-reception-refund',
      )
      expect({ status: refunded.status, code: refunded.body.code }).toEqual({ status: 200, code: undefined })
      const after = await panel(paid.id)
      expect(after.status).toBe('cancelled')
      await onJih(async (tx) => {
        expect(await tx.refund.findMany({ where: { bookingId: paid.id } })).toEqual([
          expect.objectContaining({
            paymentId: null,
            target: 'credit',
            tender: null,
            status: 'accepted',
            amountMinor: AMOUNT_MINOR,
          }),
        ])
      })
    }, 120_000)

    describe('the panel', () => {
      it('paidInSourceMinor: Σ of the order, history and paid future, and null with no record or on native', async () => {
        const [history, future, none] = await importToJih(
          [
            past('PH', { order_id: 'PANEL', starts_at: `${PAST_DAY}T17:00`, ends_at: `${PAST_DAY}T18:00` }),
            booking('PF', { starts_at: '2030-04-01T10:00', ends_at: '2030-04-01T11:00', paid_amount: '100.00' }),
            past('PN', { starts_at: `${PAST_DAY}T19:00`, ends_at: `${PAST_DAY}T20:00` }),
          ],
          {
            past_payments: csv(
              PAYMENTS,
              `PP1,K,PANEL,,${PAST_DAY}T09:00,300.00,CZK,Kartou,`,
              `PP2,K,PANEL,,${PAST_DAY}T09:30,-20.50,CZK,,`,
              `PP3,K,,PF-${String(n + 1)},2030-03-20T09:30,100.00,CZK,,`,
            ),
          },
        )
        if (!history || !future || !none) throw new Error('Not imported')
        freezeDate(THEN)
        const past1 = await panel(history.id)
        expect(past1).toMatchObject({
          origin: 'imported_history',
          totalMinor: AMOUNT_MINOR,
          paidInSourceMinor: 27_950,
          payment: { state: 'paid', settledMinor: 0, outstandingMinor: 0 },
        })
        expect(await panel(future.id)).toMatchObject({
          origin: 'imported',
          totalMinor: AMOUNT_MINOR,
          paidInSourceMinor: PAID_MINOR,
          payment: { settledMinor: PAID_MINOR, outstandingMinor: AMOUNT_MINOR - PAID_MINOR },
        })
        expect((await panel(none.id)).paidInSourceMinor).toBeNull()
      }, 120_000)

      it('401 with no token or a garbage one, 404 for a customer as on any staff route, 404 from another centre', async () => {
        const [row] = await importToJih([past('SEC', { starts_at: `${PAST_DAY}T21:00`, ends_at: `${PAST_DAY}T22:00` })])
        if (!row) throw new Error('Not imported')
        const server = app.getHttpServer()
        await request(server).get(panelUrl(row.id)).expect(401)
        await request(server).get(panelUrl(row.id)).set('Authorization', 'Bearer garbage').expect(401)
        await request(server).get(panelUrl(row.id)).set(getAuthHeader('test-customer')).expect(404)
        await request(server).get(panelUrl(row.id)).set(getAuthHeader('test-reception')).expect(200)
        await request(server)
          .get(centreUrl('sever', `${RECEPTION_BOOKINGS}/${row.id}`))
          .set(getAuthHeader('test-sever-reception'))
          .expect(404)
      }, 120_000)
    })
  })
})
