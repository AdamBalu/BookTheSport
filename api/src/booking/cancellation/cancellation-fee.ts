/**
 * The cancellation fee (customer-booking design §2.4, ADR draft D). Pure (depcruise `booking-free-time-pure`): the
 * unions mirror the Prisma enums `TimeUnit` and `FeeKind` structurally, so the generated client's rows are accepted as
 * they are.
 */
import { roundHalfUp } from '../../pricing/engine/money'

type TimeUnitValue = 'minutes' | 'hours' | 'days'
type FeeKindValue = 'percent' | 'fixed'

const MINUTE_MS = 60_000
const BP = 10_000
const UNIT_MINUTES: Readonly<Record<TimeUnitValue, number>> = { minutes: 1, hours: 60, days: 1440 }

/** A tier of the booking's own policy version, as stored. */
export interface PolicyTier {
  beforeStart: number | null
  beforeStartUnit: TimeUnitValue | null
  feeKind: FeeKindValue
  feeValue: number
  noShow: boolean
}

/** A threshold tier with its threshold in minutes, for the preview. */
export interface FeeTier {
  beforeStartMinutes: number
  feeKind: FeeKindValue
  feeValue: number
}

export interface CancellationFee {
  /** `startsAt − at ≤ 0`: the booking can no longer be cancelled online (409 `CANCELLATION_NOT_ALLOWED`, `started`). */
  started: boolean
  /** 0 when started or outside every tier. */
  feeMinor: number
  /** The threshold of the applicable tier; null when the cancellation is free (or started). */
  tierBeforeStartMinutes: number | null
}

/** The threshold tiers in minutes, largest first (the rules screen's order); the no-show tier is not one. */
export function feeTiersOf(tiers: readonly PolicyTier[]): FeeTier[] {
  return tiers
    .flatMap((tier) =>
      tier.noShow || tier.beforeStart === null || tier.beforeStartUnit === null
        ? []
        : [
            {
              beforeStartMinutes: tier.beforeStart * UNIT_MINUTES[tier.beforeStartUnit],
              feeKind: tier.feeKind,
              feeValue: tier.feeValue,
            },
          ],
    )
    .sort((a, b) => b.beforeStartMinutes - a.beforeStartMinutes)
}

/**
 * A tier's fee on `baseMinor`: a percent in basis points rounded half up, or a fixed fee capped at the base. The no-show
 * tier is charged the same way (reception-calendar design §2.5).
 */
export function feeOf(tier: Pick<FeeTier, 'feeKind' | 'feeValue'>, baseMinor: number): number {
  return tier.feeKind === 'percent' ? roundHalfUp(baseMinor * tier.feeValue, BP) : Math.min(tier.feeValue, baseMinor)
}

/**
 * The fee of cancelling at `at` (design §2.4): `remaining = startsAt − at`; `remaining ≤ 0` → started; otherwise the
 * tier with the **smallest threshold greater than** `remaining` applies ("less than 12 h" at 10 h left), none → free.
 * `baseMinor` = Σ the booking's own price lines (court time, surcharges, add-ons).
 */
export function cancellationFeeAt(
  booking: { startsAt: Date; baseMinor: number },
  tiers: readonly PolicyTier[],
  at: Date,
): CancellationFee {
  const remainingMinutes = (booking.startsAt.getTime() - at.getTime()) / MINUTE_MS
  if (remainingMinutes <= 0) return { started: true, feeMinor: 0, tierBeforeStartMinutes: null }
  const tier = feeTiersOf(tiers)
    .filter((t) => t.beforeStartMinutes > remainingMinutes)
    .at(-1)
  if (!tier) return { started: false, feeMinor: 0, tierBeforeStartMinutes: null }
  return { started: false, feeMinor: feeOf(tier, booking.baseMinor), tierBeforeStartMinutes: tier.beforeStartMinutes }
}
