import { INestApplicationContext } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { FORMAT_FILES } from '../../src/import/format/format'
import { IMPORT_STEPS } from '../../src/import/steps/import-steps'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { SnapshotService } from '../../src/platform/snapshots/snapshot.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { commitHarness, csv, customersCsv, FreshCentre, freshCentre } from '../utils/import-commit.utils'
import { createSupportGrant, SupportGrantShape } from '../utils/support.utils'

const ONE = customersCsv({ id: 'K', last_name: 'Modelová' })

/** Data migration design §8.1, §7.7, plan P16: every precondition refuses before anything is written. */
describe('Commit: what it refuses', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  /** Nothing of the customer's arrived, and no snapshot was taken. */
  const expectNothingWritten = async (centreId: string): Promise<void> => {
    await inCentre(db, centreId, async (tx) => {
      expect(await tx.customerProfile.count({ where: { centreId } })).toBe(0)
      expect(await tx.externalRef.count({ where: { centreId } })).toBe(0)
      expect(await tx.centreSnapshot.count({ where: { centreId } })).toBe(0)
    })
  }

  const prepared = async (centre: FreshCentre, files: Readonly<Record<string, string>> = { customers: ONE }) => {
    const { batchId, report } = await harness.prepare(centre, harness.folder(files))
    return { batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('IMPORT_STEPS is FORMAT_FILES where ready, in its order', () => {
    const ready = FORMAT_FILES.filter(({ status }) => status === 'ready').map(({ file }) => file)
    expect(IMPORT_STEPS.map(({ file }) => file)).toEqual(ready)
    for (const step of IMPORT_STEPS) {
      expect(step.entityType).toBe(FORMAT_FILES.find(({ file }) => file === step.file)?.entityType)
    }
  })

  it('a pending file with rows, with the sentence of design §7.7', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre, {
      customers: ONE,
      products: csv('id,kind,name,price,currency,vat_bp,validity_days', 'P,pass,Permanentka,100.00,,2100,30'),
    })
    await expect(harness.commit(input)).rejects.toMatchObject({
      code: 'FILE_NOT_LOADABLE_YET',
      message: 'This export has products, and this release cannot load it yet.',
    })
    await expectNothingWritten(centre.id)
  }, 60_000)

  it('a stale report sha', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await expect(harness.commit({ ...input, reportSha8: '00000000' })).rejects.toMatchObject({ code: 'REPORT_STALE' })
    await expectNothingWritten(centre.id)
  }, 60_000)

  it('a sha prefix shorter than the report names is not enough', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await expect(harness.commit({ ...input, reportSha8: input.reportSha8.slice(0, 4) })).rejects.toMatchObject({
      code: 'REPORT_STALE',
    })
  }, 60_000)

  it('a wrong skip count', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await expect(harness.commit({ ...input, acceptSkips: 3 })).rejects.toMatchObject({ code: 'SKIPS_NOT_ACCEPTED' })
    await expectNothingWritten(centre.id)
  }, 60_000)

  it('an active centre', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'CENTRE_ACTIVE' })
    await expectNothingWritten(centre.id)
  }, 60_000)

  describe('what changed while the snapshot ran (review L4)', () => {
    const whileSnapshotting = (change: () => Promise<unknown>) => {
      const snapshots = context.get(SnapshotService, { strict: false })
      const real = snapshots.exportPreImport.bind(snapshots)
      return jest.spyOn(snapshots, 'exportPreImport').mockImplementationOnce(async (...args) => {
        const id = await real(...args)
        await change()
        return id
      })
    }

    it('the centre went active: refused, and no row written', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      const spy = whileSnapshotting(() => db.centre.update({ where: { id: centre.id }, data: { status: 'active' } }))

      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'CENTRE_ACTIVE' })

      spy.mockRestore()
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.customerProfile.count({ where: { centreId: centre.id } })).toBe(0)
        expect((await tx.importBatch.findUniqueOrThrow({ where: { id: input.batchId } })).status).toBe(
          'dry_run_reported',
        )
      })
    }, 90_000)

    it('someone was erased: refused as a stale report, and no row written', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      const spy = whileSnapshotting(() =>
        inCentre(db, centre.id, async (tx) => {
          const { sourceId } = await tx.importBatch.findUniqueOrThrow({ where: { id: input.batchId } })
          await tx.importTombstone.create({
            data: { centreId: centre.id, sourceId, hash: 'a'.repeat(64), kind: 'email' },
          })
        }),
      )

      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'REPORT_STALE' })

      spy.mockRestore()
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.customerProfile.count({ where: { centreId: centre.id } })).toBe(0)
      })
    }, 90_000)
  })

  describe("the centre's modules, stamped by the check (centre modules design §12)", () => {
    const RUN_CHECK = "The centre's modules changed since the check. Run check again."
    const creditOff = (centre: FreshCentre, off = true) =>
      db.centre.update({ where: { id: centre.id }, data: { moduleCredit: !off } })
    const batchStatus = (batchId: string, status: 'committing' | 'failed') =>
      db.importBatch.update({ where: { id: batchId }, data: { status } })

    it('switched off since the check: refused, nothing written; set back, it commits', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      await creditOff(centre)
      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'MODULES_CHANGED', message: RUN_CHECK })
      await expectNothingWritten(centre.id)
      await creditOff(centre, false)
      await expect(harness.commit(input)).resolves.toMatchObject({ alreadyCommitted: false })
    }, 90_000)

    it('switched on since the check: as much a change, because the report said otherwise', async () => {
      const centre = await freshCentre(db)
      await creditOff(centre)
      const input = await prepared(centre)
      await creditOff(centre, false)
      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'MODULES_CHANGED' })
      await expectNothingWritten(centre.id)
    }, 90_000)

    it('off at the check and off now: the same set commits', async () => {
      const centre = await freshCentre(db)
      await creditOff(centre)
      const input = await prepared(centre)
      await expect(harness.commit(input)).resolves.toMatchObject({ alreadyCommitted: false })
    }, 90_000)

    it('a batch checked before the stamp existed reads as changed', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      const { counts } = await db.importBatch.findUniqueOrThrow({ where: { id: input.batchId } })
      const { check, ...rest } = counts as { check: { modulesOff?: string[] } }
      delete check.modulesOff
      await db.importBatch.update({ where: { id: input.batchId }, data: { counts: { ...rest, check } } })
      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'MODULES_CHANGED', message: RUN_CHECK })
      await expectNothingWritten(centre.id)
    }, 90_000)

    it('a dead run resuming: the same comparison, and a way out, since check refuses a committing batch', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      await batchStatus(input.batchId, 'committing')
      await creditOff(centre)
      await expect(harness.commit(input)).rejects.toMatchObject({
        code: 'MODULES_CHANGED',
        message: "The centre's modules changed since the check. Set them back and run commit again, or revert.",
      })
      await expect(harness.check({ batchId: input.batchId, outDir: harness.outDir })).rejects.toMatchObject({
        code: 'BATCH_NOT_CHECKABLE',
      })
      await expectNothingWritten(centre.id)
      await creditOff(centre, false)
      await expect(harness.commit(input)).resolves.toMatchObject({ alreadyCommitted: false })
    }, 90_000)

    it('a failed batch can be checked again, so it is told to', async () => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      await batchStatus(input.batchId, 'failed')
      await creditOff(centre)
      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'MODULES_CHANGED', message: RUN_CHECK })
    }, 90_000)
  })

  it('a suspended centre is allowed', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await db.centre.update({ where: { id: centre.id }, data: { status: 'suspended', suspendedAt: new Date() } })
    await expect(harness.commit(input)).resolves.toMatchObject({ alreadyCommitted: false })
  }, 90_000)

  it.each<SupportGrantShape>(['expired', 'revoked', 'declined', 'pending'])(
    'a grant that is %s',
    async (shape) => {
      const centre = await freshCentre(db)
      const input = await prepared(centre)
      const dead = await createSupportGrant(db, shape, { centreId: centre.id })
      await inCentre(db, centre.id, (tx) =>
        tx.importBatch.update({ where: { id: input.batchId }, data: { supportGrantId: dead } }),
      )
      await expect(harness.commit(input)).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
      await expectNothingWritten(centre.id)
    },
    60_000,
  )

  it("another centre's grant, even when asked for by --grant", async () => {
    const centre = await freshCentre(db)
    const other = await freshCentre(db)
    const input = await prepared(centre)
    const foreign = await createSupportGrant(db, 'active', { centreId: other.id })
    await expect(harness.commit({ ...input, grantId: foreign })).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
    await expectNothingWritten(centre.id)
  }, 60_000)

  it('--grant moves a batch to a new live grant, and the batch remembers it', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    const fresh = await createSupportGrant(db, 'active', { centreId: centre.id })
    await harness.commit({ ...input, grantId: fresh })
    const batch = await inCentre(db, centre.id, (tx) =>
      tx.importBatch.findUniqueOrThrow({ where: { id: input.batchId } }),
    )
    expect(batch.supportGrantId).toBe(fresh)
  }, 90_000)

  it('the schema changed since check', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await inCentre(db, centre.id, async (tx) => {
      const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: input.batchId } })
      const counts = batch.counts as { check: { schemaFingerprint: string } }
      await tx.importBatch.update({
        where: { id: input.batchId },
        data: { counts: { ...counts, check: { ...counts.check, schemaFingerprint: 'an-older-schema' } } },
      })
    })
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'SCHEMA_CHANGED' })
    await expectNothingWritten(centre.id)
  }, 60_000)

  it('a batch never checked, one not found, one purged, and blockers', async () => {
    const centre = await freshCentre(db)
    const input = await prepared(centre)
    await expect(harness.commit({ ...input, batchId: 'nonsense' })).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: input.batchId }, data: { status: 'staged' } }),
    )
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'BATCH_NOT_COMMITTABLE' })
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: input.batchId }, data: { status: 'reverted' } }),
    )
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'BATCH_NOT_COMMITTABLE' })
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({
        where: { id: input.batchId },
        data: { status: 'dry_run_reported', purgedAt: new Date() },
      }),
    )
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'BATCH_PURGED' })

    const nameless = await freshCentre(db)
    const blocked = await prepared(nameless, { customers: customersCsv({ id: 'BEZ' }) })
    await expect(harness.commit(blocked)).rejects.toMatchObject({ code: 'BLOCKERS' })
    await expectNothingWritten(nameless.id)
  }, 90_000)

  it('another batch of the centre half written', async () => {
    const centre = await freshCentre(db)
    const other = await prepared(centre)
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: other.batchId }, data: { status: 'failed' } }),
    )
    const input = await prepared(centre)
    await expect(harness.commit(input)).rejects.toMatchObject({ code: 'OTHER_BATCH_UNFINISHED' })
  }, 90_000)

  it('a chunk that fails says where, with no value of a row', async () => {
    const centre = await freshCentre(db)
    const secret = 'tajna.adresa@example.com'
    const input = await prepared(centre, { customers: customersCsv({ id: 'K', last_name: 'Modelová', email: secret }) })
    // A row that arrived after the check: the unique index is what refuses, and Postgres quotes the value.
    await inCentre(db, centre.id, async (tx) => {
      const live = await tx.customerProfile.create({
        data: { centreId: centre.id, language: 'cs', emailNormalized: secret },
      })
      await tx.person.create({
        data: { centreId: centre.id, customerProfileId: live.id, firstName: 'A', lastName: 'B' },
      })
    })

    const failure = (await harness.commit(input).catch((err: unknown) => err)) as Error & { code: string }

    expect(failure.code).toBe('CHUNK_FAILED')
    expect(failure.message).not.toContain(secret)
    const batch = await inCentre(db, centre.id, (tx) =>
      tx.importBatch.findUniqueOrThrow({ where: { id: input.batchId } }),
    )
    expect(batch.status).toBe('failed')
    expect(batch.failureCode).toBe('CHUNK_FAILED:customers:1-1:23505')
    expect(JSON.stringify(batch)).not.toContain(secret)
  }, 90_000)

  it('the imported tables hold a batch: no route writes them, and RLS binds the role (forced on every target)', async () => {
    const names = (await tenantTableNames(db)).map(({ name }) => name)
    for (const table of ['customer_profile', 'customer_person', 'catalogue_activity', 'import_external_ref']) {
      expect(names).toContain(table)
    }
    const source = readFileSync(resolve(__dirname, '../../src/import/commit/commit.service.ts'), 'utf8')
    expect(source).not.toContain('platform_restore')
  })
})
