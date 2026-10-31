import { z } from 'zod'

import {
  AddOnsCreateBody,
  addOnsCreateBodyNameMax,
  addOnsCreateBodyPriceMinorMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { moneyInput, parseMoney } from 'src/utils/money'
import { plainName } from 'src/utils/plainText'

import type { AddOnDto, CreateAddOnDto } from 'src/api/model'

// The add-on dialog (G4): the price is typed in the centre currency and sent in minor units (NFR-9).
// What the VAT dropdown reads when the add-on takes the rate of the price list it is sold with.
export const VAT_FROM_PRICE_LIST = 'price-list'

export const addOnSchema = AddOnsCreateBody.pick({ unit: true, onlineEnabled: true }).extend({
  vatRate: z.string(),
  name: plainName(addOnsCreateBodyNameMax),
  price: z.string().superRefine((price, context) => {
    const minor = parseMoney(price)
    if (minor === null) context.addIssue({ code: 'custom', message: 'catalogue.addOn.priceInvalid' })
    else if (minor > addOnsCreateBodyPriceMinorMax)
      context.addIssue({ code: 'custom', message: 'catalogue.addOn.priceTooHigh' })
  }),
})
export type AddOnValues = z.infer<typeof addOnSchema>

export const toAddOnValues = (addOn: AddOnDto | null, locale: string): AddOnValues => ({
  name: addOn?.name ?? '',
  price: addOn ? moneyInput(addOn.priceMinor, locale) : '',
  unit: addOn?.unit ?? 'per_booking',
  onlineEnabled: addOn?.onlineEnabled ?? true,
  vatRate: String(addOn?.vatRateBp ?? VAT_FROM_PRICE_LIST),
})

export const addOnBody = (values: AddOnValues): CreateAddOnDto => ({
  name: values.name.trim(),
  priceMinor: parseMoney(values.price) ?? 0,
  unit: values.unit,
  onlineEnabled: values.onlineEnabled,
  vatRateBp: values.vatRate === VAT_FROM_PRICE_LIST ? null : Number(values.vatRate),
})
