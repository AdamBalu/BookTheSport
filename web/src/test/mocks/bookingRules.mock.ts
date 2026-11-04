import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type { BookingRulesDto, ErrorCode, SaveBookingRulesDto } from 'src/api/model'

const RULES_URL = 'http://localhost/api/booking/rules'
const KIOSKS_URL = 'http://localhost/api/reception/check-in/kiosks'

// Mirrors screen-admin-booking-rules and the api seed for jih (pay later on Tenis and Beach volejbal, Členové and VŠ
// liga; three tiers and a 100 % no-show; two late cancels in 90 days, then 1 000 Kč; two courts at once, more for the
// groups given).
export const jihRules = (
  activityIds: string[],
  groupIds: string[],
  courtGroups: BookingRulesDto['courtLimit']['groups'] = [],
): BookingRulesDto => ({
  currency: 'CZK',
  holdMinutes: 15,
  payLater: { activityIds, groupIds, trustedProfileCount: 23 },
  cancellation: {
    policyId: 'b00c0000-0000-4000-8000-000000040001',
    refundTarget: 'credit',
    refundTargets: ['credit'],
    tiers: [
      { beforeStart: 24, unit: 'hours', feeKind: 'percent', feeValue: 2500 },
      { beforeStart: 12, unit: 'hours', feeKind: 'percent', feeValue: 5000 },
      { beforeStart: 6, unit: 'hours', feeKind: 'percent', feeValue: 7500 },
    ],
    noShow: { feeKind: 'percent', feeValue: 10_000 },
  },
  lateCancel: { count: 2, periodDays: 90, depositMinor: 100_000 },
  courtLimit: { centre: 2, groups: courtGroups },
  checkIn: { mode: 'when_needed', selfCheckIn: false, kiosks: [], offBlockedByBenefit: false },
  reminderLeadHours: 24,
  topUpRule: { mode: 'off', amountMinor: 0, available: true },
})

type Failure = { status: number; code: ErrorCode; details?: string[] }

// The api's rules as one record: GET answers it, PUT replaces it as the real route does (and keeps every body);
// the next PUT can be made to fail (a `status` of 0 drops the connection), and answers can be held back until `hold`
// settles.
export const rulesStore = (seed: BookingRulesDto) => {
  const state: { rules: BookingRulesDto; failNext?: Failure; hold?: Promise<unknown> } = { rules: seed }
  const saved: SaveBookingRulesDto[] = []
  const revoked: string[] = []
  const handlers = [
    http.delete(`${KIOSKS_URL}/:kioskId`, ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      revoked.push(String(params.kioskId))
      const { rules } = state
      const kiosks = rules.checkIn.kiosks.filter((kiosk) => kiosk.id !== params.kioskId)
      state.rules = { ...rules, checkIn: { ...rules.checkIn, kiosks } }
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(RULES_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(state.rules) : unauthorized())),
    http.put(RULES_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as SaveBookingRulesDto
      saved.push(body)
      await state.hold
      const pending = state.failNext
      if (pending) {
        state.failNext = undefined
        return pending.status === 0 ? HttpResponse.error() : failure(pending.status, pending.code, pending.details)
      }
      const { rules } = state
      state.rules = {
        ...rules,
        holdMinutes: body.holdMinutes,
        payLater: { ...body.payLater, trustedProfileCount: rules.payLater.trustedProfileCount },
        cancellation: { ...rules.cancellation, ...body.cancellation },
        lateCancel: body.lateCancel,
        courtLimit: body.courtLimit ?? rules.courtLimit,
        checkIn: { ...rules.checkIn, ...body.checkIn },
        reminderLeadHours: body.reminderLeadHours ?? rules.reminderLeadHours,
        topUpRule: body.topUpRule ? { ...rules.topUpRule, ...body.topUpRule } : rules.topUpRule,
      }
      return HttpResponse.json(state.rules)
    }),
  ]
  return { state, saved, revoked, handlers }
}

// The staff shell reads the mode for its navigation.
export const rulesWithCheckInOn = http.get(RULES_URL, () => HttpResponse.json(jihRules([], [])))
