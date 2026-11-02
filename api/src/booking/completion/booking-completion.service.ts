import { Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingStatus,
  CheckInMode,
  Prisma,
} from '../../../generated/prisma'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { modeOf } from '../check-in/check-in-mode'
import { CHECK_IN_SUBJECT_SELECT, CheckInReasonsService, checkInSubjectOf } from '../check-in/check-in-reasons.service'
import { shouldComplete } from './completion-rule'

/** The sweep's bound (architect's call 5): an older open booking waits for reception or `completeIfDone`. */
const LOOKBACK_MS = 48 * 3_600_000

const CONFIRMED_STATUSES = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]

/** What completing a booking reads of it. */
const CANDIDATE_SELECT = {
  ...CHECK_IN_SUBJECT_SELECT,
  centreId: true,
  status: true,
  version: true,
} satisfies Prisma.BookingSelect

type Candidate = Prisma.BookingGetPayload<{ select: typeof CANDIDATE_SELECT }>

/** A booking still open, of any origin but imported history (whose rows never change). */
const OPEN_WHERE = {
  status: { in: CONFIRMED_STATUSES },
  origin: { not: BookingOrigin.imported_history },
  deletedAt: null,
} satisfies Prisma.BookingWhereInput

/** Where the next batch starts: `(endsAt, id)`, so a booking that stays open is not fetched again in one run. */
export interface CompletionCursor {
  endsAt: Date
  id: string
}

/**
 * Closes ended bookings that need nothing of the desk (check-in design §2.4, §7.3; CHK-0), for the sweep and for the
 * cards that clear a reason (payments, benefit-cards). Each write is version-checked against the status read, so a
 * check-in or a no-show that got there first wins and the booking is skipped. No outbox row and no settlement hook:
 * completion moves no money. It never reads a person, so it takes no profile lock (§6). A plain injectable over the
 * caller's `tx`: the request path (`BookingModule`) and the sweep (`BookingCronModule`) both provide it.
 */
@Injectable()
export class BookingCompletionService {
  constructor(private readonly reasons: CheckInReasonsService) {}

  /** One step of the sweep in the current centre, under its current mode (XC-26). */
  async completeBatch(
    tx: TenantTx,
    now: Date,
    cursor: CompletionCursor | null,
    limit: number,
  ): Promise<{ completed: number; next: CompletionCursor | null; fetched: number }> {
    const settings = await this.settings(tx)
    if (settings.mode === CheckInMode.everyone) return { completed: 0, next: null, fetched: 0 }
    const rows = await tx.booking.findMany({
      where: {
        ...OPEN_WHERE,
        endsAt: { gt: new Date(now.getTime() - LOOKBACK_MS), lte: now },
        ...(cursor
          ? { OR: [{ endsAt: { gt: cursor.endsAt } }, { endsAt: cursor.endsAt, id: { gt: cursor.id } }] }
          : {}),
      },
      select: CANDIDATE_SELECT,
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    })
    const completed = await this.complete(tx, rows, settings, now)
    const last = rows.at(-1)
    return {
      completed: completed.length,
      next: last && rows.length === limit ? { endsAt: last.endsAt, id: last.id } : null,
      fetched: rows.length,
    }
  }

  /**
   * The same rule for the given ended bookings, of any age (§7.3): a card calls it after clearing a reason. Answers the
   * ids completed; a booking that has not ended, is not open or still needs the desk is left alone.
   */
  async completeIfDone(tx: TenantTx, bookingIds: readonly string[], now: Date): Promise<string[]> {
    if (bookingIds.length === 0) return []
    const settings = await this.settings(tx)
    if (settings.mode === CheckInMode.everyone) return []
    const rows = await tx.booking.findMany({
      where: { ...OPEN_WHERE, endsAt: { lte: now }, id: { in: [...bookingIds] } },
      select: CANDIDATE_SELECT,
    })
    return this.complete(tx, rows, settings, now)
  }

  /** The flag comes with the timezone: a job has no request to read it from (centre modules design §8). */
  private async settings(tx: TenantTx): Promise<{ mode: CheckInMode; timezone: string }> {
    const row = await tx.centreSettings.findFirstOrThrow({
      select: { checkInMode: true, centre: { select: { timezone: true, moduleCheckIn: true } } },
    })
    return { mode: modeOf(row), timezone: row.centre.timezone }
  }

  private async complete(
    tx: TenantTx,
    rows: readonly Candidate[],
    { mode, timezone }: { mode: CheckInMode; timezone: string },
    now: Date,
  ): Promise<string[]> {
    const findings =
      mode === CheckInMode.off
        ? null
        : await this.reasons.evaluate(
            tx,
            rows.map((row) => checkInSubjectOf(row, timezone)),
            now,
          )
    const written: Candidate[] = []
    for (const row of rows) {
      if (!shouldComplete(mode, findings?.get(row.id)?.reasons ?? [])) continue
      const { count } = await tx.booking.updateMany({
        where: { id: row.id, version: row.version, status: { in: CONFIRMED_STATUSES } },
        data: { status: BookingStatus.completed, version: { increment: 1 }, updatedBy: null },
      })
      if (count === 1) written.push(row)
    }
    await tx.bookingEvent.createMany({
      data: written.map((row) => ({
        centreId: row.centreId,
        bookingId: row.id,
        kind: BookingEventKind.status_changed,
        fromStatus: row.status,
        toStatus: BookingStatus.completed,
        actorKind: ActorKind.system,
        details: { reason: 'ended', mode },
      })),
    })
    return written.map((row) => row.id)
  }
}
