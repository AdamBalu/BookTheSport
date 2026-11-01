import { z } from 'zod'

import { PaymentChannel, RemainderMethod } from 'src/api/model'
import { readDevice, writeDevice } from 'src/utils/deviceStorage'

import { checkoutSchema } from './checkout.schema'

const CHOICE_KEY = 'bts-checkout-choice'

const choiceSchema = z.object({
  orderId: z.string(),
  method: z.enum([...Object.values(PaymentChannel), RemainderMethod.pay_later]),
  cards: z.object({ providerId: z.string(), cards: z.int().min(1) }).nullable(),
  passId: z.string().nullable(),
  credit: z.boolean(),
  addOns: checkoutSchema.shape.addOns,
})

export type CheckoutMethod = z.infer<typeof choiceSchema>['method']
type CheckoutChoice = z.infer<typeof choiceSchema>

// What was chosen when the page left for the gateway, for the way back: the page starts over from the order, and the
// api does not answer the choice while no payment is live. One order on one device, overwritten by the next, and read
// only for that order. A convenience: without it the checkout opens with its defaults. No code ever comes here: back from
// the gateway a discount code or a voucher is typed again (G-V8).
export const storeChoice = (choice: CheckoutChoice) => {
  writeDevice(CHOICE_KEY, JSON.stringify(choice))
}

export const storedChoice = (orderId: string): CheckoutChoice | null => {
  const raw = readDevice(CHOICE_KEY)
  if (raw === null) return null
  try {
    const parsed = choiceSchema.safeParse(JSON.parse(raw))
    return parsed.success && parsed.data.orderId === orderId ? parsed.data : null
  } catch {
    return null
  }
}
