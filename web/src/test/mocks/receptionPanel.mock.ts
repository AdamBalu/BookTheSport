import { http, HttpResponse } from 'msw'

import { court, SQUASH_ID, TODAY } from './receptionCalendar.mock'
import { isAuthorized, unauthorized } from './respond'

import type { MovePreviewDto, ReceptionBookingDto, StrikePreviewDto } from 'src/api/model'

const API = 'http://localhost/api/reception/bookings'

export const CUSTOMER_ID = 'c0000000-0000-4000-8000-0000000000e1'

const noRefundSplit = {
  gatewayMinor: 0,
  cashMinor: 0,
  terminalMinor: 0,
  voucherMinor: 0,
  creditMinor: 0,
  importedMinor: 0,
}

const noStrike: StrikePreviewDto = { ruleOn: true, adds: false, strikesAfter: 0, limitCount: 2, reachesLimit: false }
export const strike: StrikePreviewDto = {
  ruleOn: true,
  adds: true,
  strikesAfter: 1,
  limitCount: 2,
  reachesLimit: false,
}

// Tomáš Dvořák's unpaid hour on Kurt 1 at 16:00, tomorrow's tier: a no-show is not possible yet, a cancel costs 185 Kč.
export const panelBooking = (id: string, extra: Partial<ReceptionBookingDto> = {}): ReceptionBookingDto => ({
  id,
  orderId: '5e000000-0000-4000-8000-000000000001',
  siblings: [],
  version: 3,
  status: 'confirmed_unpaid',
  passUse: null,
  payments: [],
  attention: 'unpaid',
  flags: { closure: null, outsideHours: false },
  activity: { id: SQUASH_ID, name: 'Squash' },
  resource: { id: court(1), name: 'Kurt 1', surface: null, surfaceName: null, indoor: true },
  date: TODAY,
  startMinute: 960,
  endMinute: 1020,
  minutes: 60,
  startsAt: `${TODAY}T16:00:00.000+01:00`,
  endsAt: `${TODAY}T17:00:00.000+01:00`,
  source: 'desk',
  origin: 'native',
  customer: { id: CUSTOMER_ID, name: 'Tomáš Dvořák', phoneE164: '+420721640115', hasAccount: false, creditMinor: 0 },
  createdByName: 'Petra K.',
  paidInSourceMinor: null,
  payLater: false,
  lines: [
    {
      kind: 'court_time',
      label: null,
      addOnId: null,
      resourceId: court(1),
      quantity: 60,
      unitPriceMinor: 37000,
      amountMinor: 37000,
      vatRateBp: 2100,
      startsAt: null,
      endsAt: null,
    },
  ],
  totalMinor: 37000,
  payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 37000 },
  benefit: null,
  customerDebtMinor: 18500,
  customerOtherDebtMinor: 18500,
  actions: {
    move: { allowed: true, reason: null },
    checkIn: { allowed: true, reason: null },
    undoCheckIn: { allowed: false },
    noShow: {
      allowed: false,
      reason: 'not_started',
      feeKind: 'percent',
      feeValue: 10000,
      feeMinor: 0,
      debtMinor: 0,
      refundMinor: 0,
      passUsesReturned: 0,
      passUsesKept: 0,
      refundSplit: noRefundSplit,
      refundTarget: 'credit' as const,
      refundCreditAllowed: true,
      refundAllowed: false,
      strike: noStrike,
    },
    cancel: {
      allowed: true,
      reason: null,
      feeMinor: 18500,
      tierBeforeStartMinutes: 720,
      free: null,
      waivable: false,
      debtMinor: 18500,
      refundMinor: 0,
      refundIfWaivedMinor: 0,
      passUsesReturnedIfWaived: 0,
      refundSplitIfWaived: noRefundSplit,
      passUsesReturned: 0,
      passUsesKept: 0,
      refundSplit: noRefundSplit,
      refundTarget: 'credit' as const,
      refundCreditAllowed: true,
      refundAllowed: false,
      strike,
    },
  },
  history: [
    {
      kind: 'created',
      fromStatus: null,
      toStatus: 'confirmed_unpaid',
      actorKind: 'staff',
      actorName: 'Petra K.',
      at: '2026-10-30T10:05:00.000Z',
      details: {},
    },
  ],
  ...extra,
})

export const startedNoShow = (extra: Partial<ReceptionBookingDto['actions']['noShow']> = {}) => ({
  allowed: true,
  reason: null,
  feeKind: 'percent' as const,
  feeValue: 10000,
  feeMinor: 37000,
  debtMinor: 37000,
  refundMinor: 0,
  passUsesReturned: 0,
  passUsesKept: 0,
  refundSplit: noRefundSplit,
  refundTarget: 'credit' as const,
  refundCreditAllowed: true,
  refundAllowed: false,
  strike,
  ...extra,
})

export const movePreview = (extra: Partial<MovePreviewDto> = {}): MovePreviewDto => ({
  allowed: true,
  reason: null,
  target: {
    resourceId: court(2),
    resourceName: 'Kurt 2',
    date: TODAY,
    startMinute: 1080,
    endMinute: 1140,
    minutes: 60,
  },
  fromTotalMinor: 30000,
  toTotalMinor: 40000,
  differenceMinor: 10000,
  settledMinor: 30000,
  outstandingAfterMinor: 10000,
  passAfterMove: null,
  refundMinor: 0,
  refundSplit: noRefundSplit,
  refundTarget: 'credit' as const,
  refundCreditAllowed: true,
  refundAllowed: false,
  lines: [],
  fingerprint: 'b'.repeat(64),
  slotFree: true,
  ...extra,
})

type Reply = () => Response | object
type PanelScenario = {
  get: Reply
  noShow?: Reply
  cancel?: Reply
  preview?: Reply
  move?: Reply
  // What each write was sent, by route.
  seen?: Record<string, unknown[]>
}

const write = (route: string, reply: Reply | undefined, seen: PanelScenario['seen']) =>
  http.post(`${API}/:bookingId/${route}`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    if (seen) (seen[route] ??= []).push(await request.json())
    const answer = reply?.() ?? {}
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  })

// The panel's read and writes; an action is answered by the scenario's reply and records its body in `seen`.
export const panelHandlers = ({ get, noShow, cancel, preview, move, seen }: PanelScenario) => [
  http.get(`${API}/:bookingId`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const answer = get()
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  }),
  write('no-show', noShow, seen),
  write('cancel', cancel, seen),
  write('move-preview', preview, seen),
  write('move', move, seen),
]
