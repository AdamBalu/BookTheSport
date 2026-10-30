import { z } from 'zod'

import { bookingsConfirmBodyAddOnsItemQuantityMax } from 'src/api/zod/bookings/bookings.zod'

import type { OrderAddOns } from './checkout.queries'

// The checkout choices: per booking, each add-on's quantity (0 = not chosen; §18.3 add-ons are per booking), and the
// re-consent tick (G16). The requests' own shapes are built from them with `chosenAddOns`.
export const checkoutSchema = z.object({
  addOns: z.record(z.string(), z.record(z.string(), z.int().min(0).max(bookingsConfirmBodyAddOnsItemQuantityMax))),
  acceptTerms: z.boolean(),
})
export type CheckoutValues = z.infer<typeof checkoutSchema>

export const ADD_ON_MAX_QUANTITY = bookingsConfirmBodyAddOnsItemQuantityMax

// The chosen add-ons of each booking in one order, so one choice is one quote request.
export const chosenAddOns = (quantities: CheckoutValues['addOns']): OrderAddOns =>
  Object.fromEntries(
    Object.entries(quantities).map(([bookingId, perAddOn]) => [
      bookingId,
      Object.entries(perAddOn)
        .filter(([, quantity]) => quantity > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([addOnId, quantity]) => ({ addOnId, quantity })),
    ]),
  )
