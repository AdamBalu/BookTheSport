import { z } from 'zod'

import {
  AddOnsCreateBody,
  addOnsCreateBodyNameMax,
  addOnsCreateBodyPriceMinorMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { amountIssue, moneyInput, parseMoney } from 'src/utils/money'
import { plainName } from 'src/utils/plainText'

import type { AddOnDto, CreateAddOnDto } from 'src/api/model'

// The add-on dialog (G4): the price is typed in the centre currency and sent in minor units (NFR-9).
// What the VAT dropdown reads when the add-on takes the rate of the price list it is sold with.
export const VAT_FROM_PRICE_LIST = 'price-list'

// `priceTooHigh` is written out already, with the limit in the centre's currency. A price of 0 is a free add-on.
export const addOnSchema = (priceTooHigh: string) =>
  AddOnsCreateBody.pick({ unit: true, onlineEnabled: true }).extend({
    vatRate: z.string(),
    name: plainName(addOnsCreateBodyNameMax),
    price: z.string().superRefine((price, context) => {
      const issue = amountIssue(price, addOnsCreateBodyPriceMinorMax)
      if (issue === 'tooLarge') context.addIssue({ code: 'custom', message: priceTooHigh })
      else if (issue === 'empty' || issue === 'malformed')
        context.addIssue({ code: 'custom', message: 'catalogue.addOn.priceInvalid' })
    }),
  })
export type AddOnValues = z.infer<ReturnType<typeof addOnSchema>>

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
