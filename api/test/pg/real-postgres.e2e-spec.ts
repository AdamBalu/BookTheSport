import { randomBytes, randomUUID } from 'node:crypto'
import request, { Response } from 'supertest'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { defaultBookingRows } from '../../src/booking/rules/default-booking-rules'
import { CATALOGUE_LIMITS, CatalogueScope } from '../../src/catalogue/catalogue-scope'
import { ACTIVITIES_PATH, CATALOGUE_TAG } from '../../src/catalogue/config'
import { exclusionViolation } from '../../src/common/exceptions/exclusion-violation'
import { ME_TAG } from '../../src/customer/config'
import { PLATFORM_PRISMA_CLIENT } from '../../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { SESSION_LOCK, SessionLock } from '../../src/prisma/session-lock'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { catalogueSpec } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'

const { jih, sever, vychod } = CENTRE_IDS
const ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`
const ME_PATH = `/${ME_TAG}`
const LIMIT_REACHED = {
  statusCode: 409,
  code: 'CATALOGUE_LIMIT_REACHED',
  message: 'The centre already has the maximum number of activities.',
}

const activityRow = (centreId: string, name: string, sortOrder: number) => ({
  centreId,
  name,
  sortOrder,
  slotMinutes: 60,
  minMinutes: 60,
  maxMinutes: 120,
  offeredMinutes: [60],
  horizonDays: 14,
})

/** A promise and its resolve, to step two lock holders. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * What PGlite cannot show (one superuser session): the app on its real logins through `@prisma/adapter-pg`, row level
 * security without `SET ROLE`, and advisory locks contended by concurrent connections. Runs only under
 * `npm run test:e2e:pg` (test/config/jest-e2e-pg.json); the default config ignores test/pg/.
 */
describe('Real PostgreSQL smoke', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  const { ctx, call } = catalogueSpec()

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const appClient = () => ctx.app.get<ExtendedPrismaClient>(PRISMA_CLIENT)
  const platformClient = () => ctx.app.get<ExtendedPrismaClient>(PLATFORM_PRISMA_CLIENT)

  /** One transaction on a login's own connection, with `app.centre_id` set when given — no `SET ROLE`. */
  const onLogin = <T>(client: ExtendedPrismaClient, centreId: string | null, fn: (tx: OwnerTx) => Promise<T>) =>
    client.$transaction(async (tx) => {
      if (centreId) await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return fn(tx)
    })

  /** Polls `pg_locks` (on a connection of its own) until `count` requests for a lock of `locktype` wait. */
  async function untilLockWaiters(locktype: 'advisory' | 'transactionid', count: number): Promise<void> {
    const deadline = Date.now() + 5_000
    for (;;) {
      const [row] = await ctx.db.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = ${locktype} AND NOT granted`
      if ((row?.waiting ?? 0) >= count) return
      if (Date.now() > deadline) throw new Error(`Expected ${String(count)} ${locktype} lock waiters.`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  describe('logins', () => {
    it('the tenant client is the bts_app login and the platform client the bts_platform login', async () => {
      const whoAmI = 'SELECT session_user::text AS session, current_user::text AS current'
      expect(await appClient().$queryRawUnsafe(whoAmI)).toEqual([{ session: 'bts_app', current: 'bts_app' }])
      expect(await platformClient().$queryRawUnsafe(whoAmI)).toEqual([
        { session: 'bts_platform', current: 'bts_platform' },
      ])
    })
  })

  describe('row level security as the bts_app login', () => {
    const centresSeen = (client: ExtendedPrismaClient, centreId: string | null) =>
      onLogin(client, centreId, async (tx) => {
        const rows = await tx.activity.findMany({ select: { centreId: true } })
        return [...new Set(rows.map((row) => row.centreId))].sort()
      })

    it('sees only the set centre: jih sees jih, sever sees sever, no centre sees nothing', async () => {
      expect(await centresSeen(appClient(), jih)).toEqual([jih])
      expect(await centresSeen(appClient(), sever)).toEqual([sever])
      expect(await centresSeen(appClient(), null)).toEqual([])
    })

    it('bts_platform (BYPASSRLS) sees every centre with a catalogue', async () => {
      expect(await centresSeen(platformClient(), null)).toEqual([jih, sever, vychod].sort())
    })

    it('rejects writing a sever row while jih is set (WITH CHECK), and reads no sever row by id', async () => {
      await expect(
        onLogin(appClient(), jih, (tx) => tx.activity.create({ data: activityRow(sever, 'Cizí', 99) })),
      ).rejects.toThrow(/row-level security/)
      const severIds = await inCentre(ctx.db, sever, (tx) =>
        tx.activity.findMany({ where: { centreId: sever }, select: { id: true } }),
      )
      const found = await onLogin(appClient(), jih, (tx) =>
        tx.activity.findMany({ where: { id: { in: severIds.map((row) => row.id) } } }),
      )
      expect(severIds.length).toBeGreaterThan(0)
      expect(found).toEqual([])
    })
  })

  describe('advisory locks across connections', () => {
    it('serialises two concurrent activity creates at the limit: one 201, one 409 CATALOGUE_LIMIT_REACHED', async () => {
      // The owner is a superuser and bypasses RLS: count jih's own rows.
      const activeAtJih = () =>
        inCentre(ctx.db, jih, (tx) => tx.activity.count({ where: { centreId: jih, archivedAt: null } }))
      const active = await activeAtJih()
      await inCentre(ctx.db, jih, (tx) =>
        tx.activity.createMany({
          data: Array.from({ length: CATALOGUE_LIMITS.activities - 1 - active }, (_, i) =>
            activityRow(jih, `Aktivita ${String(i)}`, 10 + i),
          ),
        }),
      )

      // The first create to get the real lock holds it (inside its request transaction) until the second is seen
      // waiting for it in pg_locks; released, the second counts the first's row. Without the lock the second never
      // waits, and both would pass the count.
      const scope = ctx.app.get(CatalogueScope)
      const lock = scope.lock.bind(scope)
      const firstHolds = deferred()
      const releaseFirst = deferred()
      let holders = 0
      jest.spyOn(scope, 'lock').mockImplementation(async () => {
        await lock()
        holders += 1
        if (holders > 1) return
        firstHolds.resolve()
        await releaseFirst.promise
      })
      const creates = Promise.all([
        call('post', ACTIVITIES, { body: { name: 'Florbal', slotMinutes: 60 } }),
        call('post', ACTIVITIES, { body: { name: 'Golf', slotMinutes: 60 } }),
      ])
      await firstHolds.promise
      try {
        await untilLockWaiters('advisory', 1)
      } finally {
        releaseFirst.resolve() // a failed wait must not leave the first request hanging
      }
      const responses = await creates

      expect(responses.map((res) => res.status).sort()).toEqual([201, 409])
      expect(responses.find((res) => res.status === 409)?.body).toEqual(LIMIT_REACHED)
      expect(await activeAtJih()).toBe(CATALOGUE_LIMITS.activities)
    })

    it('the session lock (PgSessionLock) excludes a second holder on another connection until the first is done', async () => {
      const lock = ctx.app.get<SessionLock>(SESSION_LOCK)
      const order: string[] = []
      const held = deferred()
      const entered = deferred()

      const first = lock.run('smoke:session-lock', async () => {
        order.push('first in')
        entered.resolve()
        await held.promise
        order.push('first out')
      })
      await entered.promise
      const second = lock.run('smoke:session-lock', () => {
        order.push('second in')
        return Promise.resolve()
      })
      await untilLockWaiters('advisory', 1)
      held.resolve()
      await Promise.all([first, second])

      expect(order).toEqual(['first in', 'first out', 'second in'])
    })
  })

  /**
   * db978e5: concurrent first syncs of a new subject (parallel GET /me right after a sign-up) through
   * app_sync_user_account. PGlite's one connection never interleaves them.
   */
  describe('first sign-in races (app_sync_user_account)', () => {
    const getMe = (subject: string, email: string) =>
      request(ctx.app.getHttpServer())
        .get(centreUrl('jih', ME_PATH))
        .set(getAuthHeader('test-claimer', { subject, email }))
    const accountIds = (responses: Response[]) =>
      responses.map((res) => (res.body as { account: { id: string } }).account.id)
    const accountsOf = (subject: string) =>
      ctx.db.userAccount.findMany({ where: { keycloakSubject: subject }, select: { id: true } })

    it("creates exactly one account when a new subject's eight first calls arrive in parallel", async () => {
      const subject = randomUUID()
      const responses = await Promise.all(Array.from({ length: 8 }, () => getMe(subject, 'parallel.eight@example.com')))

      expect(responses.map((res) => res.status)).toEqual(Array.from({ length: 8 }, () => 200))
      const accounts = await accountsOf(subject)
      expect(accounts).toEqual([{ id: expect.any(String) as string }])
      expect(accountIds(responses)).toEqual(Array.from({ length: 8 }, () => accounts[0]?.id))
    })

    it('retries once when the e-mail index, not the subject one, reports the race (23505 on its own e-mail)', async () => {
      // The race: the loser passes the subject arbiter's pre-check, then meets the winner's row in the e-mail index
      // first. An insert checks a table's unique indexes in OID order and the subject index is the older one, so it is
      // recreated (same definition, newer OID) in this throwaway database: the e-mail index is checked first, as in the
      // window the retry covers. An uncommitted row holds the e-mail under another subject, so the sync passes the
      // arbiter and waits on the e-mail index; the row then takes the caller's subject and commits. The waiting insert
      // fails with 23505 on the e-mail index although the e-mail is its own; only the retry turns that into the no-op
      // path. Asserted on the function as the bts_app login (what UserAccountService.syncIdentity runs): over HTTP the
      // api's own conflict handling answers 200 even without the retry (measured).
      await ctx.db.$executeRaw`DROP INDEX identity_user_account_keycloak_subject_key`
      await ctx.db
        .$executeRaw`CREATE UNIQUE INDEX identity_user_account_keycloak_subject_key ON identity_user_account (keycloak_subject)`
      const subject = randomUUID()
      const email = 'race.email-index@example.com'
      const placeholder = randomUUID()
      let sync: Promise<{ id: string }[]> | undefined
      await ctx.db.$transaction(
        async (tx) => {
          await tx.$executeRaw`
            INSERT INTO identity_user_account (id, keycloak_subject, email, first_name, last_name, updated_at)
            VALUES (gen_random_uuid(), ${placeholder}, ${email}, 'Test', 'test-claimer', now())`
          sync = Promise.resolve(
            onLogin(
              appClient(),
              jih,
              (appTx) =>
                appTx.$queryRaw<{ id: string }[]>`
                SELECT app_sync_user_account(${subject}, ${email}, 'Test', 'test-claimer')::text AS id`,
            ),
          )
          await untilLockWaiters('transactionid', 1)
          await tx.$executeRaw`UPDATE identity_user_account SET keycloak_subject = ${subject} WHERE keycloak_subject = ${placeholder}`
        },
        { timeout: 10_000 },
      )
      const rows = await sync

      const accounts = await accountsOf(subject)
      expect(accounts).toEqual([{ id: expect.any(String) as string }])
      expect(rows).toEqual([{ id: accounts[0]?.id }])
    })
  })
  describe('bookings on @prisma/adapter-pg as the bts_app login (customer-booking T1)', () => {
    const windowOf = (hour: number): { startsAt: Date; endsAt: Date } => ({
      startsAt: new Date(Date.UTC(2041, 1, 2, hour)),
      endsAt: new Date(Date.UTC(2041, 1, 2, hour + 1)),
    })

    /** A held Squash Kurt 4 booking of the test customer, written by the bts_app login in one transaction. */
    const hold = (policyId: string, window: { startsAt: Date; endsAt: Date }) =>
      onLogin(appClient(), jih, async (tx) => {
        const order = await tx.order.create({
          data: { centreId: jih, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
          select: { id: true },
        })
        return tx.booking.create({
          data: {
            centreId: jih,
            resourceId: CATALOGUE_IDS.resources.squashKurt4,
            activityId: CATALOGUE_IDS.activities.squash,
            orderId: order.id,
            bookerProfileId: PEOPLE_IDS.jihCustomer,
            cancellationPolicyId: policyId,
            status: 'held',
            source: 'online',
            ...window,
            holdExpiresAt: new Date(Date.UTC(2041, 1, 1)),
            qrToken: randomBytes(32).toString('base64url'),
          },
          select: { id: true },
        })
      })

    it('an overlapping active booking fails as P2039 with SQLSTATE 23P01 naming booking_no_overlap; booking_event is append-only', async () => {
      const policyId = await inCentre(ctx.db, jih, async (tx) => {
        const current = await tx.cancellationPolicy.findFirst({
          where: { centreId: jih, archivedAt: null },
          select: { id: true },
        })
        if (current) return current.id
        const rows = defaultBookingRows(jih)
        await tx.centreSettings.create({ data: rows.settings })
        const created = await tx.cancellationPolicy.create({ data: rows.policy, select: { id: true } })
        return created.id
      })
      const first = await hold(policyId, windowOf(10))
      try {
        const error = await hold(policyId, { ...windowOf(10), endsAt: windowOf(11).endsAt }).catch(
          (err: unknown) => err,
        )
        expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
        const known = error as Prisma.PrismaClientKnownRequestError
        const cause = (known.meta?.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined)?.cause
        expect({ code: known.code, sqlState: cause?.originalCode, constraint: exclusionViolation(error) }).toEqual({
          code: 'P2039',
          sqlState: '23P01',
          constraint: 'booking_no_overlap',
        })
        const event = await onLogin(appClient(), jih, (tx) =>
          tx.bookingEvent.create({
            data: { centreId: jih, bookingId: first.id, kind: 'created', toStatus: 'held', actorKind: 'customer' },
            select: { id: true },
          }),
        )
        await expect(
          onLogin(appClient(), jih, (tx) =>
            tx.bookingEvent.update({ where: { id: event.id }, data: { limitStrike: true } }),
          ),
        ).rejects.toThrow('permission denied for table booking_event')
      } finally {
        await inCentre(ctx.db, jih, async (tx) => {
          await tx.bookingEvent.deleteMany({ where: { bookingId: first.id } })
          const { orderId } = await tx.booking.delete({ where: { id: first.id }, select: { orderId: true } })
          await tx.order.delete({ where: { id: orderId } })
        })
      }
    })
  })
})
