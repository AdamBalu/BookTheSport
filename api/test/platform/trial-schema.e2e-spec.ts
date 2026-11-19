import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import {
  ActorKind,
  BillingDocumentKind,
  CentreKind,
  CentreStatus,
  DataAccessKind,
  PaymentProvider,
  TrialStatus,
} from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'
import { asApp, inCentre, OwnerTx } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const DAY_MS = 86_400_000
const GRACE_DAYS = 3
const NOT_DELETABLE = /is not a trial past its expiry and grace/
const PERMISSION_DENIED = /permission denied/
const SIMULATOR_REFUSED = /payment_gateway_account_trial_simulator/
const SERIES_GUARD = /number_series_only_up/

interface History {
  log: number
  views: number
}

/**
 * Trial design §5 (PLT-5): what the database itself holds for trial centres. The CHECK ties the expiry to the kind, only
 * `app_trial_purge_append_only` deletes append-only history and only for a trial past expiry and grace (S10), the guard
 * triggers let `app.trial_purge` through only for a trial centre's rows, and the test-payment provider exists only on a
 * trial centre (S6).
 */
describe('Trial schema', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let counter = 0

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedCentres(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS)

  const trialCentre = async (expiresInDays: number, suspended: boolean): Promise<string> => {
    counter += 1
    const centre = await db.centre.create({
      data: {
        slug: `trial-schema-${String(counter)}`,
        name: 'Zkušební centrum',
        currency: 'CZK',
        defaultLanguage: 'cs',
        kind: CentreKind.trial,
        trialExpiresAt: daysFromNow(expiresInDays),
        ...(suspended ? { status: CentreStatus.suspended, suspendedAt: daysFromNow(expiresInDays) } : {}),
      },
      select: { id: true },
    })
    return centre.id
  }

  const signup = (centreId: string, status: TrialStatus) =>
    db.trialSignup.create({
      data: {
        centreId,
        status,
        clientHash: new Uint8Array(32),
        statusTokenHash: new Uint8Array(32),
        centreName: 'Zkušební centrum',
        language: 'cs',
        slugToken: randomUUID(),
      },
    })

  const writeHistory = (centreId: string): Promise<void> =>
    inCentre(db, centreId, async (tx) => {
      await tx.auditLogEntry.create({
        data: { centreId, actorKind: ActorKind.staff, entityType: 'Booking', entityId: randomUUID() },
      })
      await tx.personalDataAccess.create({
        data: { centreId, customerProfileId: randomUUID(), kind: DataAccessKind.card_view },
      })
    })

  const historyOf = (centreId: string): Promise<History> =>
    inCentre(db, centreId, async (tx) => ({
      log: await tx.auditLogEntry.count({ where: { centreId } }),
      views: await tx.personalDataAccess.count({ where: { centreId } }),
    }))

  const asPlatform = <T>(trialPurge: boolean, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_platform`
      if (trialPurge) await tx.$executeRaw`SELECT set_config('app.trial_purge', 'on', true)`
      return fn(tx)
    })

  const purge = (centreId: string, graceDays: number = GRACE_DAYS) =>
    asPlatform(false, (tx) => tx.$executeRaw`SELECT app_trial_purge_append_only(${centreId}::uuid, ${graceDays}::int)`)

  it('makes every existing centre standard, with no trial expiry', async () => {
    const centres = await db.centre.findMany({ select: { kind: true, trialExpiresAt: true } })
    expect(centres.length).toBeGreaterThan(0)
    expect(centres.filter((c) => c.kind !== CentreKind.standard || c.trialExpiresAt !== null)).toEqual([])
  })

  it('sets the trial expiry exactly when the centre is a trial (CHECK centre_trial_expiry)', async () => {
    const base = { name: 'Bez data', currency: 'CZK' as const, defaultLanguage: 'cs' as const }
    await expect(
      db.centre.create({ data: { ...base, slug: 'trial-no-expiry', kind: CentreKind.trial } }),
    ).rejects.toThrow(/centre_trial_expiry/)
    await expect(
      db.centre.create({ data: { ...base, slug: 'standard-with-expiry', trialExpiresAt: daysFromNow(14) } }),
    ).rejects.toThrow(/centre_trial_expiry/)
  })

  it('never turns a standard centre into a trial, as any role, and still converts a trial (centre_kind_guard)', async () => {
    const toTrial = { kind: CentreKind.trial, trialExpiresAt: daysFromNow(14) }
    await expect(db.centre.update({ where: { id: JIH }, data: toTrial })).rejects.toThrow(/centre_kind_guard/)
    await expect(asPlatform(true, (tx) => tx.centre.update({ where: { id: SEVER }, data: toTrial }))).rejects.toThrow(
      /centre_kind_guard/,
    )
    expect(await db.centre.findMany({ where: { id: { in: [JIH, SEVER] } }, select: { kind: true } })).toEqual([
      { kind: CentreKind.standard },
      { kind: CentreKind.standard },
    ])
    const trialId = await trialCentre(14, false)
    await db.centre.update({ where: { id: trialId }, data: { kind: CentreKind.standard, trialExpiresAt: null } })
    expect(await db.centre.findUniqueOrThrow({ where: { id: trialId }, select: { kind: true } })).toEqual({
      kind: CentreKind.standard,
    })
  })

  describe('app_trial_purge_append_only', () => {
    it('is a definer function with a pinned search path, executable by bts_platform only', async () => {
      const [fn] = await db.$queryRaw<{ definer: boolean; config: string[]; app: boolean; platform: boolean }[]>`
        SELECT p.prosecdef AS definer, p.proconfig AS config,
               has_function_privilege('bts_app', p.oid, 'EXECUTE') AS app,
               has_function_privilege('bts_platform', p.oid, 'EXECUTE') AS platform
        FROM pg_proc p WHERE p.oid = 'app_trial_purge_append_only(uuid, int)'::regprocedure`
      expect(fn).toEqual({
        definer: true,
        config: ['search_path=pg_catalog, public, pg_temp'],
        app: false,
        platform: true,
      })
      const trial = await trialCentre(-10, true)
      await expect(
        asApp(db, trial, (tx) => tx.$executeRaw`SELECT app_trial_purge_append_only(${trial}::uuid, 0)`),
      ).rejects.toThrow(PERMISSION_DENIED)
    })

    it('refuses a standard centre and deletes nothing, even past any grace', async () => {
      await writeHistory(JIH)
      const before = await historyOf(JIH)
      await expect(purge(JIH, 0)).rejects.toThrow(NOT_DELETABLE)
      expect(await historyOf(JIH)).toEqual(before)
    })

    it('refuses a trial that is still active, or suspended but inside the grace, and a negative grace', async () => {
      const activeExpired = await trialCentre(-10, false)
      const insideGrace = await trialCentre(-(GRACE_DAYS - 1), true)
      await writeHistory(activeExpired)
      await writeHistory(insideGrace)
      await expect(purge(activeExpired)).rejects.toThrow(NOT_DELETABLE)
      await expect(purge(insideGrace)).rejects.toThrow(NOT_DELETABLE)
      await expect(purge(insideGrace, -GRACE_DAYS)).rejects.toThrow(/a grace of zero or more days/)
      expect(await historyOf(activeExpired)).toEqual({ log: 1, views: 1 })
      expect(await historyOf(insideGrace)).toEqual({ log: 1, views: 1 })
    })

    it('deletes the history of a suspended trial past its grace and of nothing else, restoring app.centre_id', async () => {
      const expired = await trialCentre(-(GRACE_DAYS + 1), true)
      await writeHistory(expired)
      await writeHistory(SEVER)
      const sever = await historyOf(SEVER)
      const centreAfter = await asPlatform(false, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${SEVER}, true)`
        await tx.$executeRaw`SELECT app_trial_purge_append_only(${expired}::uuid, ${GRACE_DAYS}::int)`
        const rows = await tx.$queryRaw<{ centre: string }[]>`SELECT current_setting('app.centre_id', true) AS centre`
        return rows[0]?.centre
      })
      expect(centreAfter).toBe(SEVER)
      expect(await historyOf(expired)).toEqual({ log: 0, views: 0 })
      expect(await historyOf(SEVER)).toEqual(sever)
    })

    it('deletes the history of a trial whose signup failed, without waiting for the expiry', async () => {
      const failed = await trialCentre(14, false)
      const running = await trialCentre(14, false)
      await signup(failed, TrialStatus.failed)
      await signup(running, TrialStatus.ready)
      await writeHistory(failed)
      await writeHistory(running)
      await purge(failed)
      await expect(purge(running)).rejects.toThrow(NOT_DELETABLE)
      expect(await historyOf(failed)).toEqual({ log: 0, views: 0 })
      expect(await historyOf(running)).toEqual({ log: 1, views: 1 })
    })
  })

  describe('the app.trial_purge branch of the guard triggers', () => {
    const seriesOf = (centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.numberSeries.create({
          data: {
            centreId,
            kind: BillingDocumentKind.credit_note,
            pattern: 'T{YYYY}-{NNNNN}',
            year: 2030,
            startNumber: 1,
            nextNumber: 10,
          },
          select: { id: true },
        }),
      )
    const lower = (tx: OwnerTx, id: string) => tx.numberSeries.update({ where: { id }, data: { nextNumber: 1 } })

    it('lets bts_platform with app.trial_purge on through only for a trial centre', async () => {
      const trial = await seriesOf(await trialCentre(-10, true))
      const standard = await seriesOf(SEVER)
      await expect(asPlatform(true, (tx) => lower(tx, standard.id))).rejects.toThrow(SERIES_GUARD)
      await expect(asPlatform(false, (tx) => lower(tx, trial.id))).rejects.toThrow(SERIES_GUARD)
      await asPlatform(true, (tx) => lower(tx, trial.id))
      expect(
        await db.numberSeries.findUniqueOrThrow({ where: { id: trial.id }, select: { nextNumber: true } }),
      ).toEqual({ nextNumber: 1 })
    })

    it('never lets the runtime role through, whatever it sets', async () => {
      const centreId = await trialCentre(-10, true)
      const trial = await seriesOf(centreId)
      await expect(
        asApp(db, centreId, async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.trial_purge', 'on', true)`
          await lower(tx, trial.id)
        }),
      ).rejects.toThrow(SERIES_GUARD)
    })
  })

  describe('payment_gateway_account_trial_simulator', () => {
    const account = (centreId: string, provider: PaymentProvider) =>
      inCentre(db, centreId, (tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId,
            provider,
            merchantId: `merchant-${String(counter)}`,
            secretCiphertext: new Uint8Array(16),
            keyRef: 'test',
          },
          select: { id: true },
        }),
      )

    it('refuses the trial simulator on a standard centre, by insert or by a provider change', async () => {
      await expect(account(JIH, PaymentProvider.trial_simulator)).rejects.toThrow(SIMULATOR_REFUSED)
      const stripe = await account(SEVER, PaymentProvider.stripe)
      await expect(
        asApp(db, SEVER, (tx) =>
          tx.paymentGatewayAccount.update({
            where: { id: stripe.id },
            data: { provider: PaymentProvider.trial_simulator },
          }),
        ),
      ).rejects.toThrow(SIMULATOR_REFUSED)
    })

    it('accepts it on a trial centre, and archiving it still works once the centre is converted', async () => {
      const centreId = await trialCentre(14, false)
      const simulator = await asApp(db, centreId, (tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId,
            provider: PaymentProvider.trial_simulator,
            merchantId: 'trial',
            secretCiphertext: new Uint8Array(16),
            keyRef: 'test',
          },
          select: { id: true },
        }),
      )
      await db.centre.update({ where: { id: centreId }, data: { kind: CentreKind.standard, trialExpiresAt: null } })
      const archivedAt = new Date()
      await asApp(db, centreId, (tx) =>
        tx.paymentGatewayAccount.update({ where: { id: simulator.id }, data: { archivedAt } }),
      )
      expect(
        await inCentre(db, centreId, (tx) =>
          tx.paymentGatewayAccount.findUniqueOrThrow({ where: { id: simulator.id }, select: { archivedAt: true } }),
        ),
      ).toEqual({ archivedAt })
    })
  })
})
