import { Injectable } from '@nestjs/common'

import {
  CancellationPolicy,
  CancellationTier,
  CentreSettings,
  CheckInMode,
  Currency,
  FeeKind,
  Prisma,
  RefundTarget,
  TimeUnit,
  TopUpRuleMode,
} from '../../../generated/prisma'
import { CurrencyEnum } from '../../centre/centre-context.enum'
import { KioskDto } from '../kiosk/kiosk.dto'
import { BookingRulesDto, NoShowFeeDto, SaveBookingRulesDto, SaveTierDto, TierDto } from './booking-rules.dto'
import { CheckInModeEnum, FeeKindEnum, RefundTargetEnum, TimeUnitEnum, TopUpRuleModeEnum } from './booking-rules.enum'

/** The `CentreSettings` columns the rules form edits (customer-booking design §2.5). */
export type BookingSettingsFields = Pick<
  CentreSettings,
  | 'holdMinutes'
  | 'lateCancelLimitCount'
  | 'lateCancelPeriodDays'
  | 'lateCancelDepositMinor'
  | 'maxCourtsAtOnce'
  | 'checkInMode'
  | 'selfCheckInEnabled'
  | 'reminderLeadHours'
  | 'topUpRuleMode'
  | 'topUpRuleMinor'
  | 'topUpRuleSince'
>

export type PolicyWithTiers = CancellationPolicy & { tiers: CancellationTier[] }

export interface BookingRulesExtra {
  currency: Currency
  policy: PolicyWithTiers
  activityIds: string[]
  groupIds: string[]
  trustedProfileCount: number
  /** Live groups with a court limit override, by sort order. */
  courtLimitGroups: { id: string; maxCourtsAtOnce: number }[]
  /** The live kiosks, newest first. */
  kiosks: KioskDto[]
  offBlockedByBenefit: boolean
  /** With Kredit off, credit is no target to offer: a save refuses it (centre modules design §7.3). */
  creditOn: boolean
}

interface PolicyCreateExtra {
  centreId: string
  supersedesId: string
  updatedBy: string
}

/** A tier as it is compared and audited: the threshold in its unit and the fee. */
export interface TierValues {
  beforeStart: number
  unit: TimeUnit
  feeKind: FeeKind
  feeValue: number
}

/** A policy version's content: what a save compares to decide whether it supersedes the current one. */
export interface PolicyContent {
  refundTarget: RefundTarget
  /** By threshold, the largest first. */
  tiers: TierValues[]
  noShow: { feeKind: FeeKind; feeValue: number }
}

const CURRENCIES: Record<Currency, CurrencyEnum> = { CZK: CurrencyEnum.CZK, EUR: CurrencyEnum.EUR }

const TIME_UNITS: Record<TimeUnit, TimeUnitEnum> = {
  [TimeUnit.minutes]: TimeUnitEnum.MINUTES,
  [TimeUnit.hours]: TimeUnitEnum.HOURS,
  [TimeUnit.days]: TimeUnitEnum.DAYS,
}

const UNITS_OF_DTO: Record<TimeUnitEnum, TimeUnit> = {
  [TimeUnitEnum.MINUTES]: TimeUnit.minutes,
  [TimeUnitEnum.HOURS]: TimeUnit.hours,
  [TimeUnitEnum.DAYS]: TimeUnit.days,
}

const FEE_KINDS: Record<FeeKind, FeeKindEnum> = {
  [FeeKind.percent]: FeeKindEnum.PERCENT,
  [FeeKind.fixed]: FeeKindEnum.FIXED,
}

const FEE_KINDS_OF_DTO: Record<FeeKindEnum, FeeKind> = {
  [FeeKindEnum.PERCENT]: FeeKind.percent,
  [FeeKindEnum.FIXED]: FeeKind.fixed,
}

const REFUND_TARGETS: Record<RefundTarget, RefundTargetEnum> = {
  [RefundTarget.credit]: RefundTargetEnum.CREDIT,
  [RefundTarget.original_method]: RefundTargetEnum.ORIGINAL_METHOD,
}

const REFUND_TARGETS_OF_DTO: Record<RefundTargetEnum, RefundTarget> = {
  [RefundTargetEnum.CREDIT]: RefundTarget.credit,
  [RefundTargetEnum.ORIGINAL_METHOD]: RefundTarget.original_method,
}

const CHECK_IN_MODES: Record<CheckInMode, CheckInModeEnum> = {
  [CheckInMode.when_needed]: CheckInModeEnum.WHEN_NEEDED,
  [CheckInMode.off]: CheckInModeEnum.OFF,
  [CheckInMode.everyone]: CheckInModeEnum.EVERYONE,
}

const CHECK_IN_MODES_OF_DTO: Record<CheckInModeEnum, CheckInMode> = {
  [CheckInModeEnum.WHEN_NEEDED]: CheckInMode.when_needed,
  [CheckInModeEnum.OFF]: CheckInMode.off,
  [CheckInModeEnum.EVERYONE]: CheckInMode.everyone,
}

export const TOP_UP_RULE_MODES: Record<TopUpRuleMode, TopUpRuleModeEnum> = {
  [TopUpRuleMode.off]: TopUpRuleModeEnum.OFF,
  [TopUpRuleMode.first_booking]: TopUpRuleModeEnum.FIRST_BOOKING,
  [TopUpRuleMode.every_booking]: TopUpRuleModeEnum.EVERY_BOOKING,
}

const TOP_UP_RULE_MODES_OF_DTO: Record<TopUpRuleModeEnum, TopUpRuleMode> = {
  [TopUpRuleModeEnum.OFF]: TopUpRuleMode.off,
  [TopUpRuleModeEnum.FIRST_BOOKING]: TopUpRuleMode.first_booking,
  [TopUpRuleModeEnum.EVERY_BOOKING]: TopUpRuleMode.every_booking,
}

/** The targets a policy may take before online payments exist (design §2.4). */
const SELECTABLE_REFUND_TARGETS = [RefundTargetEnum.CREDIT]

const UNIT_MINUTES: Record<TimeUnit, number> = { [TimeUnit.minutes]: 1, [TimeUnit.hours]: 60, [TimeUnit.days]: 1440 }

/** A threshold in minutes: tiers are distinct and ordered by it, whatever unit each one is written in. */
export const thresholdMinutes = (tier: Pick<TierValues, 'beforeStart' | 'unit'>): number =>
  tier.beforeStart * UNIT_MINUTES[tier.unit]

/** The largest threshold first (the mockup's order); equal minutes keep their order. */
const byThresholdDescending = (a: TierValues, b: TierValues): number => thresholdMinutes(b) - thresholdMinutes(a)

/** Converts the booking rules between the Prisma rows and the DTOs (customer-booking design §4). */
@Injectable()
export class BookingRulesMapper {
  mapBookingRulesToDto(settings: BookingSettingsFields, extra: BookingRulesExtra): BookingRulesDto {
    const content = this.mapPolicyToContent(extra.policy)
    return {
      currency: CURRENCIES[extra.currency],
      holdMinutes: settings.holdMinutes,
      payLater: {
        activityIds: extra.activityIds,
        groupIds: extra.groupIds,
        trustedProfileCount: extra.trustedProfileCount,
      },
      cancellation: {
        policyId: extra.policy.id,
        refundTarget: REFUND_TARGETS[content.refundTarget],
        refundTargets: extra.creditOn ? SELECTABLE_REFUND_TARGETS : [],
        tiers: content.tiers.map((tier) => this.mapTierToDto(tier)),
        noShow: this.mapNoShowToDto(content.noShow),
      },
      lateCancel: {
        count: settings.lateCancelLimitCount,
        periodDays: settings.lateCancelPeriodDays,
        depositMinor: settings.lateCancelDepositMinor,
      },
      topUpRule: {
        mode: TOP_UP_RULE_MODES[settings.topUpRuleMode],
        amountMinor: settings.topUpRuleMinor,
        available: extra.creditOn,
      },
      courtLimit: {
        centre: settings.maxCourtsAtOnce,
        groups: extra.courtLimitGroups.map((group) => ({ groupId: group.id, limit: group.maxCourtsAtOnce })),
      },
      checkIn: {
        mode: CHECK_IN_MODES[settings.checkInMode],
        selfCheckIn: settings.selfCheckInEnabled,
        kiosks: extra.kiosks,
        offBlockedByBenefit: extra.offBlockedByBenefit,
      },
      reminderLeadHours: settings.reminderLeadHours,
    }
  }

  /** A stored version's content; the tiers by threshold, the largest first. */
  mapPolicyToContent(policy: PolicyWithTiers): PolicyContent {
    const noShow = policy.tiers.find((tier) => tier.noShow)
    // The partial unique `booking_cancellation_tier_one_no_show` and every write keep exactly one no-show tier.
    if (!noShow) throw new Error(`Cancellation policy ${policy.id} has no no-show tier.`)
    const tiers = policy.tiers
      .filter((tier) => !tier.noShow)
      .map((tier) => ({
        // The `booking_cancellation_tier_shape` CHECK: a tier that is not the no-show one has its threshold.
        beforeStart: tier.beforeStart ?? 0,
        unit: tier.beforeStartUnit ?? TimeUnit.hours,
        feeKind: tier.feeKind,
        feeValue: tier.feeValue,
      }))
    return {
      refundTarget: policy.refundTarget,
      tiers: tiers.sort(byThresholdDescending),
      noShow: { feeKind: noShow.feeKind, feeValue: noShow.feeValue },
    }
  }

  /** The saved form's content, ordered as stored versions are. */
  mapPolicyContentFromDto(dto: SaveBookingRulesDto): PolicyContent {
    const { refundTarget, tiers, noShow } = dto.cancellation
    return {
      refundTarget: REFUND_TARGETS_OF_DTO[refundTarget],
      tiers: tiers.map((tier) => this.mapTierFromDto(tier)).sort(byThresholdDescending),
      noShow: { feeKind: FEE_KINDS_OF_DTO[noShow.feeKind], feeValue: noShow.feeValue },
    }
  }

  mapTierFromDto(tier: SaveTierDto): TierValues {
    return {
      beforeStart: tier.beforeStart,
      unit: UNITS_OF_DTO[tier.unit],
      feeKind: FEE_KINDS_OF_DTO[tier.feeKind],
      feeValue: tier.feeValue,
    }
  }

  /**
   * The saved form's settings; an absent `courtLimit`, `checkIn`, `reminderLeadHours` or `topUpRule` keeps the current
   * values of its fields, and so does `checkIn` with the module off. `topUpRuleSince` moves to `now` when the mode turns
   * to `first_booking`, and stays otherwise.
   */
  createBookingSettingsFromDto(
    dto: SaveBookingRulesDto,
    extra: BookingSettingsFields & { checkInOn: boolean; now: Date },
  ): BookingSettingsFields {
    const checkIn = extra.checkInOn ? dto.checkIn : undefined
    const topUpRuleMode = dto.topUpRule ? TOP_UP_RULE_MODES_OF_DTO[dto.topUpRule.mode] : extra.topUpRuleMode
    const firstBookingFrom = topUpRuleMode === TopUpRuleMode.first_booking && extra.topUpRuleMode !== topUpRuleMode
    return {
      holdMinutes: dto.holdMinutes,
      lateCancelLimitCount: dto.lateCancel.count,
      lateCancelPeriodDays: dto.lateCancel.periodDays,
      lateCancelDepositMinor: dto.lateCancel.depositMinor,
      maxCourtsAtOnce: dto.courtLimit?.centre ?? extra.maxCourtsAtOnce,
      checkInMode: checkIn ? CHECK_IN_MODES_OF_DTO[checkIn.mode] : extra.checkInMode,
      selfCheckInEnabled: checkIn?.selfCheckIn ?? extra.selfCheckInEnabled,
      reminderLeadHours: dto.reminderLeadHours ?? extra.reminderLeadHours,
      topUpRuleMode,
      topUpRuleMinor: dto.topUpRule?.amountMinor ?? extra.topUpRuleMinor,
      topUpRuleSince: firstBookingFrom ? extra.now : extra.topUpRuleSince,
    }
  }

  /** A superseding version with its tiers and its no-show tier, created nested (they take the policy's centre). */
  createCancellationPolicyFromDto(
    content: PolicyContent,
    extra: PolicyCreateExtra,
  ): Prisma.CancellationPolicyUncheckedCreateInput {
    const { centreId, updatedBy } = extra
    return {
      centreId,
      supersedesId: extra.supersedesId,
      refundTarget: content.refundTarget,
      updatedBy,
      tiers: {
        create: [
          ...content.tiers.map((tier) => ({
            beforeStart: tier.beforeStart,
            beforeStartUnit: tier.unit,
            feeKind: tier.feeKind,
            feeValue: tier.feeValue,
            updatedBy,
          })),
          { feeKind: content.noShow.feeKind, feeValue: content.noShow.feeValue, noShow: true, updatedBy },
        ],
      },
    }
  }

  private mapTierToDto(tier: TierValues): TierDto {
    return {
      beforeStart: tier.beforeStart,
      unit: TIME_UNITS[tier.unit],
      feeKind: FEE_KINDS[tier.feeKind],
      feeValue: tier.feeValue,
    }
  }

  private mapNoShowToDto(noShow: PolicyContent['noShow']): NoShowFeeDto {
    return { feeKind: FEE_KINDS[noShow.feeKind], feeValue: noShow.feeValue }
  }
}
