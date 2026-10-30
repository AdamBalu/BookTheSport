import { z } from 'zod'

import {
  AddOnsCreateBody,
  addOnsCreateBodyNameMax,
  addOnsCreateBodyPriceMinorMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { moneyInput, parseMoney } from 'src/utils/money'

import { catalogueName } from './activitySettings.schema'

import type { AddOnDto, CreateAddOnDto } from 'src/api/model'

// The add-on dialog (G4): the price is typed in the centre currency and sent in minor units (NFR-9).
export const addOnSchema = AddOnsCreateBody.pick({ unit: true, onlineEnabled: true }).extend({
  name: catalogueName(addOnsCreateBodyNameMax),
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
})

export const addOnBody = (values: AddOnValues): CreateAddOnDto => ({
  name: values.name.trim(),
  priceMinor: parseMoney(values.price) ?? 0,
  unit: values.unit,
  onlineEnabled: values.onlineEnabled,
})
