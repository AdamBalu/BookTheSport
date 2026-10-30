import { generatePath } from 'react-router'
import { z } from 'zod'

import { BookingsHoldBody } from 'src/api/zod/bookings/bookings.zod'
import { BOOK_ROUTE, BOOKING_CONFIRMED_ROUTE, CHECKOUT_ROUTE, CHECKOUT_START_ROUTE } from 'src/app/routes'

// §18.1: one activity, start and length on 1–8 distinct courts.
const MAX_COURTS = 8

const selectionSchema = BookingsHoldBody.pick({ activityId: true, startsAt: true, minutes: true })
  .required()
  .extend({
    resourceIds: z
      .array(z.uuid())
      .min(1)
      .max(MAX_COURTS)
      .refine((ids) => new Set(ids).size === ids.length),
  })

// The picker's selection as the checkout entry takes it (§18.7 restore params: `resources=<id>,<id>`): the start is
// the api's own `startsAt` (a free slot or chip), never an instant the web computed (ADR-0037).
// A selection on one shared window (the hold's `resourceIds` shorthand).
export type StartSelection = z.infer<typeof selectionSchema>

export const readSelection = (params: URLSearchParams): StartSelection | null => {
  const parsed = selectionSchema.safeParse({
    activityId: params.get('activity'),
    resourceIds: (params.get('resources') ?? '').split(',').filter(Boolean),
    startsAt: params.get('start'),
    minutes: Number(params.get('minutes')),
  })
  return parsed.success ? parsed.data : null
}

export const checkoutStartPath = (selection: StartSelection) =>
  `${CHECKOUT_START_ROUTE}?${new URLSearchParams({
    activity: selection.activityId,
    resources: selection.resourceIds.join(','),
    start: selection.startsAt,
    minutes: String(selection.minutes),
  }).toString()}`

export const checkoutPath = (orderId: string) => generatePath(CHECKOUT_ROUTE, { orderId })

export const confirmedPath = (orderId: string) => generatePath(BOOKING_CONFIRMED_ROUTE, { orderId })

// Back to the picker on the booking's day (design §9: /book/:activityId?date=).
export const pickerPath = (activityId: string, date: string) =>
  `${BOOK_ROUTE}/${activityId}?${new URLSearchParams({ date }).toString()}`
