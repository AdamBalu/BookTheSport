import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { defaultGroupRow } from '../../src/pricing/customer-groups/default-group'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { asApp, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { constraintAssertions, expectTenantIsolation } from '../utils/constraint.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const NEW_TABLES = [
  'audit_personal_data_access',
  'centre_support_grant',
  'customer_duplicate_dismissal',
  'customer_note',
] as const
const IMMUTABLE = 'booking_imported_history_immutable'
const SEARCH_ROLE = 'bts_customer_search'
const SEARCH_SIGNATURE =
  'app_customer_search(text[], text[], text[], text, text, text, text[], text, uuid, date, timestamptz, timestamptz, ' +
  'timestamptz, timestamptz, text, int, int)'
/** The columns app_customer_search reads: its owner's only privileges (design §3.2). */
const SEARCH_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  booking: [
    'booker_profile_id',
    'centre_id',
    'deleted_at',
    'hold_expires_at',
    'origin',
    'qr_token',
    'starts_at',
    'status',
  ],
  customer_person: [
    'centre_id',
    'customer_profile_id',
    'deleted_at',
    'relation',
    'search_first',
    'search_last',
    'search_name',
  ],
  customer_profile: [
    'centre_id',
    'customer_number',
    'deleted_at',
    'email_normalized',
    'id',
    // The source's last visit, shown beside the bookings' one in the list and the hits (migration 20261103140200).
    'imported_last_visit_at',
    'merged_into_id',
    'phone_e164',
  ],
  pricing_group_membership: [
    'centre_id',
    'customer_profile_id',
    'deleted_at',
    'group_id',
    'revoked_at',
    'valid_from',
    'valid_until',
  ],
}

/** Search criteria of app_customer_search; everything absent lists every live profile. */
interface SearchArgs {
  names?: string[]
  prefixes?: string[]
  digits?: string[]
  phone?: string | null
  email?: string | null
  numbers?: string[]
  qr?: string | null
  groupId?: string | null
  limit?: number | null
}

/**
 * Customers design §3.2, §5: every hand-SQL CHECK, the live e-mail partial unique, the search indexes and extensions,
 * the append-only grant, the definer search function and its owner role, and the imported-history merge exemption, each
 * by name with one violating (or one permitted) statement, as the test owner inside `app.centre_id` (a superuser, so its
 * reads filter `centreId` explicitly). The RLS shape of the new tables is the tenancy invariants spec's job; the search
 * semantics are T2's (customer-search.e2e-spec.ts).
 */
describe('Customer constraints (customers)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let staffId: string
  let platformAdminId: string

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const accountId = async (username: TestUsername) =>
    (await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: TEST_IDENTITIES[username].subject } })).id

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    const receptionAccount = await accountId('test-reception')
    staffId = (await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: receptionAccount } })).id
    platformAdminId = await accountId('test-platform-admin')
  })

  afterAll(async () => {
    await app.close()
  })

  const { expectRejected, expectUniqueViolation } = constraintAssertions(() => db, JIH)

  /** A desk profile at jih with its self person. */
  const deskProfile = (tx: OwnerTx, data: { email?: string; mergedIntoId?: string; first?: string; last?: string }) =>
    tx.customerProfile.create({
      data: {
        centreId: JIH,
        emailNormalized: data.email ?? null,
        language: 'cs',
        ...(data.mergedIntoId ? { mergedIntoId: data.mergedIntoId, mergedAt: new Date() } : {}),
        people: { create: { firstName: data.first ?? 'Desk', lastName: data.last ?? 'Profil' } },
      },
      select: { id: true },
    })

  /** A support request of the platform admin at jih, overridable. */
  const supportGrant = (overrides: Record<string, unknown>) => (tx: OwnerTx) =>
    tx.supportGrant.create({
      data: {
        centreId: JIH,
        granteeAccountId: platformAdminId,
        reason: 'Zákaznice hlásí chybu v kartě',
        ...overrides,
      },
    })

  describe('CHECK constraints', () => {
    it('customer_profile_block: blockedAt, the reason (1–200) and the staff member, all or none', async () => {
      const block = (data: Record<string, unknown>) => (tx: OwnerTx) =>
        tx.customerProfile.update({ where: { id: PEOPLE_IDS.walkIn }, data })
      const at = new Date('2026-10-30T09:00:00Z')
      await expectRejected(block({ blockedAt: at }), 'customer_profile_block')
      await expectRejected(block({ blockedAt: at, blockReason: 'Dluh' }), 'customer_profile_block')
      await expectRejected(
        block({ blockedAt: at, blockReason: '', blockedByStaffId: staffId }),
        'customer_profile_block',
      )
      await expectRejected(
        block({ blockedAt: at, blockReason: 'x'.repeat(201), blockedByStaffId: staffId }),
        'customer_profile_block',
      )
      await expectRejected(block({ blockReason: 'Dluh', blockedByStaffId: staffId }), 'customer_profile_block')
      await inJih(block({ blockedAt: at, blockReason: 'x'.repeat(200), blockedByStaffId: staffId }))
      await inJih(block({ blockedAt: null, blockReason: null, blockedByStaffId: null }))
    })

    it('customer_profile_merge: never into itself, mergedAt with mergedIntoId, never an account profile', async () => {
      const merge = (id: string, data: Record<string, unknown>) => (tx: OwnerTx) =>
        tx.customerProfile.update({ where: { id }, data })
      const at = new Date('2026-10-30T09:00:00Z')
      await expectRejected(
        merge(PEOPLE_IDS.walkIn, { mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: at }),
        'customer_profile_merge',
      )
      await expectRejected(
        merge(PEOPLE_IDS.walkIn, { mergedIntoId: PEOPLE_IDS.martinKratky }),
        'customer_profile_merge',
      )
      await expectRejected(merge(PEOPLE_IDS.walkIn, { mergedAt: at }), 'customer_profile_merge')
      await expectRejected(
        merge(PEOPLE_IDS.jihCustomer, { mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: at }),
        'customer_profile_merge',
      )
      const { id } = await inJih((tx) => deskProfile(tx, {}))
      await inJih(merge(id, { mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: at }))
    })

    it('customer_profile_anonymised: anonymisedAt with deletedAt, every contact and link null', async () => {
      const at = new Date()
      const update = (id: string, data: Prisma.CustomerProfileUncheckedUpdateInput) => (tx: OwnerTx) =>
        tx.customerProfile.update({ where: { id }, data })
      const { id } = await inJih((tx) => deskProfile(tx, { email: 'anonymised-check@example.com' }))
      const rejected = 'customer_profile_anonymised'
      await expectRejected(update(id, { anonymisedAt: at }), rejected)
      await expectRejected(update(id, { deletedAt: at }), rejected)
      await expectRejected(update(id, { anonymisedAt: at, deletedAt: at }), rejected) // the e-mail is still there
      await inJih(update(id, { emailNormalized: null, phoneE164: '+420777000111' }))
      await expectRejected(update(id, { anonymisedAt: at, deletedAt: at }), rejected)
      await inJih(update(id, { phoneE164: null, phoneRaw: '777 000 111' }))
      await expectRejected(update(id, { anonymisedAt: at, deletedAt: at }), rejected)
      await inJih(update(id, { phoneRaw: null, userAccountId: platformAdminId }))
      await expectRejected(update(id, { anonymisedAt: at, deletedAt: at }), rejected)
      await inJih(update(id, { userAccountId: null, blockedAt: at, blockReason: 'Důvod', blockedByStaffId: staffId }))
      await expectRejected(update(id, { anonymisedAt: at, deletedAt: at }), rejected)
      await inJih(update(id, { blockedAt: null, blockReason: null, blockedByStaffId: null }))
      await inJih(update(id, { anonymisedAt: at, deletedAt: at }))
      await expectRejected(update(id, { emailNormalized: 'back@example.com' }), rejected)
      await expectRejected(update(id, { anonymisedAt: null }), rejected)
    })

    it('centre_settings_anonymise_range: 12 to 120 months, 36 by default', async () => {
      const update = (anonymiseAfterMonths: number) => (tx: OwnerTx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { anonymiseAfterMonths } })
      const settings = await inJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
      expect(settings.anonymiseAfterMonths).toBe(36)
      await expectRejected(update(11), 'centre_settings_anonymise_range')
      await expectRejected(update(121), 'centre_settings_anonymise_range')
      await inJih(update(12))
      await inJih(update(120))
      await inJih(update(36))
    })

    it('identity_user_account_erasure: erasedAt only after erasureRequestedAt', async () => {
      const id = await accountId('test-customer-dup')
      await expectRejected(
        (tx) => tx.userAccount.update({ where: { id }, data: { erasedAt: new Date() } }),
        'identity_user_account_erasure',
      )
    })

    it('customer_note_text: 1 to 500 characters', async () => {
      const note = (text: string) => (tx: OwnerTx) =>
        tx.customerNote.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.walkIn, authorStaffId: staffId, text },
        })
      await expectRejected(note(''), 'customer_note_text')
      await expectRejected(note('x'.repeat(501)), 'customer_note_text')
      await inJih(note('x'.repeat(500)))
    })

    it('centre_support_grant_shape: reason 10–300, approval with its end at most 72 h later, never also declined', async () => {
      const approvedAt = new Date('2026-10-30T09:00:00Z')
      const hours = (h: number) => new Date(approvedAt.getTime() + h * 3_600_000)
      await expectRejected(supportGrant({ reason: 'Krátký' }), 'centre_support_grant_shape')
      await expectRejected(supportGrant({ reason: 'x'.repeat(301) }), 'centre_support_grant_shape')
      await expectRejected(supportGrant({ approvedAt }), 'centre_support_grant_shape')
      await expectRejected(supportGrant({ validUntil: hours(24) }), 'centre_support_grant_shape')
      await expectRejected(supportGrant({ approvedAt, validUntil: hours(72.01) }), 'centre_support_grant_shape')
      await expectRejected(
        supportGrant({ approvedAt, validUntil: hours(24), declinedAt: hours(1) }),
        'centre_support_grant_shape',
      )
      await inJih(supportGrant({ approvedAt, validUntil: hours(72), grantedByStaffId: staffId }))
      await inJih(supportGrant({ declinedAt: approvedAt }))
    })

    it('customer_duplicate_dismissal_order: the smaller profile id first', async () => {
      const [a, b] = [PEOPLE_IDS.walkIn, PEOPLE_IDS.martinKratky].sort()
      const dismiss = (profileAId: string, profileBId: string) => (tx: OwnerTx) =>
        tx.customerDuplicateDismissal.create({
          data: { centreId: JIH, profileAId, profileBId, dismissedByStaffId: staffId },
        })
      await expectRejected(dismiss(b ?? '', a ?? ''), 'customer_duplicate_dismissal_order')
      await expectRejected(dismiss(a ?? '', a ?? ''), 'customer_duplicate_dismissal_order')
      await inJih(dismiss(a ?? '', b ?? ''))
    })
  })

  describe('customer_profile_email_live (partial unique)', () => {
    it('keeps an e-mail unique among live profiles and frees it once its holder is merged', async () => {
      const email = 'live-unique@example.com'
      const holder = await inJih((tx) => deskProfile(tx, { email }))
      await expectUniqueViolation(
        (tx) => deskProfile(tx, { email }),
        ['centre_id', 'email_normalized'],
        'customer_profile_email_live',
      )
      await inJih((tx) =>
        tx.customerProfile.update({
          where: { id: holder.id },
          data: { mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: new Date() },
        }),
      )
      await inJih((tx) => deskProfile(tx, { email }))
      const indexes = await db.$queryRaw<{ name: string; definition: string }[]>`
        SELECT indexname::text AS name, indexdef AS definition FROM pg_indexes
        WHERE tablename = 'customer_profile' AND indexdef LIKE '%email_normalized%' ORDER BY indexname`
      expect(indexes).toEqual([
        {
          name: 'customer_profile_email_live',
          definition:
            'CREATE UNIQUE INDEX customer_profile_email_live ON public.customer_profile USING btree (centre_id, email_normalized) WHERE (merged_into_id IS NULL)',
        },
        {
          name: 'customer_profile_email_trgm',
          definition:
            'CREATE INDEX customer_profile_email_trgm ON public.customer_profile USING gin (centre_id, email_normalized gin_trgm_ops)',
        },
      ])
    })
  })

  describe('search indexes and extensions', () => {
    it('installs pg_trgm, unaccent and btree_gin', async () => {
      const rows = await db.$queryRaw<{ name: string }[]>`
        SELECT extname::text AS name FROM pg_extension WHERE extname IN ('pg_trgm', 'unaccent', 'btree_gin')
        ORDER BY extname`
      expect(rows.map((r) => r.name)).toEqual(['btree_gin', 'pg_trgm', 'unaccent'])
    })

    it('app_search_fold folds case and diacritics, IMMUTABLE with a pinned search_path', async () => {
      const [row] = await db.$queryRaw<{ folded: string; volatility: string; config: string[] }[]>`
        SELECT app_search_fold('NOVÁKOVÁ Šárka Ďurčo-Ľubica') AS folded, p.provolatile::text AS volatility,
          p.proconfig AS config
        FROM pg_proc p WHERE p.proname = 'app_search_fold'`
      expect(row).toEqual({
        folded: 'novakova sarka durco-lubica',
        volatility: 'i',
        config: ['search_path=pg_catalog, public'],
      })
    })

    it('keeps the folded names of every person in its search columns, on insert and on update (Choice 61)', async () => {
      const keys = (id: string) =>
        db.person.findUniqueOrThrow({
          where: { id },
          select: { searchName: true, searchFirst: true, searchLast: true },
        })
      const person = await inCentre(db, JIH, async (tx) => {
        const profile = await tx.customerProfile.create({
          data: { centreId: JIH, language: 'cs' },
          select: { id: true },
        })
        return tx.person.create({
          data: { centreId: JIH, customerProfileId: profile.id, firstName: 'Šárka', lastName: 'Ďurčo-Ľubica' },
          select: { id: true },
        })
      })
      expect(await keys(person.id)).toEqual({
        searchName: 'sarka durco-lubica',
        searchFirst: 'sarka',
        searchLast: 'durco-lubica',
      })
      await inCentre(db, JIH, (tx) =>
        tx.person.update({ where: { id: person.id }, data: { lastName: 'NOVÁKOVÁ', searchName: 'forged' } }),
      )
      expect(await keys(person.id)).toEqual({
        searchName: 'sarka novakova',
        searchFirst: 'sarka',
        searchLast: 'novakova',
      })
    })

    it('creates the tenant-scoped trigram and prefix indexes', async () => {
      const rows = await db.$queryRaw<{ name: string; definition: string }[]>`
        SELECT indexname::text AS name, indexdef AS definition FROM pg_indexes
        WHERE indexname IN ('customer_person_search_trgm', 'customer_person_last_prefix', 'customer_person_first_prefix',
          'customer_profile_phone_trgm', 'booking_centre_starts')
        ORDER BY indexname`
      expect(rows).toEqual([
        {
          name: 'booking_centre_starts',
          definition: 'CREATE INDEX booking_centre_starts ON public.booking USING btree (centre_id, starts_at)',
        },
        {
          name: 'customer_person_first_prefix',
          definition:
            'CREATE INDEX customer_person_first_prefix ON public.customer_person USING btree (centre_id, search_first COLLATE "C") WHERE (relation = \'self\'::person_relation)',
        },
        {
          name: 'customer_person_last_prefix',
          definition:
            'CREATE INDEX customer_person_last_prefix ON public.customer_person USING btree (centre_id, search_last COLLATE "C", search_first COLLATE "C", customer_profile_id) WHERE (relation = \'self\'::person_relation)',
        },
        {
          name: 'customer_person_search_trgm',
          definition:
            'CREATE INDEX customer_person_search_trgm ON public.customer_person USING gin (centre_id, search_name gin_trgm_ops)',
        },
        {
          name: 'customer_profile_phone_trgm',
          definition:
            'CREATE INDEX customer_profile_phone_trgm ON public.customer_profile USING gin (centre_id, phone_e164 gin_trgm_ops)',
        },
      ])
    })
  })

  describe('grants', () => {
    // Orchestrator decision (T1 review): append-only for bts_platform too, as audit_log_entry; supersedes design §3.2.
    it('audit_personal_data_access is append-only for bts_app and bts_platform; both may insert', async () => {
      const [row] = await db.$queryRaw<Record<string, boolean>[]>`
        SELECT has_table_privilege('bts_app', 'audit_personal_data_access', 'SELECT') AS "appSelect",
               has_table_privilege('bts_app', 'audit_personal_data_access', 'INSERT') AS "appInsert",
               has_table_privilege('bts_app', 'audit_personal_data_access', 'UPDATE') AS "appUpdate",
               has_table_privilege('bts_app', 'audit_personal_data_access', 'DELETE') AS "appDelete",
               has_table_privilege('bts_platform', 'audit_personal_data_access', 'INSERT') AS "platformInsert",
               has_table_privilege('bts_platform', 'audit_personal_data_access', 'UPDATE') AS "platformUpdate",
               has_table_privilege('bts_platform', 'audit_personal_data_access', 'DELETE') AS "platformDelete"`
      expect(row).toEqual({
        appSelect: true,
        appInsert: true,
        appUpdate: false,
        appDelete: false,
        platformInsert: true,
        platformUpdate: false,
        platformDelete: false,
      })
    })

    it('the four new tables isolate per centre for bts_app', async () => {
      await inJih(async (tx) => {
        await tx.customerNote.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.walkIn, authorStaffId: staffId, text: 'Izolace' },
        })
        await tx.personalDataAccess.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.walkIn, kind: 'card_view' },
        })
      })
      await inJih(supportGrant({}))
      if ((await db.customerDuplicateDismissal.count({ where: { centreId: JIH } })) === 0) {
        const [a, b] = [PEOPLE_IDS.walkIn, PEOPLE_IDS.jihCustomer].sort()
        await inJih((tx) =>
          tx.customerDuplicateDismissal.create({
            data: { centreId: JIH, profileAId: a ?? '', profileBId: b ?? '', dismissedByStaffId: staffId },
          }),
        )
      }
      await expectTenantIsolation(db, JIH, NEW_TABLES)
    })
  })

  describe(`app_customer_search and ${SEARCH_ROLE}`, () => {
    const search = (tx: OwnerTx, args: SearchArgs = {}) => tx.$queryRaw<{ id: string; total: bigint }[]>`
      SELECT customer_profile_id::text AS id, total FROM app_customer_search(
        ${args.names ?? []}::text[], ${args.prefixes ?? []}::text[], ${args.digits ?? []}::text[],
        ${args.phone ?? null}::text, ${args.email ?? null}::text, NULL::text, ${args.numbers ?? []}::text[],
        ${args.qr ?? null}::text, ${args.groupId ?? null}::uuid, current_date, now(), now() + interval '1 day',
        now() - interval '90 days', now(), 'name', ${args.limit ?? null}::int, 0)`

    it('is SECURITY DEFINER, owned by the NOLOGIN BYPASSRLS role, with a search_path pinned to end in pg_temp', async () => {
      const [fn] = await db.$queryRaw<{ owner: string; definer: boolean; volatility: string; config: string[] }[]>`
        SELECT r.rolname::text AS owner, p.prosecdef AS definer, p.provolatile::text AS volatility,
          p.proconfig AS config
        FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.proname = 'app_customer_search'`
      expect(fn).toEqual({
        owner: SEARCH_ROLE,
        definer: true,
        volatility: 's',
        config: ['search_path=pg_catalog, public, pg_temp'],
      })
      const [role] = await db.$queryRaw<Record<string, boolean>[]>`
        SELECT rolsuper AS superuser, rolcanlogin AS login, rolbypassrls AS "bypassRls",
          has_schema_privilege(${SEARCH_ROLE}, 'public', 'CREATE') AS "createInPublic"
        FROM pg_roles WHERE rolname = ${SEARCH_ROLE}`
      expect(role).toEqual({ superuser: false, login: false, bypassRls: true, createInPublic: false })
    })

    it('is executable by bts_app only: not by bts_platform, not by PUBLIC', async () => {
      const [row] = await db.$queryRawUnsafe<Record<string, boolean>[]>(
        `SELECT has_function_privilege('bts_app', '${SEARCH_SIGNATURE}', 'EXECUTE') AS app,
                has_function_privilege('bts_platform', '${SEARCH_SIGNATURE}', 'EXECUTE') AS platform,
                EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
                        WHERE p.proname = 'app_customer_search' AND a.grantee = 0) AS public`,
      )
      expect(row).toEqual({ app: true, platform: false, public: false })
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL ROLE bts_platform`
          return search(tx)
        }),
      ).rejects.toThrow(/permission denied for function app_customer_search/)
    })

    it('reads exactly its granted columns and holds no table privilege', async () => {
      const columns = await db.$queryRaw<{ table: string; column: string }[]>`
        SELECT c.table_name::text AS table, c.column_name::text AS column
        FROM information_schema.columns c
        WHERE c.table_schema = 'public' AND has_column_privilege(${SEARCH_ROLE}, quote_ident(c.table_name),
          c.column_name, 'SELECT')
        ORDER BY c.table_name, c.column_name`
      const granted: Record<string, string[]> = {}
      for (const { table, column } of columns) (granted[table] ??= []).push(column)
      expect(granted).toEqual(SEARCH_COLUMNS)
      const tables = await db.$queryRaw<{ table: string }[]>`
        SELECT c.relname::text AS table FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND (has_table_privilege(${SEARCH_ROLE}, c.oid, 'SELECT') OR has_table_privilege(${SEARCH_ROLE}, c.oid, 'INSERT')
            OR has_table_privilege(${SEARCH_ROLE}, c.oid, 'UPDATE') OR has_table_privilege(${SEARCH_ROLE}, c.oid, 'DELETE'))`
      expect(tables).toEqual([])
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL ROLE bts_customer_search`
          return tx.$queryRaw`SELECT * FROM customer_profile`
        }),
      ).rejects.toThrow(/permission denied for table customer_profile/)
    })

    it('fails closed: bts_app without app.centre_id gets nothing, even for "every profile"', async () => {
      expect(await asApp(db, null, (tx) => search(tx))).toEqual([])
      expect(await asApp(db, null, (tx) => search(tx, { names: ['novak'] }))).toEqual([])
    })

    it("applies the transaction's centre on every table: jih's search never returns a sever profile", async () => {
      const sever = await inCentre(db, SEVER, (tx) =>
        tx.customerProfile.create({
          data: {
            centreId: SEVER,
            language: 'en',
            people: { create: { firstName: 'Zdeňka', lastName: 'Severová' } },
          },
          select: { id: true },
        }),
      )
      expect(await asApp(db, JIH, (tx) => search(tx, { names: ['severov'] }))).toEqual([])
      expect(await asApp(db, SEVER, (tx) => search(tx, { names: ['SEVEROV'] }))).toEqual([{ id: sever.id, total: 1n }])
      const everyone = await asApp(db, JIH, (tx) => search(tx, { limit: 100 }))
      const live = await db.customerProfile.count({ where: { centreId: JIH, mergedIntoId: null, anonymisedAt: null } })
      expect(everyone).toHaveLength(live)
      expect(everyone.every((row) => row.total === BigInt(live))).toBe(true)
    })

    // Orchestrator decision (T1 review): a contact may since belong to someone else, a number or a QR never does.
    it('resolves a merged profile to its survivor by customer number and QR only, never by exact phone or e-mail', async () => {
      const survivor = await inJih((tx) => deskProfile(tx, { first: 'Přeživší', last: 'Kontaktová' }))
      const merged = await inJih((tx) =>
        tx.customerProfile.create({
          data: {
            centreId: JIH,
            emailNormalized: 'merged-contact@example.com',
            phoneE164: '+420603111222',
            phoneRaw: '603 111 222',
            language: 'cs',
            mergedIntoId: survivor.id,
            mergedAt: new Date(),
            people: { create: { firstName: 'Sloučená', lastName: 'Kontaktová' } },
          },
          select: { id: true, customerNumber: true },
        }),
      )
      const qr = randomBytes(32).toString('base64url')
      await inJih(async (tx) => {
        const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
        const order = await tx.order.create({ data: { centreId: JIH, customerProfileId: merged.id, currency: 'CZK' } })
        await tx.booking.create({
          data: {
            centreId: JIH,
            resourceId: CATALOGUE_IDS.resources.squashKurt4,
            activityId: CATALOGUE_IDS.activities.squash,
            orderId: order.id,
            bookerProfileId: merged.id,
            cancellationPolicyId: policy.id,
            status: 'completed',
            source: 'desk',
            origin: 'imported_history',
            startsAt: new Date('2025-04-01T17:00:00Z'),
            endsAt: new Date('2025-04-01T18:00:00Z'),
            qrToken: qr,
          },
        })
      })
      const asJih = (args: SearchArgs) => asApp(db, JIH, (tx) => search(tx, args))
      expect(await asJih({ numbers: [merged.customerNumber] })).toEqual([{ id: survivor.id, total: 1n }])
      expect(await asJih({ qr })).toEqual([{ id: survivor.id, total: 1n }])
      expect(await asJih({ phone: '+420603111222' })).toEqual([])
      expect(await asJih({ email: 'merged-contact@example.com' })).toEqual([])
    })

    it('folds a token first and then escapes it: a full-width ％ or ＿ matches only itself, never as a wildcard', async () => {
      const percent = await inJih((tx) => deskProfile(tx, { first: 'Procento', last: 'Ab%cd' }))
      await inJih((tx) => deskProfile(tx, { first: 'Procento', last: 'Abxxcd' }))
      const underscore = await inJih((tx) => deskProfile(tx, { first: 'Podtrzitko', last: 'Qr_st' }))
      await inJih((tx) => deskProfile(tx, { first: 'Podtrzitko', last: 'Qrxst' }))
      const asJih = (args: SearchArgs) => asApp(db, JIH, (tx) => search(tx, args))
      expect(await asJih({ names: ['ab％cd'] })).toEqual([{ id: percent.id, total: 1n }])
      expect(await asJih({ names: ['qr＿st'] })).toEqual([{ id: underscore.id, total: 1n }])
      expect(await asJih({ names: ['procento'], prefixes: ['ab'] })).toHaveLength(2)
      expect(await asJih({ names: ['procento'], prefixes: ['a％'] })).toEqual([])
    })

    it('skips soft-deleted profiles, persons and group memberships', async () => {
      const gone = await inJih((tx) => deskProfile(tx, { first: 'Smazaná', last: 'Mazáková' }))
      await db.$executeRaw`UPDATE customer_profile SET deleted_at = now(), anonymised_at = now() WHERE id = ${gone.id}::uuid`
      const noPerson = await inJih((tx) => deskProfile(tx, { first: 'Bezosobá', last: 'Mazáková' }))
      await db.$executeRaw`UPDATE customer_person SET deleted_at = now() WHERE customer_profile_id = ${noPerson.id}::uuid`
      const member = await inJih((tx) => deskProfile(tx, { first: 'Členka', last: 'Mazáková' }))
      const group = await inJih((tx) =>
        tx.customerGroup.create({ data: defaultGroupRow(JIH, 'cs'), select: { id: true } }),
      )
      const membership = await inJih((tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId: group.id,
            customerProfileId: member.id,
            source: 'manual',
            validFrom: new Date('2026-01-01'),
          },
          select: { id: true },
        }),
      )
      const asJih = (args: SearchArgs) => asApp(db, JIH, (tx) => search(tx, args))
      expect(await asJih({ names: ['mazakov'] })).toEqual([{ id: member.id, total: 1n }])
      expect(await asJih({ names: ['mazakov'], groupId: group.id })).toEqual([{ id: member.id, total: 1n }])
      await db.$executeRaw`UPDATE pricing_group_membership SET deleted_at = now() WHERE id = ${membership.id}`
      expect(await asJih({ names: ['mazakov'], groupId: group.id })).toEqual([])
    })

    it('answers 8 rows without a limit and never more than 100 (the largest list page)', async () => {
      await inJih(async (tx) => {
        for (let i = 0; i < 101; i++) await deskProfile(tx, { first: 'Limit', last: `Stránková ${String(i)}` })
      })
      const asJih = (args: SearchArgs) => asApp(db, JIH, (tx) => search(tx, args))
      const unlimited = await asJih({ names: ['strankova'] })
      expect(unlimited).toHaveLength(8)
      expect(unlimited[0]?.total).toBe(101n)
      expect(await asJih({ names: ['strankova'], limit: 1000 })).toHaveLength(100)
      expect(await asJih({ names: ['strankova'], limit: 20 })).toHaveLength(20)
    })
  })

  describe(`trigger ${IMMUTABLE}: the merge exemption`, () => {
    /** A desk profile with two imported history bookings (one re-pointed as the owner, one as bts_app) and a native one. */
    let duplicateId: string
    let historyIds: [string, string]
    let nativeId: string

    beforeAll(async () => {
      duplicateId = (await inJih((tx) => deskProfile(tx, { first: 'Historická', last: 'Duplicitní' }))).id
      const ids = await inJih(async (tx) => {
        const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
        const order = await tx.order.create({
          data: { centreId: JIH, customerProfileId: duplicateId, currency: 'CZK' },
        })
        const booking = (day: number, origin: 'imported_history' | 'native') =>
          tx.booking.create({
            data: {
              centreId: JIH,
              resourceId: CATALOGUE_IDS.resources.squashKurt4,
              activityId: CATALOGUE_IDS.activities.squash,
              orderId: order.id,
              bookerProfileId: duplicateId,
              cancellationPolicyId: policy.id,
              status: 'completed',
              source: 'desk',
              origin,
              startsAt: new Date(`2025-03-0${String(day)}T17:00:00Z`),
              endsAt: new Date(`2025-03-0${String(day)}T18:00:00Z`),
              qrToken: randomBytes(32).toString('base64url'),
            },
            select: { id: true },
          })
        return [
          (await booking(4, 'imported_history')).id,
          (await booking(5, 'imported_history')).id,
          (await booking(6, 'native')).id,
        ]
      })
      historyIds = [ids[0] ?? '', ids[1] ?? '']
      nativeId = ids[2] ?? ''
    })

    const repoint = (id: string, to: string) => (tx: OwnerTx) =>
      tx.$executeRaw`UPDATE booking SET booker_profile_id = ${to}::uuid, updated_at = now(), updated_by = 'merge'
        WHERE id = ${id}::uuid`

    it('refuses to re-point the booker of a profile that is not merged', async () => {
      await expect(inJih(repoint(historyIds[0], PEOPLE_IDS.walkIn))).rejects.toThrow(IMMUTABLE)
      await expect(asApp(db, JIH, repoint(historyIds[1], PEOPLE_IDS.walkIn))).rejects.toThrow(IMMUTABLE)
    })

    it("re-points the booker only to the merged profile's survivor, as the owner and as bts_app", async () => {
      await inJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicateId },
          data: { mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: new Date() },
        }),
      )
      await expect(inJih(repoint(historyIds[0], PEOPLE_IDS.martinKratky))).rejects.toThrow(IMMUTABLE)
      await expect(asApp(db, JIH, repoint(historyIds[1], PEOPLE_IDS.martinKratky))).rejects.toThrow(IMMUTABLE)
      expect(await inJih(repoint(historyIds[0], PEOPLE_IDS.walkIn))).toBe(1)
      expect(await asApp(db, JIH, repoint(historyIds[1], PEOPLE_IDS.walkIn))).toBe(1)
      // The survivor is live: its bookings move no further.
      await expect(inJih(repoint(historyIds[0], duplicateId))).rejects.toThrow(IMMUTABLE)
    })

    it('refuses every other change, alone or together with the booker, and a delete', async () => {
      const [historyId] = historyIds
      await expect(
        inJih(
          (tx) =>
            tx.$executeRaw`UPDATE booking SET ends_at = ends_at + interval '30 minutes' WHERE id = ${historyId}::uuid`,
        ),
      ).rejects.toThrow(IMMUTABLE)
      await expect(
        asApp(db, JIH, (tx) =>
          tx.booking.update({
            where: { id: historyId },
            data: { bookerProfileId: PEOPLE_IDS.martinKratky, version: 1 },
          }),
        ),
      ).rejects.toThrow(IMMUTABLE)
      await expect(inJih((tx) => tx.$executeRaw`DELETE FROM booking WHERE id = ${historyId}::uuid`)).rejects.toThrow(
        IMMUTABLE,
      )
    })

    it('keeps the pinned search_path, the promotion guard and the platform restore exemption', async () => {
      const [fn] = await db.$queryRaw<{ config: string[]; definer: boolean }[]>`
        SELECT p.proconfig AS config, p.prosecdef AS definer FROM pg_proc p
        WHERE p.proname = 'booking_imported_history_guard'`
      expect(fn).toEqual({ config: ['search_path=pg_catalog, public'], definer: false })
      await expect(
        inJih((tx) => tx.$executeRaw`UPDATE booking SET origin = 'imported_history' WHERE id = ${nativeId}::uuid`),
      ).rejects.toThrow(IMMUTABLE)
      const [historyId] = historyIds
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE bts_platform`
        await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
        expect(await repoint(historyId, PEOPLE_IDS.martinKratky)(tx)).toBe(1)
        expect(await repoint(historyId, PEOPLE_IDS.walkIn)(tx)).toBe(1)
      })
    })
  })
})
