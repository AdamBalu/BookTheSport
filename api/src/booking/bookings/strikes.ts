import { BookingStatus } from '../../../generated/prisma'
import { addDays, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'

/** BKG-7: the centre's rule for repeat late cancellers (`CentreSettings`); `count` 0 = off. */
export interface LateCancelRule {
  count: number
  periodDays: number
  depositMinor: number
}

/** The profile's strikes in the window, by what they were: a late cancellation or a no-show. */
export interface StrikeCount {
  strikes: number
  lateCancels: number
  noShows: number
}

export async function lateCancelRule(tx: TenantTx, centreId: string): Promise<LateCancelRule> {
  const settings = await tx.centreSettings.findUniqueOrThrow({
    where: { centreId },
    select: { lateCancelLimitCount: true, lateCancelPeriodDays: true, lateCancelDepositMinor: true },
  })
  return {
    count: settings.lateCancelLimitCount,
    periodDays: settings.lateCancelPeriodDays,
    depositMinor: settings.lateCancelDepositMinor,
  }
}

/**
 * Where the strikes start counting (customer-booking design §2.7): local midnight `periodDays` before today in the
 * centre's timezone (L5, DST-proof), or the staff's lift when it is later.
 */
export function strikesSince(rule: LateCancelRule, liftedAt: Date | null, timezone: string, now: Date): Date {
  const periodStart = instantAt(addDays(todayIn(timezone, now), -rule.periodDays), 0, timezone)
  return liftedAt !== null && liftedAt > periodStart ? liftedAt : periodStart
}

/** The profile's `limitStrike` events since `since`: the one count eligibility and the customer card share. */
export async function strikesOf(tx: TenantTx, profileId: string, since: Date): Promise<StrikeCount> {
  const groups = await tx.bookingEvent.groupBy({
    by: ['toStatus'],
    where: { limitStrike: true, createdAt: { gte: since }, booking: { bookerProfileId: profileId } },
    _count: { _all: true },
    orderBy: { toStatus: 'asc' },
  })
  const of = (status: BookingStatus) => groups.find((g) => g.toStatus === status)?._count._all ?? 0
  return {
    strikes: groups.reduce((total, g) => total + g._count._all, 0),
    lateCancels: of(BookingStatus.cancelled),
    noShows: of(BookingStatus.no_show),
  }
}

/** Limited online (BKG-7): the rule is on, the strikes reach its count and the credit is below the deposit. */
export function limitApplies(rule: LateCancelRule, strikes: number, creditMinor: number): boolean {
  return rule.count > 0 && strikes >= rule.count && creditMinor < rule.depositMinor
}
