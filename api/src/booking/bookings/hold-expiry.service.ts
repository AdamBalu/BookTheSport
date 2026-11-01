import { Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingEventKind,
  BookingStatus,
  Language,
  NotificationKind,
  OrderStatus,
  Prisma,
} from '../../../generated/prisma'
import { fromLocalDate, localPartsOf } from '../../catalogue/availability/local-time'
import { outboxRow } from '../../notifications/outbox'
import { endedOrderWhere, protectingPaymentWhere } from '../../sales/orders/orders.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { watchSlotFreeRows } from '../watches/watch-notify'

const DAY_MINUTES = 1440

/** What expiring a hold reads of it. */
const HOLD_SELECT = {
  id: true,
  centreId: true,
  orderId: true,
  bookerProfileId: true,
  resourceId: true,
  startsAt: true,
  endsAt: true,
  originalHoldExpiresAt: true,
  version: true,
  bookerProfile: { select: { language: true } },
} satisfies Prisma.BookingSelect

type HoldRow = Prisma.BookingGetPayload<{ select: typeof HOLD_SELECT }>

/** What telling the watchers reads of a booking whose time became free. */
type FreedRow = Pick<HoldRow, 'id' | 'centreId' | 'bookerProfileId' | 'resourceId' | 'startsAt' | 'endsAt' | 'version'>

/** A stale hold whose page went away (a deferred release) was let go, as a release; any other ran out. */
const isLeft = (hold: HoldRow): boolean => hold.originalHoldExpiresAt !== null

/** How one hold ends: why, by whom, and who is told. */
export interface HoldEnd {
  /** `status_changed` when it timed out; `hold_released` when the customer let it go (hidden from history). */
  kind: typeof BookingEventKind.status_changed | typeof BookingEventKind.hold_released
  actorKind: ActorKind
  /** The actor's `UserAccount` id (event and `updatedBy`); null for the system. */
  actorAccountId: string | null
  /** A `booking_expired` e-mail to the booker (timeouts only). */
  emailBooker: boolean
  /** The centre's timezone when the watchers of the freed time are told (the sweep); null: nobody is told. */
  watchTimezone: string | null
  /** Only a hold whose time ran out (`holdExpiresAt ≤ now`) is ended: the sweep's idempotent guard. */
  staleOnly: boolean
}

/**
 * Ends holds (design §5.2, ERD Choice 43): a stale hold is expired for every reader already; this writes it. Each end
 * is one version-checked update (`status = held`, the version read, and for the sweep `holdExpiresAt ≤ now`), so a
 * hold confirmed, released or swept by a concurrent transaction is skipped, never ended twice; then the event, the
 * order `cancelled` once its last booking ended (design §18.4, possibly in a later batch), and the outbox rows: one
 * `booking_expired` e-mail and one watch row per watch per order, whichever court ends first. A plain injectable over the caller's `tx` with only pure helpers: the
 * request path (`BookingModule`) and the cron sweep (`BookingCronModule`) both provide it.
 */
@Injectable()
export class HoldExpiryService {
  /**
   * Expires the stale holds overlapping a window about to be written (design §5.2 step 5): the database still counts
   * them (XC-7), so every insert path frees their time first. The booker is e-mailed; watchers are not, since the time
   * is taken in the same transaction.
   */
  async expireStale(tx: TenantTx, window: { resourceId: string; startsAt: Date; endsAt: Date }, now: Date) {
    const stale = await tx.booking.findMany({
      where: {
        resourceId: window.resourceId,
        status: BookingStatus.held,
        holdExpiresAt: { lte: now },
        startsAt: { lt: window.endsAt },
        endsAt: { gt: window.startsAt },
        deletedAt: null,
      },
      select: HOLD_SELECT,
    })
    for (const hold of stale) await this.end(tx, hold, isLeft(hold) ? LEFT : TIMED_OUT, now)
  }

  /**
   * The sweep's step in one centre (design §5.2): up to `limit` stale holds, oldest first, each expired with its event,
   * order, `booking_expired` e-mail and the watch rows of the freed time. Returns how many it found, so the task loops
   * until a batch is short. A hold with a payment in flight is left for that payment's outcome (plan P5): the filter is in
   * the query, so the loop cannot spin on rows it skips.
   */
  async expireBatch(tx: TenantTx, centre: { id: string; timezone: string }, now: Date, limit: number): Promise<number> {
    const stale = await tx.booking.findMany({
      where: {
        status: BookingStatus.held,
        holdExpiresAt: { lte: now },
        deletedAt: null,
        order: { heldPayments: { none: protectingPaymentWhere(now) } },
      },
      select: HOLD_SELECT,
      orderBy: [{ holdExpiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
    })
    for (const hold of stale)
      await this.end(tx, hold, isLeft(hold) ? LEFT : { ...TIMED_OUT, watchTimezone: centre.timezone }, now)
    return stale.length
  }

  /** Ends the hold `bookingId` if it is still held at `version`; false when another writer got there first. */
  async endHold(tx: TenantTx, bookingId: string, version: number, how: HoldEnd, now: Date): Promise<boolean> {
    const hold = await tx.booking.findFirstOrThrow({ where: { id: bookingId }, select: HOLD_SELECT })
    return this.end(tx, { ...hold, version }, how, now)
  }

  private async end(tx: TenantTx, hold: HoldRow, how: HoldEnd, now: Date): Promise<boolean> {
    // The order row first (the cancellation's lock order): two transactions ending the last two courts of one order
    // run one after the other, so the second sees the first's court ended and cancels the order (never stranded open).
    await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${hold.orderId}::uuid FOR UPDATE`
    const { count } = await tx.booking.updateMany({
      where: {
        id: hold.id,
        version: hold.version,
        status: BookingStatus.held,
        ...(how.staleOnly ? { holdExpiresAt: { lte: now } } : {}),
      },
      data: {
        status: BookingStatus.expired,
        originalHoldExpiresAt: null,
        version: { increment: 1 },
        updatedBy: how.actorAccountId,
      },
    })
    if (count === 0) return false
    await tx.bookingEvent.create({
      data: {
        centreId: hold.centreId,
        bookingId: hold.id,
        kind: how.kind,
        fromStatus: BookingStatus.held,
        toStatus: BookingStatus.expired,
        actorKind: how.actorKind,
        actorAccountId: how.actorAccountId,
      },
    })
    await tx.order.updateMany({
      where: endedOrderWhere(hold.orderId),
      data: { status: OrderStatus.cancelled, updatedBy: how.actorAccountId },
    })
    // A hold for a time that has already begun frees nothing anyone can still book: nobody is told (review L1).
    const started = hold.startsAt.getTime() <= now.getTime()
    if (how.emailBooker && !started)
      await tx.notificationOutbox.createMany({
        data: [expiredRow(hold, now)],
        skipDuplicates: true,
      })
    if (how.watchTimezone !== null && !started)
      await this.notifyWatchers(tx, hold, how.watchTimezone, now, hold.orderId)
    return true
  }

  /**
   * BKG-16: the live watches of other profiles on the freed time's day, for the activities its resource serves; the
   * cancellation calls it too (design §2.8), in its own transaction. An expired hold passes its `orderId`: one row per
   * watch per order (design §18.4); a cancellation, none: one row per watch, booking and version.
   */
  async notifyWatchers(
    tx: TenantTx,
    hold: FreedRow,
    timezone: string,
    now: Date,
    orderId: string | null = null,
  ): Promise<void> {
    const start = localPartsOf(hold.startsAt, timezone)
    const end = localPartsOf(hold.endsAt, timezone)
    const endMinute = end.date === start.date ? end.minute : end.minute + DAY_MINUTES
    const links = await tx.resourceActivity.findMany({
      where: { resourceId: hold.resourceId, deletedAt: null },
      select: { activityId: true },
    })
    const watches = await tx.bookingWatch.findMany({
      where: { activityId: { in: links.map((link) => link.activityId) }, date: fromLocalDate(start.date) },
      select: { id: true, customerProfileId: true, part: true, profile: { select: { language: true } } },
    })
    const { rows, watchIds } = watchSlotFreeRows(
      { ...hold, startMinute: start.minute, endMinute },
      watches.map((watch) => ({ ...watch, language: watch.profile.language })),
      now,
      orderId,
    )
    if (rows.length === 0) return
    await tx.notificationOutbox.createMany({ data: rows, skipDuplicates: true })
    await tx.bookingWatch.updateMany({ where: { id: { in: watchIds } }, data: { notifiedAt: now } })
  }
}

/** A hold that ran out: the system ends it and e-mails the booker; the sweep also tells the watchers. */
const TIMED_OUT: HoldEnd = {
  kind: BookingEventKind.status_changed,
  actorKind: ActorKind.system,
  actorAccountId: null,
  emailBooker: true,
  watchTimezone: null,
  staleOnly: true,
}

/** A deferred release that nobody came back from: ends as a release does (no e-mail, hidden from history), by the system. */
const LEFT: HoldEnd = {
  kind: BookingEventKind.hold_released,
  actorKind: ActorKind.system,
  actorAccountId: null,
  emailBooker: false,
  watchTimezone: null,
  staleOnly: true,
}

/** A hold a payment can no longer keep: ended now, whatever time it had left, and told as one that ran out. */
export const holdLost = (timezone: string): HoldEnd => ({ ...TIMED_OUT, watchTimezone: timezone, staleOnly: false })

const expiredRow = (hold: HoldRow & { bookerProfile: { language: Language } }, now: Date) =>
  outboxRow({
    centreId: hold.centreId,
    recipientProfileId: hold.bookerProfileId,
    language: hold.bookerProfile.language,
    kind: NotificationKind.booking_expired,
    dedupeIds: [hold.orderId],
    payload: { orderId: hold.orderId },
    sendAfter: now,
  })
