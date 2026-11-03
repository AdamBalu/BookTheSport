import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingOrigin, BookingStatus, Currency } from '../../generated/prisma'
import { AuditService } from '../audit/audit.service'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { uniqueViolationFields } from '../common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { ConfigScope } from '../tenancy/config-scope'

/** Design §4: non-archived items per centre (activities, resources) and per activity (add-ons); one page holds them. */
export const CATALOGUE_LIMITS = { activities: 50, resources: 200, addOnsPerActivity: 30 } as const

export const limitReached = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_LIMIT_REACHED, message)

export const itemArchived = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, message)

/**
 * Runs an activity's or add-on's create, rename or restore and answers `nameTaken()` for its P2002, which can only be
 * the model's `lower(name)` partial unique (the other unique is `(centre_id, id)`). Mapped by model, never by the
 * column list: the pg adapter resolves that index to `["centre_id"]` and PGlite to `["centre_id", "lower(name"]` (T1,
 * measured).
 */
export async function withNameRule<T>(write: () => Promise<T>, nameTaken: () => AppException): Promise<T> {
  try {
    return await write()
  } catch (err: unknown) {
    if (uniqueViolationFields(err) !== null) throw nameTaken()
    throw err
  }
}

/** The next `sortOrder` of a centre's (or an activity's) list: appended after the last one, archived ones included. */
export const nextSortOrder = (max: { _max: { sortOrder: number | null } }): number => (max._max.sortOrder ?? -1) + 1

/** An activity, resource or add-on as archive and restore see it. */
interface ArchivableItem {
  entityType: 'Activity' | 'Resource' | 'AddOn'
  id: string
  archivedAt: Date | null
}

/**
 * The resolved centre, the acting staff member and the configuration write lock of a `/catalogue` route: the centre,
 * the actor and the lock are `ConfigScope`'s (shared with pricing, ADR-0047); archive and restore are the
 * catalogue's own.
 */
@Injectable()
export class CatalogueScope {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly config: ConfigScope,
    private readonly audit: AuditService,
  ) {}

  centreId(): string {
    return this.config.centreId()
  }

  currency(): Currency {
    return this.config.currency()
  }

  /** The acting staff member's UserAccount id: the `updatedBy` of every write (NFR-11). */
  updatedBy(): string {
    return this.config.updatedBy()
  }

  /**
   * Archive or restore (design §2.7), idempotent: an item already in the wanted state is left as it is and audited
   * nothing; otherwise `write` checks its rules and stores the new `archivedAt`, and one entry records it.
   */
  async setArchived(
    item: ArchivableItem,
    archived: boolean,
    write: (archivedAt: Date | null) => Promise<void>,
  ): Promise<void> {
    if ((item.archivedAt !== null) === archived) return
    const archivedAt = archived ? new Date() : null
    await write(archivedAt)
    await this.audit.record(this.txHost.tx, {
      entityType: item.entityType,
      entityId: item.id,
      oldValues: { archivedAt: item.archivedAt },
      newValues: { archivedAt },
    })
  }

  /**
   * An activity or court with bookings still to come stays (breaker S1, as the module switch-off counts them): archived,
   * its day would leave the calendar and those bookings with no way to reach them. 409 with the count.
   */
  async assertNoUpcomingBookings(
    where: { activityId: string } | { resourceId: string },
    message: string,
  ): Promise<void> {
    // The row first (`FOR UPDATE`): a booking being written holds it `FOR SHARE` (booking/catalogue-row-locks), so the
    // count below sees it, and one started after waits here and then reads the row archived.
    const tx = this.txHost.tx
    if ('activityId' in where)
      await tx.$queryRaw`SELECT id FROM catalogue_activity WHERE id = ${where.activityId}::uuid FOR UPDATE`
    else await tx.$queryRaw`SELECT id FROM catalogue_resource WHERE id = ${where.resourceId}::uuid FOR UPDATE`
    const now = new Date()
    const count = await tx.booking.count({
      where: {
        ...where,
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
        endsAt: { gt: now },
        OR: [
          { status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid, BookingStatus.checked_in] } },
          { status: BookingStatus.held, holdExpiresAt: { gt: now } },
        ],
      },
    })
    if (count > 0)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_HAS_BOOKINGS, message, [String(count)])
  }

  /**
   * Serialises the centre's activity, resource and add-on writes (and pricing's, through the shared key) until the
   * request transaction ends: the limits, the resource name rule and the archived-parent rules are checked and
   * written without a concurrent write in between.
   */
  lock(): Promise<void> {
    return this.config.lock()
  }
}
