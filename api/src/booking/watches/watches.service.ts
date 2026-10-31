import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { fromLocalDate, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { WatchDto } from '../availability/booking-availability.dto'
import { ChipStateEnum, DayStateEnum } from '../availability/booking-availability.enum'
import { BookingAvailabilityService } from '../availability/booking-availability.service'
import { BookingEligibilityService } from '../bookings/eligibility.service'
import { BookingCallerService } from '../me/booking-caller.service'
import { startsInWatch } from './watch-part'
import { SaveWatchDto } from './watches.dto'
import { WatchesMapper } from './watches.mapper'

/** At most this many live watches per profile (design §2.8): a watch on a past date is dead and not counted. */
const LIVE_WATCHES_MAX = 10
/** A watch makes sense only on a date the customer could book: not past, not beyond the horizon, not closed. */
const WATCHABLE: readonly DayStateEnum[] = [DayStateEnum.FREE, DayStateEnum.SOLD_OUT]

const conflict = (code: ErrorCodeEnum, message: string) => new AppException(HttpStatus.CONFLICT, code, message)

/**
 * BKG-16 watches (design §2.8, §5.4): a signed-in customer watches a sold-out day, or a part of it, of one activity;
 * the cancellation and the hold sweep write the `watch_slot_free` e-mails. "The first to book gets it": nothing is
 * reserved. Soft-deleted (ADR-0041); the partial unique `booking_watch_one_live` keeps one live watch per profile,
 * activity and date.
 */
@Injectable()
export class WatchesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly callers: BookingCallerService,
    private readonly availability: BookingAvailabilityService,
    private readonly eligibility: BookingEligibilityService,
    private readonly mapper: WatchesMapper,
  ) {}

  /**
   * `PUT /booking/watches`: creates the watch or changes the part of the live one. Only when the part has no free start
   * for the activity's shortest offered length (409 WATCH_NOT_NEEDED), on a bookable date (409 SLOT_UNAVAILABLE), and
   * within 10 live watches (409 WATCH_LIMIT_REACHED).
   */
  @Transactional()
  async save(body: SaveWatchDto): Promise<WatchDto> {
    const tx = this.txHost.tx
    const caller = await this.callers.require()
    // One profile's saves run one at a time (as holds do), so parallel saves cannot pass the limit of 10 together.
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${caller.profileId}::uuid FOR UPDATE`
    await this.eligibility.assertNotAnonymised(tx, caller.profileId)
    const activity = await tx.activity.findUniqueOrThrow({
      where: { id: body.activityId },
      select: { archivedAt: true, offeredMinutes: true },
    })
    if (activity.archivedAt) throw conflict(ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'The activity is archived.')
    const slots = await this.availability.getSlots({
      activityId: body.activityId,
      date: body.date,
      minutes: Math.min(...activity.offeredMinutes),
    })
    if (!WATCHABLE.includes(slots.state))
      throw conflict(ErrorCodeEnum.SLOT_UNAVAILABLE, 'Only a day that can be booked online can be watched.')
    const part = this.mapper.partOf(body)
    const free = slots.rows.some((row) =>
      row.chips.some((chip) => chip.state === ChipStateEnum.FREE && startsInWatch(part, chip.startMinute)),
    )
    if (free) throw conflict(ErrorCodeEnum.WATCH_NOT_NEEDED, 'This part of the day still has free times to book.')

    const live = await tx.bookingWatch.findFirst({
      where: { customerProfileId: caller.profileId, activityId: body.activityId, date: fromLocalDate(body.date) },
    })
    if (live) {
      const updated =
        live.part === part
          ? live
          : await tx.bookingWatch.update({ where: { id: live.id }, data: { part, updatedBy: caller.accountId } })
      return this.mapper.mapWatchToDto(updated)
    }
    const today = todayIn(this.callers.centre().timezone)
    const count = await tx.bookingWatch.count({
      where: { customerProfileId: caller.profileId, date: { gte: fromLocalDate(today) } },
    })
    if (count >= LIVE_WATCHES_MAX)
      throw conflict(
        ErrorCodeEnum.WATCH_LIMIT_REACHED,
        `At most ${String(LIVE_WATCHES_MAX)} days can be watched at once.`,
      )
    const created = await tx.bookingWatch.create({
      data: this.mapper.createWatchFromDto(body, {
        centreId: caller.centreId,
        customerProfileId: caller.profileId,
        updatedBy: caller.accountId,
      }),
    })
    return this.mapper.mapWatchToDto(created)
  }

  /** `DELETE /booking/watches/:watchId`: soft-deletes an own watch; again → 204; another customer's or unknown → 404. */
  @Transactional()
  async delete(watchId: string): Promise<void> {
    const tx = this.txHost.tx
    const caller = await this.callers.require()
    const own = { id: watchId, customerProfileId: caller.profileId }
    if (await tx.bookingWatch.findFirst({ where: own, select: { id: true } })) {
      await tx.bookingWatch.softDelete({ id: watchId })
      return
    }
    // The soft-delete filter adds `deletedAt: null` before the caller's where, so this reads the deleted rows only.
    const deleted = await tx.bookingWatch.findFirst({
      where: { ...own, deletedAt: { not: null } },
      select: { id: true },
    })
    if (!deleted) throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The watch was not found.')
  }
}
