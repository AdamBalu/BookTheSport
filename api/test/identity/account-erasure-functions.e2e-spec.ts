import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { ME_TAG } from '../../src/customer/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import { asApp, centreUrl, inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const HOUR_MS = 3_600_000
const FUNCTIONS = ['app_account_erasure', 'app_account_erasure_state', 'app_detach_customer_booking_events']
const ERASURE_PENDING = {
  statusCode: 409,
  code: 'ACCOUNT_ERASURE_PENDING',
  message: 'This account is being deleted.',
}
/** Every privilege `bts_customer_erasure` holds, by table (design §3.3): columns only, never a whole table. */
const ERASURE_ROLE_GRANTS = [
  'booking.booker_profile_id:SELECT',
  'booking.centre_id:SELECT',
  'booking.id:SELECT',
  'booking_event.actor_account_id:SELECT',
  'booking_event.actor_account_id:UPDATE',
  'booking_event.actor_kind:SELECT',
  'booking_event.booking_id:SELECT',
  'booking_event.centre_id:SELECT',
  'customer_profile.anonymised_at:SELECT',
  'customer_profile.centre_id:SELECT',
  'customer_profile.merged_into_id:SELECT',
  'customer_profile.user_account_id:SELECT',
  'identity_staff_member.deactivated_at:SELECT',
  'identity_staff_member.deleted_at:SELECT',
  'identity_staff_member.user_account_id:SELECT',
]

/**
 * Customer-data design §2.4, §3.3, §11.1: the definer functions behind the login's removal, the sync's refusal mapped on
 * both adapters (this spec is in the real-PostgreSQL list too), and what `bts_app` still cannot do by itself.
 */
describe('Account erasure functions', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const step = (accountId: string, name: string | null) =>
    asApp(db, null, (tx) => tx.$executeRaw`SELECT app_account_erasure(${accountId}::uuid, ${name})`)
  const sync = (subject: string, email: string, first: string | null = 'Erika', last: string | null = 'Mazalová') =>
    asApp(
      db,
      null,
      async (tx) =>
        (
          await tx.$queryRaw<{ id: string }[]>`
            SELECT app_sync_user_account(${subject}, ${email}, ${first}, ${last})::text AS id`
        )[0]?.id ?? '',
    )
  const newAccount = () => {
    const subject = randomUUID()
    return sync(subject, `${subject}@example.com`)
  }
  const account = (id: string) => db.userAccount.findUnique({ where: { id } })
  /** The account as a day-old erasure left it, so `remove` is allowed. */
  const erasedDayAgo = async (id: string) => {
    await step(id, 'request')
    await step(id, 'strip')
    await step(id, 'erased')
    await db.userAccount.update({
      where: { id },
      data: { erasedAt: new Date(Date.now() - 25 * HOUR_MS) },
    })
  }
  const profileAt = (centreId: string, userAccountId: string | null) =>
    inCentre(db, centreId, async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: { centreId, language: 'cs', userAccountId, people: { create: { firstName: 'Erika', lastName: 'M' } } },
        select: { id: true },
      })
      return id
    })
  /** A booking of `profileId` at jih with one event per actor: the customer's, the staff member's, the system's. */
  const bookingWithEvents = (profileId: string, customer: string, staff: string, startsAt: Date) =>
    inCentre(db, JIH, async (tx) => {
      const { bookingId } = await ownerBooking(tx, {
        centreId: JIH,
        profileId,
        activityId: CATALOGUE_IDS.activities.squash,
        resourceId: CATALOGUE_IDS.resources.squashKurt4,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR_MS),
        status: 'confirmed_unpaid',
      })
      const event = (actorKind: 'customer' | 'staff', actorAccountId: string) =>
        tx.bookingEvent.create({
          data: { centreId: JIH, bookingId, kind: 'status_changed', actorKind, actorAccountId },
        })
      await event('customer', customer)
      await event('staff', staff)
      return bookingId
    })
  const actors = (bookingId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.bookingEvent.findMany({
        where: { bookingId },
        select: { actorKind: true, actorAccountId: true },
        orderBy: { id: 'asc' },
      }),
    )
  const detach = (centreId: string | null, profileIds: string[]) =>
    asApp(db, centreId, async (tx) => {
      const [row] = await tx.$queryRaw<{ n: number }[]>`
        SELECT app_detach_customer_booking_events(${profileIds}::uuid[]) AS n`
      return row?.n
    })
  const stateOf = (accountId: string) =>
    asApp(db, null, async (tx) => {
      const [row] = await tx.$queryRaw<{ centre_ids: string[]; active_staff: boolean }[]>`
        SELECT centre_ids::text[] AS centre_ids, active_staff FROM app_account_erasure_state(${accountId}::uuid)`
      return row
    })

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await seedCatalogue(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('app_account_erasure', () => {
    it('request marks the account once; a repeat keeps the first instant', async () => {
      const id = await newAccount()
      await step(id, 'request')
      const first = await account(id)
      expect(first?.erasureRequestedAt).toBeInstanceOf(Date)
      await step(id, 'request')
      expect((await account(id))?.erasureRequestedAt).toEqual(first?.erasureRequestedAt)
    })

    it('strip frees the e-mail and clears the names, keeps the subject, and may repeat', async () => {
      const id = await newAccount()
      const before = await account(id)
      await step(id, 'request')
      await step(id, 'strip')
      await step(id, 'strip')
      expect(await account(id)).toMatchObject({
        email: `deleted+${id}@invalid`,
        firstName: null,
        lastName: null,
        keycloakSubject: before?.keycloakSubject,
      })
    })

    it('erased sets the instant once', async () => {
      const id = await newAccount()
      await step(id, 'request')
      await step(id, 'strip')
      await step(id, 'erased')
      const first = await account(id)
      expect(first?.erasedAt).toBeInstanceOf(Date)
      await step(id, 'erased')
      expect((await account(id))?.erasedAt).toEqual(first?.erasedAt)
    })

    it('refuses a step before the one it needs', async () => {
      const id = await newAccount()
      for (const name of ['strip', 'erased', 'remove'])
        await expect(step(id, name)).rejects.toThrow(`step ${name} before the request`)
      await step(id, 'request')
      for (const name of ['erased', 'remove'])
        await expect(step(id, name)).rejects.toThrow(`step ${name} before the strip`)
      expect((await account(id))?.erasedAt).toBeNull()
    })

    it('refuses an unknown step, a null step and an unknown account', async () => {
      const id = await newAccount()
      await expect(step(id, 'purge')).rejects.toThrow('app_account_erasure has no step purge')
      await expect(step(id, null)).rejects.toThrow('app_account_erasure has no step')
      await expect(step(randomUUID(), 'request')).rejects.toThrow('app_account_erasure found no account')
    })

    it('remove is refused before 24 h, with no instant, and allowed after', async () => {
      const id = await newAccount()
      await step(id, 'request')
      await step(id, 'strip')
      await expect(step(id, 'remove')).rejects.toThrow('remove only 24 hours after the erasure')
      await step(id, 'erased')
      await expect(step(id, 'remove')).rejects.toThrow('remove only 24 hours after the erasure')
      await db.userAccount.update({ where: { id }, data: { erasedAt: new Date(Date.now() - 23 * HOUR_MS) } })
      await expect(step(id, 'remove')).rejects.toThrow('remove only 24 hours after the erasure')
      await db.userAccount.update({ where: { id }, data: { erasedAt: new Date(Date.now() - 25 * HOUR_MS) } })
      await step(id, 'remove')
      expect(await account(id)).toBeNull()
    })

    it('remove deletes the row and every reference clears itself, audit and history included', async () => {
      const id = await newAccount()
      const staff = await newAccount()
      const profileId = await profileAt(JIH, id)
      const bookingId = await bookingWithEvents(profileId, id, staff, new Date('2026-11-20T10:00:00Z'))
      const audit = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.create({
          data: { centreId: JIH, actorAccountId: id, actorKind: 'customer', entityType: 'Centre', entityId: JIH },
          select: { id: true },
        }),
      )
      await erasedDayAgo(id)
      await step(id, 'remove')
      expect(await account(id)).toBeNull()
      await inCentre(db, JIH, async (tx) => {
        expect(
          await tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { userAccountId: true } }),
        ).toEqual({ userAccountId: null })
        expect(
          await tx.auditLogEntry.findUniqueOrThrow({ where: { id: audit.id }, select: { actorAccountId: true } }),
        ).toEqual({ actorAccountId: null })
      })
      expect((await actors(bookingId)).filter((event) => event.actorKind === 'customer')).toEqual([
        { actorKind: 'customer', actorAccountId: null },
      ])
    })

    it('every foreign key to the account clears itself, except the staff membership that keeps the anchor', async () => {
      const rows = await db.$queryRaw<{ table: string; action: string }[]>`
        SELECT conrelid::regclass::text AS table, confdeltype::text AS action
        FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'identity_user_account'::regclass
        ORDER BY 1`
      expect(rows.filter((row) => row.action !== 'n')).toEqual([{ table: 'identity_staff_member', action: 'r' }])
    })

    it('a deactivated membership keeps the row as a nameless anchor no token can reach', async () => {
      const id = await newAccount()
      await inCentre(db, JIH, (tx) =>
        tx.staffMember.create({
          data: { centreId: JIH, userAccountId: id, role: 'reception', deactivatedAt: new Date() },
        }),
      )
      await erasedDayAgo(id)
      await step(id, 'remove')
      const anchor = await account(id)
      expect(anchor).toMatchObject({
        keycloakSubject: `deleted:${id}`,
        email: `deleted+${id}@invalid`,
        firstName: null,
        lastName: null,
      })
      await step(id, 'remove')
      expect((await account(id))?.updatedAt).toEqual(anchor?.updatedAt)
    })
  })

  describe('the sync refusal', () => {
    it('raises SQLSTATE BTS01 for a subject in erasure and writes nothing', async () => {
      const subject = randomUUID()
      const email = `${subject}@example.com`
      const id = await sync(subject, email)
      await step(id, 'request')
      const before = await account(id)
      const failure = await sync(subject, 'other@example.com').catch((err: unknown) => err)
      expect(JSON.stringify(failure)).toContain('BTS01')
      expect(await account(id)).toEqual(before)
      await step(id, 'strip')
      await expect(sync(subject, email)).rejects.toThrow()
      expect((await account(id))?.email).toBe(`deleted+${id}@invalid`)
    })

    it('leaves the e-mail free for a new subject once stripped', async () => {
      const subject = randomUUID()
      const email = `${subject}@example.com`
      const id = await sync(subject, email)
      await expect(sync(randomUUID(), email)).rejects.toThrow()
      await step(id, 'request')
      await step(id, 'strip')
      const fresh = await sync(randomUUID(), email)
      expect(fresh).not.toBe(id)
    })

    it('GET /me with a stale token answers 409 ACCOUNT_ERASURE_PENDING, with no ghost mirror and no profile', async () => {
      const id = await accountIdOf(db, 'test-customer-dup')
      await step(id, 'request')
      const res = await request(app.getHttpServer())
        .get(centreUrl('jih', `/${ME_TAG}`))
        .set(getAuthHeader('test-customer-dup'))
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 409, body: ERASURE_PENDING })
      const subject = TEST_IDENTITIES['test-customer-dup'].subject
      expect(await db.userAccount.count({ where: { keycloakSubject: subject } })).toBe(1)
    })
  })

  describe('app_account_erasure_state', () => {
    it('answers the centres with a live linked profile, and any active membership', async () => {
      const id = await newAccount()
      expect(await stateOf(id)).toEqual({ centre_ids: [], active_staff: false })
      await profileAt(JIH, id)
      await profileAt(SEVER, id)
      expect(await stateOf(id)).toEqual({ centre_ids: [JIH, SEVER].sort(), active_staff: false })
      const staff = await inCentre(db, SEVER, (tx) =>
        tx.staffMember.create({
          data: { centreId: SEVER, userAccountId: id, role: 'reception' },
          select: { id: true },
        }),
      )
      expect((await stateOf(id))?.active_staff).toBe(true)
      await inCentre(db, SEVER, (tx) =>
        tx.staffMember.update({ where: { id: staff.id }, data: { deactivatedAt: new Date() } }),
      )
      expect((await stateOf(id))?.active_staff).toBe(false)
    })

    it("answers only this account's rows", async () => {
      await profileAt(JIH, await newAccount())
      expect(await stateOf(randomUUID())).toEqual({ centre_ids: [], active_staff: false })
    })
  })

  describe('app_detach_customer_booking_events', () => {
    let customer: string
    let staff: string
    let profileId: string
    let bookingId: string

    beforeAll(async () => {
      customer = await newAccount()
      staff = await newAccount()
      profileId = await profileAt(JIH, customer)
      bookingId = await bookingWithEvents(profileId, customer, staff, new Date('2026-11-21T10:00:00Z'))
    })

    const untouched = () => [
      { actorKind: 'system', actorAccountId: null },
      { actorKind: 'customer', actorAccountId: customer },
      { actorKind: 'staff', actorAccountId: staff },
    ]

    it('does nothing with no app.centre_id', async () => {
      expect(await detach(null, [profileId])).toBe(0)
      expect(await actors(bookingId)).toEqual(untouched())
    })

    it("changes nothing for another centre's ids", async () => {
      expect(await detach(SEVER, [profileId])).toBe(0)
      expect(await actors(bookingId)).toEqual(untouched())
    })

    it('nulls the customer rows of these profiles only, never a staff row, and a retry counts nothing', async () => {
      expect(await detach(JIH, [profileId])).toBe(1)
      expect(await actors(bookingId)).toEqual([
        { actorKind: 'system', actorAccountId: null },
        { actorKind: 'customer', actorAccountId: null },
        { actorKind: 'staff', actorAccountId: staff },
      ])
      expect(await detach(JIH, [profileId])).toBe(0)
    })
  })

  describe('privileges', () => {
    it('bts_app cannot update the append-only tables or delete from the mirror', async () => {
      const rows = await db.$queryRaw<{ table: string; update: boolean }[]>`
        SELECT t AS table, has_table_privilege('bts_app', t, 'UPDATE') AS update
        FROM unnest(ARRAY['booking_event', 'customer_consent', 'audit_log_entry', 'audit_personal_data_access']) AS t`
      expect(rows.filter((row) => row.update)).toEqual([])
      await expect(
        asApp(db, JIH, (tx) => tx.$executeRaw`UPDATE booking_event SET actor_account_id = NULL`),
      ).rejects.toThrow('permission denied')
      await expect(asApp(db, null, (tx) => tx.$executeRaw`DELETE FROM identity_user_account`)).rejects.toThrow(
        'permission denied',
      )
    })

    it('the three functions are definers with a pinned search_path, executable only by the app roles', async () => {
      const rows = await db.$queryRaw<{ name: string; owner: string; definer: boolean; path: boolean }[]>`
        SELECT p.proname::text AS name, r.rolname::text AS owner, p.prosecdef AS definer,
               p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'] AS path
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner
        WHERE n.nspname = 'public' AND p.proname = ANY (${FUNCTIONS})
        ORDER BY 1`
      expect(rows).toEqual([
        { name: 'app_account_erasure', owner: 'bts_identity_writer', definer: true, path: true },
        { name: 'app_account_erasure_state', owner: 'bts_customer_erasure', definer: true, path: true },
        { name: 'app_detach_customer_booking_events', owner: 'bts_customer_erasure', definer: true, path: true },
      ])
      const grantees = await db.$queryRaw<{ name: string; grantee: string }[]>`
        SELECT p.proname::text AS name, COALESCE(r.rolname::text, 'PUBLIC') AS grantee
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN LATERAL aclexplode(p.proacl) a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE n.nspname = 'public' AND p.proname = ANY (${FUNCTIONS})
          AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner
        ORDER BY 1, 2`
      expect(grantees).toEqual(
        FUNCTIONS.flatMap((name) => [
          { name, grantee: 'bts_app' },
          { name, grantee: 'bts_platform' },
        ]),
      )
    })

    it('bts_customer_erasure is NOLOGIN BYPASSRLS, holds its column grants only and cannot create in the schema', async () => {
      const [role] = await db.$queryRaw<{ superuser: boolean; bypassRls: boolean; login: boolean; create: boolean }[]>`
        SELECT rolsuper AS superuser, rolbypassrls AS "bypassRls", rolcanlogin AS login,
               has_schema_privilege('bts_customer_erasure', 'public', 'CREATE') AS create
        FROM pg_roles WHERE rolname = 'bts_customer_erasure'`
      expect(role).toEqual({ superuser: false, bypassRls: true, login: false, create: false })
      const columns = await db.$queryRaw<{ grant: string }[]>`
        SELECT table_name || '.' || column_name || ':' || privilege_type AS grant
        FROM information_schema.column_privileges
        WHERE grantee = 'bts_customer_erasure' AND table_schema = 'public'
        ORDER BY 1`
      expect(columns.map((row) => row.grant)).toEqual(ERASURE_ROLE_GRANTS)
      const tables = await db.$queryRaw<{ table: string; privilege: string }[]>`
        SELECT table_name::text AS table, privilege_type::text AS privilege
        FROM information_schema.role_table_grants
        WHERE grantee = 'bts_customer_erasure' AND table_schema = 'public'`
      expect(tables).toEqual([])
    })
  })
})
