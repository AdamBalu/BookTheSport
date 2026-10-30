import { z } from 'zod'

import {
  BookingRulesSaveBody,
  bookingRulesSaveBodyCancellationTiersItemBeforeStartMax,
  bookingRulesSaveBodyCancellationTiersItemFeeValueMax,
  bookingRulesSaveBodyHoldMinutesMax,
  bookingRulesSaveBodyHoldMinutesMin,
  bookingRulesSaveBodyLateCancelCountMax,
  bookingRulesSaveBodyLateCancelDepositMinorMax,
  bookingRulesSaveBodyLateCancelPeriodDaysMax,
} from 'src/api/zod/booking-rules/booking-rules.zod'

import { parseAmount, parsePercent, parseWhole, PERCENT_MAX, thresholdMinutes } from './bookingRules.format'

import type { BookingRulesDto, FeeKind, SaveBookingRulesDto } from 'src/api/model'

const CANCELLATION = BookingRulesSaveBody.shape.cancellation.shape
const TIER = CANCELLATION.tiers.element.shape

const inRange = (value: number | null, min: number, max: number) => value !== null && value >= min && value <= max

const fee = (feeKind: FeeKind, text: string, locale: string) =>
  feeKind === 'percent' ? parsePercent(text) : parseAmount(text, locale)

const feeProblem = (feeKind: FeeKind, text: string, locale: string) => {
  const max = feeKind === 'percent' ? PERCENT_MAX : bookingRulesSaveBodyCancellationTiersItemFeeValueMax
  if (inRange(fee(feeKind, text, locale), 0, max)) return null
  return feeKind === 'percent' ? 'bookingRules.validation.percent' : 'bookingRules.validation.amount'
}

const tierSchema = z.object({
  key: z.string(),
  beforeStart: z.string(),
  unit: TIER.unit,
  feeKind: TIER.feeKind,
  fee: z.string(),
})

// The rules form (screen-admin-booking-rules): SaveBookingRulesDto with every number as its cell shows it ("15 min",
// "24 h", "25 %", "1 000 Kč"); the tiers keyed so a re-sort keeps each row's cells.
export const bookingRulesSchema = (locale: string) =>
  z
    .object({
      holdMinutes: z.string(),
      activityIds: z.array(z.string()),
      groupIds: z.array(z.string()),
      refundTarget: CANCELLATION.refundTarget,
      tiers: z.array(tierSchema),
      noShowFeeKind: TIER.feeKind,
      noShowFee: z.string(),
      count: z.string(),
      periodDays: z.string(),
      deposit: z.string(),
    })
    .superRefine((form, context) => {
      const problem = (path: (string | number)[], message: string | null) => {
        if (message) context.addIssue({ code: 'custom', path, message })
      }
      const hold = parseWhole(form.holdMinutes)
      problem(
        ['holdMinutes'],
        inRange(hold, bookingRulesSaveBodyHoldMinutesMin, bookingRulesSaveBodyHoldMinutesMax)
          ? null
          : 'bookingRules.validation.hold',
      )
      const thresholds = form.tiers.map((tier) => {
        const value = parseWhole(tier.beforeStart)
        return inRange(value, 1, bookingRulesSaveBodyCancellationTiersItemBeforeStartMax) && value !== null
          ? thresholdMinutes(value, tier.unit)
          : null
      })
      form.tiers.forEach((tier, index) => {
        const minutes = thresholds[index]
        const duplicate = minutes !== null && thresholds.filter((other) => other === minutes).length > 1
        problem(
          ['tiers', index, 'beforeStart'],
          minutes === null ? 'bookingRules.validation.threshold' : duplicate ? 'bookingRules.tiers.duplicate' : null,
        )
        problem(['tiers', index, 'fee'], feeProblem(tier.feeKind, tier.fee, locale))
      })
      problem(['noShowFee'], feeProblem(form.noShowFeeKind, form.noShowFee, locale))
      problem(
        ['count'],
        inRange(parseWhole(form.count), 0, bookingRulesSaveBodyLateCancelCountMax)
          ? null
          : 'bookingRules.validation.count',
      )
      problem(
        ['periodDays'],
        inRange(parseWhole(form.periodDays), 1, bookingRulesSaveBodyLateCancelPeriodDaysMax)
          ? null
          : 'bookingRules.validation.period',
      )
      problem(
        ['deposit'],
        inRange(parseAmount(form.deposit, locale), 0, bookingRulesSaveBodyLateCancelDepositMinorMax)
          ? null
          : 'bookingRules.validation.amount',
      )
    })
export type BookingRulesValues = z.infer<ReturnType<typeof bookingRulesSchema>>
export type TierValues = BookingRulesValues['tiers'][number]

type Formatters = {
  minutes: (value: number) => string
  days: (value: number) => string
  threshold: (tier: Pick<TierValues, 'unit'>, value: number) => string
  fee: (feeKind: FeeKind, value: number) => string
  money: (minor: number) => string
}

// The server's rules as the cells show them; the keys follow the server's order, so equal rules give equal values.
export const toRulesValues = (rules: BookingRulesDto, format: Formatters): BookingRulesValues => ({
  holdMinutes: format.minutes(rules.holdMinutes),
  activityIds: rules.payLater.activityIds,
  groupIds: rules.payLater.groupIds,
  refundTarget: rules.cancellation.refundTarget,
  tiers: rules.cancellation.tiers.map((tier, index) => ({
    key: `tier-${String(index)}`,
    beforeStart: format.threshold(tier, tier.beforeStart),
    unit: tier.unit,
    feeKind: tier.feeKind,
    fee: format.fee(tier.feeKind, tier.feeValue),
  })),
  noShowFeeKind: rules.cancellation.noShow.feeKind,
  noShowFee: format.fee(rules.cancellation.noShow.feeKind, rules.cancellation.noShow.feeValue),
  count: String(rules.lateCancel.count),
  periodDays: format.days(rules.lateCancel.periodDays),
  deposit: format.money(rules.lateCancel.depositMinor),
})

// Only called on values that passed the schema.
export const toRulesBody = (form: BookingRulesValues, locale: string): SaveBookingRulesDto => ({
  holdMinutes: parseWhole(form.holdMinutes) ?? 0,
  payLater: { activityIds: form.activityIds, groupIds: form.groupIds },
  cancellation: {
    refundTarget: form.refundTarget,
    tiers: form.tiers.map((tier) => ({
      beforeStart: parseWhole(tier.beforeStart) ?? 0,
      unit: tier.unit,
      feeKind: tier.feeKind,
      feeValue: fee(tier.feeKind, tier.fee, locale) ?? 0,
    })),
    noShow: { feeKind: form.noShowFeeKind, feeValue: fee(form.noShowFeeKind, form.noShowFee, locale) ?? 0 },
  },
  lateCancel: {
    count: parseWhole(form.count) ?? 0,
    periodDays: parseWhole(form.periodDays) ?? 0,
    depositMinor: parseAmount(form.deposit, locale) ?? 0,
  },
})

// The tiers by threshold, longest first (the mockup's order); rows still being typed stay where they are.
export const sortedTiers = (tiers: TierValues[]) => {
  const minutes = (tier: TierValues) => {
    const value = parseWhole(tier.beforeStart)
    return value === null ? null : thresholdMinutes(value, tier.unit)
  }
  if (tiers.some((tier) => minutes(tier) === null)) return tiers
  return [...tiers].sort((a, b) => (minutes(b) ?? 0) - (minutes(a) ?? 0))
}
