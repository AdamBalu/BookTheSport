import { Injectable } from '@nestjs/common'

import { BookingOrigin, BookingStatus, NotificationKind, Prisma } from '../../../generated/prisma'
import { ClosureImpact, ClosureWindow, SavedClosure } from '../../catalogue/closures/closure-impact.port'
import { outboxRow } from '../../notifications/outbox'
import type { TenantTx } from '../../sales/settlement/settlement.port'

/** The statuses that are not affected by a closure (the port's contract): over, or never taking place. */
const UNAFFECTED: readonly BookingStatus[] = [
  BookingStatus.cancelled,
  BookingStatus.expired,
  BookingStatus.completed,
  BookingStatus.no_show,
]

/** The port's "affected" for one window, read with Prisma: the same predicate as `countAffectedMany`'s SQL. */
const affectedWhere = (window: ClosureWindow, now: Date): Prisma.BookingWhereInput => ({
  resourceId: window.resourceId,
  status: { notIn: [...UNAFFECTED] },
  NOT: { status: BookingStatus.held, holdExpiresAt: { lte: now } },
  origin: { not: BookingOrigin.imported_history },
  deletedAt: null,
  startsAt: { lt: window.endsAt },
  endsAt: { gt: window.startsAt },
})

const overlaps = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }): boolean =>
  a.startsAt < b.endsAt && a.endsAt > b.startsAt

/**
 * The `CLOSURE_IMPACT` binding of customer-booking (design §5.4, ADR-0038): a booking is affected as
 * `closure-impact.port.ts` defines it; a stale hold is expired for every reader, so it is not affected. A closure never
 * changes a booking (RES-7). It injects nothing (the tenant `tx` is an argument) and imports only pure helpers, so
 * `closure-impact.module.ts` imports this class file only and no module cycle arises.
 */
@Injectable()
export class BookingClosureImpact implements ClosureImpact {
  async countAffected(tx: TenantTx, window: ClosureWindow): Promise<number> {
    const [count] = await this.countAffectedMany(tx, [window])
    return count ?? 0
  }

  /** One `tstzrange` query for every window (`unnest … WITH ORDINALITY`), the counts in the windows' order. */
  async countAffectedMany(tx: TenantTx, windows: ClosureWindow[]): Promise<number[]> {
    if (windows.length === 0) return []
    const rows = await tx.$queryRaw<{ ord: number; affected: number }[]>`
      SELECT w.ord::int AS ord, count(b.id)::int AS affected
      FROM unnest(
        ${windows.map((w) => w.resourceId)}::uuid[],
        ${windows.map((w) => w.startsAt.toISOString())}::timestamptz[],
        ${windows.map((w) => w.endsAt.toISOString())}::timestamptz[]
      ) WITH ORDINALITY AS w(resource_id, starts_at, ends_at, ord)
      LEFT JOIN booking b
        ON b.resource_id = w.resource_id
        AND b.status::text <> ALL (${UNAFFECTED.map(String)}::text[])
        AND NOT (b.status = 'held' AND b.hold_expires_at <= ${new Date()})
        AND b.origin <> 'imported_history'
        AND b.deleted_at IS NULL
        AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(w.starts_at, w.ends_at, '[)')
      GROUP BY w.ord
      ORDER BY w.ord`
    return rows.map((row) => row.affected)
  }

  /**
   * One `resource_closure` row per newly affected booking (affected now, not under `previous`), deduped by
   * `resource_closure:<closureId>:<bookingId>`, to the booker in the booker's language; returns the total affected.
   */
  async closureSaved(tx: TenantTx, closure: SavedClosure, previous: ClosureWindow | null): Promise<number> {
    const now = new Date()
    const affected = await tx.booking.findMany({
      where: affectedWhere(closure, now),
      select: {
        id: true,
        centreId: true,
        bookerProfileId: true,
        resourceId: true,
        startsAt: true,
        endsAt: true,
        bookerProfile: { select: { language: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    })
    const newly = affected.filter(
      (booking) => previous?.resourceId !== booking.resourceId || !overlaps(booking, previous),
    )
    if (newly.length > 0)
      await tx.notificationOutbox.createMany({
        data: newly.map((booking) =>
          outboxRow({
            centreId: booking.centreId,
            recipientProfileId: booking.bookerProfileId,
            language: booking.bookerProfile.language,
            kind: NotificationKind.resource_closure,
            dedupeIds: [closure.closureId, booking.id],
            payload: { closureId: closure.closureId, bookingId: booking.id },
            sendAfter: now,
          }),
        ),
        skipDuplicates: true,
      })
    return affected.length
  }

  /** The derived flags end with the closure; nothing is written (an e-mail already queued stays queued). */
  closureRemoved(): Promise<void> {
    return Promise.resolve()
  }
}
