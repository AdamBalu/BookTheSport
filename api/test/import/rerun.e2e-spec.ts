import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import {
  commitHarness,
  csv,
  customersCsv,
  freshCentre,
  loadableFixture,
  miniFixture,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'

/** The tool's own record of a run, which a run may add to. Everything else stays exactly as it was. */
const OWN_RECORDS = ['audit_log_entry', 'document', 'import_batch', 'centre_support_grant']

/** Data migration design §5.3, §17.2: an identical re-run writes nothing; each row's owner decides a changed one. */
describe('Commit: re-runs', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  /** Row count and the newest `updated_at` of every forced-RLS table of the centre: read from the catalog, never a list. */
  const liveState = async (centreId: string): Promise<Record<string, unknown>> => {
    const tables = await tenantTableNames(db)
    return inCentre(db, centreId, async (tx) => {
      const state: Record<string, unknown> = {}
      for (const { name } of tables) {
        if (OWN_RECORDS.includes(name)) continue
        const [hasUpdated] = await tx.$queryRawUnsafe<{ yes: boolean }[]>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = 'updated_at') AS yes`,
          name,
        )
        const [row] = await tx.$queryRawUnsafe<{ rows: number; newest: Date | null }[]>(
          `SELECT count(*)::int AS rows, ${hasUpdated?.yes ? 'max(updated_at)' : 'NULL::timestamptz'} AS newest
           FROM "${name}" WHERE centre_id = $1::uuid`,
          centreId,
        )
        state[name] = row
      }
      return state
    })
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

  describe('an identical re-run writes nothing', () => {
    it('the whole fixture, stage to commit again: every count zero, row counts and updated_at unchanged', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.remember(loadableFixture()))
      const before = await liveState(centre.id)

      const second = await harness.commitFolder(centre, harness.remember(loadableFixture()))

      expect(second.result.alreadyCommitted).toBe(false)
      expect(second.result.steps.length).toBeGreaterThan(10)
      expect(second.result.steps.filter((step) => step.inserted + step.updated + step.refs > 0)).toEqual([])
      expect(writesOf(second.result)).toBe(0)
      expect(await liveState(centre.id)).toEqual(before)
      const rows = await stagedRows(db, centre.id, second.batchId)
      const plans = new Set(rows.map((row) => row.plan))
      expect([...plans].sort()).toEqual(['adopt', 'skip', 'unchanged'])
      // Files with no id have no ref to find again: they adopt the one row each time, and write nothing unless it differs.
      expect(
        rows
          .filter((row) => row.plan === 'adopt')
          .map((row) => row.file)
          .sort(),
      ).toEqual(['centre_settings', 'company'])
      expect(rows.filter((row) => row.plan === 'skip').map((row) => row.problems?.[0]?.code)).toEqual(
        rows
          .filter((row) => row.plan === 'skip')
          .map(() => expect.stringMatching(/CONSENT_WITHOUT_DATE|MEMBERSHIP_OVERLAP/)),
      )
      expect(second.report.warningCount).toBeGreaterThan(0)
      expect(rows.flatMap((row) => row.problems ?? []).map((problem) => problem.code)).not.toContain('CONFIG_OURS_WINS')
    }, 300_000)

    it('the same batch committed again answers all zero, with no new snapshot', async () => {
      const centre = await freshCentre(db)
      const { batchId, report, result } = await harness.commitFolder(centre, harness.remember(miniFixture(5)))
      const before = await liveState(centre.id)
      const snapshots = () =>
        inCentre(db, centre.id, (tx) => tx.centreSnapshot.count({ where: { centreId: centre.id } }))
      const snapshotCount = await snapshots()

      const again = await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })

      expect(again).toEqual({
        alreadyCommitted: true,
        resumed: false,
        snapshotId: result.snapshotId,
        steps: result.steps.map(({ file }) => ({ file, inserted: 0, updated: 0, refs: 0 })),
      })
      expect(await liveState(centre.id)).toEqual(before)
      expect(await snapshots()).toBe(snapshotCount)
    }, 180_000)
  })

  describe('a changed row, by owner', () => {
    const first = customersCsv({
      id: 'R',
      first_name: 'Jana',
      last_name: 'Stará',
      email: 'stara@example.com',
      phone: '+420700000551',
      customer_number: '4242',
    })
    const changed = customersCsv({
      id: 'R',
      first_name: 'Jana',
      last_name: 'Nová',
      email: 'nova@example.com',
      phone: '+420700000552',
      customer_number: '4243',
    })

    it('an unclaimed, untouched profile follows the source, and the ref moves to this batch', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder({ customers: first }))
      const { batchId, result } = await harness.commitFolder(centre, harness.folder({ customers: changed }))

      expect(result.steps).toEqual([{ file: 'customers', inserted: 0, updated: 2, refs: 1 }])
      const profile = await profileOf(db, centre.id, 'R')
      expect(profile).toEqual(
        expect.objectContaining({
          emailNormalized: 'nova@example.com',
          phoneE164: '+420700000552',
          customerNumber: '4243',
        }),
      )
      expect(profile.people[0]?.lastName).toBe('Nová')
      const ref = await inCentre(db, centre.id, (tx) =>
        tx.externalRef.findFirstOrThrow({ where: { centreId: centre.id, externalId: 'R' } }),
      )
      expect(ref.lastBatchId).toBe(batchId)
    }, 120_000)

    it('a claimed profile is untouched: ours wins, a gap is filled, and it is reported', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({ customers: customersCsv({ id: 'R', last_name: 'Stará', email: 'stara@example.com' }) }),
      )
      const account = await db.userAccount.findFirstOrThrow()
      const { id } = await profileOf(db, centre.id, 'R')
      await inCentre(db, centre.id, (tx) =>
        tx.customerProfile.update({ where: { id }, data: { userAccountId: account.id } }),
      )

      const { batchId, report } = await harness.commitFolder(centre, harness.folder({ customers: changed }))

      const profile = await profileOf(db, centre.id, 'R')
      expect(profile).toEqual(
        expect.objectContaining({
          emailNormalized: 'stara@example.com',
          phoneE164: '+420700000552',
          userAccountId: account.id,
        }),
      )
      expect(profile.people[0]?.lastName).toBe('Stará')
      expect(report.warningCount).toBe(1)
      const [row] = await stagedRows(db, centre.id, batchId)
      expect(row?.problems?.[0]?.code).toBe('PROFILE_OURS_WINS')
    }, 120_000)

    it('a profile staff edited stays too, whoever owns it', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder({ customers: first }))
      const { id } = await profileOf(db, centre.id, 'R')
      await inCentre(db, centre.id, (tx) =>
        tx.customerProfile.update({ where: { id }, data: { updatedBy: 'someone', phoneE164: '+420700000559' } }),
      )
      await harness.commitFolder(centre, harness.folder({ customers: changed }))
      expect(await profileOf(db, centre.id, 'R')).toEqual(
        expect.objectContaining({
          emailNormalized: 'stara@example.com',
          phoneE164: '+420700000559',
          customerNumber: '4242',
        }),
      )
    }, 120_000)

    it('an edited config stays ours, and is reported', async () => {
      const centre = await freshCentre(db)
      const activity = (slot: string) =>
        csv('id,name,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days', `T,Tenis,${slot},60,120,60,14`)
      await harness.commitFolder(centre, harness.folder({ customers: first, activities: activity('60') }))
      await inCentre(db, centre.id, (tx) =>
        tx.activity.updateMany({ where: { centreId: centre.id }, data: { horizonDays: 60, archivedAt: null } }),
      )

      const { batchId, result } = await harness.commitFolder(
        centre,
        harness.folder({ customers: first, activities: activity('30') }),
      )

      expect(writesOf(result)).toBe(0)
      expect(
        await inCentre(db, centre.id, (tx) => tx.activity.findFirstOrThrow({ where: { centreId: centre.id } })),
      ).toEqual(expect.objectContaining({ slotMinutes: 60, horizonDays: 60, archivedAt: null }))
      const rows = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'activities')
      expect(rows[0]?.problems?.[0]?.code).toBe('CONFIG_OURS_WINS')
      expect(rows[0]?.plan).toBe('unchanged')
    }, 120_000)

    it('a membership with a new end follows the source; one staff granted never does', async () => {
      const centre = await freshCentre(db)
      const memberships = (until: string) =>
        csv('customer_id,group_id,valid_from,valid_until', `R,G,2029-01-01,${until}`)
      const groups = csv('id,name', 'G,Členové')
      await harness.commitFolder(
        centre,
        harness.folder({ customers: first, customer_groups: groups, group_memberships: memberships('2029-06-30') }),
      )
      await harness.commitFolder(
        centre,
        harness.folder({ customers: first, customer_groups: groups, group_memberships: memberships('2029-12-31') }),
      )
      const rows = await inCentre(db, centre.id, (tx) =>
        tx.customerGroupMembership.findMany({ where: { centreId: centre.id } }),
      )
      expect(rows).toEqual([expect.objectContaining({ validUntil: new Date('2029-12-31'), source: 'imported' })])
    }, 120_000)
  })

  it('a batch checked before another was committed must be checked again', async () => {
    const centre = await freshCentre(db)
    const earlier = await harness.prepare(
      centre,
      harness.folder({ customers: customersCsv({ id: 'A', last_name: 'A' }) }),
    )
    await harness.commitFolder(centre, harness.folder({ customers: customersCsv({ id: 'A', last_name: 'B' }) }))

    await expect(
      harness.commit({ batchId: earlier.batchId, reportSha8: earlier.report.reportSha8, acceptSkips: 0 }),
    ).rejects.toMatchObject({ code: 'REPORT_STALE' })
  }, 120_000)
})
