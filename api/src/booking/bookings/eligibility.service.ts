import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import { addDays, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'

/** Why a customer may not book online now (BKG-13 debt, BKG-7 repeat late cancels); customers adds the staff block. */
export enum BookingBlockReasonEnum {
  DEBT = 'debt',
  LIMIT = 'limit',
}

export type BookingBlock =
  | { reason: BookingBlockReasonEnum.DEBT; owedMinor: number }
  | { reason: BookingBlockReasonEnum.LIMIT; strikes: number; depositMinor: number }

/**
 * Eligibility to book online (customer-booking design §2.7), in order, in the caller's tenant transaction:
 * 1. debt (BKG-13): `SETTLEMENT.owedPastDue > 0`;
 * 2. repeat late cancellers (BKG-7), when the centre's rule is on: the profile's `limitStrike` events since
 *    max(local midnight `period` days before today, `bookingLimitLiftedAt`) reach the count and the credit balance is below the deposit.
 * `blockOf` reads (the day and slots answers' `me.blocked`); `assertCanBook` throws it as the 409 the hold and the
 * confirmation answer (`BOOKING_BLOCKED_DEBT [owedMinor]`, `BOOKING_BLOCKED_LIMIT [strikes, depositMinor]`).
 */
@Injectable()
export class BookingEligibilityService {
  constructor(
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly centres: CentreContextStore,
  ) {}

  /** The first block that applies to the profile at `now`, or null. Reads only. */
  async blockOf(tx: TenantTx, profileId: string, now: Date): Promise<BookingBlock | null> {
    const owedMinor = await this.settlement.owedPastDue(tx, profileId, now)
    if (owedMinor > 0) return { reason: BookingBlockReasonEnum.DEBT, owedMinor }
    const centre = this.centres.get()
    if (!centre) throw new Error('Eligibility needs a resolved centre (CentreScope required).')
    const settings = await tx.centreSettings.findUniqueOrThrow({
      where: { centreId: centre.id },
      select: { lateCancelLimitCount: true, lateCancelPeriodDays: true, lateCancelDepositMinor: true },
    })
    if (settings.lateCancelLimitCount === 0) return null
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { bookingLimitLiftedAt: true },
    })
    // The period in the centre's local days: from local midnight `period` days before today (L5, DST-proof).
    const periodStart = instantAt(
      addDays(todayIn(centre.timezone, now), -settings.lateCancelPeriodDays),
      0,
      centre.timezone,
    )
    const lifted = profile.bookingLimitLiftedAt
    const since = lifted !== null && lifted > periodStart ? lifted : periodStart
    const strikes = await tx.bookingEvent.count({
      where: { limitStrike: true, createdAt: { gte: since }, booking: { bookerProfileId: profileId } },
    })
    if (strikes < settings.lateCancelLimitCount) return null
    const depositMinor = settings.lateCancelDepositMinor
    if ((await this.settlement.creditBalance(tx, profileId)) >= depositMinor) return null
    return { reason: BookingBlockReasonEnum.LIMIT, strikes, depositMinor }
  }

  /** `blockOf` as the 409 a hold or a confirmation answers. */
  async assertCanBook(tx: TenantTx, profileId: string, now: Date): Promise<void> {
    const block = await this.blockOf(tx, profileId, now)
    if (block === null) return
    if (block.reason === BookingBlockReasonEnum.DEBT)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BOOKING_BLOCKED_DEBT,
        'You owe the centre money: book online again once it is paid at the reception.',
        [String(block.owedMinor)],
      )
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.BOOKING_BLOCKED_LIMIT,
      'You cancelled late too often recently: book at the reception for now.',
      [String(block.strikes), String(block.depositMinor)],
    )
  }
}
