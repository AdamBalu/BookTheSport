import { http, HttpResponse } from 'msw'

import { BOOKING_ID, checkInView, SIBLING_ID } from './checkIn.mock'
import { isAuthorized, unauthorized } from './respond'

import type {
  ArrivalDto,
  BenefitOptionDto,
  CheckInBenefitCardsDto,
  CheckInBenefitOfferDto,
  CheckInReasonDto,
  CheckInViewDto,
} from 'src/api/model'

const API = 'http://localhost/api/reception'
export const MULTISPORT_ID = 'be000000-0000-4000-8000-000000000001'
export const STUDENT_ID = 'be000000-0000-4000-8000-000000000002'
const PRICE_MINOR = 45000

// A court of 60 minutes at 450 Kč with 30 minutes per card: 0, 1 or 2 cards.
const options = (priceMinor = PRICE_MINOR): BenefitOptionDto[] =>
  [0, 1, 2].map((cards) => ({
    cards,
    coveredMinutes: cards * 30,
    coveredMinor: (priceMinor * cards) / 2,
    remainderMinor: priceMinor - (priceMinor * cards) / 2,
  }))

export const offer = (extra: Partial<CheckInBenefitOfferDto> = {}): CheckInBenefitOfferDto => ({
  providerId: MULTISPORT_ID,
  providerName: 'MultiSport',
  minutesPerCard: 30,
  maxCards: 2,
  options: options(),
  ...extra,
})

export const cardsEntry = (extra: Partial<CheckInBenefitCardsDto> = {}): CheckInBenefitCardsDto => ({
  bookingId: BOOKING_ID,
  resourceName: 'Kurt 1',
  provider: { id: MULTISPORT_ID, name: 'MultiSport' },
  cardsDeclared: 2,
  cardsUsed: null,
  outstandingMinor: PRICE_MINOR,
  offers: [offer()],
  ...extra,
})

export const addEntry = (extra: Partial<CheckInBenefitCardsDto> = {}): CheckInBenefitCardsDto =>
  cardsEntry({ provider: null, cardsDeclared: 0, ...extra })

const verifyReason: CheckInReasonDto = {
  kind: 'verify_benefit',
  amountMinor: 0,
  payLater: null,
  groupId: null,
  groupName: null,
  date: null,
  membershipId: null,
  providerName: 'MultiSport',
  cards: 2,
}

export const unpaidReason = (amountMinor = PRICE_MINOR): CheckInReasonDto => ({
  ...verifyReason,
  kind: 'unpaid',
  amountMinor,
  payLater: true,
  providerName: null,
  cards: null,
})

export const pendingView = (extra: Partial<CheckInViewDto> = {}): CheckInViewDto =>
  checkInView({ status: 'confirmed_unpaid', reasons: [verifyReason], benefitCards: [cardsEntry()], ...extra })

export const siblingOffered = {
  bookingId: SIBLING_ID,
  version: 2,
  resourceName: 'Kurt 2',
  status: 'confirmed_unpaid',
  allowed: true,
} as const

export const unresolvedArrival = (extra: Partial<ArrivalDto> = {}): ArrivalDto => ({
  bookingId: BOOKING_ID,
  orderId: '5ec10000-0000-4000-8000-000000000001',
  date: '2026-10-29',
  startMinute: 1080,
  endMinute: 1140,
  startsAt: '2026-10-29T17:00:00.000Z',
  resourceName: 'Kurt 2',
  activityName: 'Squash',
  customerName: 'Jana Nováková',
  status: 'confirmed_unpaid',
  payment: { state: 'unpaid', outstandingMinor: PRICE_MINOR },
  benefit: { providerName: 'MultiSport', cards: 2 },
  needsCheckIn: true,
  checkedIn: false,
  ...extra,
})

export const unresolvedHandler = (items: () => ArrivalDto[]) =>
  http.get(`${API}/check-ins/unresolved-cards`, ({ request }) =>
    isAuthorized(request)
      ? HttpResponse.json({ mode: 'when_needed', serverNow: '2026-10-31T16:50:00.000Z', items: items() })
      : unauthorized(),
  )

export const noUnresolved = unresolvedHandler(() => [])
