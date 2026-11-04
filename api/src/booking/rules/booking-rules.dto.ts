import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsUUID,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { COURT_LIMIT_MAX, COURT_LIMIT_MIN } from '../bookings/court-limit'
import { KioskDto } from '../kiosk/kiosk.dto'
import { CheckInModeEnum, FeeKindEnum, RefundTargetEnum, TimeUnitEnum, TopUpRuleModeEnum } from './booking-rules.enum'
import {
  HOLD_MINUTES_MAX,
  HOLD_MINUTES_MIN,
  LATE_CANCEL_COUNT_MAX,
  LATE_CANCEL_PERIOD_DAYS_MAX,
  LATE_CANCEL_PERIOD_DAYS_MIN,
  lateCancelDepositMissing,
  MONEY_MAX,
  REMINDER_LEAD_HOURS_MAX,
} from './booking-rules.validate'

/** The `percent` fee bound: 100 % in basis points. */
export const PERCENT_MAX = 10_000
const TIERS_MAX = 10
/** Abuse bound of one threshold in its unit (10 000 hours is over a year). */
const BEFORE_START_MAX = 10_000
const PAY_LATER_IDS_MAX = 50
const COURT_LIMIT_GROUPS_MAX = 50

const lowerCase = (value: unknown): unknown => (typeof value === 'string' ? value.toLowerCase() : value)

/** ≤ 50 distinct ids, compared lower-cased. */
const PayLaterIds = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map(lowerCase) : value)),
    IsArray(),
    ArrayMaxSize(PAY_LATER_IDS_MAX),
    ArrayUnique(),
    IsUUID('all', { each: true }),
  )

const Money = () => applyDecorators(IsInt(), Min(0), Max(MONEY_MAX))
const CourtLimit = () => applyDecorators(IsInt(), Min(COURT_LIMIT_MIN), Max(COURT_LIMIT_MAX))

/**
 * BKG-7 (orchestrator's decision for T4): a rule that is on needs a deposit above 0, since every customer holds a 0
 * deposit and the rule would never block. With the count at 0 (off) the deposit is ignored and kept.
 */
const DepositWhenRuleOn = () =>
  ValidateBy({
    name: 'depositWhenRuleOn',
    validator: {
      // A count that is not an integer is reported by its own validators, not as a missing deposit.
      validate: (value: unknown, args) =>
        !lateCancelDepositMissing((args?.object as SaveLateCancelDto | undefined)?.count, value),
      defaultMessage: () =>
        '$property must be greater than 0 while the rule is on: set a deposit, or set count to 0 to turn the rule off.',
    },
  })

/** Plan §1: a rule that is on needs an amount above 0, or it would never ask for anything. */
const AmountWhenTopUpRuleOn = () =>
  ValidateBy({
    name: 'amountWhenTopUpRuleOn',
    validator: {
      validate: (value: unknown, args) =>
        (args?.object as SaveTopUpRuleDto | undefined)?.mode === TopUpRuleModeEnum.OFF ||
        (typeof value === 'number' && value > 0),
      defaultMessage: () => '$property must be greater than 0 while the rule is on.',
    },
  })

/** Check-in design §4.2: with the mode `off` there is nothing to check in to, so self check-in cannot be on. */
const NotOnWhenCheckInOff = () =>
  ValidateBy({
    name: 'notOnWhenCheckInOff',
    validator: {
      validate: (value: unknown, args) =>
        (args?.object as SaveCheckInDto | undefined)?.mode !== CheckInModeEnum.OFF || value !== true,
      defaultMessage: () => '$property must be false while the check-in mode is off.',
    },
  })

/** A fee tier: "less than `beforeStart` `unit` before the start" costs `feeValue` (BKG-6). */
export class TierDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  beforeStart: number

  @ApiProperty({ enum: TimeUnitEnum, enumName: 'TimeUnit' })
  unit: TimeUnitEnum

  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  feeKind: FeeKindEnum

  /** `percent`: basis points of the booking's price (0–10 000); `fixed`: minor units, at most the price. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  feeValue: number
}

/** The fee of a no-show: the policy's fixed last row, without a threshold. */
export class NoShowFeeDto {
  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  feeKind: FeeKindEnum

  @ApiProperty({ type: 'integer', minimum: 0 })
  feeValue: number
}

export class BookingRulesPayLaterDto {
  /** Live activities on which everyone may pay later, by sort order. */
  @ApiProperty({ type: [String], format: 'uuid' })
  activityIds: string[]

  /** Live customer groups whose members may pay later, by sort order. */
  @ApiProperty({ type: [String], format: 'uuid' })
  groupIds: string[]

  /** Customers trusted with pay later on their card (read-only here, set by staff on the customer card). */
  @ApiProperty({ type: 'integer' })
  trustedProfileCount: number
}

export class BookingRulesCancellationDto {
  /** The current policy version; a save that changes the tiers, the no-show fee or the target supersedes it. */
  @ApiProperty({ format: 'uuid' })
  policyId: string

  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  refundTarget: RefundTargetEnum

  /** The targets selectable now: `[credit]` until online payments exist. */
  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget', isArray: true })
  refundTargets: RefundTargetEnum[]

  /** By threshold, the largest first; empty: cancelling is free until the start. */
  @ApiProperty({ type: [TierDto] })
  tiers: TierDto[]

  @ApiProperty({ type: NoShowFeeDto })
  noShow: NoShowFeeDto
}

/** BKG-7: `count` late cancellations or no-shows within `periodDays` block online booking without the deposit. */
export class LateCancelDto {
  /** 0: the rule is off. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: LATE_CANCEL_COUNT_MAX })
  count: number

  @ApiProperty({ type: 'integer', minimum: LATE_CANCEL_PERIOD_DAYS_MIN, maximum: LATE_CANCEL_PERIOD_DAYS_MAX })
  periodDays: number

  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  depositMinor: number
}

/**
 * Top-up before booking online (centre booking rules plan §1): `first_booking` asks a customer with no booking yet for
 * `amountMinor` topped up in total, once; `every_booking` asks for `amountMinor` of available credit for every online
 * booking. Desk bookings are never refused.
 */
export class TopUpRuleDto {
  /** The stored mode; with Kredit off it is kept and asks for nothing (`available` false). */
  @ApiProperty({ enum: TopUpRuleModeEnum, enumName: 'TopUpRuleMode' })
  mode: TopUpRuleModeEnum

  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  amountMinor: number

  /** Kredit is on: the rule can be turned on and applies. */
  @ApiProperty()
  available: boolean
}

/** A customer group whose members may hold more courts at once than the centre default. */
export class CourtLimitGroupDto {
  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty({ type: 'integer', minimum: COURT_LIMIT_MIN, maximum: COURT_LIMIT_MAX })
  limit: number
}

/** Design §18.2: courts per selection and live held bookings per customer; the most permissive value applies. */
export class CourtLimitDto {
  /** The centre default (everyone, guests included). */
  @ApiProperty({ type: 'integer', minimum: COURT_LIMIT_MIN, maximum: COURT_LIMIT_MAX })
  centre: number

  /** Live groups with an override, by sort order; each above `centre`. */
  @ApiProperty({ type: [CourtLimitGroupDto] })
  groups: CourtLimitGroupDto[]
}

/** Check-in design §4.2: how the centre checks customers in, and its paired entrance tablets. */
export class BookingRulesCheckInDto {
  @ApiProperty({ enum: CheckInModeEnum, enumName: 'CheckInMode' })
  mode: CheckInModeEnum

  @ApiProperty()
  selfCheckIn: boolean

  /** The live kiosks, newest first. */
  @ApiProperty({ type: [KioskDto] })
  kiosks: KioskDto[]

  /** A provider is enabled or a booking has unconfirmed cards: the mode `off` is refused (benefit-cards design §2.6). */
  @ApiProperty()
  offBlockedByBenefit: boolean
}

/** `GET /booking/rules`: the centre's booking rules (BKG-4, BKG-5, BKG-6, BKG-7; customer-booking design §2.4–2.6). */
export class BookingRulesDto {
  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  /** How long a hold keeps the time while the customer checks out. */
  @ApiProperty({ type: 'integer', minimum: HOLD_MINUTES_MIN, maximum: HOLD_MINUTES_MAX })
  holdMinutes: number

  @ApiProperty({ type: BookingRulesPayLaterDto })
  payLater: BookingRulesPayLaterDto

  @ApiProperty({ type: BookingRulesCancellationDto })
  cancellation: BookingRulesCancellationDto

  @ApiProperty({ type: LateCancelDto })
  lateCancel: LateCancelDto

  @ApiProperty({ type: TopUpRuleDto })
  topUpRule: TopUpRuleDto

  @ApiProperty({ type: CourtLimitDto })
  courtLimit: CourtLimitDto

  @ApiProperty({ type: BookingRulesCheckInDto })
  checkIn: BookingRulesCheckInDto

  /** NOT-1: hours before the start that the reminder e-mail goes out; 0: no reminders. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: REMINDER_LEAD_HOURS_MAX })
  reminderLeadHours: number
}

/** A tier to save; thresholds must be distinct after normalisation to minutes (400 INVALID_CANCELLATION_TIERS). */
export class SaveTierDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: BEFORE_START_MAX })
  @IsInt()
  @Min(1)
  @Max(BEFORE_START_MAX)
  beforeStart: number

  @ApiProperty({ enum: TimeUnitEnum, enumName: 'TimeUnit' })
  @IsEnum(TimeUnitEnum)
  unit: TimeUnitEnum

  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  @IsEnum(FeeKindEnum)
  feeKind: FeeKindEnum

  /** `percent` 0–10 000 basis points (else 400 INVALID_CANCELLATION_TIERS); `fixed` 0–10 000 000 minor units. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  @Money()
  feeValue: number
}

export class SaveNoShowFeeDto {
  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  @IsEnum(FeeKindEnum)
  feeKind: FeeKindEnum

  /** `percent` 0–10 000 basis points (else 400 INVALID_CANCELLATION_TIERS); `fixed` 0–10 000 000 minor units. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  @Money()
  feeValue: number
}

/** The listed ids get pay later, every other live one loses it. */
export class SavePayLaterDto {
  /** Live activities of this centre (404 unknown or foreign, 409 CATALOGUE_ITEM_ARCHIVED). */
  @ApiProperty({ type: [String], format: 'uuid', maxItems: PAY_LATER_IDS_MAX, uniqueItems: true })
  @PayLaterIds()
  activityIds: string[]

  /**
   * Live customer groups of this centre other than the default one (404 unknown or foreign, 409
   * CUSTOMER_GROUP_ARCHIVED, 409 DEFAULT_GROUP_LOCKED: pay later for everyone is set per activity).
   */
  @ApiProperty({ type: [String], format: 'uuid', maxItems: PAY_LATER_IDS_MAX, uniqueItems: true })
  @PayLaterIds()
  groupIds: string[]
}

export class SaveCancellationDto {
  /** `original_method` → 409 REFUND_TARGET_UNAVAILABLE until online payments exist. */
  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  @IsEnum(RefundTargetEnum)
  refundTarget: RefundTargetEnum

  /** Any order; empty: no fee before the start. */
  @ApiProperty({ type: [SaveTierDto], maxItems: TIERS_MAX })
  @IsArray()
  @ArrayMaxSize(TIERS_MAX)
  @ValidateNested({ each: true })
  @Type(() => SaveTierDto)
  tiers: SaveTierDto[]

  @ApiProperty({ type: SaveNoShowFeeDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SaveNoShowFeeDto)
  noShow: SaveNoShowFeeDto
}

export class SaveLateCancelDto {
  /** 0: the rule is off (period and deposit are kept). */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: LATE_CANCEL_COUNT_MAX })
  @IsInt()
  @Min(0)
  @Max(LATE_CANCEL_COUNT_MAX)
  count: number

  @ApiProperty({ type: 'integer', minimum: LATE_CANCEL_PERIOD_DAYS_MIN, maximum: LATE_CANCEL_PERIOD_DAYS_MAX })
  @IsInt()
  @Min(LATE_CANCEL_PERIOD_DAYS_MIN)
  @Max(LATE_CANCEL_PERIOD_DAYS_MAX)
  periodDays: number

  /** Above 0 while `count` > 0 (a 0 deposit never blocks); with `count` 0 it is ignored and kept. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  @Money()
  @DepositWhenRuleOn()
  depositMinor: number
}

export class SaveTopUpRuleDto {
  @ApiProperty({ enum: TopUpRuleModeEnum, enumName: 'TopUpRuleMode' })
  @IsEnum(TopUpRuleModeEnum)
  mode: TopUpRuleModeEnum

  /** Above 0 while the mode is on; with `off` it is kept. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MONEY_MAX })
  @Money()
  @AmountWhenTopUpRuleOn()
  amountMinor: number
}

export class SaveCourtLimitGroupDto {
  /** A live customer group other than the default one (404, 409 CUSTOMER_GROUP_ARCHIVED, 409 DEFAULT_GROUP_LOCKED). */
  @ApiProperty({ format: 'uuid' })
  @Transform(({ value }: { value: unknown }) => lowerCase(value))
  @IsUUID()
  groupId: string

  /** Above the centre's value (else 400 INVALID_COURT_LIMIT). */
  @ApiProperty({ type: 'integer', minimum: COURT_LIMIT_MIN, maximum: COURT_LIMIT_MAX })
  @CourtLimit()
  limit: number
}

/** The listed groups get their override, every other live group loses its own. */
export class SaveCourtLimitDto {
  @ApiProperty({ type: 'integer', minimum: COURT_LIMIT_MIN, maximum: COURT_LIMIT_MAX })
  @CourtLimit()
  centre: number

  @ApiProperty({ type: [SaveCourtLimitGroupDto], maxItems: COURT_LIMIT_GROUPS_MAX })
  @IsArray()
  @ArrayMaxSize(COURT_LIMIT_GROUPS_MAX)
  @ArrayUnique((group: SaveCourtLimitGroupDto | null) => group?.groupId)
  @ValidateNested({ each: true })
  @Type(() => SaveCourtLimitGroupDto)
  groups: SaveCourtLimitGroupDto[]
}

export class SaveCheckInDto {
  @ApiProperty({ enum: CheckInModeEnum, enumName: 'CheckInMode' })
  @IsEnum(CheckInModeEnum)
  mode: CheckInModeEnum

  /** Must be false under the mode `off`. Turning it off keeps the kiosks paired; they answer 409 until it is on again. */
  @ApiProperty()
  @IsBoolean()
  @NotOnWhenCheckInOff()
  selfCheckIn: boolean
}

/**
 * `PUT /booking/rules`: the whole rules form, every field required. Only what changed is written; a change of the tiers,
 * the no-show fee or the refund target supersedes the policy (bookings keep the version they were held under, XC-26).
 */
export class SaveBookingRulesDto {
  @ApiProperty({ type: 'integer', minimum: HOLD_MINUTES_MIN, maximum: HOLD_MINUTES_MAX })
  @IsInt()
  @Min(HOLD_MINUTES_MIN)
  @Max(HOLD_MINUTES_MAX)
  holdMinutes: number

  @ApiProperty({ type: SavePayLaterDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SavePayLaterDto)
  payLater: SavePayLaterDto

  @ApiProperty({ type: SaveCancellationDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SaveCancellationDto)
  cancellation: SaveCancellationDto

  @ApiProperty({ type: SaveLateCancelDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SaveLateCancelDto)
  lateCancel: SaveLateCancelDto

  /**
   * Plan §1. Optional: absent leaves the rule unchanged. A change while Kredit is off is 409 TOP_UP_RULE_NEEDS_CREDIT,
   * unless it turns the rule off.
   */
  @ApiProperty({ type: SaveTopUpRuleDto, required: false })
  @NotRequired()
  @IsObject()
  @ValidateNested()
  @Type(() => SaveTopUpRuleDto)
  topUpRule?: SaveTopUpRuleDto

  /**
   * Design §18.2. Optional: absent leaves the centre's court limit and every group override unchanged (a rules form
   * without the court-limit card keeps saving); present, it is the whole court-limit card.
   */
  @ApiProperty({ type: SaveCourtLimitDto, required: false })
  @NotRequired()
  @IsObject()
  @ValidateNested()
  @Type(() => SaveCourtLimitDto)
  courtLimit?: SaveCourtLimitDto

  /** Check-in design §4.2. Optional: absent leaves the check-in mode and self check-in unchanged. */
  @ApiProperty({ type: SaveCheckInDto, required: false })
  @NotRequired()
  @IsObject()
  @ValidateNested()
  @Type(() => SaveCheckInDto)
  checkIn?: SaveCheckInDto

  /** Notifications design §4. Optional: absent leaves the reminder lead unchanged; 0 turns reminders off. */
  @ApiProperty({ type: 'integer', minimum: 0, maximum: REMINDER_LEAD_HOURS_MAX, required: false })
  @NotRequired()
  @IsInt()
  @Min(0)
  @Max(REMINDER_LEAD_HOURS_MAX)
  reminderLeadHours?: number
}
