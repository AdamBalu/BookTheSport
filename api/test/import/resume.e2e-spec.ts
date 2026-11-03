import { INestApplicationContext } from '@nestjs/common'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { chunkRanges } from '../../src/import/commit/chunks'
import { ImportDb } from '../../src/import/db/import-db.service'
import { IMPORT_STEPS } from '../../src/import/steps/import-steps'
import { SnapshotService } from '../../src/platform/snapshots/snapshot.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SESSION_LOCK, SessionLock } from '../../src/prisma/session-lock'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { commitHarness, freshCentre, miniFixture, writesOf } from '../utils/import-commit.utils'

const CUSTOMERS = 6

/** Data migration design §8.1, §8.2, plan P9, P16, review focus 4: a chunk is atomic, a resume is exact, undo stays undo. */
describe('Commit: failure and resume', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let uninterrupted: Record<string, unknown>

  /** The written state, row for row, with what differs by nature taken out: ids, timestamps and sequence numbers. */
  const stateOf = (centreId: string): Promise<Record<string, unknown>> =>
    inCentre(db, centreId, async (tx) => {
      const where = { centreId }
      const sorted = (rows: readonly unknown[]): string[] => rows.map((row) => JSON.stringify(row)).sort()
      const refs = await tx.externalRef.findMany({ where })
      const profiles = await tx.customerProfile.findMany({ where, include: { people: true } })
      const refOf = new Map(refs.map((ref) => [ref.entityId, ref.externalId]))
      return {
        refs: sorted(refs.map((ref) => [ref.entityType, ref.externalId, ref.checksum])),
        profiles: sorted(
          profiles.map((profile) => [
            refOf.get(profile.id),
            profile.emailNormalized,
            profile.phoneE164,
            /^\d{6,}$/.test(profile.customerNumber) ? 'sequence' : profile.customerNumber,
            profile.lastActivityAt,
            profile.people.map((person) => [person.relation, person.firstName, person.lastName, person.dateOfBirth]),
          ]),
        ),
        consents: await tx.consentRecord.count({ where }),
        notes: sorted((await tx.customerNote.findMany({ where })).map((note) => note.text)),
        memberships: sorted(
          (await tx.customerGroupMembership.findMany({ where })).map((row) => [
            row.source,
            row.validFrom,
            row.validUntil,
          ]),
        ),
        activities: sorted((await tx.activity.findMany({ where })).map((row) => [row.name, row.slotMinutes])),
        courts: sorted((await tx.resource.findMany({ where })).map((row) => row.name)),
        links: await tx.resourceActivity.count({ where }),
        addOns: await tx.addOn.count({ where }),
        hours: await tx.openingHours.count({ where }),
        exceptions: await tx.openingException.count({ where }),
        closures: await tx.resourceClosure.count({ where }),
        groups: sorted((await tx.customerGroup.findMany({ where })).map((row) => row.name)),
        lists: await tx.priceList.count({ where }),
        cells: await tx.priceCell.count({ where }),
        surcharges: await tx.surcharge.count({ where }),
        providers: await tx.benefitProvider.count({ where }),
        coverage: await tx.benefitCoverage.count({ where }),
        company: await tx.centreCompany.count({ where }),
        series: sorted(
          (await tx.numberSeries.findMany({ where })).map((row) => [row.kind, row.pattern, row.nextNumber]),
        ),
        settings: (await tx.centreSettings.findUniqueOrThrow({ where })).holdMinutes,
        bookings: sorted(
          (await tx.booking.findMany({ where, include: { participants: true, events: true, orderLines: true } })).map(
            (row) => [
              refOf.get(row.id),
              row.status,
              row.origin,
              row.source,
              row.payLater,
              row.startsAt,
              row.endsAt,
              row.participants.length,
              row.events.map((event) => [event.kind, event.toStatus, event.actorKind, event.limitStrike]),
              row.orderLines.map((line) => [line.kind, line.amountMinor, line.vatRateBp, line.label]),
            ],
          ),
        ),
        products: sorted(
          (await tx.product.findMany({ where, include: { items: true } })).map((row) => [row.name, row.items.length]),
        ),
        discountCodes: sorted((await tx.discountCode.findMany({ where })).map((row) => [row.code, row.maxUses])),
        passes: sorted(
          (await tx.passAllowance.findMany({ where, include: { uses: true } })).map((row) => [
            row.usesGranted,
            row.valuePerUseMinor,
            row.uses.map((use) => [use.kind, use.delta]),
          ]),
        ),
        productMemberships: sorted((await tx.membership.findMany({ where })).map((row) => [row.startsOn, row.endsOn])),
        vouchers: sorted((await tx.giftVoucher.findMany({ where })).map((row) => [row.codeHash, row.faceValueMinor])),
        orders: await tx.order.count({ where }),
        orderStatuses: sorted((await tx.order.findMany({ where })).map((row) => row.status)),
        dueParts: sorted(
          (await tx.orderDuePart.findMany({ where })).map((row) => [row.purpose, row.amountMinor, row.dueAt]),
        ),
        ledger: sorted(
          (await tx.ledgerEntry.findMany({ where, include: { transaction: true } })).map((entry) => [
            refOf.get(entry.bookingId ?? ''),
            entry.transaction.kind,
            String(entry.amountMinor),
          ]),
        ),
        visits: sorted((await tx.attendance.findMany({ where })).map((row) => [row.method, row.day, row.checkedInAt])),
        pastPayments: sorted(
          (await tx.importedPayment.findMany({ where })).map((row) => [
            row.amountMinor,
            row.paidAt,
            row.methodLabel,
            row.reference,
          ]),
        ),
      }
    })

  /** The fixture's first customers hold no debt, and a step with no rows never runs. */
  const miniWithDebt = (): string => {
    const dir = miniFixture(CUSTOMERS)
    const first = readFileSync(join(dir, 'customers.csv'), 'utf8').split('\n')[1]?.split(',')[0] ?? ''
    appendFileSync(join(dir, 'debts.csv'), `D-RESUME,${first},,100.00,,2030-02-28T23:59,charge,Dluh\n`)
    return dir
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, harness.remember(miniWithDebt()))
    uninterrupted = await stateOf(centre.id)
  }, 240_000)

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('chunks cover a range exactly once, in order', () => {
    expect(chunkRanges(1, 25_000)).toEqual([
      { from: 1, to: 10_000 },
      { from: 10_001, to: 20_000 },
      { from: 20_001, to: 25_000 },
    ])
    expect(chunkRanges(5, 4)).toEqual([])
  })

  describe.each(IMPORT_STEPS.map((step) => [step.file, step] as const))('a failure in %s', (file, step) => {
    it('rolls its chunk back, leaves the batch failed, and resumes to the same state as an uninterrupted run', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(centre, harness.remember(miniWithDebt()))
      const input = { batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }
      const real = step.commit.bind(step)
      // After the step's own writes, so the rollback is what is under test, not a failure before anything happened.
      jest.spyOn(step, 'commit').mockImplementationOnce(async (...args) => {
        await real(...args)
        throw new Error('injected: duplicate key value (secret@example.com)')
      })

      const failure: unknown = await harness.commit(input).catch((err: unknown) => err)

      expect(failure).toMatchObject({ code: 'CHUNK_FAILED' })
      const failed = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(failed.status).toBe('failed')
      expect(failed.failureCode).toContain(`CHUNK_FAILED:${file}:`)
      const firstSnapshot = failed.preImportSnapshotId
      expect(firstSnapshot).not.toBeNull()

      const resumed = await harness.commit(input)

      expect(resumed.resumed).toBe(true)
      expect(resumed.snapshotId).toBe(firstSnapshot)
      const batch = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch).toEqual(
        expect.objectContaining({ status: 'committed', failureCode: null, preImportSnapshotId: firstSnapshot }),
      )
      expect(await stateOf(centre.id)).toEqual(uninterrupted)
      expect(
        await inCentre(db, centre.id, (tx) =>
          tx.centreSnapshot.count({ where: { centreId: centre.id, kind: 'pre_import' } }),
        ),
      ).toBe(1)
    }, 180_000)
  })

  it('a process that died mid-run (status committing) resumes on its snapshot', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(centre, harness.remember(miniWithDebt()))
    const input = { batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }
    const customers = IMPORT_STEPS.find((step) => step.file === 'customers')
    if (!customers) throw new Error('No customers step')
    jest.spyOn(customers, 'commit').mockRejectedValueOnce(new Error('injected'))
    await harness.commit(input).catch(() => undefined)
    // As a killed process leaves it: no `failed`, because nothing got to write it.
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: batchId }, data: { status: 'committing', failureCode: null } }),
    )

    await harness.commit(input)

    expect(await stateOf(centre.id)).toEqual(uninterrupted)
  }, 180_000)

  it('a re-check of a failed batch takes no second snapshot, and the next commit restarts harmlessly', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(centre, harness.remember(miniWithDebt()))
    const notes = IMPORT_STEPS.find((step) => step.file === 'customer_notes')
    if (!notes) throw new Error('No notes step')
    jest.spyOn(notes, 'commit').mockRejectedValueOnce(new Error('injected'))
    await harness
      .commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      .catch(() => undefined)
    const snapshotId = (
      await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
    ).preImportSnapshotId

    const again = await harness.check({ batchId, outDir: harness.outDir })
    const result = await harness.commit({ batchId, reportSha8: again.reportSha8, acceptSkips: again.skipCount })

    expect(result.snapshotId).toBe(snapshotId)
    expect(await stateOf(centre.id)).toEqual(uninterrupted)
    expect(writesOf(result)).toBeGreaterThan(0)
  }, 180_000)

  it('a stale second process stops at its next chunk, leaving the batch to the run that took over', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(centre, harness.remember(miniWithDebt()))
    const importDb = context.get(ImportDb)
    const real = importDb.step.bind(importDb)
    let steps = 0
    jest.spyOn(importDb, 'step').mockImplementation(async (centreId, fn) => {
      steps += 1
      // A few chunks in, between transactions: what another `commit` taking the id over does.
      if (steps === 8) {
        await inCentre(db, centre.id, async (tx) => {
          const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } })
          await tx.importBatch.update({
            where: { id: batchId },
            data: { progress: { ...(batch.progress as object), runId: 'a-newer-run' } },
          })
        })
      }
      return real(centreId, fn)
    })

    await expect(
      harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
    ).rejects.toMatchObject({ code: 'COMMIT_SUPERSEDED' })

    const batch = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
    expect(batch.status).toBe('committing')
  }, 180_000)

  it('the session lock comes after the snapshot, so the snapshot claim never meets this commit (plan P9)', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(centre, harness.remember(miniWithDebt()))
    const order: string[] = []
    const lock = context.get<SessionLock>(SESSION_LOCK, { strict: false })
    const realRun = lock.run.bind(lock)
    jest.spyOn(lock, 'run').mockImplementation((name, fn) => {
      order.push(`lock ${name}`)
      return realRun(name, fn)
    })
    const snapshots = context.get(SnapshotService, { strict: false })
    const realExport = snapshots.exportPreImport.bind(snapshots)
    jest.spyOn(snapshots, 'exportPreImport').mockImplementation((...args) => {
      order.push('snapshot')
      return realExport(...args)
    })

    await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })

    expect(order).toEqual(['snapshot', `lock centre-data:${centre.id}`])
  }, 180_000)
})
