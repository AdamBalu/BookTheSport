import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { MatchedByEnum } from './customer-search.enum'

/** What `app_customer_search` matches on (customers design §5.2); the arrays may be empty, the strings null. */
export interface CustomerSearchCriteria {
  names: string[]
  prefixes: string[]
  digits: string[]
  phoneExact: string | null
  emailExact: string | null
  emailFragment: string | null
  numbers: string[]
  qr: string | null
}

/** No criterion at all; a QR query fills in `qr` alone. */
export const NO_CRITERIA: CustomerSearchCriteria = {
  names: [],
  prefixes: [],
  digits: [],
  phoneExact: null,
  emailExact: null,
  emailFragment: null,
  numbers: [],
  qr: null,
}

/** The centre-local frame the ranking and the group filter read: today's bounds and the 90-day visit window. */
export interface CustomerSearchFrame {
  groupId: string | null
  today: LocalDate
  dayStart: Date
  dayEnd: Date
  recentFrom: Date
  now: Date
}

export interface CustomerSearchPage {
  order: 'rank' | 'name'
  limit: number
  offset: number
}

export interface CustomerSearchRow {
  profileId: string
  tier: number
  matchedBy: MatchedByEnum
  wordStart: boolean
  lastVisitAt: Date | null
}

interface FunctionRow {
  customer_profile_id: string
  tier: number
  matched_by: MatchedByEnum
  word_start: boolean
  last_visit_at: Date | null
  total: bigint
}

/** List rows carry no rank: the list orders by name only. */
const LIST_TIER = 3

const toCount = (value: bigint): number => {
  const count = Number(value)
  if (!Number.isSafeInteger(count)) throw new Error(`The search total ${value.toString()} is not a safe integer.`)
  return count
}

/**
 * The one caller of `app_customer_search` (customers design §5.1): a SECURITY DEFINER function that applies the
 * transaction's centre itself, called with data parameters only, in the request's tenant transaction as `bts_app`.
 * Callers re-read every returned id under RLS.
 */
@Injectable()
export class CustomerSearchRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>) {}

  async search(
    criteria: CustomerSearchCriteria,
    frame: CustomerSearchFrame,
    page: CustomerSearchPage,
  ): Promise<{ rows: CustomerSearchRow[]; total: number }> {
    const rows = await this.call(criteria, frame, page)
    if (rows.length > 0 || page.offset === 0) {
      return { rows: rows.map(toSearchRow), total: rows[0] ? toCount(rows[0].total) : 0 }
    }
    // A page past the end returns no row to carry the total: count with the first row instead.
    const [first] = await this.call(criteria, frame, { ...page, limit: 1, offset: 0 })
    return { rows: [], total: first ? toCount(first.total) : 0 }
  }

  /**
   * The list without a query (review M3): the live profiles by folded last name, first name and id, read in that order
   * from `customer_person_last_prefix` under RLS (no LIKE, so no definer function), with one count. Through the
   * function, every page folded and ranked all 50 000 profiles of a centre (1.5–2.5 s).
   */
  async listByName(
    frame: Pick<CustomerSearchFrame, 'groupId' | 'today'>,
    page: Omit<CustomerSearchPage, 'order'>,
  ): Promise<{ rows: CustomerSearchRow[]; total: number }> {
    const listed = this.listed(frame)
    const rows = await this.txHost.tx.$queryRaw<{ customer_profile_id: string }[]>`
      SELECT s.customer_profile_id FROM customer_person s WHERE ${listed}
      ORDER BY s.search_last COLLATE "C", s.search_first COLLATE "C", s.customer_profile_id
      LIMIT ${page.limit}::int OFFSET ${page.offset}::int`
    const [count] = await this.txHost.tx.$queryRaw<{ total: bigint }[]>`
      SELECT count(*) AS total FROM customer_person s WHERE ${listed}`
    return {
      rows: rows.map((row) => ({
        profileId: row.customer_profile_id,
        tier: LIST_TIER,
        matchedBy: MatchedByEnum.NAME,
        wordStart: false,
        lastVisitAt: null,
      })),
      total: count ? toCount(count.total) : 0,
    }
  }

  /**
   * The self persons of the live profiles, under RLS: liveness as an anti-join with the centre's few merged or deleted
   * profiles (customer_profile_not_live), so the walk in name order reads no profile row; optionally the members of a
   * group valid today (the function's group filter, restated).
   */
  private listed(frame: Pick<CustomerSearchFrame, 'groupId' | 'today'>): Prisma.Sql {
    return Prisma.sql`s.relation = 'self' AND s.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM customer_profile d
        WHERE d.id = s.customer_profile_id AND (d.merged_into_id IS NOT NULL OR d.deleted_at IS NOT NULL))
      AND (${frame.groupId}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM pricing_group_membership m
        WHERE m.customer_profile_id = s.customer_profile_id AND m.group_id = ${frame.groupId}::uuid
          AND m.revoked_at IS NULL AND m.deleted_at IS NULL AND m.valid_from <= ${frame.today}::date
          AND (m.valid_until IS NULL OR m.valid_until >= ${frame.today}::date)))`
  }

  private call(
    criteria: CustomerSearchCriteria,
    frame: CustomerSearchFrame,
    page: CustomerSearchPage,
  ): Promise<FunctionRow[]> {
    return this.txHost.tx.$queryRaw<FunctionRow[]>`
      SELECT customer_profile_id, tier, matched_by, word_start, last_visit_at, total
      FROM app_customer_search(
        ${criteria.names}::text[], ${criteria.prefixes}::text[], ${criteria.digits}::text[],
        ${criteria.phoneExact}::text, ${criteria.emailExact}::text, ${criteria.emailFragment}::text,
        ${criteria.numbers}::text[], ${criteria.qr}::text, ${frame.groupId}::uuid, ${frame.today}::date,
        ${frame.dayStart}::timestamptz, ${frame.dayEnd}::timestamptz, ${frame.recentFrom}::timestamptz,
        ${frame.now}::timestamptz, ${page.order}::text, ${page.limit}::int, ${page.offset}::int)`
  }
}

const toSearchRow = (row: FunctionRow): CustomerSearchRow => ({
  profileId: row.customer_profile_id,
  tier: row.tier,
  matchedBy: row.matched_by,
  wordStart: row.word_start,
  lastVisitAt: row.last_visit_at,
})
