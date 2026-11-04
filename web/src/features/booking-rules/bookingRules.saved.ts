import { thresholdMinutes } from './bookingRules.format'

import type { BookingRulesDto, SaveBookingRulesDto, SaveTierDto } from 'src/api/model'

// The rules as the api last saved them, as the body of the next save (the court limit, check-in, reminder and top-up rule
// always sent, though the api takes their absence as unchanged); `tierKeys[i]` is the form row of `tiers[i]`.
export type SavedRules = {
  body: SaveBookingRulesDto &
    Required<Pick<SaveBookingRulesDto, 'courtLimit' | 'checkIn' | 'reminderLeadHours' | 'topUpRule'>>
  tierKeys: string[]
}

// The form keys its tier rows by the order the api sent them in (`toRulesValues`).
const tierKey = (index: number) => `tier-${String(index)}`

export const toSavedRules = (rules: BookingRulesDto): SavedRules => ({
  body: {
    holdMinutes: rules.holdMinutes,
    reminderLeadHours: rules.reminderLeadHours,
    payLater: { activityIds: rules.payLater.activityIds, groupIds: rules.payLater.groupIds },
    cancellation: {
      refundTarget: rules.cancellation.refundTarget,
      tiers: rules.cancellation.tiers,
      noShow: rules.cancellation.noShow,
    },
    lateCancel: rules.lateCancel,
    courtLimit: {
      centre: rules.courtLimit.centre,
      groups: rules.courtLimit.groups.map(({ groupId, limit }) => ({ groupId, limit })),
    },
    checkIn: { mode: rules.checkIn.mode, selfCheckIn: rules.checkIn.selfCheckIn },
    topUpRule: { mode: rules.topUpRule.mode, amountMinor: rules.topUpRule.amountMinor },
  },
  tierKeys: rules.cancellation.tiers.map((_, index) => tierKey(index)),
})

const withTiers = (state: SavedRules, rows: { key: string; tier: SaveTierDto }[]): SavedRules => {
  const sorted = [...rows].sort(
    (a, b) => thresholdMinutes(b.tier.beforeStart, b.tier.unit) - thresholdMinutes(a.tier.beforeStart, a.tier.unit),
  )
  return {
    body: { ...state.body, cancellation: { ...state.body.cancellation, tiers: sorted.map(({ tier }) => tier) } },
    tierKeys: sorted.map(({ key }) => key),
  }
}

const rowsOf = (state: SavedRules) =>
  state.body.cancellation.tiers.map((tier, index) => ({ key: state.tierKeys[index] ?? tierKey(index), tier }))

export const savedTier = (state: SavedRules, key: string) => rowsOf(state).find((row) => row.key === key)?.tier ?? null

// One tier row saved as a whole: replaced in place, or added; the api keeps them longest threshold first.
export const withTier = (state: SavedRules, key: string, tier: SaveTierDto) =>
  withTiers(state, [...rowsOf(state).filter((row) => row.key !== key), { key, tier }])

export const withoutTier = (state: SavedRules, key: string) =>
  withTiers(
    state,
    rowsOf(state).filter((row) => row.key !== key),
  )
