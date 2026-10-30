import { z } from 'zod'

import { newCustomerSchema } from 'src/components/customer-search/newCustomer.schema'

import type { DeskPayment } from 'src/api/model'
import type { PickedCustomer } from 'src/components/customer-search/useCustomerSearch'

// The walk-in of a desk booking: the new-customer fields without the e-mail (the desk body has none, §2.3).
const walkInSchema = newCustomerSchema.pick({ firstName: true, lastName: true, phone: true })

// The dialog's choices: the day, the courts and the start (ids and the api's instant; empty until chosen from the
// header), the length (as its segment value), add-on quantities, the customer or a walk-in (exactly one, D4), and the payment card.
export const newBookingSchema = z
  .object({
    date: z.string(),
    resourceIds: z.array(z.string()).min(1, 'receptionBooking.new.courtsRequired'),
    startsAt: z.string().nullable(),
    minutes: z.string().nullable(),
    addOns: z.record(z.string(), z.number()),
    customer: z.custom<PickedCustomer>().nullable(),
    walkIn: walkInSchema.nullable(),
    payment: z.custom<DeskPayment>(),
  })
  .refine((values) => values.customer !== null || values.walkIn !== null, {
    path: ['customer'],
    message: 'receptionBooking.new.customerRequired',
  })
export type NewBookingValues = z.infer<typeof newBookingSchema>

export const EMPTY_WALK_IN: NonNullable<NewBookingValues['walkIn']> = { firstName: '', lastName: '', phone: '' }
