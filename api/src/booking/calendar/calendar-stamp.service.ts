import { Injectable } from '@nestjs/common'
import { createHash } from 'node:crypto'

import { TenantTx } from '../../sales/settlement/settlement.port'

/** sha256 in hex, cut to this many characters: a change detector, never a secret (design §2.7). */
const STAMP_LENGTH = 16
const DAY_MS = 86_400_000

/** The bookings and closures a view shows: its resources and its window of instants. */
export interface StampWindow {
  centreId: string
  resourceIds: readonly string[]
  from: Date
  to: Date
}

interface StampRow {
  bookings: number
  bookingsUpdated: Date | null
  staleHolds: number
  closures: number
  closuresUpdated: Date | null
}

/**
 * The change stamp of a calendar view (design §2.7, ADR draft B): one statement over the window's bookings (every
 * status, deleted included: their count and latest `updated_at`, and the holds gone stale by `now`, which change the
 * view without a write) and its closures (soft-deleted included: count and latest `updated_at`), hashed. It holds no
 * row data. A booking never starts more than a day before it ends (no booking crosses a local midnight, the longest
 * is 480 minutes), so the start is bounded below for the `booking (centre_id, resource_id, starts_at)` index.
 */
@Injectable()
export class CalendarStampService {
  async stampOf(tx: TenantTx, window: StampWindow, now: Date): Promise<string> {
    const ids = [...window.resourceIds]
    const earliest = new Date(window.from.getTime() - DAY_MS)
    const [row] = await tx.$queryRaw<StampRow[]>`
      SELECT b.bookings, b.bookings_updated AS "bookingsUpdated", b.stale_holds AS "staleHolds",
        c.closures, c.closures_updated AS "closuresUpdated"
      FROM (
        SELECT count(*)::int AS bookings, max(updated_at) AS bookings_updated,
          (count(*) FILTER (WHERE status = 'held' AND hold_expires_at <= ${now}))::int AS stale_holds
        FROM booking
        WHERE centre_id = ${window.centreId}::uuid AND resource_id = ANY(${ids}::uuid[])
          AND starts_at >= ${earliest} AND starts_at < ${window.to} AND ends_at > ${window.from}
      ) b, (
        SELECT count(*)::int AS closures, max(updated_at) AS closures_updated
        FROM catalogue_resource_closure
        WHERE centre_id = ${window.centreId}::uuid AND resource_id = ANY(${ids}::uuid[])
          AND starts_at < ${window.to} AND ends_at > ${window.from}
      ) c`
    if (!row) throw new Error('The stamp statement answered no row.')
    const parts = [
      row.bookings,
      row.bookingsUpdated?.toISOString() ?? '',
      row.staleHolds,
      row.closures,
      row.closuresUpdated?.toISOString() ?? '',
    ]
    return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, STAMP_LENGTH)
  }
}
