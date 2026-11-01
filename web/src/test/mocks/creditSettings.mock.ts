import { delay, http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type { CreditSettingsDto, ErrorCode, PatchCreditSettingsDto } from 'src/api/model'

const URL = 'http://localhost/api/credit-settings'

// The seeded settings of jih.
const jihCreditSettings: CreditSettingsDto = {
  presetsMinor: [50000, 100000, 200000, 500000],
  customAllowed: true,
  customMinMinor: 10000,
  customMaxMinor: 2000000,
  expiryMonths: 12,
  payoutAllowed: false,
  currency: 'CZK',
}

// A store behind the two routes. As the api does, switching a custom amount on with no range fills the default.
export const creditSettingsStore = (initial: Partial<CreditSettingsDto> = {}) => {
  const state = { settings: { ...jihCreditSettings, ...initial } }
  const writes: PatchCreditSettingsDto[] = []
  const fail: { next?: { status: number; code: ErrorCode } } = {}
  const slow: { ms: number } = { ms: 0 }
  return {
    state,
    writes,
    fail,
    slow,
    handlers: [
      http.get(URL, ({ request }) => {
        if (!isAuthorized(request)) return unauthorized()
        return HttpResponse.json(state.settings)
      }),
      http.patch(URL, async ({ request }) => {
        if (!isAuthorized(request)) return unauthorized()
        const body = (await request.json()) as PatchCreditSettingsDto
        writes.push(body)
        if (slow.ms > 0) await delay(slow.ms)
        if (fail.next) {
          const { status, code } = fail.next
          fail.next = undefined
          return failure(status, code)
        }
        const next = { ...state.settings, ...body }
        state.settings = {
          ...next,
          customMinMinor: next.customAllowed ? (next.customMinMinor ?? 10000) : next.customMinMinor,
          customMaxMinor: next.customAllowed ? (next.customMaxMinor ?? 2000000) : next.customMaxMinor,
        }
        return HttpResponse.json(state.settings)
      }),
    ],
  }
}
