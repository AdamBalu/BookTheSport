import { customInstance } from 'src/common/http'

import type {
  BookingActivityRefDto,
  BookingCheckoutDto,
  BookingLineDto,
  BookingPaymentDto,
  BookingResourceRefDto,
  BookingVatDto,
  Currency,
  HeldAddOnDto,
  MyBookingDto,
  RemainderMethod,
  TermsConsentDto,
} from 'src/api/model'

// The order routes of design §18.3, written by hand until T3b commits them to openapi.json; then the generated
// operations and models replace this file one for one (same routes, same shapes, Orval's names and keys).

export type OrderLineDto = BookingLineDto & { resourceId: string | null }

type CourtPriceDto = { resourceId: string; totalMinor: number; fingerprint: string; lines: OrderLineDto[] }

export type OrderPriceDto = {
  currency: Currency
  totalMinor: number
  lines: OrderLineDto[]
  vat: BookingVatDto[]
  fingerprint: string
  checkout: BookingCheckoutDto | null
  courts: CourtPriceDto[]
}

export type CourtAddOnReqDto = { addOnId: string; quantity: number }

export type OrderPriceRequestDto = {
  activityId: string
  startsAt: string
  minutes: number
  courts: { resourceId: string; addOns: CourtAddOnReqDto[] }[]
}

export type CreateOrderHoldDto = { activityId: string; resourceIds: string[]; startsAt: string; minutes: number }

type HeldOrderBookingDto = { id: string; resource: BookingResourceRefDto }

export type HeldOrderDto = {
  orderId: string
  status: 'held'
  activity: BookingActivityRefDto
  date: string
  startMinute: number
  endMinute: number
  startsAt: string
  endsAt: string
  minutes: number
  holdExpiresAt: string
  serverNow: string
  bookings: HeldOrderBookingDto[]
  price: OrderPriceDto
  addOns: HeldAddOnDto[]
  termsConsent: TermsConsentDto | null
}

export type ConfirmOrderDto = {
  remainder: RemainderMethod
  addOns: (CourtAddOnReqDto & { bookingId: string })[]
  expectedFingerprint: string
  acceptTermsVersion: number | null
}

export type MyOrderDto = {
  orderId: string
  bookings: MyBookingDto[]
  totalMinor: number
  payment: BookingPaymentDto
  emailQueued: boolean
}

const ordersPath = (orderId: string) => `/bookings/orders/${encodeURIComponent(orderId)}`
const myOrderPath = (orderId: string) => `/me/orders/${encodeURIComponent(orderId)}`

export const bookingAvailabilityGetOrderPrice = (request: OrderPriceRequestDto, signal?: AbortSignal) =>
  customInstance<OrderPriceDto>({ url: '/booking/price', method: 'POST', data: request, signal })

export const bookingsHoldOrder = (body: CreateOrderHoldDto) =>
  customInstance<HeldOrderDto>({ url: '/bookings', method: 'POST', data: body })

export const bookingsGetOrder = (orderId: string, signal?: AbortSignal) =>
  customInstance<HeldOrderDto>({ url: ordersPath(orderId), method: 'GET', signal })

export const bookingsConfirmOrder = (orderId: string, body: ConfirmOrderDto) =>
  customInstance<MyOrderDto>({ url: `${ordersPath(orderId)}/confirm`, method: 'POST', data: body })

export const bookingsReleaseOrder = (orderId: string) =>
  customInstance<undefined>({ url: `${ordersPath(orderId)}/hold`, method: 'DELETE' })

export const myOrdersGet = (orderId: string, signal?: AbortSignal) =>
  customInstance<MyOrderDto>({ url: myOrderPath(orderId), method: 'GET', signal })

export const getMyOrdersGetQueryKey = (orderId: string) => [myOrderPath(orderId)] as const

export const orderCalendarPath = (orderId: string) => `${myOrderPath(orderId)}/calendar.ics`
