import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { OnlineStandingService } from '../../customer/online-standing'
import { CreditService } from '../../sales/credit/credit.service'
import { topUpsOn } from '../../sales/credit/credit-rules'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TOP_UP_RULE_MODES } from '../rules/booking-rules.mapper'
import { debtRefusal } from './debt-refusal'
import { lateCancelRule, limitApplies, strikesOf, strikesSince } from './strikes'
import { topUpRuleOf, TopUpStanding, topUpStandingOf } from './top-up-rule'

/** Why a customer may not book online now (CUS-7 staff block, BKG-13 debt, BKG-7 repeat late cancels, plan §1 top-up). */
export enum BookingBlockReasonEnum {
  DEBT = 'debt',
  LIMIT = 'limit',
  STAFF_BLOCK = 'staff_block',
  TOP_UP = 'top_up',
}

export type BookingBlock =
  | { reason: BookingBlockReasonEnum.STAFF_BLOCK }
  | { reason: BookingBlockReasonEnum.DEBT; owedMinor: number }
  | { reason: BookingBlockReasonEnum.LIMIT; strikes: number; depositMinor: number }
  | { reason: BookingBlockReasonEnum.TOP_UP; standing: TopUpStanding }

/**
 * Eligibility to book online (customer-booking design §2.7), in order, in the caller's tenant transaction:
 * 0. the staff block (CUS-7, customers design §2.5): `OnlineStandingService.onlineBlocked`, checked first;
 * 1. debt (BKG-13): `SETTLEMENT.owedPastDue > 0`;
 * 2. repeat late cancellers (BKG-7), when the centre's rule is on: the profile's `limitStrike` events since
 *    max(local midnight `period` days before today, `bookingLimitLiftedAt`) reach the count and the available credit is below the deposit;
 * 3. the top-up rule (centre booking rules plan §1), when it is on and Kredit is: short of what it asks for.
 * `blockOf` reads (the day and slots answers' `me.blocked`); `assertCanBook` throws it as the 409 the hold and the
 * confirmation answer (`BOOKING_BLOCKED`, `BOOKING_BLOCKED_DEBT [owedMinor]`, `BOOKING_BLOCKED_LIMIT [strikes,
 * depositMinor]`, `BOOKING_BLOCKED_TOP_UP [mode, requiredMinor, missingMinor]`). The staff block's reason is
 * staff-internal and never part of the answer.
 */
@Injectable()
export class BookingEligibilityService {
  constructor(
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly centres: CentreContextStore,
    private readonly standing: OnlineStandingService,
    private readonly credit: CreditService,
  ) {}

  /** The first block that applies to the profile at `now`, or null. Reads only. */
  async blockOf(tx: TenantTx, profileId: string, now: Date): Promise<BookingBlock | null> {
    if (await this.standing.onlineBlocked(tx, profileId)) return { reason: BookingBlockReasonEnum.STAFF_BLOCK }
    const owedMinor = await this.settlement.owedPastDue(tx, profileId, now)
    if (owedMinor > 0) return { reason: BookingBlockReasonEnum.DEBT, owedMinor }
    const centre = this.centres.get()
    if (!centre) throw new Error('Eligibility needs a resolved centre (CentreScope required).')
    const limit = await this.limitOf(tx, profileId, now)
    if (limit !== null) return limit
    const topUpRule = await topUpRuleOf(tx, centre.id, centre.modules)
    if (topUpRule === null) return null
    const standing = await topUpStandingOf(tx, this.settlement, topUpRule, profileId, now)
    return standing === null || standing.missingMinor === 0 ? null : { reason: BookingBlockReasonEnum.TOP_UP, standing }
  }

  /** BKG-7: the repeat late canceller's block, or null. */
  private async limitOf(tx: TenantTx, profileId: string, now: Date): Promise<BookingBlock | null> {
    const centre = this.centres.get()
    if (!centre) throw new Error('Eligibility needs a resolved centre (CentreScope required).')
    const rule = await lateCancelRule(tx, centre.id)
    if (rule.count === 0) return null
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { bookingLimitLiftedAt: true },
    })
    const since = strikesSince(rule, profile.bookingLimitLiftedAt, centre.timezone, now)
    const { strikes } = await strikesOf(tx, profileId, since)
    if (strikes < rule.count) return null
    if (!limitApplies(rule, strikes, await this.settlement.creditAvailable(tx, profileId, now))) return null
    return { reason: BookingBlockReasonEnum.LIMIT, strikes, depositMinor: rule.depositMinor }
  }

  /**
   * The profile re-read under the row lock a hold or a watch takes: an erasure holding that lock may have anonymised it
   * since the caller's own read (customer-data-gdpr design §5.5): 404 `PROFILE_NOT_FOUND`.
   */
  async assertNotAnonymised(tx: TenantTx, profileId: string): Promise<void> {
    const { anonymisedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { anonymisedAt: true },
    })
    if (anonymisedAt !== null)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.PROFILE_NOT_FOUND,
        'You have no profile at this centre yet.',
      )
  }

  /**
   * `blockOf` as the 409 a hold or a confirmation answers. The profile is re-read first: the caller's own read came before
   * the hold's row lock, so an erasure that held the lock may have anonymised it since (customer-data-gdpr design §5.5).
   */
  async assertCanBook(tx: TenantTx, profileId: string, now: Date): Promise<void> {
    await this.assertNotAnonymised(tx, profileId)
    const block = await this.blockOf(tx, profileId, now)
    if (block === null) return
    if (block.reason === BookingBlockReasonEnum.STAFF_BLOCK)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BOOKING_BLOCKED,
        'Online booking is paused for you at this centre: please book at the reception.',
      )
    if (block.reason === BookingBlockReasonEnum.DEBT) throw debtRefusal(block.owedMinor)
    if (block.reason === BookingBlockReasonEnum.TOP_UP) {
      const { rule, missingMinor } = block.standing
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BOOKING_BLOCKED_TOP_UP,
        topUpsOn(await this.credit.rules(tx))
          ? 'This centre asks for credit before booking online: top up your credit or book at the reception.'
          : 'This centre asks for credit before booking online: book at the reception for now.',
        [TOP_UP_RULE_MODES[rule.mode], String(rule.amountMinor), String(missingMinor)],
      )
    }
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.BOOKING_BLOCKED_LIMIT,
      // Copy promises only what the system does (credit design §8.2): the top-up sentence only where one is on offer.
      topUpsOn(await this.credit.rules(tx))
        ? 'You cancelled late too often recently: top up your credit or book at the reception.'
        : 'You cancelled late too often recently: book at the reception for now.',
      [String(block.strikes), String(block.depositMinor)],
    )
  }
}
