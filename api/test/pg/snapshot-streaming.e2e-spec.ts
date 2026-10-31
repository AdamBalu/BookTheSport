import { INestApplication } from '@nestjs/common'
import { performance } from 'node:perf_hooks'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { platformAdminToken, platformHost } from '../utils/auth.utils'
import { inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const { jih, sever } = CENTRE_IDS
const snapshotsUrl = (centreId: string) => `/${PLATFORM_TAG}/centres/${centreId}/snapshots`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`

const SMALL = 30_000
const LARGE = 300_000
/** Each note holds this many characters: the large run's rows alone are about 200 MB of text, the small one's about 20 MB. */
const NOTE_CHARS = 500
/**
 * Live memory above the state after boot, at either size, sampled right after a forced collection: what the job holds on
 * to, whatever V8's lazy heap does. In a jest worker plain RSS moved by 600 MB between two runs of the same code. The code
 * that held a centre in memory reached 1 752 MB of RSS exporting the large centre and 3 029 MB restoring it, in the api
 * alone; the streaming code peaked at 704 MB of RSS in the api with 3 million rows (plan, running notes).
 */
const LIVE_GROWTH_LIMIT_MB = 200
/** The large run may hold this much more than the small run, with ten times the rows. */
const SIZE_GROWTH_LIMIT_MB = 150
const BULK_TX = { maxWait: 10_000, timeout: 600_000 }
const SAMPLE_MS = 2_000
const NOTES_PROFILE = '0190b5a0-0000-7000-8000-00000000abcd'
const MB = 1024 * 1024

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void
const liveBytes = () => {
  const { heapUsed, external } = process.memoryUsage()
  return heapUsed + external
}

/** Real PostgreSQL only: PGlite's single session would answer a held advisory lock, and it holds the rows in memory. */
describe('Snapshot streaming on real PostgreSQL (data migration plan P5, P6)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const idle = () => app.get(DataJobRunner).idle()

  describe('claim', () => {
    /** Holds `centre-data:<id>` on another connection while `fn` runs. */
    const withLockHeld = <T>(centreId: string, fn: () => Promise<T>): Promise<T> =>
      db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`centre-data:${centreId}`}, 0))`
          return fn()
        },
        { timeout: 30_000 },
      )

    it('claim answers DATA_JOB_RUNNING at once while the lock is held', async () => {
      const started = performance.now()
      const res = await withLockHeld(sever, () => api().post(snapshotsUrl(sever)).set(asPlatform))
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'DATA_JOB_RUNNING',
        message: 'Another data job is running for this centre.',
      })
      expect(performance.now() - started).toBeLessThan(5_000)
    })

    it('a reactivation answers the same at once', async () => {
      await db.centre.update({ where: { id: sever }, data: { status: 'suspended', suspendedAt: new Date() } })
      const started = performance.now()
      const res = await withLockHeld(sever, () =>
        api().post(`/${PLATFORM_TAG}/centres/${sever}/reactivate`).set(asPlatform),
      )
      expect(res.body.code).toBe('DATA_JOB_RUNNING')
      expect(performance.now() - started).toBeLessThan(5_000)
      await db.centre.update({ where: { id: sever }, data: { status: 'active', suspendedAt: null } })
    })
  })

  describe('self-references', () => {
    const CHAIN = 5_000
    const ROWS = 20_000
    /** Linear ordering takes seconds; the old `rows.find` per row and per FK would take hours. */
    const BUDGET_MS = 120_000
    const idOf = (n: string) => `('c9000000-0000-4000-8000-' || lpad((${n})::text, 12, '0'))::uuid`
    const inSever = (fn: (tx: OwnerTx) => Promise<unknown>) =>
      db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.centre_id', ${sever}, true)`
          await fn(tx)
        },
        { timeout: 120_000 },
      )

    it('self-referenced rows insert in order, 20 000 customer_profile rows with merges, under a time budget', async () => {
      // Ids rise along each chain, so the export's ORDER BY id hands every merged row out before its survivor. The first
      // 5 000 are one chain, deeper than any real one (they are flattened): it must not overflow a stack either.
      const merged = `g < ${String(CHAIN)} OR (g > ${String(CHAIN)} AND g % 2 = 1 AND g < ${String(ROWS)})`
      await inSever((tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO customer_profile (id, centre_id, language, merged_into_id, merged_at, updated_at)
           SELECT ${idOf('g')}, $1::uuid, 'cs', CASE WHEN ${merged} THEN ${idOf('g + 1')} END,
             CASE WHEN ${merged} THEN now() END, now()
           FROM generate_series(1, ${String(ROWS)}) g`,
          sever,
        ),
      )
      const count = () =>
        inCentre(db, sever, (tx) =>
          tx.customerProfile.count({ where: { centreId: sever, mergedIntoId: { not: null } } }),
        )
      const mergedBefore = await count()
      const started = performance.now()
      const created = await api().post(snapshotsUrl(sever)).set(asPlatform).expect(202)
      await idle()
      await db.centre.update({ where: { id: sever }, data: { status: 'suspended', suspendedAt: new Date() } })
      const restored = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: created.body.id }).expect(202)
      await idle()
      const elapsed = performance.now() - started
      await db.centre.update({ where: { id: sever }, data: { status: 'active', suspendedAt: null } })
      const row = await db.centreRestore.findUniqueOrThrow({ where: { id: restored.body.id } })
      expect({ status: row.status, failureCode: row.failureCode }).toEqual({ status: 'completed', failureCode: null })
      expect(await count()).toBe(mergedBefore)
      expect(mergedBefore).toBeGreaterThan(CHAIN)
      process.stdout.write(`
  snapshot self-references: export and restore of ${String(ROWS)} rows, ${String(Math.round(elapsed))} ms
`)
      expect(elapsed).toBeLessThan(BUDGET_MS)
      await inSever(async (tx) => {
        const fake = `id >= ${idOf('1')} AND id <= ${idOf(String(ROWS))}`
        await tx.$executeRawUnsafe(`UPDATE customer_profile SET merged_into_id = NULL, merged_at = NULL WHERE ${fake}`)
        await tx.$executeRawUnsafe(`DELETE FROM customer_profile WHERE ${fake}`)
      })
    }, 300_000)
  })

  describe('memory', () => {
    /** Exactly `rows` notes at jih, each on the same one profile. */
    const setNotes = (rows: number) =>
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${jih}, true)`
        await tx.$executeRaw`DELETE FROM customer_note WHERE centre_id = ${jih}::uuid`
        const [author] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM identity_staff_member WHERE centre_id = ${jih}::uuid ORDER BY id LIMIT 1`
        if (!author) throw new Error('jih has no staff member.')
        const profile = await tx.customerProfile.upsert({
          where: { id: NOTES_PROFILE },
          update: {},
          create: { id: NOTES_PROFILE, centreId: jih, language: 'cs' },
          select: { id: true },
        })
        await tx.$executeRaw`
          INSERT INTO customer_note (id, centre_id, customer_profile_id, author_staff_id, text, updated_at)
          SELECT gen_random_uuid(), ${jih}::uuid, ${profile.id}::uuid, ${author.id}::uuid,
            left(repeat(md5(g::text), ${Math.ceil(NOTE_CHARS / 32)}::int), ${NOTE_CHARS}::int), now()
          FROM generate_series(1, ${rows}::int) g`
      }, BULK_TX)

    /** One export, and one restore (which takes a pre-restore export too), through the routes: the peak of live memory. */
    const exportAndRestore = async (expectedNotes: number): Promise<number> => {
      let peak = 0
      const sampler = setInterval(() => {
        collect()
        peak = Math.max(peak, liveBytes())
      }, SAMPLE_MS)
      try {
        const created = await api().post(snapshotsUrl(jih)).set(asPlatform).expect(202)
        await idle()
        await db.centre.update({ where: { id: jih }, data: { status: 'suspended', suspendedAt: new Date() } })
        const restored = await api()
          .post(RESTORES_URL)
          .set(asPlatform)
          .send({ snapshotId: created.body.id })
          .expect(202)
        await idle()
        const row = await db.centreRestore.findUniqueOrThrow({ where: { id: restored.body.id } })
        expect({ status: row.status, failureCode: row.failureCode }).toEqual({ status: 'completed', failureCode: null })
        const notes = await inCentre(db, jih, (tx) => tx.customerNote.count({ where: { centreId: jih } }))
        expect(notes).toBe(expectedNotes)
        await db.centre.update({ where: { id: jih }, data: { status: 'active', suspendedAt: null } })
      } finally {
        clearInterval(sampler)
      }
      return peak
    }

    it('export and restore stay bounded in memory', async () => {
      collect()
      const baseline = liveBytes()
      await setNotes(SMALL)
      const small = await exportAndRestore(SMALL)
      await setNotes(LARGE)
      const large = await exportAndRestore(LARGE)
      await setNotes(0)
      const report = {
        baselineMb: Math.round(baseline / MB),
        smallPeakMb: Math.round(small / MB),
        largePeakMb: Math.round(large / MB),
      }
      process.stdout.write(`\n  snapshot memory: ${JSON.stringify(report)}\n`)
      expect((small - baseline) / MB).toBeLessThan(LIVE_GROWTH_LIMIT_MB)
      expect((large - baseline) / MB).toBeLessThan(LIVE_GROWTH_LIMIT_MB)
      expect((large - small) / MB).toBeLessThan(SIZE_GROWTH_LIMIT_MB)
    }, 900_000)
  })
})
