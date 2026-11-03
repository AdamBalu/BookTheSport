import { INestApplicationContext } from '@nestjs/common'
import { Workbook } from 'exceljs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ActorKind, LedgerTransactionKind, Tender } from '../../generated/prisma'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { STAGING } from '../../src/import/check/cross-row.sql'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb } from '../../src/import/db/import-db.service'
import { VerifyLine } from '../../src/import/report/sheets'
import { IMPORT_STATUS_SETTLE_MS } from '../../src/import/revert/revert.service'
import { spotCheckHoldersSql } from '../../src/import/verify/reconciliation'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { paymentEntries, postLedger } from '../../src/sales/ledger/posting'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { changeManifest } from '../utils/import.utils'
import { commitHarness, FreshCentre, freshCentre, loadableFixture, miniFixture } from '../utils/import-commit.utils'

const customersIn = (dir: string): number =>
  readFileSync(join(dir, 'customers.csv'), 'utf8').trim().split('\n').length - 1

const sheetRows = async (path: string, name: string): Promise<string[][]> => {
  const workbook = new Workbook()
  await workbook.xlsx.readFile(path)
  const rows: string[][] = []
  workbook.getWorksheet(name)?.eachRow((row) => {
    rows.push((row.values as unknown[]).slice(1).map(String))
  })
  return rows
}

/** Data migration design §8.4, §17.2: what `verify` compares, and that each comparison catches what it is there for. */
describe('Import: verify', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let anAccountId: string

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres, [
      { provide: IMPORT_STATUS_SETTLE_MS, useValue: 0 },
    ]))
    await seedIdentities(db)
    harness = commitHarness(context, db)
    anAccountId = await accountIdOf(db, 'test-customer')
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  const onCentre = <T>(centre: FreshCentre, fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, centre.id, fn)

  /** A small centre, committed and with its old system's figure on the manifest, so every line has something to say. */
  const committed = async (customers = 40) => {
    const centre = await freshCentre(db)
    const dir = harness.remember(miniFixture(customers))
    changeManifest(dir, { controlTotals: { customers: customersIn(dir) } })
    const { batchId } = await harness.commitFolder(centre, dir)
    return { centre, batchId }
  }

  const differing = (lines: readonly VerifyLine[]) => lines.filter((line) => line.difference !== 0)
  const checksOf = (lines: readonly VerifyLine[]) => [...new Set(differing(lines).map(({ check }) => check))].sort()

  describe('a clean run', () => {
    it('the whole fixture is all zero, with every check present, and verifiedAt set', async () => {
      const centre = await freshCentre(db)
      const dir = harness.remember(loadableFixture())
      changeManifest(dir, { controlTotals: { customers: customersIn(dir) } })
      const { batchId, report } = await harness.commitFolder(centre, dir)

      const { lines, differences, spotCheckIds, reportPath } = await harness.verify(batchId)

      expect(differing(lines)).toEqual([])
      expect(differences).toBe(0)
      expect([...new Set(lines.map(({ check }) => check))].sort()).toEqual([
        'accounts_created',
        'bookings_overpaid',
        'counts',
        'credit_amount',
        'credit_of_erased',
        'credit_per_account',
        'customers_control',
        'debts_amount',
        'debts_per_row',
        'equity_identity',
        'future_bookings',
        'future_bookings_amount',
        'future_not_in_file',
        'ledger_unbalanced',
        'no_participant',
        'no_self_person',
        'outbox_created',
        'passes_per_row',
        'passes_uses',
        'passes_value',
        'past_bookings',
        'past_payments',
        'past_payments_amount',
        'vouchers_amount',
        'vouchers_per_row',
      ])
      expect(lines.find(({ check }) => check === 'equity_identity')?.found).toBeGreaterThan(0)
      expect(new Set(spotCheckIds).size).toBe(20)
      const batch = await onCentre(centre, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch.verifiedAt).toEqual(expect.any(Date))
      expect((batch.reconciliation as unknown as { lines: VerifyLine[] }).lines).toEqual(lines)
      // The report's own hash stays what `commit` compares, and only a sheet is added.
      expect(batch.reportSha256?.slice(0, 8)).toBe(report.reportSha8)
      const sheet = await sheetRows(reportPath, 'Kontrola po importu')
      expect(sheet[0]).toEqual(['Všechno sedí.'])
      // T10: a first load's warnings hold the sport and surface codes, and the sheet check wrote is still there to read them.
      const warnings = await sheetRows(reportPath, 'Upozornění')
      const headings = warnings.filter((row) => row.length === 3)
      expect(headings.map(([code]) => code)).toEqual(expect.arrayContaining(['SPORT_MATCHED']))
      expect(headings.reduce((sum, [, , rows]) => sum + Number(rows), 0)).toBe(report.warningCount)
      const held = JSON.stringify(sheet)
      expect(held).not.toContain('@')
      expect(held).not.toContain('Modelov')
    }, 300_000)

    it('an old system figure that disagrees is a difference, and clears an earlier verifiedAt', async () => {
      const centre = await freshCentre(db)
      const dir = harness.remember(miniFixture(5))
      changeManifest(dir, { controlTotals: { customers: customersIn(dir) } })
      const { batchId } = await harness.commitFolder(centre, dir)
      await harness.verify(batchId)

      await onCentre(centre, async (tx) => {
        const profile = await tx.externalRef.findFirstOrThrow({
          where: { centreId: centre.id, entityType: 'customer_profile' },
        })
        await tx.externalRef.delete({ where: { id: profile.id } })
      })
      const { lines } = await harness.verify(batchId)

      expect(checksOf(lines)).toEqual(expect.arrayContaining(['counts', 'customers_control']))
      const batch = await onCentre(centre, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch.verifiedAt).toBeNull()
    }, 120_000)
  })

  // G1: the holders are read once and each one's customer row by index. The draw is the same set the IN of holders gave.
  describe('the spot check', () => {
    const PER_KIND = 7
    const KINDS = [
      ['bookings', `r.normalized->>'status' = 'upcoming'`],
      ['credit_balances', 'true'],
      ['passes', 'true'],
    ] as const

    it('each kind draws only holders of its file who are a person the load keeps, as many as it may', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.commitFolder(centre, harness.remember(loadableFixture()))
      for (const [file, where] of KINDS) {
        const drawn = await harness.inCls(() =>
          context
            .get(ImportDb)
            .step(centre.id, (tx) => tx.$queryRawUnsafe<{ id: string }[]>(spotCheckHoldersSql(file, where), batchId)),
        )
        const candidates = await onCentre(centre, (tx) =>
          tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT c.external_id AS id FROM ${STAGING} c
             WHERE c.batch_id = $1::uuid AND c.file = 'customers' AND c.plan IN ('create', 'adopt', 'update', 'unchanged')
               AND c.normalized->>'anonymised_at' IS NULL AND c.normalized->>'_duplicate_of' IS NULL
               AND c.external_id IN (SELECT r.normalized->>'customer_id' FROM ${STAGING} r
                                     WHERE r.batch_id = $1::uuid AND r.file = '${file}'
                                       AND r.plan IN ('create', 'adopt', 'update', 'unchanged') AND ${where})`,
            batchId,
          ),
        )
        const allowed = new Set(candidates.map(({ id }) => id))
        expect(allowed.size).toBeGreaterThan(0)
        expect(drawn).toHaveLength(Math.min(PER_KIND, allowed.size))
        expect(new Set(drawn.map(({ id }) => id)).size).toBe(drawn.length)
        expect(drawn.filter(({ id }) => !allowed.has(id))).toEqual([])
      }
    }, 120_000)
  })

  describe('a row tampered after commit is caught', () => {
    const anyFuture = (tx: OwnerTx, centreId: string) =>
      tx.booking.findFirstOrThrow({ where: { centreId, origin: 'imported' }, orderBy: { startsAt: 'asc' } })
    const firstPast = (tx: OwnerTx, centreId: string) =>
      tx.booking.findFirstOrThrow({ where: { centreId, origin: 'imported_history', status: 'completed' } })

    const CASES: [string, (tx: OwnerTx, centreId: string) => Promise<unknown>, string][] = [
      [
        'a ref gone: counts',
        async (tx, centreId) => {
          const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId, entityType: 'booking' } })
          await tx.externalRef.delete({ where: { id: ref.id } })
        },
        'counts',
      ],
      [
        'a consent gone: counts, by its key',
        (tx, centreId) =>
          tx.$executeRaw`DELETE FROM customer_consent WHERE centre_id = ${centreId}::uuid AND source = 'imported'`,
        'counts',
      ],
      [
        'a note gone: counts, by profile, time and text',
        (tx, centreId) => tx.customerNote.deleteMany({ where: { centreId } }),
        'counts',
      ],
      [
        'a future booking moved an hour: count per court and day',
        async (tx, centreId) => {
          const { id, startsAt, endsAt } = await anyFuture(tx, centreId)
          const hour = 3_600_000
          await tx.booking.update({
            where: { id },
            data: { startsAt: new Date(startsAt.getTime() - hour), endsAt: new Date(endsAt.getTime() - hour) },
          })
        },
        'future_bookings',
      ],
      [
        'a future booking repriced: Σ per court and day',
        async (tx, centreId) => {
          const { id } = await anyFuture(tx, centreId)
          await tx.$executeRaw`UPDATE sales_order_line SET amount_minor = amount_minor + 100
                               WHERE centre_id = ${centreId}::uuid AND booking_id = ${id}::uuid`
        },
        'future_bookings_amount',
      ],
      [
        'a past booking of another status: count per status and year',
        async (tx, centreId) => {
          const { id } = await firstPast(tx, centreId)
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`
          await tx.booking.update({ where: { id }, data: { status: 'no_show' } })
        },
        'past_bookings',
      ],
      [
        'a past payment repriced: Σ',
        (tx, centreId) =>
          tx.$executeRaw`UPDATE imported_payment SET amount_minor = amount_minor + 1
                         WHERE id = (SELECT id FROM imported_payment WHERE centre_id = ${centreId}::uuid LIMIT 1)`,
        'past_payments_amount',
      ],
      [
        'a past payment gone: count',
        (tx, centreId) =>
          tx.$executeRaw`DELETE FROM imported_payment
                         WHERE id = (SELECT id FROM imported_payment WHERE centre_id = ${centreId}::uuid LIMIT 1)`,
        'past_payments',
      ],
      [
        'a ledger entry changed: the transaction no longer sums to 0',
        async (tx, centreId) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`
          await tx.$executeRaw`UPDATE ledger_entry SET amount_minor = amount_minor + 100
                               WHERE id = (SELECT e.id FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                                           WHERE e.centre_id = ${centreId}::uuid AND t.actor_kind = 'import' LIMIT 1)`
        },
        'ledger_unbalanced',
      ],
      [
        'money on the migration account: the identity',
        async (tx, centreId) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`
          await tx.$executeRaw`UPDATE ledger_entry SET amount_minor = amount_minor + 100
                               WHERE id = (SELECT e.id FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                                           WHERE e.centre_id = ${centreId}::uuid AND a.kind = 'migration_equity'
                                             AND e.amount_minor > 0 LIMIT 1)`
        },
        'equity_identity',
      ],
      [
        // The identity holds: it reads only what the import posted. Only this line sees the money stranded on the order.
        'a booking holding more than it costs',
        async (tx, centreId) => {
          const booking = await tx.booking.findFirstOrThrow({ where: { centreId, origin: 'imported' } })
          const part = await tx.orderDuePart.findFirstOrThrow({
            where: { orderId: booking.orderId, purpose: 'charge' },
          })
          const amountMinor = 10_000_000
          await postLedger(tx, {
            kind: LedgerTransactionKind.payment,
            actor: { kind: ActorKind.system, staffId: null },
            occurredAt: new Date('2030-03-23T12:00:00.000Z'),
            entries: paymentEntries({ tender: Tender.card_terminal, amountMinor, roundingMinor: 0 }, [
              { orderId: booking.orderId, orderDuePartId: part.id, bookingId: booking.id, amountMinor },
            ]),
          })
        },
        'bookings_overpaid',
      ],
      [
        'a booking with no participant',
        async (tx, centreId) => {
          const { id } = await anyFuture(tx, centreId)
          await tx.bookingParticipant.deleteMany({ where: { centreId, bookingId: id } })
        },
        'no_participant',
      ],
      [
        'a profile with no self person',
        async (tx, centreId) => {
          const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId, entityType: 'customer_profile' } })
          await tx.person.updateMany({
            where: { centreId, customerProfileId: ref.entityId },
            data: { relation: 'other' },
          })
        },
        'no_self_person',
      ],
      [
        'a message written during the commit',
        async (tx, centreId) => {
          const batch = await tx.importBatch.findFirstOrThrow({ where: { centreId } })
          const profile = await tx.customerProfile.findFirstOrThrow({ where: { centreId } })
          await tx.notificationOutbox.create({
            data: {
              centreId,
              recipientProfileId: profile.id,
              kind: 'booking_reminder',
              language: 'cs',
              dedupeKey: 'tampered',
              payload: {},
              sendAfter: new Date(),
              createdAt: batch.committedAt ?? new Date(),
            },
          })
        },
        'outbox_created',
      ],
      [
        'an account on a profile the batch created',
        async (tx, centreId) => {
          const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId, entityType: 'customer_profile' } })
          await tx.customerProfile.update({ where: { id: ref.entityId }, data: { userAccountId: anAccountId } })
        },
        'accounts_created',
      ],
    ]

    it.each(CASES)(
      '%s',
      async (_name, tamper, check) => {
        const { centre, batchId } = await committed()
        await onCentre(centre, (tx) => tamper(tx, centre.id))

        const { lines, differences } = await harness.verify(batchId)

        expect(checksOf(lines)).toContain(check)
        expect(differences).toBeGreaterThan(0)
      },
      120_000,
    )

    it('a future booking nobody names any more, in a full export: it should have been cancelled', async () => {
      const { centre, batchId } = await committed()
      await onCentre(centre, async (tx) => {
        const { id } = await anyFuture(tx, centre.id)
        const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId: centre.id, entityId: id } })
        await tx.$executeRaw`DELETE FROM import_staging."row"
                             WHERE batch_id = ${batchId}::uuid AND file = 'bookings' AND external_id = ${ref.externalId}`
      })
      const { lines } = await harness.verify(batchId)
      expect(checksOf(lines)).toContain('future_not_in_file')
    }, 120_000)
  })

  describe('rows it must not hold against anyone', () => {
    it('a booking staff moved here since is not moved by this batch, and is no difference', async () => {
      const { centre, batchId } = await committed()
      await onCentre(centre, async (tx) => {
        const { id, startsAt, endsAt } = await tx.booking.findFirstOrThrow({
          where: { centreId: centre.id, origin: 'imported' },
        })
        const hour = 3_600_000
        await tx.booking.update({
          where: { id },
          data: {
            startsAt: new Date(startsAt.getTime() - hour),
            endsAt: new Date(endsAt.getTime() - hour),
            version: 1,
          },
        })
      })
      const { lines } = await harness.verify(batchId)
      expect(differing(lines)).toEqual([])
      expect(lines.filter(({ check }) => check === 'future_bookings').some(({ skipped }) => skipped === 1)).toBe(true)
    }, 120_000)

    it('a final load over a first: the second batch reconciles with what the first left', async () => {
      const centre = await freshCentre(db)
      const folder = () => {
        const dir = harness.remember(miniFixture(20))
        changeManifest(dir, { controlTotals: {} })
        return dir
      }
      const first = await harness.commitFolder(centre, folder())
      expect(differing((await harness.verify(first.batchId)).lines)).toEqual([])

      const second = await harness.commitFolder(centre, folder())
      const { lines } = await harness.verify(second.batchId)

      expect(differing(lines)).toEqual([])
    }, 180_000)
  })

  describe('refuses', () => {
    it('a batch not committed, an unknown batch, and a dead grant', async () => {
      const centre = await freshCentre(db)
      const { batchId, grantId } = await harness.prepare(centre, harness.remember(miniFixture(3)))
      await expect(harness.verify(batchId)).rejects.toMatchObject({ code: 'BATCH_NOT_COMMITTED' })
      await expect(harness.verify('not-a-uuid')).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })

      const { centre: other, batchId: done } = await committed(3)
      await onCentre(other, (tx) => tx.supportGrant.updateMany({ data: { revokedAt: new Date() } }))
      await expect(harness.verify(done)).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
      await expect(harness.verify(done, grantId)).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
    }, 120_000)

    it('a purged batch, whose totals are gone', async () => {
      const { centre, batchId } = await committed(3)
      await onCentre(centre, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { purgedAt: new Date() } }))
      await expect(harness.verify(batchId)).rejects.toMatchObject({ code: 'BATCH_PURGED' })
    }, 120_000)
  })
})
