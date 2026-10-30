import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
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
import { FeeKindEnum, RefundTargetEnum, TimeUnitEnum } from './booking-rules.enum'

/** Customer-booking design §2.5 (the `centre_settings_ranges` CHECK) and §4 (`SaveBookingRulesDto`). */
const HOLD_MINUTES_MIN = 5
const HOLD_MINUTES_MAX = 60
const LATE_CANCEL_COUNT_MAX = 20
const LATE_CANCEL_PERIOD_DAYS_MIN = 1
const LATE_CANCEL_PERIOD_DAYS_MAX = 365
/** Also the `fixed` fee bound of the `booking_cancellation_tier_shape` CHECK. */
const MONEY_MAX = 10_000_000
/** The `percent` fee bound: 100 % in basis points. */
export const PERCENT_MAX = 10_000
const TIERS_MAX = 10
/** Abuse bound of one threshold in its unit (10 000 hours is over a year). */
const BEFORE_START_MAX = 10_000
const PAY_LATER_IDS_MAX = 50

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

/**
 * BKG-7 (orchestrator's decision for T4): a rule that is on needs a deposit above 0, since every customer holds a 0
 * deposit and the rule would never block. With the count at 0 (off) the deposit is ignored and kept.
 */
const DepositWhenRuleOn = () =>
  ValidateBy({
    name: 'depositWhenRuleOn',
    validator: {
      // A count that is not an integer is reported by its own validators, not as a missing deposit.
      validate: (value: unknown, args) => {
        const count = (args?.object as SaveLateCancelDto | undefined)?.count
        return !Number.isInteger(count) || count === 0 || (typeof value === 'number' && value > 0)
      },
      defaultMessage: () =>
        '$property must be greater than 0 while the rule is on: set a deposit, or set count to 0 to turn the rule off.',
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
}
