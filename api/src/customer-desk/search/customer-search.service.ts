import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { CustomerBookingsReader } from '../../booking/customer-summary/customer-bookings.reader'
import { fromLocalDate, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { normalizePhone, phoneRegionFor } from '../../customer/phone'
import { normalizeEmail } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CustomerSearchDto, CustomerSearchResultDto, SEARCH_LIMIT_MAX } from './customer-search.dto'
import { CustomerSearchMapper, SearchProfile, SearchProfileExtra } from './customer-search.mapper'
import {
  CustomerSearchCriteria,
  CustomerSearchFrame,
  CustomerSearchPage,
  CustomerSearchRepository,
  CustomerSearchRow,
  NO_CRITERIA,
} from './customer-search.repository'
import { parseSearchQuery, SearchQuery } from './search-query'

const DAY_MINUTES = 1440
/** Tier 2 of the ranking: a visit in the last 90 days (customers design §2.2). */
const RECENT_VISIT_MS = 90 * 24 * 60 * 60 * 1000

const invalidQuery = () =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ErrorCodeEnum.INVALID_SEARCH_QUERY,
    'The search needs 2 to 100 characters in at most 4 words.',
  )

/** A matched profile re-read under RLS, with what its hit or row shows. */
export interface SearchMatch {
  row: CustomerSearchRow
  profile: SearchProfile
  extra: SearchProfileExtra
}

/** A parsed query ready for `app_customer_search`, or null when every token was dropped (nothing to search for). */
export type SearchCriteriaOrNone = CustomerSearchCriteria | null

/**
 * CUS-1, CUS-6, NFR-1 (customers design §2.2, §5, §8.1): classifies the query, matches and ranks in
 * `app_customer_search`, then re-reads the hits under RLS and adds their groups and booking summary. The list
 * (`CustomerListService`) runs the same function by name.
 */
@Injectable()
export class CustomerSearchService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly repository: CustomerSearchRepository,
    private readonly bookings: CustomerBookingsReader,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly mapper: CustomerSearchMapper,
    private readonly logger: CustomLogger,
  ) {}

  @Transactional()
  async search(body: CustomerSearchDto): Promise<CustomerSearchResultDto> {
    const criteria = this.criteriaFor(body.q)
    if (!criteria) return { total: 0, items: [] }
    const now = new Date()
    const page: CustomerSearchPage = { order: 'rank', limit: body.limit ?? SEARCH_LIMIT_MAX, offset: 0 }
    const { rows, total } = await this.repository.search(criteria, this.frameFor(now, null), page)
    const matches = await this.load(rows, now)
    return { total, items: matches.map(({ row, profile, extra }) => this.mapper.toHit(row, profile, extra)) }
  }

  /** The query as function criteria: 400 INVALID_SEARCH_QUERY outside 2–100 characters or 4 words. */
  criteriaFor(q: string): SearchCriteriaOrNone {
    return this.toCriteria(parseSearchQuery(q))
  }

  /** Today's bounds and the visit window at the centre, and the group filter. */
  frameFor(now: Date, groupId: string | null): CustomerSearchFrame {
    const { timezone } = this.centre()
    const today = todayIn(timezone, now)
    return {
      groupId,
      today,
      dayStart: instantAt(today, 0, timezone),
      dayEnd: instantAt(today, DAY_MINUTES, timezone),
      recentFrom: new Date(now.getTime() - RECENT_VISIT_MS),
      now,
    }
  }

  /**
   * The function's rows re-read under RLS, in the function's order, with today's groups and the booking summary. A row
   * RLS hides (the definer function returned another centre's profile) is logged and dropped, never returned. Under a
   * support grant every returned profile is a `support_view` (XC-20); staff searches and lists are not logged (Q1).
   */
  async load(rows: readonly CustomerSearchRow[], now: Date): Promise<SearchMatch[]> {
    if (rows.length === 0) return []
    const profiles = await this.txHost.tx.customerProfile.findMany({
      where: { id: { in: rows.map((row) => row.profileId) } },
      select: {
        id: true,
        customerNumber: true,
        emailNormalized: true,
        phoneE164: true,
        userAccountId: true,
        blockedAt: true,
        people: { where: { relation: 'self' }, select: { firstName: true, lastName: true }, take: 1 },
      },
    })
    const byId = new Map(profiles.map((profile) => [profile.id, profile]))
    const visible = rows.filter((row) => byId.has(row.profileId))
    if (visible.length < rows.length) {
      this.logger.error({ message: 'customer search returned a row outside the centre', code: 'CUSTOMER_SEARCH_RLS' })
    }
    const ids = visible.map((row) => row.profileId)
    await this.dataAccess.recordSupportRead(this.txHost.tx, ids)
    const today = fromLocalDate(todayIn(this.centre().timezone, now))
    const memberships = await this.txHost.tx.customerGroupMembership.findMany({
      where: {
        customerProfileId: { in: ids },
        revokedAt: null,
        validFrom: { lte: today },
        OR: [{ validUntil: null }, { validUntil: { gte: today } }],
        group: { archivedAt: null },
      },
      select: {
        customerProfileId: true,
        groupId: true,
        validUntil: true,
        group: { select: { name: true, joinRule: true } },
      },
      orderBy: [{ group: { sortOrder: 'asc' } }, { groupId: 'asc' }],
    })
    const summaries = await this.bookings.summaries(this.txHost.tx, ids, now)
    return visible.map((row) => {
      const profile = byId.get(row.profileId)
      const summary = summaries.get(row.profileId)
      if (!profile || !summary) throw new Error(`Search hit ${row.profileId} lost its profile or booking summary.`)
      const groups = memberships.filter((membership) => membership.customerProfileId === row.profileId)
      return { row, profile, extra: { groups, summary } }
    })
  }

  private toCriteria(query: SearchQuery): SearchCriteriaOrNone {
    switch (query.kind) {
      case 'invalid':
        throw invalidQuery()
      case 'empty':
        return null
      case 'qr':
        return { ...NO_CRITERIA, qr: query.token }
      case 'terms': {
        const email = query.emailText === null ? null : normalizeEmail(query.emailText)
        return {
          names: query.names,
          prefixes: query.prefixes,
          digits: query.digits,
          phoneExact: query.phoneText === null ? null : this.phoneOrNull(query.phoneText),
          emailExact: email,
          emailFragment: email,
          numbers: query.numbers,
          qr: null,
        }
      }
    }
  }

  /** The digits as one phone number of the centre's region, or null when they are not a valid one. */
  private phoneOrNull(text: string): string | null {
    try {
      return normalizePhone(text, phoneRegionFor(this.centre()))
    } catch (err: unknown) {
      if (err instanceof AppException && err.code === ErrorCodeEnum.INVALID_PHONE) return null
      throw err
    }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The customer search ran without a resolved centre.')
    return centre
  }
}
