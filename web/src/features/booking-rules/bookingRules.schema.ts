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
  bookingRulesSaveBodyReminderLeadHoursMax,
  bookingRulesSaveBodyReminderLeadHoursMin,
  bookingRulesSaveBodyTopUpRuleAmountMinorMax,
} from 'src/api/zod/booking-rules/booking-rules.zod'

import { PERCENT_MAX, type RuleCodecs, thresholdMinutes } from './bookingRules.format'

import type { BookingRulesDto, FeeKind } from 'src/api/model'

const CANCELLATION = BookingRulesSaveBody.shape.cancellation.shape
const TIER = CANCELLATION.tiers.element.shape
const CHECK_IN = BookingRulesSaveBody.shape.checkIn.unwrap().shape
const TOP_UP_RULE = BookingRulesSaveBody.shape.topUpRule.unwrap().shape

const inRange = (value: number | null, min: number, max: number) => value !== null && value >= min && value <= max

const feeProblem = (codecs: RuleCodecs, feeKind: FeeKind, text: string) => {
  const max = feeKind === 'percent' ? PERCENT_MAX : bookingRulesSaveBodyCancellationTiersItemFeeValueMax
  if (inRange(codecs.fee(feeKind).parse(text), 0, max)) return null
  return feeKind === 'percent' ? 'bookingRules.validation.percent' : 'bookingRules.validation.amount'
}

const tierSchema = z.object({
  key: z.string(),
  beforeStart: z.string(),
  unit: TIER.unit,
  feeKind: TIER.feeKind,
  fee: z.string(),
})
export type TierValues = z.infer<typeof tierSchema>

// A tier's threshold in minutes, null while it is not a valid count in its unit.
const tierMinutes = (codecs: RuleCodecs, tier: TierValues) => {
  const value = codecs.threshold(tier.unit).parse(tier.beforeStart)
  return inRange(value, 1, bookingRulesSaveBodyCancellationTiersItemBeforeStartMax) && value !== null
    ? thresholdMinutes(value, tier.unit)
    : null
}

// The rules form (screen-admin-booking-rules): SaveBookingRulesDto with every number as its cell shows it ("15 min",
// "24 h", "25 %", "1 000 Kč"); the tiers keyed so a re-sort keeps each row's cells.
export const bookingRulesSchema = (codecs: RuleCodecs) =>
  z
    .object({
      holdMinutes: z.string(),
      reminderLeadHours: z.string(),
      activityIds: z.array(z.string()),
      groupIds: z.array(z.string()),
      refundTarget: CANCELLATION.refundTarget,
      tiers: z.array(tierSchema),
      noShowFeeKind: TIER.feeKind,
      noShowFee: z.string(),
      count: z.string(),
      periodDays: z.string(),
      deposit: z.string(),
      checkInMode: CHECK_IN.mode,
      selfCheckIn: CHECK_IN.selfCheckIn,
      topUpMode: TOP_UP_RULE.mode,
      topUpAmount: z.string(),
    })
    .superRefine((form, context) => {
      const problem = (path: (string | number)[], message: string | null) => {
        if (message) context.addIssue({ code: 'custom', path, message })
      }
      const hold = codecs.minutes.parse(form.holdMinutes)
      problem(
        ['holdMinutes'],
        inRange(hold, bookingRulesSaveBodyHoldMinutesMin, bookingRulesSaveBodyHoldMinutesMax)
          ? null
          : 'bookingRules.validation.hold',
      )
      problem(
        ['reminderLeadHours'],
        inRange(
          codecs.hours.parse(form.reminderLeadHours),
          bookingRulesSaveBodyReminderLeadHoursMin,
          bookingRulesSaveBodyReminderLeadHoursMax,
        )
          ? null
          : 'bookingRules.validation.reminder',
      )
      const thresholds = form.tiers.map((tier) => tierMinutes(codecs, tier))
      form.tiers.forEach((tier, index) => {
        const minutes = thresholds[index]
        const duplicate = minutes !== null && thresholds.filter((other) => other === minutes).length > 1
        problem(
          ['tiers', index, 'beforeStart'],
          minutes === null ? 'bookingRules.validation.threshold' : duplicate ? 'bookingRules.tiers.duplicate' : null,
        )
        problem(['tiers', index, 'fee'], feeProblem(codecs, tier.feeKind, tier.fee))
      })
      problem(['noShowFee'], feeProblem(codecs, form.noShowFeeKind, form.noShowFee))
      const count = codecs.count.parse(form.count)
      problem(
        ['count'],
        inRange(count, 0, bookingRulesSaveBodyLateCancelCountMax) ? null : 'bookingRules.validation.count',
      )
      problem(
        ['periodDays'],
        inRange(codecs.days.parse(form.periodDays), 1, bookingRulesSaveBodyLateCancelPeriodDaysMax)
          ? null
          : 'bookingRules.validation.period',
      )
      const deposit = codecs.money.parse(form.deposit)
      problem(
        ['deposit'],
        !inRange(deposit, 0, bookingRulesSaveBodyLateCancelDepositMinorMax)
          ? 'bookingRules.validation.amount'
          : // The api's rule, checked here for feedback at once: a rule that is on needs a deposit above 0.
            count !== null && count > 0 && deposit === 0
            ? 'bookingRules.lateCancel.depositRequired'
            : null,
      )
      const topUp = codecs.money.parse(form.topUpAmount)
      problem(
        ['topUpAmount'],
        !inRange(topUp, 0, bookingRulesSaveBodyTopUpRuleAmountMinorMax)
          ? 'bookingRules.validation.amount'
          : // The api's rule: a top-up rule that is on asks for an amount above 0.
            form.topUpMode !== 'off' && topUp === 0
            ? 'bookingRules.topUp.amountRequired'
            : null,
      )
    })
export type BookingRulesValues = z.infer<ReturnType<typeof bookingRulesSchema>>

// The server's rules as the cells show them; the keys follow the server's order, so equal rules give equal values.
export const toRulesValues = (rules: BookingRulesDto, codecs: RuleCodecs): BookingRulesValues => ({
  holdMinutes: codecs.minutes.format(rules.holdMinutes),
  reminderLeadHours: codecs.hours.format(rules.reminderLeadHours),
  activityIds: rules.payLater.activityIds,
  groupIds: rules.payLater.groupIds,
  refundTarget: rules.cancellation.refundTarget,
  tiers: rules.cancellation.tiers.map((tier, index) => ({
    key: `tier-${String(index)}`,
    beforeStart: codecs.threshold(tier.unit).format(tier.beforeStart),
    unit: tier.unit,
    feeKind: tier.feeKind,
    fee: codecs.fee(tier.feeKind).format(tier.feeValue),
  })),
  noShowFeeKind: rules.cancellation.noShow.feeKind,
  noShowFee: codecs.fee(rules.cancellation.noShow.feeKind).format(rules.cancellation.noShow.feeValue),
  count: codecs.count.format(rules.lateCancel.count),
  periodDays: codecs.days.format(rules.lateCancel.periodDays),
  deposit: codecs.money.format(rules.lateCancel.depositMinor),
  checkInMode: rules.checkIn.mode,
  selfCheckIn: rules.checkIn.selfCheckIn,
  topUpMode: rules.topUpRule.mode,
  topUpAmount: codecs.money.format(rules.topUpRule.amountMinor),
})

// The tiers by threshold, longest first (the mockup's order); while a row is still being typed nothing moves.
export const sortedTiers = (tiers: TierValues[], codecs: RuleCodecs) => {
  const minutes = tiers.map((tier) => tierMinutes(codecs, tier))
  if (minutes.some((value) => value === null)) return tiers
  return tiers
    .map((tier, index) => ({ tier, minutes: minutes[index] ?? 0 }))
    .sort((a, b) => b.minutes - a.minutes)
    .map(({ tier }) => tier)
}
