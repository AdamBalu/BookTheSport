import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, Prisma } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { entityTypesOf } from './audit-categories'
import { AuditCategoryEnum } from './audit-log.enum'

export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** The filter as the query reads it (design §5.1): instants, and the profile with everything merged into it. */
export interface ResolvedFilter {
  /** Inclusive. */
  from: Date
  /** Exclusive: the instant the day after the window starts. */
  to: Date
  category: AuditCategoryEnum | null
  actorAccountId: string | null
  /** null: no customer filter. */
  profileIds: string[] | null
}

/** One row of the union; a source fills only what it has (`kind` is the entity type, event kind or view kind). */
export interface RawLogRow {
  source: 'audit' | 'event' | 'view'
  id: bigint
  created_at: Date
  actor_account_id: string | null
  actor_kind: ActorKind | null
  kind: string
  object_id: string
  old_values: unknown
  new_values: unknown
  to_status: string | null
  money: boolean
  support_grant_id: string | null
}

/** Each customer entity's way to its profile (design §2.2): the entity id, or the anchors in its values. */
const CUSTOMER_BY_ENTITY_ID = ['CustomerProfile', 'CustomerErasure']
const CUSTOMER_BY_PROFILE_ANCHOR = ['CustomerNote', 'CustomerGroupMembership']
const CUSTOMER_BY_DISMISSAL_ANCHORS = ['CustomerDuplicateDismissal']

const AUDIT_CATEGORIES_READ: readonly (AuditCategoryEnum | null)[] = [
  null,
  AuditCategoryEnum.CUSTOMERS,
  AuditCategoryEnum.SETTINGS,
]
const EVENT_CATEGORIES_READ: readonly (AuditCategoryEnum | null)[] = [
  null,
  AuditCategoryEnum.BOOKINGS,
  AuditCategoryEnum.MONEY,
]
const VIEW_CATEGORIES_READ: readonly (AuditCategoryEnum | null)[] = [null, AuditCategoryEnum.CUSTOMERS]

/**
 * Design §3.3: a booking event about money. Reads exactly the keys it lists (§13.3): a new money detail extends this.
 * `details` is `new_values` on the row, which the mapper reads for the amounts.
 */
const IS_MONEY = Prisma.sql`(
  kind = 'fee_waived'
  OR COALESCE((details->>'feeMinor')::numeric, 0) > 0
  OR COALESCE((details->>'refundMinor')::numeric, 0) > 0
)`

const LOG_ORDER = Prisma.sql`created_at DESC, source, id DESC`

/** One row of the union per source; the first names the columns. */
const AUDIT_COLUMNS = Prisma.sql`'audit'::text AS source, id, created_at, actor_account_id, actor_kind::text AS actor_kind,
  entity_type AS kind, entity_id AS object_id, old_values, new_values,
  NULL::text AS to_status, false AS money, NULL::uuid AS support_grant_id`
const EVENT_COLUMNS = Prisma.sql`'event'::text, id, created_at, actor_account_id, actor_kind::text,
  kind::text, booking_id::text, NULL::jsonb, details,
  to_status::text, ${IS_MONEY}, NULL::uuid`
const VIEW_COLUMNS = Prisma.sql`'view'::text, id, created_at, actor_account_id, NULL::text,
  kind::text, customer_profile_id::text, NULL::jsonb, NULL::jsonb,
  NULL::text, false, support_grant_id`

const toCount = (value: bigint): number => {
  const count = Number(value)
  if (!Number.isSafeInteger(count)) throw new Error(`The log total ${value.toString()} is not a safe integer.`)
  return count
}

/**
 * ADM-5 (design §2.2, §5.1): one read over the three append-only sources, as `bts_app` in the request's transaction.
 * Static SQL with data parameters only; every branch filters the centre as well as RLS, and is skipped by a parameter
 * test for a category it cannot match. `created_at` on these tables is `timestamp(3)` holding UTC (§13.1): a bound goes
 * in as an ISO string cast to `timestamp`, which drops the `Z`, so it compares UTC with UTC whatever the session's zone.
 */
@Injectable()
export class AuditLogRepository {
  async page(
    tx: TenantTx,
    filter: ResolvedFilter,
    page: { limit: number; offset: number },
  ): Promise<{ rows: RawLogRow[]; total: number }> {
    const rows = await this.readPage(tx, filter, page.limit, page.offset)
    const [count] = await tx.$queryRaw<{ total: bigint }[]>`
      SELECT
        (SELECT count(*) FROM audit_log_entry WHERE ${this.auditWhere(filter)})
        + (SELECT count(*) FROM booking_event WHERE ${this.eventWhere(filter)})
        + (SELECT count(*) FROM audit_personal_data_access WHERE ${this.viewWhere(filter)}) AS total`
    if (!count) throw new Error('A count query returns one row.')
    return { rows, total: toCount(count.total) }
  }

  /**
   * The newest `cap` rows in full. Each branch stops at its own `cap` through its index. A file reads every row it sorts,
   * so going through the keys first only adds the second lookup: 4.0 s against 3.3 s for 50 000 rows.
   */
  all(tx: TenantTx, filter: ResolvedFilter, cap: number): Promise<RawLogRow[]> {
    return tx.$queryRaw<RawLogRow[]>`
      SELECT * FROM (
        (SELECT ${AUDIT_COLUMNS}
         FROM ${this.matching(Prisma.sql`audit_log_entry`, this.auditWhere(filter), filter)}
         ORDER BY created_at DESC, id DESC LIMIT ${cap})
        UNION ALL
        (SELECT ${EVENT_COLUMNS}
         FROM ${this.matching(Prisma.sql`booking_event`, this.eventWhere(filter), filter)}
         ORDER BY created_at DESC, id DESC LIMIT ${cap})
        UNION ALL
        (SELECT ${VIEW_COLUMNS}
         FROM ${this.matching(Prisma.sql`audit_personal_data_access`, this.viewWhere(filter), filter)}
         ORDER BY created_at DESC, id DESC LIMIT ${cap})
      ) AS log
      ORDER BY ${LOG_ORDER}
      LIMIT ${cap}`
  }

  /**
   * One page, sorted on the keys alone: each branch stops at its own `limit + offset` newest keys, which is all the outer
   * page can need, and only the page's own rows are read in full. An offset is reached by walking every row above it, so
   * the keys must come from the index without the heap: `(centre_id, created_at, id, …)` holds them and the plain filters
   * (1 700 ms → 160 ms in the branches for 457 000 rows). The order is total: equal instants fall back on the source
   * and the id, so a page boundary neither repeats nor loses a row (Review Focus 1).
   */
  private readPage(tx: TenantTx, filter: ResolvedFilter, limit: number, offset: number): Promise<RawLogRow[]> {
    const branch = limit + offset
    return tx.$queryRaw<RawLogRow[]>`
      WITH page AS MATERIALIZED (
        SELECT source, id, created_at FROM (
          (SELECT 'audit'::text AS source, id, created_at
           FROM ${this.matching(Prisma.sql`audit_log_entry`, this.auditWhere(filter), filter)}
           ORDER BY created_at DESC, id DESC LIMIT ${branch})
          UNION ALL
          (SELECT 'event', id, created_at
           FROM ${this.matching(Prisma.sql`booking_event`, this.eventWhere(filter), filter)}
           ORDER BY created_at DESC, id DESC LIMIT ${branch})
          UNION ALL
          (SELECT 'view', id, created_at
           FROM ${this.matching(Prisma.sql`audit_personal_data_access`, this.viewWhere(filter), filter)}
           ORDER BY created_at DESC, id DESC LIMIT ${branch})
        ) AS keys
        ORDER BY ${LOG_ORDER}
        LIMIT ${limit} OFFSET ${offset}
      )
      SELECT * FROM (
        (SELECT ${AUDIT_COLUMNS} FROM audit_log_entry
         WHERE centre_id = app_current_centre_id() AND id IN (SELECT id FROM page WHERE source = 'audit'))
        UNION ALL
        (SELECT ${EVENT_COLUMNS} FROM booking_event
         WHERE centre_id = app_current_centre_id() AND id IN (SELECT id FROM page WHERE source = 'event'))
        UNION ALL
        (SELECT ${VIEW_COLUMNS} FROM audit_personal_data_access
         WHERE centre_id = app_current_centre_id() AND id IN (SELECT id FROM page WHERE source = 'view'))
      ) AS log
      ORDER BY ${LOG_ORDER}`
  }

  /**
   * A branch's rows. A customer has few rows in the window, so the `LIMIT` tempts the planner into walking the whole
   * window backwards along `created_at`, filtering every row: 150 ms at 1 000 000 rows. `OFFSET 0` keeps the filter's own
   * indexes in charge, with the sort on top. Without a customer the walk is right: it stops at the page. The anchors in
   * the values cannot have an index of their own: `->>` is not leakproof, so under forced RLS PostgreSQL does not use one.
   */
  private matching(table: Prisma.Sql, where: Prisma.Sql, filter: ResolvedFilter): Prisma.Sql {
    return filter.profileIds === null
      ? Prisma.sql`${table} WHERE ${where}`
      : Prisma.sql`(SELECT * FROM ${table} WHERE ${where} OFFSET 0) AS matching`
  }

  private common(filter: ResolvedFilter): Prisma.Sql {
    return Prisma.sql`centre_id = app_current_centre_id()
      AND created_at >= ${filter.from.toISOString()}::timestamp
      AND created_at < ${filter.to.toISOString()}::timestamp
      AND (${filter.actorAccountId}::uuid IS NULL OR actor_account_id = ${filter.actorAccountId}::uuid)`
  }

  private auditWhere(filter: ResolvedFilter): Prisma.Sql {
    const { category, profileIds } = filter
    const types = category === null ? null : entityTypesOf(category)
    return Prisma.sql`${AUDIT_CATEGORIES_READ.includes(category)}::boolean
      AND ${this.common(filter)}
      AND (${types}::text[] IS NULL OR entity_type = ANY(${types}::text[]))
      AND (${profileIds}::text[] IS NULL
        OR (entity_type = ANY(${CUSTOMER_BY_ENTITY_ID}::text[]) AND entity_id = ANY(${profileIds}::text[]))
        OR (entity_type = ANY(${CUSTOMER_BY_PROFILE_ANCHOR}::text[])
          AND COALESCE(new_values, old_values)->>'customerProfileId' = ANY(${profileIds}::text[]))
        OR (entity_type = ANY(${CUSTOMER_BY_DISMISSAL_ANCHORS}::text[])
          AND (COALESCE(new_values, old_values)->>'profileAId' = ANY(${profileIds}::text[])
            OR COALESCE(new_values, old_values)->>'profileBId' = ANY(${profileIds}::text[]))))`
  }

  /** ADM-5 is staff actions: a customer's own cancellation or a sweep's completion is on the booking, not here (§13.3). */
  private eventWhere(filter: ResolvedFilter): Prisma.Sql {
    const { category, profileIds } = filter
    const moneyWanted = category === AuditCategoryEnum.MONEY
    return Prisma.sql`${EVENT_CATEGORIES_READ.includes(category)}::boolean
      AND actor_kind = 'staff'
      AND ${this.common(filter)}
      AND (${category === null}::boolean OR ${IS_MONEY} = ${moneyWanted}::boolean)
      ${profileIds === null ? Prisma.empty : this.ofBookers(profileIds)}`
  }

  /** Its own fragment, never `$1 IS NULL OR …`: under an `OR` PostgreSQL cannot turn the `IN` into a join from the bookings. */
  private ofBookers(profileIds: string[]): Prisma.Sql {
    return Prisma.sql`AND booking_id IN (
      SELECT b.id FROM booking b
      WHERE b.centre_id = app_current_centre_id() AND b.booker_profile_id = ANY(${profileIds}::uuid[]))`
  }

  /**
   * A staff list export writes one row per profile: without a customer filter its one `CustomerExport` entry stands for
   * them (GDPR §2.5), with one they answer "who exported this person". A customer's own copy has a null actor and shows.
   */
  private viewWhere(filter: ResolvedFilter): Prisma.Sql {
    const { category, profileIds } = filter
    return Prisma.sql`${VIEW_CATEGORIES_READ.includes(category)}::boolean
      AND ${this.common(filter)}
      AND (${profileIds}::uuid[] IS NULL OR customer_profile_id = ANY(${profileIds}::uuid[]))
      AND (${profileIds !== null}::boolean OR kind <> 'export' OR actor_account_id IS NULL)`
  }
}
