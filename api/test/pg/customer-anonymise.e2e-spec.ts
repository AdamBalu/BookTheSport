import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { performance } from 'node:perf_hooks'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CUSTOMER_DATA_TAG, RETENTION_PATH } from '../../src/customer-data/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { anonymiseTaskOf } from '../customer-data/retention-fixtures'
import { cardBooking, createCardTestApp, deskProfile } from '../customer-desk/card-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const { jih } = CENTRE_IDS
/** Tuesday 10 November 2026, 10:00 at jih. */
const NOW = '2026-11-10T09:00:00.000Z'
const now = new Date(NOW)
const OLD = new Date('2020-01-15T10:00:00.000Z')
const URL = centreUrl('jih', `/${CUSTOMER_DATA_TAG}/${RETENTION_PATH}`)
const lockKey = (profileId: string) => `customer:${profileId}`
const PROFILES = 50_000
/** Customer-data design §4.3: one statement, at 50 000 profiles, bookings through the existing index. */
const COUNT_BUDGET_MS = 500
const RUNS = 20
const BULK_TX = { maxWait: 10_000, timeout: 600_000 }

/**
 * Customer-data design §4.3, §6, §11 T5 on the real PostgreSQL: a booking landing while the job waits for a profile's lock
 * keeps the profile, a whole batch fits its transaction timeout, and the count meets its budget at 50 000 profiles.
 */
describe('CustomerAnonymiseTask on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, jih, fn)
  const runJob = () => {
    const task = anonymiseTaskOf(app)
    return app.get(ClsService).run(() => task.run(now))
  }
  const oldProfile = () =>
    onJih((tx) => deskProfile(tx, { firstName: 'Karel', lastName: 'Starý', phoneE164: null, createdAt: OLD }))
  const waiting = async (): Promise<number> => {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`
    return row?.n ?? 0
  }
  const untilWaiting = async (n: number): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      if ((await waiting()) >= n) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`Expected ${String(n)} sessions waiting for a lock.`)
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    freezeDate(NOW)
  }, 120_000)

  afterAll(async () => {
    await app.close()
  })

  it('keeps a profile whose booking commits while the job waits for its lock (§6)', async () => {
    const racer = await oldProfile()
    const base = await waiting()
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    let ready: () => void = () => undefined
    const held = new Promise<void>((resolve) => (ready = resolve))
    // As a desk write: the profile's lock first, then the booking, committing after the job has listed the profile.
    const desk = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${jih}, true)`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey(racer)}, 0))`
        ready()
        await released
        await cardBooking(tx, { profileId: racer, startsAt: new Date('2026-11-09T09:00:00.000Z'), status: 'completed' })
      },
      { timeout: 60_000 },
    )
    await held
    const job = runJob()
    await untilWaiting(base + 1)
    release()
    await desk
    await job
    const { anonymisedAt } = await onJih((tx) =>
      tx.customerProfile.findUniqueOrThrow({ where: { id: racer }, select: { anonymisedAt: true } }),
    )
    expect(anonymisedAt).toBeNull()
  }, 60_000)

  it('erases a whole batch well inside its transaction timeout', async () => {
    await onJih(async (tx) => {
      await tx.$executeRaw`
        CREATE TEMP TABLE batch ON COMMIT DROP AS
        SELECT g AS n, gen_random_uuid() AS id FROM generate_series(1, 200) g`
      await tx.$executeRaw`
        INSERT INTO customer_profile (id, centre_id, language, created_at, updated_at)
        SELECT id, ${jih}::uuid, 'cs', ${OLD}::timestamptz AT TIME ZONE 'UTC', now() FROM batch`
      await tx.$executeRaw`
        INSERT INTO customer_person (id, centre_id, customer_profile_id, first_name, last_name, updated_at)
        SELECT gen_random_uuid(), ${jih}::uuid, id, 'Jméno' || n, 'Příjmení' || n, now() FROM batch`
    })
    const started = performance.now()
    await runJob()
    const elapsed = performance.now() - started
    process.stdout.write(`\n  a batch of 200 erasures: ${String(Math.round(elapsed))} ms\n`)
    // The racer of the test above is all that is left.
    const left = await onJih((tx) =>
      tx.customerProfile.count({ where: { centreId: jih, anonymisedAt: null, createdAt: OLD, mergedIntoId: null } }),
    )
    expect(left).toBe(1)
    expect(elapsed).toBeLessThan(30_000)
  }, 120_000)

  it(`answers the count at ${String(PROFILES)} profiles in under ${String(COUNT_BUDGET_MS)} ms at the 95th percentile`, async () => {
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${jih}, true)`
      await tx.$executeRaw`
        CREATE TEMP TABLE vol ON COMMIT DROP AS
        SELECT g AS n, gen_random_uuid() AS id, gen_random_uuid() AS person FROM generate_series(1, ${PROFILES}::int) g`
      // Every profile is old by its own columns, the worst case: only its bookings and check-ins can keep it.
      await tx.$executeRaw`
        INSERT INTO customer_profile (id, centre_id, language, created_at, updated_at)
        SELECT id, ${jih}::uuid, 'cs', ${OLD}::timestamptz AT TIME ZONE 'UTC', now() FROM vol`
      await tx.$executeRaw`
        INSERT INTO customer_person (id, centre_id, customer_profile_id, first_name, last_name, updated_at)
        SELECT person, ${jih}::uuid, id, 'Jméno' || n, 'Příjmení' || n, now() FROM vol`
      // Imported visits: one with no booking, pass use or membership must be (checkin_attendance_entry), and the count
      // reads a visit whatever its method.
      await tx.$executeRaw`
        INSERT INTO checkin_attendance (id, centre_id, person_id, day, method, checked_in_at, updated_at)
        SELECT gen_random_uuid(), ${jih}::uuid, person, (now() - n * interval '1 hour')::date, 'imported',
               now() - n * interval '1 hour', now()
        FROM vol WHERE n % 2 = 0`
    }, BULK_TX)
    await db.$executeRaw`ANALYZE customer_profile`
    await db.$executeRaw`ANALYZE customer_person`
    await db.$executeRaw`ANALYZE checkin_attendance`
    const timings: number[] = []
    let count = 0
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now()
      const res = await request(app.getHttpServer()).get(URL).set(getAuthHeader('test-centre-admin')).expect(200)
      timings.push(performance.now() - started)
      count = (res.body as { nextRunCount: number }).nextRunCount
    }
    timings.sort((a, b) => a - b)
    const p95 = timings[Math.ceil(RUNS * 0.95) - 1] ?? Infinity
    process.stdout.write(
      `\n  retention count: p95 ${String(Math.round(p95))} ms, ${String(count)} of ${String(PROFILES)}\n`,
    )
    expect(count).toBeGreaterThan(0)
    expect(p95).toBeLessThan(COUNT_BUDGET_MS)
  }, 600_000)
})
