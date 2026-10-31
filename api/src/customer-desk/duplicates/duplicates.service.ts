import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { CustomerBookingsReader } from '../../booking/customer-summary/customer-bookings.reader'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { SIDE_PROFILE_SELECT } from '../card/customer-card.mapper'
import { DismissDuplicateReqDto, DuplicatePairDto, DuplicatesQuery } from './duplicates.dto'
import { DuplicatesMapper } from './duplicates.mapper'

/**
 * The pairs of architect's call 12, RLS-bound (the request's tenant transaction): two live profiles of the centre with
 * the same phone, each pair once (`a.id < b.id`, the dismissal's order), not dismissed.
 */
const PAIRS_FROM = Prisma.sql`
  FROM customer_profile a
  JOIN customer_profile b ON b.centre_id = a.centre_id AND b.phone_e164 = a.phone_e164 AND b.id > a.id
  WHERE a.merged_into_id IS NULL AND b.merged_into_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM customer_duplicate_dismissal d
      WHERE d.centre_id = a.centre_id AND d.profile_a_id = a.id AND d.profile_b_id = b.id
    )`

/**
 * CUS-4 (customers design §2.9, §8.4): the centre's possible duplicates, newest pair first (by the newer profile's
 * creation), and "not the same person" dismissals.
 */
@Injectable()
export class CustomerDuplicatesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly bookings: CustomerBookingsReader,
    private readonly lock: CustomerProfileLock,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly mapper: DuplicatesMapper,
  ) {}

  /** `GET /customers/duplicates`: one page and its total from one snapshot. */
  @Transactional()
  async getAll(query: DuplicatesQuery): Promise<{ data: DuplicatePairDto[]; total: number }> {
    const tx = this.txHost.tx
    const pairs = await tx.$queryRaw<{ aId: string; bId: string }[]>`
      SELECT a.id AS "aId", b.id AS "bId" ${PAIRS_FROM}
      ORDER BY greatest(a.created_at, b.created_at) DESC, a.id, b.id
      LIMIT ${query.pageSize} OFFSET ${query.pageNumber * query.pageSize}`
    const [count] = await tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${PAIRS_FROM}`
    const ids = [...new Set(pairs.flatMap((pair) => [pair.aId, pair.bId]))]
    const sides = await tx.customerProfile.findMany({ where: { id: { in: ids } }, select: SIDE_PROFILE_SELECT })
    const bookingCounts = await this.bookings.historyCounts(tx, ids)
    return {
      data: this.mapper.mapArrayDuplicatePairToDto(pairs, {
        sides: new Map(sides.map((side) => [side.id, side])),
        bookingCounts,
      }),
      total: count?.total ?? 0,
    }
  }

  /**
   * `POST /customers/duplicates/dismissals`: both live here (404 / 409 `CUSTOMER_MERGED`, under the shared profile
   * lock, so a dismissal never lands on a profile a racing merge just merged), the same phone (400
   * `NOT_A_DUPLICATE_PAIR`); stored once per ordered pair and audited once, by the request that stored it.
   */
  @Transactional()
  async dismiss(body: DismissDuplicateReqDto): Promise<void> {
    const tx = this.txHost.tx
    // Ordered by the stored ids, as the dismissal's `profile_a_id < profile_b_id` compares them.
    const [a, b] = (
      await this.lock.shareMany(
        tx,
        body.profileIds.map((id) => id.toLowerCase()),
      )
    ).sort((x, y) => (x.id < y.id ? -1 : 1))
    if (!a || !b || a.id === b.id || a.phoneE164 === null || a.phoneE164 !== b.phoneE164)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.NOT_A_DUPLICATE_PAIR,
        'These two customers are not a possible duplicate.',
      )
    const centre = this.centres.get()
    const staff = this.actors.get().staff
    if (!centre || !staff) throw new Error('A dismissal needs a resolved centre and a staff actor.')
    const pair = { centreId: centre.id, profileAId: a.id, profileBId: b.id }
    const [stored] = await tx.customerDuplicateDismissal.createManyAndReturn({
      data: { ...pair, dismissedByStaffId: staff.staffMemberId, updatedBy: staff.userAccountId },
      skipDuplicates: true,
      select: { id: true },
    })
    if (stored)
      await this.audit.record(tx, {
        entityType: 'CustomerDuplicateDismissal',
        entityId: String(stored.id),
        oldValues: null,
        newValues: { profileAId: a.id, profileBId: b.id },
      })
  }
}
