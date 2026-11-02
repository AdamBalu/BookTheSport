import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { IMPORT_STATUS_SETTLE_MS } from '../../src/import/revert/revert.service'
import { ArchiveSourceService } from '../../src/import/source/archive-source'
import { readCatalog } from '../../src/platform/snapshots/catalog'
import { assertNoImportHolds, DataJobFailure } from '../../src/platform/snapshots/data-job.runner'
import { RestoreService } from '../../src/platform/snapshots/restore.service'
import { SnapshotService } from '../../src/platform/snapshots/snapshot.service'
import { DataJobFailureEnum } from '../../src/platform/snapshots/snapshots.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { changeManifest } from '../utils/import.utils'
import {
  commitHarness,
  customersCsv,
  FreshCentre,
  freshCentre,
  miniFixture,
  reviewedByAdmin,
} from '../utils/import-commit.utils'
import { createSupportGrant } from '../utils/support.utils'

const SETTLE_MS = 40
/**
 * What `revert` is expected to move: the batch and the job rows, and a series that stays at the higher number, because a printed
 * number is never issued twice (payments design §7.7).
 */
const LEFT_OUT_OF_THE_DUMP = new Set([
  'import_batch',
  'platform_centre_snapshot',
  'platform_centre_restore',
  'billing_number_series',
])

/** Data migration design §8.3, §17.2, plan P12, P16: undo through the snapshot, with its window. */
describe('Import: revert', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres, [
      { provide: IMPORT_STATUS_SETTLE_MS, useValue: SETTLE_MS },
    ]))
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  const onCentre = <T>(centre: FreshCentre, fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, centre.id, fn)
  const batchOf = (centre: FreshCentre, id: string) =>
    onCentre(centre, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id } }))
  const statusOf = async (centre: FreshCentre) =>
    (await db.centre.findUniqueOrThrow({ where: { id: centre.id }, select: { status: true } })).status

  const committed = async (customers = 5) => {
    const centre = await freshCentre(db)
    const dir = harness.remember(miniFixture(customers))
    changeManifest(dir, { controlTotals: {} })
    const { batchId } = await harness.commitFolder(centre, dir)
    return { centre, batchId }
  }

  /** Every row of every table the restore replaces: what "state equals the snapshot" means. */
  const dumpOf = async (centre: FreshCentre): Promise<Record<string, string[]>> => {
    const catalog = await readCatalog(db)
    const dump: Record<string, string[]> = {}
    for (const table of catalog.tables) {
      if (table.appendOnly || LEFT_OUT_OF_THE_DUMP.has(table.name)) continue
      const rows = await db.$queryRawUnsafe<{ row: unknown }[]>(
        `SELECT to_jsonb(t) AS row FROM "${table.name}" t WHERE t.centre_id = $1::uuid`,
        centre.id,
      )
      // A sequence-backed key is re-keyed by a restore, as its own comment says.
      dump[table.name] = rows
        .map(({ row }) =>
          JSON.stringify(row, (key, value: unknown) => (key === 'id' && typeof value === 'number' ? 0 : value)),
        )
        .sort()
    }
    return dump
  }

  describe('a revert', () => {
    it('state equals the snapshot; reverted recorded, staging kept; a re-check then a re-commit works, on a new snapshot', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(centre, harness.remember(miniFixture(5)))
      const before = await dumpOf(centre)
      const stagingBefore = await onCentre(
        centre,
        (tx) =>
          tx.$queryRaw<
            { n: number }[]
          >`SELECT count(*)::int AS n FROM import_staging."row" WHERE batch_id = ${batchId}::uuid`,
      )
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      const { preImportSnapshotId: firstSnapshot } = await batchOf(centre, batchId)
      expect(await onCentre(centre, (tx) => tx.booking.count({ where: { centreId: centre.id } }))).toBeGreaterThan(0)

      const { snapshotId, sourcesUnarchived } = await harness.revert({ batchId })

      expect(snapshotId).toBe(firstSnapshot)
      expect(sourcesUnarchived).toBe(0)
      expect(await dumpOf(centre)).toEqual(before)
      const batch = await batchOf(centre, batchId)
      // Plan P16, I10's note: a null id is what makes the corrected re-commit take a new one.
      expect(batch).toMatchObject({ status: 'reverted', preImportSnapshotId: null, progress: null, committedAt: null })
      expect(await statusOf(centre)).toBe('prelive')
      const stagingAfter = await onCentre(
        centre,
        (tx) =>
          tx.$queryRaw<
            { n: number }[]
          >`SELECT count(*)::int AS n FROM import_staging."row" WHERE batch_id = ${batchId}::uuid`,
      )
      expect(stagingAfter).toEqual(stagingBefore)
      const entries = await onCentre(centre, (tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'ImportBatch', entityId: batchId, actorKind: 'import' },
          orderBy: { id: 'asc' },
        }),
      )
      expect(entries.map((entry) => (entry.newValues as { action?: string }).action)).toEqual(
        expect.arrayContaining(['commit', 'revert_started', 'revert']),
      )

      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'BATCH_NOT_COMMITTABLE' })
      const again = await harness.check({ batchId, outDir: harness.outDir })
      const result = await harness.commit({ batchId, reportSha8: again.reportSha8, acceptSkips: again.skipCount })

      expect(result.resumed).toBe(false)
      expect(result.snapshotId).not.toBe(firstSnapshot)
      expect((await batchOf(centre, batchId)).status).toBe('committed')
      expect(await onCentre(centre, (tx) => tx.booking.count({ where: { centreId: centre.id } }))).toBeGreaterThan(0)
    }, 240_000)

    it('an adopted profile loses the consents of the undone import, and keeps one its owner gave since', async () => {
      const centre = await freshCentre(db)
      const email = 'adopted@example.com'
      const profile = await onCentre(centre, async (tx) => {
        const row = await tx.customerProfile.create({
          data: { centreId: centre.id, emailNormalized: email, customerNumber: '900001', language: 'cs' },
        })
        await tx.person.create({
          data: {
            centreId: centre.id,
            customerProfileId: row.id,
            relation: 'self',
            firstName: 'Jana',
            lastName: 'Živá',
          },
        })
        return row
      })
      const dir = harness.folder({
        customers: customersCsv({ id: 'K', first_name: 'Jana', last_name: 'Živá', email }),
        consents: 'customer_id,kind,granted,given_at\nK,marketing,true,2028-01-01T10:00\n',
      })
      const { batchId } = await harness.commitFolder(centre, dir)
      const imported = () =>
        onCentre(centre, (tx) =>
          tx.consentRecord.count({ where: { customerProfileId: profile.id, source: 'imported' } }),
        )
      expect(await imported()).toBe(1)

      await harness.revert({ batchId })

      expect(await imported()).toBe(0)
      expect(
        await onCentre(centre, (tx) => tx.customerProfile.count({ where: { id: profile.id, centreId: centre.id } })),
      ).toBe(1)
    }, 120_000)

    it('a failed batch reverts, and one checked again after failing does too, because it has a half-written centre behind it', async () => {
      const failed = await committed(2)
      await onCentre(failed.centre, (tx) =>
        tx.importBatch.update({ where: { id: failed.batchId }, data: { status: 'failed', committedAt: null } }),
      )
      await harness.revert({ batchId: failed.batchId })
      expect((await batchOf(failed.centre, failed.batchId)).status).toBe('reverted')
      expect(await onCentre(failed.centre, (tx) => tx.booking.count({ where: { centreId: failed.centre.id } }))).toBe(0)

      const rechecked = await committed(2)
      await onCentre(rechecked.centre, (tx) =>
        tx.importBatch.update({ where: { id: rechecked.batchId }, data: { status: 'dry_run_reported' } }),
      )
      // Plan P11: the console mustn't reach `active` past that half-written state.
      await expect(
        onCentre(rechecked.centre, (tx) => assertNoImportHolds(tx as never, rechecked.centre.id)),
      ).rejects.toMatchObject({ code: 'IMPORT_IN_PROGRESS' })
      await harness.revert({ batchId: rechecked.batchId })
      expect((await batchOf(rechecked.centre, rechecked.batchId)).status).toBe('reverted')
      await onCentre(rechecked.centre, (tx) => assertNoImportHolds(tx as never, rechecked.centre.id))
    }, 180_000)

    it('review focus 12: the restore starts only after the wait, on a suspended centre', async () => {
      const { centre, batchId } = await committed(2)
      const startedAt = Date.now()
      let seen: { status: string; afterMs: number } | null = null
      const restores = context.get(RestoreService)
      const original = restores.restoreForImport.bind(restores)
      jest.spyOn(restores, 'restoreForImport').mockImplementation(async (...args) => {
        seen = { status: await statusOf(centre), afterMs: Date.now() - startedAt }
        return original(...args)
      })

      await harness.revert({ batchId })

      expect(seen).toMatchObject({ status: 'suspended' })
      expect((seen as unknown as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(SETTLE_MS)
      expect(await statusOf(centre)).toBe('prelive')
    }, 120_000)

    it('a source archived behind the snapshot comes back unarchived, and says so; archiving again works', async () => {
      const { centre, batchId } = await committed(2)
      await harness.inCls(() => context.get(ArchiveSourceService).run({ centreSlug: centre.slug, sourceLabel: 'fake' }))

      const { sourcesUnarchived } = await harness.revert({ batchId })

      expect(sourcesUnarchived).toBe(1)
      await harness.inCls(() => context.get(ArchiveSourceService).run({ centreSlug: centre.slug, sourceLabel: 'fake' }))
    }, 120_000)

    it('stopped behind the restore: the batch has lost its id, and running revert again finishes from its own audit entry', async () => {
      const { centre, batchId } = await committed(2)
      const { preImportSnapshotId } = await batchOf(centre, batchId)
      const restores = context.get(RestoreService)
      const original = restores.restoreForImport.bind(restores)
      const spy = jest.spyOn(restores, 'restoreForImport').mockImplementationOnce(async (...args) => {
        await original(...args)
        throw new DataJobFailure(DataJobFailureEnum.ERASURE_REAPPLY_FAILED, 'The erasures were not applied again.')
      })

      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'RESTORE_FAILED' })
      expect(await statusOf(centre)).toBe('suspended')
      expect(await batchOf(centre, batchId)).toMatchObject({ status: 'dry_run_reported', preImportSnapshotId: null })

      const { snapshotId } = await harness.revert({ batchId })

      expect(spy).toHaveBeenCalledTimes(2)
      expect(snapshotId).toBe(preImportSnapshotId)
      expect((await batchOf(centre, batchId)).status).toBe('reverted')
      expect(await statusOf(centre)).toBe('prelive')
      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'NOTHING_TO_REVERT' })
    }, 180_000)
  })

  describe('refuses, leaving the centre as it was', () => {
    const refusesLeavingPrelive = async (centre: FreshCentre, batchId: string, code: string) => {
      const restore = jest.spyOn(context.get(RestoreService), 'restoreForImport')
      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code })
      expect(restore).not.toHaveBeenCalled()
      expect(await statusOf(centre)).toBe('prelive')
    }

    it('after active: from golive, and from a console reactivation since', async () => {
      const { centre, batchId } = await committed(2)
      await reviewedByAdmin(db, centre.id)
      await harness.verify(batchId)
      await harness.golive({ centreSlug: centre.slug, confirm: true, dropPending: false })
      const restore = jest.spyOn(context.get(RestoreService), 'restoreForImport')
      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'UNDO_WINDOW_CLOSED' })
      expect(restore).not.toHaveBeenCalled()
      expect(await statusOf(centre)).toBe('active')
      // Suspending it afterwards does not reopen the window: customers may have been there.
      await db.centre.update({ where: { id: centre.id }, data: { status: 'suspended', suspendedAt: new Date() } })
      await onCentre(centre, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { wentLiveAt: null } }))
      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'UNDO_WINDOW_CLOSED' })

      const other = await committed(2)
      await db.auditLogEntry.create({
        data: {
          entityType: 'Centre',
          entityId: other.centre.id,
          actorKind: 'platform_admin',
          newValues: { status: 'active' },
        } as never,
      })
      await refusesLeavingPrelive(other.centre, other.batchId, 'UNDO_WINDOW_CLOSED')
    }, 180_000)

    it('with no grant', async () => {
      const { centre, batchId } = await committed(2)
      await onCentre(centre, (tx) =>
        tx.supportGrant.updateMany({ where: { centreId: centre.id }, data: { revokedAt: new Date() } }),
      )
      await refusesLeavingPrelive(centre, batchId, 'GRANT_NOT_LIVE')
    }, 120_000)

    it('an expired snapshot, by status or by date', async () => {
      const { centre, batchId } = await committed(2)
      const { preImportSnapshotId } = await batchOf(centre, batchId)
      const id = String(preImportSnapshotId)
      await db.centreSnapshot.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } })
      await refusesLeavingPrelive(centre, batchId, 'SNAPSHOT_GONE')
      await context.get(SnapshotService).expire()
      expect((await db.centreSnapshot.findUniqueOrThrow({ where: { id } })).status).toBe('expired')
      await refusesLeavingPrelive(centre, batchId, 'SNAPSHOT_GONE')
    }, 120_000)

    it('a batch that has written nothing, and an unknown one', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(centre, harness.remember(miniFixture(2)))
      await refusesLeavingPrelive(centre, batchId, 'NOTHING_TO_REVERT')
      await expect(harness.revert({ batchId: 'nope' })).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
    }, 120_000)

    it('a later written batch first: then the earlier one can go too', async () => {
      const centre = await freshCentre(db)
      const first = await harness.commitFolder(centre, harness.remember(miniFixture(2)))
      const second = await harness.commitFolder(centre, harness.remember(miniFixture(3)))
      await refusesLeavingPrelive(centre, first.batchId, 'LATER_BATCH_WRITTEN')

      await harness.revert({ batchId: second.batchId })
      expect((await batchOf(centre, second.batchId)).status).toBe('reverted')
      await harness.revert({ batchId: first.batchId })
      expect((await batchOf(centre, first.batchId)).status).toBe('reverted')
    }, 240_000)

    it('ADR-0126: the gateway went live after the snapshot, and the restore would put it back in test', async () => {
      const { centre, batchId } = await committed(2)
      await onCentre(centre, (tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: centre.id,
            provider: 'comgate',
            merchantId: 'm',
            secretCiphertext: Buffer.from('x'),
            keyRef: 'k',
            testMode: false,
            wentLiveAt: new Date(),
          },
        }),
      )
      await refusesLeavingPrelive(centre, batchId, 'GATEWAY_WENT_LIVE')
    }, 120_000)

    it('a schema changed since the snapshot', async () => {
      const { centre, batchId } = await committed(2)
      const { preImportSnapshotId } = await batchOf(centre, batchId)
      const snapshots = context.get(SnapshotService)
      const manifest = await snapshots.getManifest(String(preImportSnapshotId))
      if (!manifest) throw new Error('The snapshot has a manifest.')
      jest.spyOn(snapshots, 'getManifest').mockResolvedValue({ ...manifest, schemaFingerprint: 'another' })
      await refusesLeavingPrelive(centre, batchId, 'SCHEMA_CHANGED')
    }, 120_000)
  })

  describe('prelive', () => {
    it('a suspended centre a batch holds goes back; one nothing holds, or one not suspended, refuses', async () => {
      const { centre } = await committed(2)
      await expect(harness.prelive(centre.slug)).rejects.toMatchObject({ code: 'CENTRE_NOT_SUSPENDED' })
      await db.centre.update({ where: { id: centre.id }, data: { status: 'suspended', suspendedAt: new Date() } })

      await harness.prelive(centre.slug)

      expect(await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).toMatchObject({
        status: 'prelive',
        suspendedAt: null,
      })
      const entry = await onCentre(centre, (tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'Centre', entityId: centre.id },
          orderBy: { id: 'desc' },
        }),
      )
      expect(entry).toMatchObject({ actorKind: 'import', actorAccountId: null })

      const empty = await freshCentre(db)
      await db.centre.update({ where: { id: empty.id }, data: { status: 'suspended', suspendedAt: new Date() } })
      await expect(harness.prelive(empty.slug)).rejects.toMatchObject({ code: 'NOT_HELD' })
      await expect(harness.prelive('no-such-centre')).rejects.toMatchObject({ code: 'CENTRE_NOT_FOUND' })
    }, 120_000)
  })

  describe('with a new grant', () => {
    it('XC-20: the grant revoked before the revert stays revoked, and the one it ran on stays live', async () => {
      const { centre, batchId } = await committed(2)
      const { supportGrantId: revoked } = await batchOf(centre, batchId)
      const grantId = await createSupportGrant(db, 'active', { centreId: centre.id })
      await onCentre(centre, (tx) =>
        tx.supportGrant.update({ where: { id: revoked }, data: { revokedAt: new Date() } }),
      )

      await harness.revert({ batchId, grantId })

      const grants = await onCentre(centre, (tx) =>
        tx.supportGrant.findMany({ where: { centreId: centre.id }, select: { id: true, revokedAt: true } }),
      )
      expect(grants).toEqual(
        expect.arrayContaining([
          { id: revoked, revokedAt: expect.any(Date) },
          { id: grantId, revokedAt: null },
        ]),
      )
      expect(await batchOf(centre, batchId)).toMatchObject({ status: 'reverted', supportGrantId: revoked })
    }, 120_000)

    it('--grant replaces what the batch holds, and the actor is its grantee', async () => {
      const { centre, batchId } = await committed(2)
      const grantId = await createSupportGrant(db, 'active', { centreId: centre.id })
      const accountId = await accountIdOf(db, 'test-platform-admin')
      await onCentre(centre, (tx) =>
        tx.supportGrant.updateMany({
          where: { centreId: centre.id, id: { not: grantId } },
          data: { revokedAt: new Date() },
        }),
      )

      await harness.revert({ batchId, grantId })

      const entry = await onCentre(centre, (tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'ImportBatch', entityId: batchId, newValues: { path: ['action'], equals: 'revert' } },
        }),
      )
      expect(entry.actorAccountId).toBe(accountId)
    }, 120_000)
  })
})
